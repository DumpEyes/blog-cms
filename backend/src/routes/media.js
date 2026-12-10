import { Router } from 'express'
import multer from 'multer'
import sharp from 'sharp'
import { randomUUID } from 'node:crypto'
import { unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Article, Media } from '../models.js'
import { fail, serialize, validId } from '../middleware.js'

const maxSize = 5 * 1024 * 1024
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxSize, files: 1, fields: 0, parts: 2 } })
const extensions = { jpeg: 'jpg', png: 'png', webp: 'webp' }

async function normalizeImage(buffer) {
  try {
    const image = sharp(buffer, { limitInputPixels: 16_000_000, failOn: 'warning' })
    const { format } = await image.metadata()
    if (!Object.hasOwn(extensions, format)) return null
    const data = await image.autoOrient().toFormat(format).toBuffer()
    return { data, extension: extensions[format] }
  } catch {
    return null
  }
}

export function media(auth, uploadDir) {
  const router = Router()
  router.use('/media', auth)
  router.get('/media', async (req, res) => {
    const filter = req.user.role === 'administrateur' ? {} : { owner: req.user.id }
    res.json(await Media.find(filter).sort({ createdAt: -1 }).populate('owner', 'name'))
  })
  router.post('/media', upload.single('image'), async (req, res) => {
    if (!req.file) fail(400, 'Choisissez une image.')
    const image = await normalizeImage(req.file.buffer)
    if (!image) fail(400, 'Le fichier doit être une image JPEG, PNG ou WebP valide (16 mégapixels maximum).')
    if (image.data.length > maxSize) fail(413, 'Image traitée trop grande (5 Mio maximum).')
    const filename = randomUUID() + '.' + image.extension
    const path = join(uploadDir, filename)
    await writeFile(path, image.data, { flag: 'wx' })
    try {
      const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8').slice(0, 255) || filename
      const entry = await Media.create({ filename, name, size: image.data.length, owner: req.user.id })
      res.status(201).json(entry)
    } catch (error) {
      await unlink(path).catch(console.error)
      throw error
    }
  })
  router.delete('/media/:id', serialize(async (req, res) => {
    const entry = await Media.findById(validId(req.params.id))
    if (!entry) fail(404, 'Image introuvable.')
    if (req.user.role !== 'administrateur' && !entry.owner.equals(req.user._id)) fail(403, 'Suppression interdite.')
    if (await Article.exists({ image: entry.id })) fail(409, 'Cette image est encore utilisée par un article.')
    await unlink(join(uploadDir, entry.filename)).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    await entry.deleteOne()
    res.sendStatus(204)
  }))
  return router
}
