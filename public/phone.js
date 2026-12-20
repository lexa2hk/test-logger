const $ = id => document.getElementById(id)
const commands = ['start','recognize','stop','back']
let key = sessionStorage.getItem('phoneKey'), lastRows = '', nonce
let timer, version = 0

async function request(path, data = {}) {
  const controller = new AbortController()
  const timeout = setTimeout(()=>controller.abort(), 4500)
  try {
    const headers = { 'Content-Type':'application/json' }
    if (key) headers.Authorization = 'Bearer ' + key
    const response = await fetch('/'+path, {
      method:'POST', headers, body:JSON.stringify(data), signal:controller.signal
    })
    const result = await response.json()
    if (!response.ok) throw Object.assign(new Error(result.error || 'Нет доступа к пульту'),{status:response.status})
    return result
  } finally { clearTimeout(timeout) }
}

function error(text = '') {
  $('error').hidden = !text
  $('error').textContent = text
}

function pair(code, offline = false) {
  $('pair').hidden = false
  $('control').hidden = true
  $('rows').replaceChildren()
  lastRows = ''
  $('leave').hidden = !key
  $('join').hidden = Boolean(key)
  $('code').hidden = !code
  $('code').textContent = code || ''
  $('pairTitle').textContent = code ? 'Сверьте код' : offline ? 'Нет связи' : 'Пульт для теста'
  $('pairText').textContent = code ? 'Если код совпадает, нажмите «Разрешить» на компьютере.' :
    offline ? 'Проверьте Wi-Fi и доступ к пульту на компьютере. Восстанавливаем соединение…' :
    'Управляйте тестом и следите за ответами. Камера работает на компьютере.'
}

function update({state, busy, nonce:next}) {
  nonce = next
  $('code').textContent = ''
  $('pair').hidden = true
  $('control').hidden = $('leave').hidden = false
  $('mode').textContent = state.demo ? 'Деморежим' :
    {setup:'Настройка',running:'Тест идёт',finished:'Тест завершён'}[state.mode]
  $('interval').textContent = state.demo ? '' : 'Интервал ' + state.interval + ' с'
  $('status').textContent = busy ? 'Передаём команду…' : state.status
  const actions = {setup:['start'],running:['recognize','stop'],finished:['back']}[state.mode]
  for (const id of commands) {
    $(id).hidden = !actions.includes(id)
    $(id).disabled = busy || (id==='start' && !state.ready)
  }
  $('count').textContent = state.rows.length
  $('empty').hidden = state.rows.length > 0
  $('empty').textContent = state.mode==='finished' ? 'Нет ответов' : 'Здесь появятся ответы после распознавания.'
  const current = JSON.stringify(state.rows)
  if (lastRows === current) return
  lastRows = current
  $('rows').replaceChildren(...state.rows.map(([number,text])=>{
    const row = document.createElement('li')
    const n = document.createElement('span')
    n.textContent = number + '.'
    row.append(n,document.createTextNode(text))
    return row
  }))
}

function reset() {
  clearTimeout(timer)
  version++
  sessionStorage.removeItem('phoneKey')
  key = null
  pair()
}

// Reconnects fetch state only. A lost command response never causes a retry.
async function poll() {
  if (!key) return
  const current = ++version
  clearTimeout(timer)
  try {
    const data = await request('state')
    if (current !== version) return
    error()
    if (data.code) pair(data.code)
    else update(data)
    timer = setTimeout(poll,data.busy ? 200 : 750)
  } catch(e) {
    if (current !== version) return
    if (e.status===401 || e.status===403) {
      reset()
      error(e.message)
    } else {
      pair(null,true)
      error(e.status ? e.message : '')
      timer = setTimeout(poll,1500)
    }
  }
}

$('join').onclick = async () => {
  $('join').disabled = true
  try {
    const data = await request('join')
    key = data.key
    sessionStorage.setItem('phoneKey',key)
    error()
    pair(data.code)
    poll()
  } catch(e) { error(e.status ? e.message : 'Откройте Test Logger на компьютере и включите доступ.') }
  finally { $('join').disabled = false }
}
$('leave').onclick = () => {
  request('leave').catch(()=>{})
  reset()
  error()
}
for (const name of commands) $(name).onclick = async () => {
  clearTimeout(timer)
  const current = ++version
  commands.forEach(id=>{ $(id).disabled = true })
  try { await request('command',{name,nonce}) }
  catch(e) {
    if (current !== version) return
    error(e.status ? e.message : 'Нет подтверждения. Проверьте состояние на компьютере.')
  }
  if (current === version) poll()
}
document.addEventListener('visibilitychange',()=>{
  if (!document.hidden) poll()
})
window.addEventListener('pageshow', event => { if (event.persisted) poll() })
if (key) {
  $('pair').hidden = true
  poll()
}
