import bcrypt from 'bcrypt'
import mongoose from 'mongoose'
import { Article, User } from './models.js'

if (!process.env.MONGO_URI) throw new Error('Configurez MONGO_URI.')
await mongoose.connect(process.env.MONGO_URI)
try {
  await Promise.all([User.init(), Article.init()])
  const accounts = [
    { name: 'Camille Martin', email: 'auteur@demo.test', role: 'auteur', password: 'Auteur2026!' },
    { name: 'Sam Diallo', email: 'editeur@demo.test', role: 'éditeur', password: 'Editeur2026!' },
    { name: 'Nora Benali', email: 'admin@demo.test', role: 'administrateur', password: 'Admin2026!' }
  ]
  for (const { password, ...account } of accounts) {
    await User.updateOne({ email: account.email }, {
      $setOnInsert: { ...account, passwordHash: await bcrypt.hash(password, 12) }
    }, { upsert: true, timestamps: false })
  }
  const author = await User.findOne({ email: accounts[0].email })
  const examples = [
    ['bienvenue', 'Bienvenue au Journal', 'Découvrez les premiers articles de notre rédaction. Chaque publication est relue avant de paraître.', 'publié'],
    ['compose', 'Trois services, un projet', 'React affiche les pages, Express gère les articles et MongoDB conserve les données.', 'publié'],
    ['redaction', 'Dans les coulisses de la rédaction', 'Un exemple d’article prêt à être relu par un éditeur.', 'soumis'],
    ['brouillon', 'Une idée à développer', 'Les notes de cet article restent privées pendant la rédaction.', 'brouillon']
  ]
  for (const [demoKey, title, content, status] of examples) {
    await Article.updateOne({ demoKey }, {
      $setOnInsert: { title, content, status, author: author.id, createdAt: new Date(), updatedAt: new Date() }
    }, { upsert: true, timestamps: false })
  }
  console.log('Comptes et articles de démonstration disponibles.')
} finally {
  await mongoose.disconnect()
}
