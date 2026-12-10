import mongoose from 'mongoose'

const { Schema } = mongoose
const ref = (model, required = true) => ({ type: Schema.Types.ObjectId, ref: model, required })
export const roles = ['auteur', 'éditeur', 'administrateur']

export const User = mongoose.model('User', new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, required: true, enum: roles }
}))

export const Media = mongoose.model('Media', new Schema({
  filename: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  size: { type: Number, required: true },
  owner: ref('User')
}, { timestamps: true }))

export const Article = mongoose.model('Article', new Schema({
  title: { type: String, required: true },
  content: { type: String, required: true },
  author: ref('User'),
  image: ref('Media', false),
  status: { type: String, enum: ['brouillon', 'soumis', 'publié'], default: 'brouillon' },
  demoKey: { type: String, unique: true, sparse: true, select: false }
}, { timestamps: true }))
