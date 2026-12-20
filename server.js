import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { analyze, status } from './codex.js'
import { recovery, lookup } from './recovery.js'
import { desktop } from './remote.js'

const files = new Map([
  ['/', 'text/html'], ['/style.css', 'text/css'], ['/app.js', 'text/javascript'],
  ['/session.js', 'text/javascript'], ['/debug.js', 'text/javascript'], ['/mark.svg', 'image/svg+xml'],
  ['/controller.js', 'text/javascript'], ['/recovery.js', 'text/javascript']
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
    if (req.method === 'POST' && req.url.startsWith('/remote/')) {
      if (!req.headers.origin || req.headers['content-type'] !== 'application/json') return send(403,{})
      return await desktop(req,send)
    }
    if (!['/frame','/resume','/recovery'].includes(req.url) || req.method !== 'POST') return send(404, {})
    if (!req.headers.origin || req.headers['content-type'] !== 'application/json') return send(403, {})
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 8 * 1024 * 1024) return send(413, { error: 'Слишком большой кадр' })
      chunks.push(chunk)
    }
    const input = JSON.parse(Buffer.concat(chunks).toString())
    if (req.url === '/recovery') return recovery(input,send)
    const { known, detail, debug, id, number, frameId } = input
    const entry = lookup(id)
    if (id && (!entry || !Number.isSafeInteger(number))) return send(409,{error:'Сессия истекла'})
    // A reload subscribes to the same job, even if it completed while offline.
    if (entry?.job && entry.job.number === number) return subscribe(entry.job)
    if (req.url === '/resume') return send(404,{})
    if (entry?.job && number < entry.job.number) return send(409,{error:'Устаревший запрос'})
    const jpeg = entry ? entry.frames.get(frameId)?.jpeg : input.jpeg
    if (entry && !jpeg) return send(409,{error:'Кадр больше не доступен'})
    if (typeof jpeg !== 'string' || !jpeg.startsWith('/9j/') || !Array.isArray(known) ||
        JSON.stringify(known).length > 100000 || typeof detail !== 'boolean') return send(400, {})
    if (busy) return send(429, { error: 'Codex занят другим запросом' })
    busy = true
    const trace = debug === true ? {} : undefined
    const controller = new AbortController()
    const job = {number, controller, trace, listeners:new Set()}
    if (entry) entry.job = job
    else res.on('close', () => controller.abort())
    function subscribe(task) {
      const notify = () => {
        if (res.destroyed || res.writableEnded) return
        if (task.started && !res.headersSent && req.headers.accept === 'application/x-ndjson') {
          res.writeHead(200, {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
          })
          res.write(JSON.stringify({ stage:'started', trace:task.trace }) + '\n')
        }
        if (!task.result) return
        const {code,data} = task.result
        if (res.headersSent) res.end(JSON.stringify({...data, output:task.trace?.output}) + '\n')
        else send(code, {...data, trace:task.trace})
      }
      task.listeners.add(notify)
      res.once('close', () => task.listeners.delete(notify))
      notify()
    }
    subscribe(job)
    const progress = () => {
      job.started = true
      for (const notify of job.listeners) notify()
    }
    const complete = (code, data) => {
      job.result = {code,data}
      for (const notify of job.listeners) notify()
    }
    try {
      const items = await analyze(Buffer.from(jpeg, 'base64'), known, detail, controller.signal, progress, trace)
      return complete(200, { items })
    } catch (e) {
      if (controller.signal.aborted) return complete(409,{error:'Запрос отменён'})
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
