const key = text => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim().replace(/[?.!]+$/u, '')

export const questionKinds = Object.freeze({
  single_choice: 'Единственный выбор',
  multiple_choice: 'Множественный выбор',
  numeric: 'Численный ответ',
  extended: 'Развёрнутый ответ'
})

function formatAnswer(kind, answer) {
  const text = answer.trim().replace(/\s+/g, ' ')
  switch (kind) {
    case 'single_choice':
    case 'multiple_choice':
    case 'choice': { // Responses from an older local server.
      const labels = text.split(/[,;\s]+/).map(s => s.replace(/^[\[(]|[\]).]$/g, ''))
      if (!labels.every(s => /^(\p{L}|\d{1,3})$/u.test(s))) return ''
      if (kind === 'single_choice' && labels.length !== 1) return ''
      return [...new Set(labels)].join(', ')
    }
    case 'numeric': {
      // Keep the requested decimal separator, trailing zeroes and exact precision.
      const value = text.replace(/−/g, '-').replace(/\s*\/\s*/g, '/')
      return /^[+-]?(?:(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?|\d+\/[1-9]\d*)$/.test(value) ? value : ''
    }
    case 'open':
    case 'extended':
      return text
    default:
      return ''
  }
}

export class Answers {
  numbered = new Map()
  unnamed = new Map()

  add(items) {
    for (const { number, question, kind, answer } of items) {
      if (typeof question !== 'string' || typeof answer !== 'string') continue
      const id = key(question)
      const text = formatAnswer(kind, answer)
      if (!id || !text) continue
      if (Number.isSafeInteger(number) && number > 0) {
        if (this.numbered.has(number)) continue
        // A cropped page can reveal a previously missing question number.
        const prior = this.unnamed.get(id)
        this.unnamed.delete(id)
        this.numbered.set(number, prior ?? { id, text })
      } else if (!this.unnamed.has(id) && !Array.from(this.numbered.values()).some(a => a.id === id)) {
        this.unnamed.set(id, { id, text })
      }
    }
  }

  known() { return [...this.numbered.keys(), ...this.unnamed.keys()] }

  rows() {
    const rows = new Map(this.numbered)
    let n = 1
    for (const item of this.unnamed.values()) {
      while (rows.has(n)) n++
      rows.set(n++, item)
    }
    return [...rows].sort(([a], [b]) => a - b).map(([number, item]) => [number, item.text])
  }
}

// Compare a downsampled luminance image, ignoring small capture noise.
export function similar(a, b) {
  if (a.length !== b.length) return false
  let changes = 0
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > 18 && ++changes > 12) return false
  }
  return true
}

export class FrameQueue {
  pending = []
  recent = []
  active = null

  enqueue(signature, encode, manual = false) {
    if (this.active && similar(this.active.signature, signature)) return manual ? 'active' : 'duplicate'
    const index = this.pending.findIndex(p => similar(p.signature, signature))
    if (!manual && (index >= 0 || this.recent.some(s => similar(s, signature)))) return 'duplicate'
    // A manual capture can recheck an old frame, but never starts a parallel request.
    if (index >= 0) {
      this.pending.splice(index, 1)
      this.pending.unshift({ signature, jpeg: encode(), manual })
      return 'prioritized'
    }
    if (this.pending.length >= 20) return 'full'
    const frame = { signature, jpeg: encode(), manual }
    if (manual) this.pending.unshift(frame)
    else this.pending.push(frame)
    return 'queued'
  }

  take() {
    if (this.active || !this.pending.length) return null
    this.active = this.pending.shift()
    return this.active
  }

  finish(ok) {
    if (ok) {
      this.recent.unshift(this.active.signature)
      this.recent.length = Math.min(60, this.recent.length)
    } else {
      this.pending.unshift(this.active)
    }
    this.active = null
  }
}
