// Only the loopback server can access these buffers. A tab keeps its random
// session ID across reloads. No recovery files are written to disk.
const sessions = new Map()
const valid = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)

function remove(id) {
  const entry = sessions.get(id)
  if (!entry) return
  clearTimeout(entry.timer)
  entry.job?.controller.abort()
  sessions.delete(id)
}

export function lookup(id) {
  if (!valid(id)) return
  const entry = sessions.get(id)
  if (entry) {
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => remove(id), 120000).unref()
  }
  return entry
}

export function recovery({id, action, frame, log, live, recent, debug, version}, send) {
  if (!valid(id)) return send(400,{})
  if (action === 'clear') {
    remove(id)
    return send(200,{})
  }
  if (action === 'save' && !sessions.has(id))
    sessions.set(id, {frames:new Map(), logs:new Map(), version:0})
  const entry = lookup(id)
  if (!entry) return send(404,{})
  if (action === 'touch') return send(200,{})
  if (action === 'read') return send(200,{
    frames:[...entry.frames.values()], logs:[...entry.logs.values()].sort((a,b)=>a.number-b.number)
  })
  if (action !== 'save' || !Array.isArray(live) || !Array.isArray(recent) ||
      !Number.isSafeInteger(version) || (frame && !valid(frame.id))) return send(400,{})
  if (frame) entry.frames.set(frame.id,frame)
  if (log) entry.logs.set(log.number,log)
  // Large uploads can arrive out of order. Always prune against the latest queue.
  if (version > entry.version) {
    Object.assign(entry,{version,live:new Set(live),recent:new Set(recent),debug})
  }
  for (const [key, item] of entry.frames) {
    if (entry.live.has(key)) continue
    if (!entry.debug) delete item.jpeg
    if (!entry.recent.has(key)) {
      if (entry.debug) delete item.signature
      else entry.frames.delete(key)
    }
  }
  send(200,{})
}
