import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { randomBytes, randomInt } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'

const token = () => randomBytes(24).toString('hex')
const addresses = () => Object.values(networkInterfaces()).flat()
  .filter(n => n.family === 'IPv4' && !n.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address))
  .map(n => n.address)
const files = new Map([
  ['/', ['phone.html', 'text/html']], ['/phone.js', ['phone.js', 'text/javascript']],
  ['/phone.css', ['phone.css', 'text/css']], ['/mark.svg', ['mark.svg', 'image/svg+xml']]
])
const allowed = { setup:['start'], running:['recognize','stop'], finished:['back'] }
const lease = 15000

async function body(req, limit) {
  const buffers = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('Request too large')
    buffers.push(chunk)
  }
  return JSON.parse(Buffer.concat(buffers).toString())
}

// A desktop tab owns the listener. Only its status snapshot crosses to the phone.
let active
function stop(link) {
  if (link !== active) return
  active = undefined
  clearInterval(link.timer)
  link.server.close()
  link.server.closeAllConnections()
}

function unpair(link) {
  link.phone = link.command = null
  link.nonce = token()
}

async function start(address, owner) {
  const link = {owner, last:Date.now(), nonce:token()}
  active = link
  const server = link.server = createServer((req,res) => phone(link,req,res))
  try {
    for (const port of new Set([Number(process.env.PHONE_PORT ?? 80),4318,0])) {
      try {
        server.listen(port,address)
        await once(server,'listening')
        break
      } catch (e) {
        if (port === 0 || !['EACCES','EADDRINUSE'].includes(e.code)) throw e
      }
    }
    const port = server.address().port
    link.host = address + (port === 80 ? '' : ':' + port)
    link.timer = setInterval(() => {
      if (Date.now() - link.last > lease) stop(link)
      if (link.phone && Date.now() > link.phone.until) unpair(link)
    },1000)
    return link
  } catch (error) {
    stop(link)
    throw error
  }
}

// Called only from the loopback server after its host and origin checks.
export async function desktop(req, send) {
  if (req.url === '/remote/addresses') return send(200,{addresses:addresses()})
  const { owner, address, state, decision, id, ack } = await body(req,1024*1024)
  if (typeof owner !== 'string' || owner.length < 24) return send(400,{})
  if (req.url === '/remote/start') {
    if (active && Date.now() - active.last > lease) stop(active)
    if (active) return send(409,{error:'Пульт уже включён в другой вкладке. Закройте её и повторите через 15 секунд.'})
    if (!addresses().includes(address)) return send(400,{error:'Проверьте подключение к локальной сети.'})
    try {
      const link = await start(address,owner)
      return send(200,{url:'http://' + link.host})
    } catch {
      return send(503,{error:'Не удалось запустить пульт на выбранном адресе.'})
    }
  }
  const link = active
  if (!link || owner !== link.owner) return send(403,{error:'Доступ отключён. Включите пульт заново.'})
  if (req.url === '/remote/stop') {
    stop(link)
    return send(200,{})
  }
  if (req.url !== '/remote/sync' || !Object.hasOwn(allowed,state?.mode)) return send(400,{})
  link.last = Date.now()
  if (state.revision !== link.state?.revision) link.nonce = token()
  link.state = state
  const p = link.phone
  if (p && id === p.id && decision) {
    if (decision === 'allow' && !p.approved && Date.now() < p.until) {
      p.approved = true
      p.until = Date.now() + 1800000
    } else if (decision === 'deny') unpair(link)
  }
  const client = link.phone
  const cmd = link.command
  if (cmd && (ack === cmd.id || Date.now() > cmd.until || cmd.revision !== state.revision)) link.command = null
  // Deliver at most once. A lost connection must never replay a capture or restart.
  const action = link.command && !link.command.delivered ? link.command : null
  if (action) action.delivered = true
  return send(200, {
    client: client && {id:client.id, code:client.code, ip:client.ip, approved:client.approved},
    action
  })
}

async function phone(link,req,res) {
  const send = (code,data,type='application/json') => {
    res.writeHead(code, {
      'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
      'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
      'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer'
    })
    res.end(type === 'application/json' ? JSON.stringify(data) : data)
  }
  try {
    if (req.headers.host !== link.host || (req.headers.origin && req.headers.origin !== 'http://'+link.host))
      return send(403,{})
    const asset = files.get(req.url)
    if (req.method === 'GET' && asset)
      return send(200,await readFile(new URL('./public/'+asset[0],import.meta.url)),asset[1])
    if (req.method !== 'POST' || !req.headers.origin || req.headers['content-type'] !== 'application/json')
      return send(403,{})
    const input = await body(req,2048)
    if (active !== link || !link.state || Date.now() - link.last > 4800)
      return send(503,{error:'Откройте Test Logger на компьютере и проверьте доступ.'})
    if (link.phone && Date.now() > link.phone.until) unpair(link)
    const p = link.phone
    if (req.url === '/join') {
      if (p) return send(409,{error:'Пульт занят. Отключите предыдущее устройство на компьютере.'})
      link.phone = { key:token(), id:token(), ip:req.socket.remoteAddress, approved:false,
        code:String(randomInt(100000,1000000)), until:Date.now()+90000 }
      return send(200,{key:link.phone.key,code:link.phone.code})
    }
    if (!p || req.headers.authorization !== 'Bearer '+p.key)
      return send(401,{error:'Доступ завершён. Подключитесь заново.'})
    if (req.url === '/leave') {
      unpair(link)
      return send(200,{})
    }
    if (!p.approved) return req.url === '/state' ? send(200,{code:p.code}) : send(403,{})
    p.until = Date.now()+1800000
    if (req.url === '/state') return send(200,{state:link.state,nonce:link.nonce,busy:Boolean(link.command)})
    if (req.url !== '/command') return send(404,{})
    if (!allowed[link.state.mode].includes(input.name) || input.nonce !== link.nonce || link.command)
      return send(409,{error:'Состояние изменилось. Проверьте кнопки пульта.'})
    if (input.name === 'start' && !link.state.ready) return send(409,{error:link.state.status})
    link.nonce = token()
    link.command = { id:token(), name:input.name, revision:link.state.revision, until:Date.now()+4000 }
    return send(202,{})
  } catch { send(400,{error:'Не удалось прочитать запрос.'}) }
}
