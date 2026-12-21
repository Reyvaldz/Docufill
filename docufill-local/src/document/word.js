import { elements } from './package.js'

const key = '[A-Za-z][A-Za-z0-9_]{0,63}'
const variable = new RegExp('^{{\\s*(' + key + ')(?:\\.(' + key + '))?\\s*}}$')
const legacyLoop = new RegExp('^{%[pr]?\\s+for\\s+(' + key + ')\\s+in\\s+(' + key + ')\\s*%}$')
const nativeTag = new RegExp('^{([#/]?)(' + key + ')}$')
const reserved = new Set(['constructor', 'prototype', '__proto__', 'toString', 'valueOf', 'hasOwnProperty', 'loop'])

export function analyzeWord(parts) {
  const fields = new Map()
  const groups = new Map()
  const warnings = new Set()
  for (const [part, xml] of parts) {
    if (!/^word\/(document|header\d+|footer\d+)\.xml$/.test(part)) continue
    let active
    const paragraphs = elements(xml, 'p')
    paragraphs.forEach((paragraph, index) => {
      const text = elements(paragraph, 't').filter((item) => {
        let parent = item.parentNode
        while (parent && parent.localName !== 'p') parent = parent.parentNode
        return parent === paragraph
      }).map((item) => item.textContent).join('')
      const tokens = text.match(/{{[\s\S]*?}}|{%[\s\S]*?%}|{#[\s\S]*?#}|{[^{}]+}/g) ?? []
      const location = part + ', paragraf ' + (index + 1)
      if (/{{|{%|{#/.test(text.replace(/{{[\s\S]*?}}|{%[\s\S]*?%}|{#[\s\S]*?#}|{[^{}]+}/g, ''))) {
        warnings.add('Tag tidak lengkap di ' + location + '.')
      }
      for (const token of tokens) {
        const legacy = token.match(legacyLoop)
        const native = token.match(nativeTag)
        if (legacy || native?.[1] === '#') {
          const group = legacy?.[2] ?? native[2]
          if (active || reserved.has(group) || reserved.has(legacy?.[1])) {
            warnings.add('Perulangan bersarang atau nama grup tidak didukung di ' + location + '.')
            continue
          }
          active = { key: group, alias: legacy?.[1], style: legacy ? 'legacy' : 'native' }
          groups.set(group, { name: group, location })
          continue
        }
        if (/^{%[pr]?\s+endfor\s*%}$/.test(token) || native?.[1] === '/' || token === '{/}') {
          if (!active || (native?.[1] === '/' && native[2] !== active.key)) {
            warnings.add('Penutup perulangan tidak cocok di ' + location + '.')
          } else {
            active = undefined
          }
          continue
        }
        const match = token.match(variable)
        if (match?.[1] === 'loop' && match[2] === 'index' && active) continue
        const name = match?.[2] ?? match?.[1] ?? native?.[2]
        if (!name || reserved.has(name) || (match?.[2] && match[1] !== active?.alias)) {
          warnings.add('Tag tidak didukung di ' + location + ': ' + token.slice(0, 70))
          continue
        }
        const group = active && (match?.[2] || !match) ? active.key : undefined
        const id = group ? group + '.' + name : name
        const kind = /^(photo_|image$)/.test(name) ? 'image' : 'text'
        if (kind === 'image') warnings.add('Slot gambar "' + id + '" terdeteksi. Dukungan penyisipan foto belum tersedia.')
        if (!fields.has(id)) fields.set(id, {
          id, label: name.replaceAll('_', ' '), kind,
          target: { placeholder: name, group }, location,
        })
      }
    })
    if (active) warnings.add('Perulangan "' + active.key + '" belum ditutup di ' + part + '.')
  }
  if (!fields.size) warnings.add('Placeholder yang dapat dikenali belum ditemukan.')
  return { candidates: [...fields.values()], groups: [...groups.values()], warnings: [...warnings] }
}
