import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import bcrypt from 'bcrypt'
import mongoose from 'mongoose'
import sharp from 'sharp'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { Article, User } from '../src/models.js'

const container = 'blog-cms-test-' + randomUUID()
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120000 }).trim()
const password = 'MotDePasseTest!'
const secret = randomUUID()
let running = false
let dir, client, author, other, editor, admin

async function login(email, entered = password) {
  return client.post('/api/auth/login').send({ email, password: entered })
}

const authenticated = (req, token) => req.set('Authorization', 'Bearer ' + token)
const articleBody = { title: 'Un article', content: 'Un texte simple.' }

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'blog-cms-test-'))
  client = request(createApp({ secret, uploadDir: dir }))
  if (process.env.MONGO_TEST_URI) {
    // CI (Jenkins) : le pipeline fournit déjà un MongoDB temporaire
    await mongoose.connect(process.env.MONGO_TEST_URI, { serverSelectionTimeoutMS: 20000 })
  } else {
    // Poste de développement : les tests lancent leur propre MongoDB
    docker('run', '--rm', '-d', '--name', container, '-p', '127.0.0.1::27017', 'mongo:8.0')
    running = true
    const port = docker('port', container, '27017/tcp').split(':').at(-1)
    await mongoose.connect('mongodb://127.0.0.1:' + port + '/blog_test', { serverSelectionTimeoutMS: 20000 })
  }
  const passwordHash = await bcrypt.hash(password, 4)
  const accounts = [
    ['auteur', 'auteur'], ['autre', 'auteur'], ['editeur', 'éditeur'], ['admin', 'administrateur']
  ]
  await User.create(accounts.map(([name, role]) => ({ name, role, email: name + '@example.test', passwordHash })))
  ;[author, other, editor, admin] = await Promise.all(accounts.map(async ([name]) => {
    const result = await login(name + '@example.test')
    assert.equal(result.status, 200)
    return result.body
  }))
})

after(async () => {
  try {
    await mongoose.disconnect()
  } finally {
    try {
      if (running) docker('stop', '-t', '2', container)
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true })
    }
  }
})

test('connexion, mauvais mot de passe et accès anonyme', async () => {
  const response = await login('auteur@example.test')
  assert.equal(response.status, 200)
  assert.equal(response.body.user.role, 'auteur')
  assert.equal(response.body.user.passwordHash, undefined)
  assert.equal((await login('auteur@example.test', 'mauvais')).status, 401)
  await client.get('/api/articles').expect(401)
  await client.get('/api/health').expect(200)
  await client.get('/api/ready').expect(200)
})

test('propriété et rôles, brouillon privé, validation et retour en brouillon', async () => {
  await authenticated(client.post('/api/articles'), editor.token).send(articleBody).expect(403)
  const created = await authenticated(client.post('/api/articles'), author.token)
    .send({ ...articleBody, status: 'publié', author: other.user._id }).expect(201)
  const id = created.body._id
  const path = '/api/articles/' + id
  const publicPath = '/api/public/articles/' + id
  assert.equal(created.body.author, author.user._id)
  assert.equal(created.body.status, 'brouillon')
  assert.deepEqual((await client.get('/api/public/articles').expect(200)).body, [])
  await client.get(publicPath).expect(404)
  await authenticated(client.put(path), other.token).send(articleBody).expect(403)
  await authenticated(client.post(path + '/publish'), author.token).expect(403)
  await authenticated(client.post(path + '/publish'), editor.token).expect(409)
  await authenticated(client.post(path + '/submit'), author.token).expect(200)
  await client.get(publicPath).expect(404)
  const queue = await authenticated(client.get('/api/articles'), editor.token).expect(200)
  assert.ok(queue.body.some(article => article._id === id))
  await authenticated(client.post(path + '/publish'), editor.token).expect(200)
  await client.get(publicPath).expect(200)
  await authenticated(client.put(path), author.token).send(articleBody).expect(200)
  await client.get(publicPath).expect(200)
  const changed = await authenticated(client.put(path), author.token).send({ ...articleBody, content: 'Texte modifié.' }).expect(200)
  assert.equal(changed.body.status, 'brouillon')
  await client.get(publicPath).expect(404)
  await authenticated(client.delete(path), admin.token).expect(204)
})

test('rôles administrables et protection du dernier administrateur', async () => {
  const rolePath = id => '/api/users/' + id + '/role'
  await authenticated(client.patch(rolePath(author.user._id)), author.token).send({ role: 'administrateur' }).expect(403)
  await authenticated(client.patch(rolePath(admin.user._id)), admin.token).send({ role: 'auteur' }).expect(409)
  await authenticated(client.patch(rolePath(other.user._id)), admin.token).send({ role: 'administrateur' }).expect(200)
  await authenticated(client.get('/api/users'), other.token).expect(200)
  await authenticated(client.patch(rolePath(admin.user._id)), admin.token).send({ role: 'auteur' }).expect(403)
  await authenticated(client.patch(rolePath(other.user._id)), admin.token).send({ role: 'auteur' }).expect(200)
})

test('formats, limite, propriété et protection des images utilisées', async () => {
  const path = '/api/media'
  await authenticated(client.post(path), author.token).attach('image', Buffer.from('image factice'), 'image.png').expect(400)
  await authenticated(client.post(path), author.token).attach('image', Buffer.alloc(5 * 1024 * 1024 + 1), 'grosse.png').expect(413)
  const formats = ['jpeg', 'png', 'webp']
  for (const format of formats) {
    const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#194837' } })
      .toFormat(format).toBuffer()
    const result = await authenticated(client.post(path), author.token).attach('image', bytes, 'image.' + format).expect(201)
    const image = result.body
    await client.get('/uploads/' + image.filename).expect(200)
    assert.deepEqual((await authenticated(client.get(path), other.token).expect(200)).body, [])
    await authenticated(client.delete(path + '/' + image._id), other.token).expect(403)
    await authenticated(client.post('/api/articles'), other.token).send({ ...articleBody, image: image._id }).expect(400)
    const article = await Article.create({ ...articleBody, author: author.user._id, image: image._id })
    await authenticated(client.delete(path + '/' + image._id), author.token).expect(409)
    await authenticated(client.delete(path + '/' + image._id), admin.token).expect(409)
    await article.deleteOne()
    await authenticated(client.delete(path + '/' + image._id), admin.token).expect(204)
    await client.get('/uploads/' + image.filename).expect(404)
  }
})

test('disponibilité en 503 après déconnexion de MongoDB', async () => {
  await mongoose.disconnect()
  await client.get('/api/health').expect(200)
  await client.get('/api/ready').expect(503)
})
