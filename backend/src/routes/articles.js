import { Router } from 'express'
import { Article, Media } from '../models.js'
import { fail, requireRoles, serialize, validId } from '../middleware.js'

const withDetails = query => query.select('-demoKey -__v')
  .populate('author', 'name').populate('image', 'filename name owner')
const admin = user => user.role === 'administrateur'

async function articleContent(body, user, currentImage) {
  const { title, content, image = null } = body ?? {}
  if (typeof title !== 'string' || !title.trim() || title.length > 150 ||
      typeof content !== 'string' || !content.trim() || content.length > 20000) {
    fail(400, 'Titre requis (150 caractères maximum) et texte requis (20 000 caractères maximum).')
  }
  if (image !== null) {
    const media = await Media.findById(validId(image))
    if (!media || (!admin(user) && !media.owner.equals(user._id) && !media._id.equals(currentImage))) {
      fail(400, 'Cette image est indisponible pour cet article.')
    }
  }
  return { title: title.trim(), content: content.trim(), image }
}

async function findArticle(id) {
  const article = await Article.findById(validId(id))
  if (!article) fail(404, 'Article introuvable.')
  return article
}

function canEdit(article, user) {
  if (!admin(user) && (user.role !== 'auteur' || !article.author.equals(user._id))) {
    fail(403, 'Vous ne pouvez pas modifier cet article.')
  }
}

export function articles(auth) {
  const router = Router()
  router.get('/public/articles', async (req, res) => {
    res.json(await withDetails(Article.find({ status: 'publié' }).sort({ updatedAt: -1 })))
  })
  router.get('/public/articles/:id', async (req, res) => {
    const article = await withDetails(Article.findOne({ _id: validId(req.params.id), status: 'publié' }))
    if (!article) fail(404, 'Article introuvable.')
    res.json(article)
  })

  router.use('/articles', auth)
  router.get('/articles', async (req, res) => {
    const filter = admin(req.user) ? {} : req.user.role === 'éditeur'
      ? { status: 'soumis' } : { author: req.user.id }
    res.json(await withDetails(Article.find(filter).sort({ updatedAt: -1 })))
  })
  router.post('/articles', requireRoles('auteur', 'administrateur'), serialize(async (req, res) => {
    if (!['auteur', 'administrateur'].includes(req.user.role)) fail(403, 'Création interdite.')
    const fields = await articleContent(req.body, req.user)
    res.status(201).json(await Article.create({ ...fields, author: req.user.id }))
  }))
  router.put('/articles/:id', serialize(async (req, res) => {
    const article = await findArticle(req.params.id)
    canEdit(article, req.user)
    const fields = await articleContent(req.body, req.user, article.image)
    const changed = fields.title !== article.title || fields.content !== article.content ||
      fields.image !== (article.image?.toString() ?? null)
    if (changed) {
      article.set({ ...fields, status: 'brouillon' })
      await article.save()
    }
    res.json(article)
  }))
  router.post('/articles/:id/submit', serialize(async (req, res) => {
    const article = await findArticle(req.params.id)
    canEdit(article, req.user)
    if (article.status !== 'brouillon') fail(409, 'Seul un brouillon peut être soumis.')
    article.status = 'soumis'
    res.json(await article.save())
  }))
  router.post('/articles/:id/publish', requireRoles('éditeur', 'administrateur'), serialize(async (req, res) => {
    if (!['éditeur', 'administrateur'].includes(req.user.role)) fail(403, 'Publication interdite.')
    const article = await findArticle(req.params.id)
    if (article.status !== 'soumis') fail(409, 'L’article doit être soumis avant publication.')
    article.status = 'publié'
    res.json(await article.save())
  }))
  router.delete('/articles/:id', requireRoles('administrateur'), serialize(async (req, res) => {
    if (!admin(req.user)) fail(403, 'Suppression réservée aux administrateurs.')
    const article = await findArticle(req.params.id)
    await article.deleteOne()
    res.sendStatus(204)
  }))
  return router
}
