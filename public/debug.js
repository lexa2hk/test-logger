import { questionKinds } from './session.js'

const entries = document.getElementById('debugEntries')
const count = document.getElementById('debugCount')

export function clearDebug() {
  entries.replaceChildren()
  count.textContent = '0'
}

export function startExchange(number, frame, known, detail, time = Date.now()) {
  const row = document.getElementById('debugEntry').content.firstElementChild.cloneNode(true)
  const find = selector => row.querySelector(selector)
  find('b').textContent = '№ ' + number
  find('span').textContent = frame.manual ? 'Вручную' : 'Авто'
  find('time').textContent = new Date(time).toLocaleTimeString('ru-RU')
  const status = find('.exchange-status')
  const response = find('.response')
  const request = find('.request pre')
  const schema = find('.schema')
  const attachment = find('.attachment')
  const img = find('img')
  // Only decode images the user opens, and release them when collapsed.
  function showFrame() {
    if (row.open && attachment.open) img.src = 'data:image/jpeg;base64,' + frame.jpeg
    else img.removeAttribute('src')
  }
  attachment.ontoggle = row.ontoggle = showFrame
  schema.hidden = true
  status.textContent = 'Отправляем кадр…'
  request.textContent = 'Данные запроса к локальному серверу\n' + JSON.stringify({known, detail}, null, 2)
  response.textContent = 'Ожидание ответа…'
  const follow = entries.scrollTop < 5
  entries.prepend(row)
  if (follow) entries.scrollTop = 0
  count.textContent = number
  let received = false
  return {
    update(data) {
      if (data.stage === 'started') status.textContent = 'Codex запущен · ждём ответ'
      if (data.trace?.prompt) request.textContent = data.trace.prompt
      if (data.trace?.schema) {
        schema.hidden = false
        find('.schema pre').textContent = JSON.stringify(data.trace.schema, null, 2)
      }
      const raw = data.output ?? data.trace?.output
      if (Array.isArray(data.items) && data.items.length) {
        const types = find('.question-types')
        types.hidden = false
        types.textContent = data.items.map(({number,kind}) =>
          (number == null ? 'Без номера' : '№ ' + number) + ' · ' + (questionKinds[kind] ?? kind)
        ).join('\n')
      }
      if (raw != null || Array.isArray(data.items)) {
        response.textContent = raw ?? JSON.stringify({items:data.items}, null, 2)
        received = true
      }
    },
    finish(message, elapsed, failed = false) {
      row.dataset.state = failed ? 'error' : 'ok'
      status.textContent = message + ' · ' + elapsed
      if (!received) response.textContent = 'Ответ не получен'
    }
  }
}

// Read the start event immediately so a long or cancelled request is inspectable.
export async function readFrameResponse(response, onStart) {
  if (!response.headers.get('content-type')?.includes('application/x-ndjson')) return response.json()
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  while (true) {
    const {value, done} = await reader.read()
    pending += value ?? ''
    const lines = pending.split('\n')
    pending = done ? '' : lines.pop()
    for (const line of lines) {
      if (!line.trim()) continue
      const data = JSON.parse(line)
      if (data.stage === 'started') onStart(data)
      else return data
    }
    if (done) throw new Error('Соединение прервано до получения ответа Codex')
  }
}
