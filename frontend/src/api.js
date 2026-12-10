import { useEffect, useState } from 'react'

export async function api(path, { token, body, method = 'GET' } = {}) {
  const headers = {}
  if (token) headers.Authorization = 'Bearer ' + token
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(body)
  }
  const response = await fetch('/api' + path, { method, headers, body })
  if (token && response.status === 401) window.dispatchEvent(new Event('session-expiree'))
  const data = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error ?? 'Le serveur ne répond pas correctement.')
  return data
}

export function useData(path, token, revision = 0) {
  const [state, setState] = useState({})
  useEffect(() => {
    let active = true
    setState({})
    api(path, { token }).then(
      data => { if (active) setState({ data }) },
      error => { if (active) setState({ error: error.message }) }
    )
    return () => { active = false }
  }, [path, token, revision])
  return state
}

export const mediaUrl = image => '/uploads/' + encodeURIComponent(image.filename)

export function upload(file, token) {
  const body = new FormData()
  body.append('image', file)
  return api('/media', { method: 'POST', body, token })
}
