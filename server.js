import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { analyze, status } from './codex.js'

const files = new Map([
  ['/', 'text/html'], ['/style.css', 'text/css'], ['/app.js', 'text/javascript'],
  ['/session.js', 'text/javascript'], ['/debug.js', 'text/javascript'], ['/mark.svg', 'image/svg+xml']
])
let busy = false
const server = createServer(async (req, res) => {
  const host = '127.0.0.1:' + server.address().port
  const send = (code, body, type = 'application/json') => {
    res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
      'Permissions-Policy': 'microphone=(), camera=(self)', 'X-Content-Type-Options': 'nosniff' })
    res.end(type === 'application/json' ? JSON.stringify(body) : body)
  }
  if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
    return send(403, {})
  try {
    if (req.method === 'GET' && files.has(req.url)) {
      const file = req.url === '/' ? '/index.html' : req.url
      return send(200, await readFile(new URL('./public' + file, import.meta.url)), files.get(req.url))
    }
    if (req.method === 'GET' && req.url === '/status') return send(200, { status: await status() })
    if (req.url !== '/frame' || req.method !== 'POST') return send(404, {})
    if (!req.headers.origin || req.headers['content-type'] !== 'application/json') return send(403, {})
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 8 * 1024 * 1024) return send(413, { error: 'Слишком большой кадр' })
      chunks.push(chunk)
    }
    const { jpeg, known, detail, debug } = JSON.parse(Buffer.concat(chunks).toString())
    if (typeof jpeg !== 'string' || !jpeg.startsWith('/9j/') || !Array.isArray(known) ||
        JSON.stringify(known).length > 100000 || typeof detail !== 'boolean') return send(400, {})
    if (busy) return send(429, { error: 'Codex занят другим запросом' })
    busy = true
    const trace = debug === true ? {} : undefined
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    const progress = () => {
      if (controller.signal.aborted || req.headers.accept !== 'application/x-ndjson') return
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
      })
      res.write(JSON.stringify({ stage:'started', trace }) + '\n')
    }
    const complete = (code, data) => {
      if (res.headersSent) return res.end(JSON.stringify({...data, output:trace?.output}) + '\n')
      return send(code, {...data, trace})
    }
    try {
      const items = await analyze(Buffer.from(jpeg, 'base64'), known, detail, controller.signal, progress, trace)
      return complete(200, { items })
    } catch (e) {
      if (controller.signal.aborted) return
      const error = e.code === 'ENOENT' ? 'Codex CLI не найден'
        : e.killed ? 'Codex не ответил за 90 секунд'
        : /usage limit|rate limit|quota/i.test(e.stderr) ? 'Исчерпан лимит Codex'
        : /unauthorized|authentication|not logged in|401 Unauthorized/i.test(e.stderr) ? 'Требуется повторный вход через codex login'
        : e instanceof SyntaxError ? 'Codex вернул ответ в неожиданном формате'
        : 'Ошибка Codex. Проверьте подключение и вход через codex login'
      return complete(502, { error })
    } finally { busy = false }
  } catch { send(400, { error: 'Не удалось прочитать данные' }) }
})
const openBrowser = process.argv.includes('--open')
server.once('error', error => {
  if (openBrowser && error.code === 'EADDRINUSE') server.listen(0, '127.0.0.1')
  else throw error
})
server.on('listening', () => {
  const url = 'http://127.0.0.1:' + server.address().port
  console.log('Test Logger  ' + url)
  if (openBrowser) {
    const [cmd, ...args] = process.platform === 'win32'
      ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', url]
    execFile(cmd, args, err => { if (err) console.log('Откройте в браузере ' + url) })
  }
})
server.listen(Number(process.env.PORT ?? 4317), '127.0.0.1')
