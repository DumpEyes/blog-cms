import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import { User } from './models.js'

export function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

export function validId(id) {
  if (!mongoose.isObjectIdOrHexString(id)) fail(400, 'Identifiant invalide.')
  return id
}

export function requireRoles(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) fail(403, 'Action interdite pour votre rôle.')
    next()
  }
}

export function authenticate(secret) {
  return async (req, res, next) => {
    const token = req.get('Authorization')?.match(/^Bearer (\S+)$/)?.[1]
    if (!token) fail(401, 'Connexion requise.')
    let subject
    try {
      subject = jwt.verify(token, secret, { algorithms: ['HS256'] }).sub
    } catch {
      fail(401, 'Session invalide ou expirée.')
    }
    if (!mongoose.isObjectIdOrHexString(subject)) fail(401, 'Session invalide.')
    req.user = await User.findById(subject)
    if (!req.user) fail(401, 'Compte introuvable.')
    next()
  }
}

// Serialize mutations with shared invariants within the single backend instance.
let pending = Promise.resolve()
export function serialize(handler) {
  return (req, res) => {
    const operation = pending.then(async () => {
      req.user = await User.findById(req.user.id)
      if (!req.user) fail(401, 'Compte introuvable.')
      await handler(req, res)
    })
    pending = operation.catch(() => {})
    return operation
  }
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error)
  if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Image trop grande (5 Mio maximum).' })
  if (error.name === 'MulterError') return res.status(400).json({ error: 'Téléversement invalide.' })
  if (error.status >= 400 && error.status < 500) {
    const messages = { 'entity.parse.failed': 'JSON invalide.', 'entity.too.large': 'Requête trop volumineuse.' }
    return res.status(error.status).json({ error: messages[error.type] ?? error.message })
  }
  console.error(error)
  res.status(500).json({ error: 'Erreur interne du serveur.' })
}
