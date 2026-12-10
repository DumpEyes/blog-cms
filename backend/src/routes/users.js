import { Router } from 'express'
import bcrypt from 'bcrypt'
import jwt from 'jsonwebtoken'
import { User, roles } from '../models.js'
import { fail, requireRoles, serialize, validId } from '../middleware.js'

export function users(auth, secret) {
  const router = Router()
  router.post('/auth/login', async (req, res) => {
    const { email, password } = req.body ?? {}
    if (typeof email !== 'string' || !email.trim() || email.length > 254 ||
        typeof password !== 'string' || !password || Buffer.byteLength(password) > 72) {
      fail(400, 'Saisissez un courriel et un mot de passe valides.')
    }
    const user = await User.findOne({ email: email.trim().toLowerCase() }).select('+passwordHash')
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) fail(401, 'Identifiants incorrects.')
    const token = jwt.sign({}, secret, { subject: user.id, expiresIn: '1h', algorithm: 'HS256' })
    const { id, name, role } = user
    res.set('Cache-Control', 'no-store')
    res.json({ token, user: { _id: id, name, role, email: user.email } })
  })

  router.get('/auth/me', auth, (req, res) => res.json(req.user))
  router.get('/users', auth, requireRoles('administrateur'), async (req, res) => {
    res.json(await User.find().sort('name'))
  })
  router.patch('/users/:id/role', auth, requireRoles('administrateur'), serialize(async (req, res) => {
    if (req.user.role !== 'administrateur') fail(403, 'Action réservée aux administrateurs.')
    const { role } = req.body ?? {}
    if (!roles.includes(role)) fail(400, 'Rôle invalide.')
    const user = await User.findById(validId(req.params.id))
    if (!user) fail(404, 'Compte introuvable.')
    if (user.role === 'administrateur' && role !== user.role && await User.countDocuments({ role: user.role }) <= 1) {
      fail(409, 'Le dernier administrateur doit conserver son rôle.')
    }
    if (user.id === req.user.id && role !== user.role) fail(403, 'Vous ne pouvez pas modifier votre propre rôle.')
    user.role = role
    await user.save()
    res.json(user)
  }))
  return router
}
