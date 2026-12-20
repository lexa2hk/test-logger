import { reloading } from './recovery.js'

const $ = id => document.getElementById(id)
const buttons = document.querySelectorAll('.phone-link')
const modal = $('remote')
const network = $('network')
let link
const key = 'testLogger.remote.v1'
function saveLink() {
  if (link) sessionStorage.setItem(key,JSON.stringify({owner:link.owner,url:link.url,ack:link.ack}))
  else sessionStorage.removeItem(key)
}

async function post(path, payload = {}) {
  const r = await fetch('/remote/' + path, {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload)
  })
  const data = await r.json()
  if (!r.ok) throw new Error(data.error || 'Сервер отклонил запрос')
  return data
}

function error(text = '') {
  $('remoteError').hidden = !text
  $('remoteError').textContent = text
}

function display() {
  $('remoteOn').hidden = !link
  $('remoteOff').hidden = Boolean(link)
  const client = link?.client
  const pending = client && !client.approved
  for (const button of buttons) {
    button.classList.toggle('enabled',Boolean(link))
    button.classList.toggle('paired',Boolean(client?.approved))
    button.title = client?.approved ? 'Телефон подключён' : link ? 'Доступ включён' : 'Пульт на телефоне'
  }
  $('phoneAddress').textContent = link?.url || ''
  $('pairInfo').textContent = !client ? 'Нажмите «Подключиться» на телефоне и сверьте код.' :
    (client.approved ? 'Подключено устройство ' : 'Запрос от устройства ') + client.ip
  $('pairCode').textContent = pending ? client.code : ''
  $('allowPhone').hidden = $('pairHint').hidden = $('pairCode').hidden = !pending
  $('denyPhone').hidden = !client
  $('denyPhone').textContent = pending ? 'Отклонить' : 'Отключить телефон'
  $('denyPhone').disabled = $('allowPhone').disabled = false
}

async function addresses() {
  $('enablePhone').disabled = true
  try {
    const data = await post('addresses')
    network.replaceChildren(...data.addresses.map(ip=>new Option(ip,ip)))
    $('networkLabel').hidden = data.addresses.length < 2
    if (!network.value) return error('Локальный IPv4-адрес не найден. Проверьте подключение к сети.')
    $('enablePhone').disabled = false
  } catch { error('Проверьте, запущен ли локальный сервер.') }
}

for (const button of buttons) button.onclick = () => {
  error()
  if (!link) addresses()
  modal.showModal()
}

export function setupController(snapshot, execute) {
  async function sync(current) {
    if (link !== current) return
    const decision = current.decision
    try {
      const {client, action} = await post('sync', {
        owner:current.owner, state:snapshot(), ack:current.ack, ...decision
      })
      if (link !== current) return
      if (current.decision === decision) current.decision = null
      if (current.client?.id !== client?.id || current.client?.approved !== client?.approved) {
        const incoming = client && !client.approved && client.id !== current.client?.id
        current.client = client
        display()
        if (incoming && !modal.open) modal.showModal()
        if (client?.approved && decision?.decision === 'allow') modal.close()
      }
      if (action) {
        current.ack = action.id
        saveLink()
        if (client?.approved && current.decision?.decision !== 'deny' &&
            action.revision === snapshot().revision && Date.now() <= action.until)
          execute(action.name)
      }
      error()
      current.last = Date.now()
      current.timer = setTimeout(()=>sync(current),action ? 30 : 450)
    } catch (e) {
      if (current !== link) return
      error('Нет связи с сервером. ' + e.message)
      if (Date.now() - current.last < 10000) current.timer = setTimeout(()=>sync(current),1000)
      else {
        link = null
        saveLink()
        display()
        addresses()
      }
    }
  }

  $('enablePhone').onclick = async () => {
    error()
    $('enablePhone').disabled = true
    try {
      const owner = crypto.randomUUID()
      const {url} = await post('start',{owner,address:network.value})
      link = {owner,url,last:Date.now()}
      saveLink()
      display()
      sync(link)
    } catch (e) { error(e.message) }
    finally { $('enablePhone').disabled = false }
  }
  function decide(decision) {
    if (!link?.client) return
    $('allowPhone').disabled = $('denyPhone').disabled = true
    link.decision = {id:link.client.id,decision}
  }
  $('allowPhone').onclick = () => decide('allow')
  $('denyPhone').onclick = () => decide('deny')
  $('disablePhone').onclick = async () => {
    if (!link) return
    const current = link
    link = null
    saveLink()
    clearTimeout(current.timer)
    display()
    try { await post('stop',{owner:current.owner}) }
    catch { error('Нет связи с сервером. Доступ отключится автоматически в течение 15 секунд.') }
    addresses()
  }
  if (reloading && sessionStorage.getItem(key)) {
    link = {...JSON.parse(sessionStorage.getItem(key)),last:Date.now()}
    display()
    sync(link)
  } else saveLink()

  // Keep the existing 15-second lease for a reload. Closing a tab stops renewal.
  window.addEventListener('pagehide',()=>{
    if (!link) return
    clearTimeout(link.timer)
    link = null
  })
}
