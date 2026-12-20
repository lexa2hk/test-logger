import { Answers, FrameQueue } from './session.js'

export const reloading = performance.getEntriesByType('navigation')[0]?.type === 'reload'
const key = 'testLogger.session.v1'

async function request(id, action, data = {}) {
  const response = await fetch('/recovery', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id, action, ...data}), keepalive:action === 'clear'
  })
  if (!response.ok) throw new Error('Временные данные сессии недоступны')
  return response.json()
}

function encode(bytes) {
  if (bytes.toBase64) return bytes.toBase64()
  let text = ''
  for (let i=0; i<bytes.length; i+=8192) text += String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(text)
}

function store(state) {
  try {
    sessionStorage.setItem(key,JSON.stringify(state))
    return true
  } catch {
    // Don't resurrect a stale checkpoint or prevent Stop on storage exhaustion.
    sessionStorage.removeItem(key)
    return false
  }
}

// Only small fields and references go into sessionStorage, never camera images.
// Write synchronously at transitions, since pagehide can be skipped on reload.
export function checkpoint(s, frame, log) {
  const {id, demo, device, detail, debug, interval, sent, failed, skipped, result, error,
    started, nextAt, history, answers, queue} = s
  const recent = queue.recent.map(sig=>sig.id)
  const pending = queue.pending.map(f=>f.id)
  const active = queue.active?.id
  const version = ++s.version
  const state = {id, version, demo, device, detail, debug, interval, sent, failed, skipped,
    result, error, started, nextAt, history, retryAt:s.retry ? s.retryAt : null,
    numbered:[...answers.numbered], unnamed:[...answers.unnamed], recent, pending, active}
  s.storageFull = !store(state)
  if (demo || (!frame && !log)) return
  const upload = frame && {id:frame.id, signature:encode(frame.signature), jpeg:frame.jpeg, manual:frame.manual}
  const live = active ? [active,...pending] : pending
  const save = request(id,'save',{version,frame:upload,live,recent,debug,log:debug ? log : undefined})
    .then(()=>true,()=>false)
  if (frame) frame.saved = save
  return save
}

export function keepSession(s) {
  if (!s.demo) s.heartbeat = setInterval(()=>request(s.id,'touch').catch(()=>{}),30000)
}

export function endSession(s, reason) {
  clearInterval(s.heartbeat)
  if (!s.demo) request(s.id,'clear').catch(()=>{})
  store({finished:true,reason,rows:s.answers.rows(),device:s.device})
}

export function forgetSession() {
  sessionStorage.removeItem(key)
}

export async function restore() {
  if (!reloading) return forgetSession()
  const raw = sessionStorage.getItem(key)
  if (!raw) return
  const state = JSON.parse(raw)
  if (state.finished) return state
  const answers = new Answers()
  answers.numbered = new Map(state.numbered)
  answers.unnamed = new Map(state.unnamed)
  const queue = new FrameQueue()
  const s = {...state, answers, queue, controller:new AbortController(), logs:[]}
  if (s.demo) return s
  const cache = await request(s.id,'read').catch(()=>({frames:[],logs:[]}))
  const frames = new Map()
  for (const f of cache.frames) {
    if (f.signature) {
      f.signature = Uint8Array.fromBase64 ? Uint8Array.fromBase64(f.signature) :
        Uint8Array.from(atob(f.signature),c=>c.charCodeAt(0))
      f.signature.id = f.id
    }
    frames.set(f.id,f)
  }
  queue.recent = state.recent.map(id=>frames.get(id)?.signature).filter(Boolean)
  queue.pending = state.pending.map(id=>frames.get(id)).filter(f=>f?.jpeg)
  queue.active = frames.get(state.active) || null
  s.lost = Boolean(state.active && !queue.active) || queue.pending.length < state.pending.length
  s.logs = cache.logs.map(log=>({...log,frame:frames.get(log.frame)})).filter(log=>log.frame)
  return s
}
