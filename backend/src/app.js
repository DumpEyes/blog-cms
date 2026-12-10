import express from 'express'
import helmet from 'helmet'
import mongoose from 'mongoose'
import { authenticate, errorHandler, fail } from './middleware.js'
import { users } from './routes/users.js'
import { articles } from './routes/articles.js'
import { media } from './routes/media.js'

export function createApp({ secret, uploadDir }) {
  const app = express()
  app.use(helmet())
  app.use(express.json({ limit: '160kb' }))
  app.get('/api/health', (req, res) => res.json({ status: 'ok' }))
  app.get('/api/ready', async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) throw new Error()
      await mongoose.connection.db.command({ ping: 1 }, { timeoutMS: 1500 })
      res.json({ status: 'ok', mongodb: 'ok' })
    } catch {
      res.status(503).json({ error: 'MongoDB indisponible.' })
    }
  })
  const auth = authenticate(secret)
  app.use('/api', users(auth, secret), articles(auth), media(auth, uploadDir))
  app.use('/uploads', express.static(uploadDir, { index: false, redirect: false, dotfiles: 'deny' }))
  app.use(() => fail(404, 'Ressource introuvable.'))
  app.use(errorHandler)
  return app
}
