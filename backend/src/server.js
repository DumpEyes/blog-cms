import mongoose from 'mongoose'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createApp } from './app.js'

const { MONGO_URI, JWT_SECRET, PORT = 5000, UPLOAD_DIR = 'uploads' } = process.env
if (!MONGO_URI || !JWT_SECRET || Buffer.byteLength(JWT_SECRET) < 32) {
  throw new Error('Configurez MONGO_URI et JWT_SECRET (32 octets minimum).')
}

const uploadDir = resolve(UPLOAD_DIR)
await mkdir(uploadDir, { recursive: true })
await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 })
const server = createApp({ secret: JWT_SECRET, uploadDir }).listen(Number(PORT), '0.0.0.0', () => {
  console.log('API disponible sur le port', PORT)
})
server.once('error', async error => {
  console.error(error)
  await mongoose.disconnect()
  process.exitCode = 1
})
async function shutdown() {
  if (!server.listening) return
  const timeout = setTimeout(() => server.closeAllConnections(), 8000)
  await new Promise(resolve => server.close(resolve))
  clearTimeout(timeout)
  await mongoose.disconnect()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
