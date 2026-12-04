import axios from 'axios'

function workspaceKey() {
  const stored = localStorage.getItem('docufill.itWorkspace')
  if (/^[a-f0-9]{64}$/.test(stored || '')) return stored
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  localStorage.setItem('docufill.itWorkspace', key)
  return key
}

export function saveDownload(response, filename) {
  const url = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function requestWord(apiUrl, path, options) {
  return axios.request({
    ...options, url: apiUrl + '/it-reporting' + path,
    headers: { 'X-IT-Workspace': workspaceKey() },
  })
}
