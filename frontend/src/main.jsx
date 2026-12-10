import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Route, Routes, Navigate, useNavigate, useParams } from 'react-router-dom'
import { api, mediaUrl, upload, useData } from './api.js'
import './style.css'

const admin = user => user.role === 'administrateur'
const roles = ['auteur', 'éditeur', 'administrateur']
const accept = 'image/jpeg,image/png,image/webp'

function Notice({ error, success }) {
  return <>
    {error && <p className="notice error" role="alert">{error}</p>}
    {success && <p className="notice" role="status">{success}</p>}
  </>
}

function Result({ state, children }) {
  if (state.error) return <Notice error={state.error} />
  if (state.data === undefined) return <p role="status">Chargement…</p>
  return children(state.data)
}

function PublicList() {
  const state = useData('/public/articles')
  return <>
    <header className="hero"><h1>Le Journal</h1><p>Les derniers articles de la rédaction.</p></header>
    <Result state={state}>{articles => articles.length ? <div className="grid">
      {articles.map(article => <article className="card" key={article._id}>
        {article.image && <img className="cover" src={mediaUrl(article.image)} alt="Illustration de l’article" />}
        <div className="card-body">
          <p className="muted">{article.author?.name}</p>
          <h2><Link to={'/articles/' + article._id}>{article.title}</Link></h2>
          <p>{article.content.length > 160 ? article.content.slice(0, 160) + '…' : article.content}</p>
        </div>
      </article>)}
    </div> : <p>Aucun article publié pour le moment.</p>}</Result>
  </>
}

function PublicArticle() {
  const { id } = useParams()
  const state = useData('/public/articles/' + id)
  return <>
    <Link to="/">← Tous les articles</Link>
    <Result state={state}>{article => <article className="reading">
      <h1>{article.title}</h1><p className="muted">Par {article.author?.name}</p>
      {article.image && <img src={mediaUrl(article.image)} alt="Illustration de l’article" />}
      <p className="content">{article.content}</p>
    </article>}</Result>
  </>
}

function Login({ onLogin }) {
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault()
    const body = Object.fromEntries(new FormData(event.currentTarget))
    setError('')
    setBusy(true)
    try {
      onLogin(await api('/auth/login', { method: 'POST', body }))
      navigate('/redaction')
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }
  return <section className="panel narrow"><h1>Connexion</h1>
    <Notice error={error} />
    <form onSubmit={submit}>
      <label>Courriel<input name="email" type="email" autoComplete="username" required /></label>
      <label>Mot de passe<input name="password" type="password" autoComplete="current-password" required /></label>
      <button disabled={busy}>{busy ? 'Connexion…' : 'Se connecter'}</button>
    </form>
  </section>
}

function ArticleForm({ article, token, onSaved, onCancel }) {
  const media = useData('/media', token)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uploaded, setUploaded] = useState(null)
  const [image, setImage] = useState(article?.image?._id ?? '')
  const options = new Map((media.data ?? []).map(item => [item._id, item]))
  if (article?.image) options.set(article.image._id, article.image)
  if (uploaded) options.set(uploaded._id, uploaded)
  async function save(event) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const { title, content } = Object.fromEntries(fields)
    const file = fields.get('file')
    const articleId = article?._id
    setError('')
    setBusy(true)
    try {
      let chosen = image
      if (file.size) {
        const result = await upload(file, token)
        setUploaded(result)
        setImage(result._id)
        form.elements.file.value = ''
        chosen = result._id
      }
      await api('/articles' + (articleId ? '/' + articleId : ''), {
        token, method: articleId ? 'PUT' : 'POST', body: { title, content, image: chosen || null }
      })
      onSaved('Article enregistré.')
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }
  return <section className="panel">
    <h2>{article ? 'Modifier l’article' : 'Nouvel article'}</h2>
    <Notice error={error || media.error} />
    {article?.status === 'publié' && <p>Toute modification remet cet article en brouillon.</p>}
    <form onSubmit={save}>
      <label>Titre<input name="title" defaultValue={article?.title} required maxLength="150" /></label>
      <label>Texte<textarea name="content" defaultValue={article?.content} required maxLength="20000" rows="8" /></label>
      <label>Image existante<select value={image} onChange={event => setImage(event.target.value)}>
        <option value="">{media.data === undefined && !media.error ? 'Chargement des médias…' : 'Sans image'}</option>
        {[...options.values()].map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
      </select></label>
      <label>Ou téléverser une image (JPEG, PNG, WebP · 5 Mio maximum)<input type="file" name="file" accept={accept} /></label>
      <div className="actions">
        <button disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={onCancel}>Annuler</button>
      </div>
    </form>
  </section>
}

function Dashboard({ token, user }) {
  const [revision, setRevision] = useState(0)
  const [editing, setEditing] = useState(null)
  const [feedback, setFeedback] = useState({})
  const [busy, setBusy] = useState(false)
  const state = useData('/articles', token, revision)
  const canEdit = user.role === 'auteur' || admin(user)
  const canPublish = user.role === 'éditeur' || admin(user)
  function saved(success) {
    setEditing(null)
    setFeedback({ success })
    setRevision(value => value + 1)
  }
  async function act(article, action, message) {
    if (action === 'delete' && !window.confirm('Supprimer cet article ?')) return
    setBusy(true)
    setFeedback({})
    try {
      await api('/articles/' + article._id + (action === 'delete' ? '' : '/' + action), {
        token, method: action === 'delete' ? 'DELETE' : 'POST'
      })
      saved(message)
    } catch (error) {
      setFeedback({ error: error.message })
    } finally {
      setBusy(false)
    }
  }
  return <>
    <header className="section-head">
      <div><h1>{user.role === 'éditeur' ? 'Articles à valider' : admin(user) ? 'Gestion des articles' : 'Mes articles'}</h1><p className="muted">{user.name} · {user.role}</p></div>
      {canEdit && !editing && <button disabled={busy} onClick={() => { setFeedback({}); setEditing('new') }}>Nouvel article</button>}
    </header>
    <Notice {...feedback} />
    {busy && <p role="status">Mise à jour…</p>}
    {editing && <ArticleForm key={editing._id ?? 'new'} article={editing === 'new' ? null : editing}
      token={token} onSaved={saved} onCancel={() => setEditing(null)} />}
    <Result state={state}>{articles => articles.length ? <div className="stack">
      {articles.map(article => <article className="panel" key={article._id}>
        <p className="muted">{article.author?.name} · <span className="status">{article.status}</span></p>
        <h2>{article.title}</h2>
        {article.image && <img className="thumbnail" src={mediaUrl(article.image)} alt="Illustration de l’article" />}
        {canPublish && article.status === 'soumis' && <details><summary>Lire l’article</summary><p className="content">{article.content}</p></details>}
        <div className="actions">
          {canEdit && <button className="secondary" disabled={busy || !!editing} onClick={() => { setFeedback({}); setEditing(article) }}>Modifier</button>}
          {canEdit && article.status === 'brouillon' && <button disabled={busy || !!editing} onClick={() => act(article, 'submit', 'Article soumis à validation.')}>Soumettre</button>}
          {canPublish && article.status === 'soumis' && <button disabled={busy || !!editing} onClick={() => act(article, 'publish', 'Article publié.')}>Valider et publier</button>}
          {article.status === 'publié' && <Link to={'/articles/' + article._id}>Voir en ligne</Link>}
          {admin(user) && <button className="secondary danger" disabled={busy || !!editing} onClick={() => act(article, 'delete', 'Article supprimé.')}>Supprimer</button>}
        </div>
      </article>)}
    </div> : <p>Aucun article à afficher.</p>}</Result>
  </>
}

function MediaPage({ token, user }) {
  const [revision, setRevision] = useState(0)
  const [feedback, setFeedback] = useState({})
  const [busy, setBusy] = useState(false)
  const state = useData('/media', token, revision)
  async function run(action, success) {
    setFeedback({})
    setBusy(true)
    try {
      await action()
      setRevision(value => value + 1)
      setFeedback({ success })
    } catch (error) {
      setFeedback({ error: error.message })
    } finally {
      setBusy(false)
    }
  }
  return <>
    <h1>{admin(user) ? 'Tous les médias' : 'Mes médias'}</h1>
    <Notice {...feedback} />
    <form className="panel" onSubmit={event => {
      event.preventDefault()
      const form = event.currentTarget
      const file = new FormData(form).get('image')
      run(async () => { await upload(file, token); form.reset() }, 'Image téléversée.')
    }}>
      <label>Image (JPEG, PNG, WebP · 5 Mio maximum)<input type="file" name="image" accept={accept} required /></label>
      <button disabled={busy}>Téléverser</button>
    </form>
    {busy && <p role="status">Mise à jour…</p>}
    <Result state={state}>{items => items.length ? <div className="grid">
      {items.map(item => <article className="card" key={item._id}>
        <img className="cover" src={mediaUrl(item)} alt={item.name} />
        <div className="card-body">
          <h2>{item.name}</h2><p className="muted">{Math.ceil(item.size / 1024)} Kio{admin(user) && ' · ' + item.owner?.name}</p>
          <button className="secondary danger" disabled={busy} onClick={() => {
            if (window.confirm('Supprimer cette image ?')) run(
              () => api('/media/' + item._id, { token, method: 'DELETE' }), 'Image supprimée.'
            )
          }}>Supprimer</button>
        </div>
      </article>)}
    </div> : <p>Aucun média à afficher.</p>}</Result>
  </>
}

function UsersPage({ token, user }) {
  const [revision, setRevision] = useState(0)
  const state = useData('/users', token, revision)
  const [feedback, setFeedback] = useState({})
  const [busy, setBusy] = useState(false)
  async function save(event, member) {
    event.preventDefault()
    const form = event.currentTarget
    const role = new FormData(form).get('role')
    setFeedback({})
    setBusy(true)
    try {
      await api('/users/' + member._id + '/role', { token, method: 'PATCH', body: { role } })
      setFeedback({ success: 'Rôle enregistré.' })
      setRevision(value => value + 1)
    } catch (error) {
      setFeedback({ error: error.message })
    } finally {
      setBusy(false)
    }
  }
  return <>
    <h1>Gestion des rôles</h1>
    <Notice {...feedback} />
    {busy && <p role="status">Mise à jour…</p>}
    <Result state={state}>{members => <div className="stack">{members.map(member => <form className="panel" key={member._id + member.role} onSubmit={event => save(event, member)}>
      <h2>{member.name}</h2><p className="muted">{member.email}</p>
      {member._id === user._id ? <p>{member.role} · Votre compte</p> : <>
        <label>Rôle<select name="role" defaultValue={member.role}>{roles.map(role => <option key={role}>{role}</option>)}</select></label>
        <button disabled={busy}>Enregistrer le rôle</button>
      </>}
    </form>)}</div>}</Result>
  </>
}

function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem('blog-session'))
  const [user, setUser] = useState(null)
  const [sessionError, setSessionError] = useState('')
  function logout() {
    sessionStorage.removeItem('blog-session')
    setToken(null)
    setUser(null)
  }
  useEffect(() => {
    function expired() {
      logout()
      setSessionError('Votre session a expiré. Reconnectez-vous.')
    }
    window.addEventListener('session-expiree', expired)
    return () => window.removeEventListener('session-expiree', expired)
  }, [])
  useEffect(() => {
    if (!token) return
    let active = true
    api('/auth/me', { token }).then(
      account => { if (active) setUser(account) },
      error => { if (active) setSessionError(error.message) }
    )
    return () => { active = false }
  }, [token])
  function login(session) {
    sessionStorage.setItem('blog-session', session.token)
    setToken(session.token)
    setUser(session.user)
    setSessionError('')
  }
  function protectedPage(Page, adminOnly = false) {
    if (!token) return <Navigate to="/connexion" replace />
    if (!user) return sessionError ? <button onClick={() => { logout(); setSessionError('') }}>Revenir à la connexion</button> : <p role="status">Vérification de la session…</p>
    if (adminOnly && !admin(user)) return <Notice error="Accès réservé aux administrateurs." />
    return <Page token={token} user={user} />
  }
  return <>
    <header className="top"><nav aria-label="Navigation principale">
      <Link className="brand" to="/">Le Journal</Link>
      <div className="nav-links">
        {user ? <>
          <NavLink to="/redaction">Rédaction</NavLink><NavLink to="/medias">Médias</NavLink>
          {admin(user) && <NavLink to="/utilisateurs">Rôles</NavLink>}
          <button className="secondary" onClick={() => { logout(); setSessionError('') }}>Déconnexion</button>
        </> : <NavLink to="/connexion">Connexion</NavLink>}
      </div>
    </nav></header>
    <main>
      <Notice error={sessionError} />
      <Routes>
        <Route path="/" element={<PublicList />} />
        <Route path="/articles/:id" element={<PublicArticle />} />
        <Route path="/connexion" element={user ? <Navigate to="/redaction" replace /> : <Login onLogin={login} />} />
        <Route path="/redaction" element={protectedPage(Dashboard)} />
        <Route path="/medias" element={protectedPage(MediaPage)} />
        <Route path="/utilisateurs" element={protectedPage(UsersPage, true)} />
        <Route path="*" element={<><h1>Page introuvable</h1><Link to="/">Retour à l’accueil</Link></>} />
      </Routes>
    </main>
  </>
}

createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>)
