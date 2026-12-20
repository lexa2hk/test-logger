import { Answers, FrameQueue } from './session.js'
import { clearDebug, startExchange, readFrameResponse } from './debug.js'

const $ = id => document.getElementById(id)
const video = $('video')
const liveVideo = $('liveVideo')
const source = $('source')
const interval = $('interval')
const media = navigator.mediaDevices
let stream, session, ready, switching = 0

function drawWave() {
  const ctx = $('wave').getContext('2d')
  ctx.scale(2, 2)
  const bg = ctx.createLinearGradient(0, 0, 120, 400)
  bg.addColorStop(0, '#151e40')
  bg.addColorStop(.6, '#101632')
  bg.addColorStop(1, '#1d2362')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 660, 400)
  ctx.fillStyle = '#bcd0ff22'
  for (let x=10; x<660; x+=16) for (let y=8; y<400; y+=16) ctx.fillRect(x,y,1,1)
  const colors = ctx.createLinearGradient(0, 0, 660, 0)
  colors.addColorStop(0, '#8799ff')
  colors.addColorStop(.26, '#4d79ff')
  colors.addColorStop(.62, '#7956ff')
  colors.addColorStop(1, '#57bcff')
  ctx.strokeStyle = colors
  ctx.lineWidth = .85
  for (let i=0; i<86; i++) {
    const t = i/86
    ctx.globalAlpha = .8 * (1-t) + .06
    ctx.beginPath()
    ctx.moveTo(-10,220+180*t)
    ctx.bezierCurveTo(145,232+250*t,195,430-250*t,408,316+93*t)
    ctx.bezierCurveTo(525,254+165*t,605,196-26*t,680,217+126*t)
    ctx.stroke()
  }
}
drawWave()

function notice(text = '') {
  $('notice').textContent = text
  $('notice').hidden = !text
}

async function checkStatus() {
  const button = $('status')
  button.disabled = true
  const state = await fetch('/status').then(r => r.json()).then(data => data.status).catch(() => 'offline')
  ready = state === 'ready'
  button.classList.toggle('ready', ready)
  button.querySelector('span').textContent = {
    ready: 'Codex подключён', login: 'Войдите в Codex', missing: 'Нет Codex CLI', offline: 'Сервер недоступен'
  }[state]
  button.disabled = false
  return ready
}

$('status').onclick = async () => {
  if (!await checkStatus()) $('info').showModal()
  else notice()
}
$('helpBtn').onclick = () => $('info').showModal()
checkStatus()

function previewStatus() {
  const track = liveVideo.srcObject?.getVideoTracks()[0]
  if (!track) return
  $('liveResolution').textContent = track.muted ? 'Нет сигнала' :
    liveVideo.videoWidth ? liveVideo.videoWidth + ' × ' + liveVideo.videoHeight : 'Подключение…'
}
liveVideo.onresize = previewStatus

function showLivePreview() {
  const track = stream.getVideoTracks()[0]
  $('livePreview').hidden = false
  $('livePreview').open = true
  $('livePreview').title = track.label
  liveVideo.srcObject = stream
  track.onmute = track.onunmute = previewStatus
  previewStatus()
}

function release() {
  switching++
  if ($('viewer').open) $('viewer').close()
  $('expandSetup').hidden = true
  $('livePreview').hidden = true
  liveVideo.srcObject = null
  $('liveResolution').textContent = $('livePreview').title = ''
  stream?.getTracks().forEach(track => track.stop())
  stream = null
  video.srcObject = null
  video.hidden = $('disconnect').hidden = true
  $('placeholder').hidden = false
  $('resolution').textContent = ''
  source.value = ''
}

function deviceError(err) {
  notice({
    NotAllowedError: 'Разрешите доступ к камере в настройках браузера и системы, затем обновите список.',
    NotFoundError: 'Нет доступных видеоустройств. Подключите карту захвата и обновите список.',
    NotReadableError: 'Не удалось открыть устройство. Проверьте, не занято ли оно другой программой.',
    OverconstrainedError: 'Устройство отключено. Обновите список и выберите источник снова.'
  }[err.name] || 'Не удалось получить видео. Проверьте карту и разрешения камеры.')
}

async function devices(ask = false) {
  $('reload').disabled = true
  try {
    let list = (await media.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.label && d.deviceId)
    if (!list.length && ask) {
      const probe = await media.getUserMedia({ audio:false, video:true })
      try { list = (await media.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.deviceId) }
      finally { probe.getTracks().forEach(track => track.stop()) }
    }
    const selected = stream?.getVideoTracks()[0]?.getSettings().deviceId
    source.replaceChildren(new Option('Выбрать устройство',''))
    list.forEach((d,i) => source.add(new Option(d.label || 'Устройство ' + (i+1), d.deviceId)))
    if (!list.length) source.add(new Option('Разрешить доступ к камерам…','ask'))
    source.value = list.some(d => d.deviceId === selected) ? selected : ''
    if (ask) notice(list.length ? 'Выберите карту захвата в списке источников.' : 'Устройства не найдены.')
  } catch (e) { deviceError(e) }
  finally { $('reload').disabled = false }
}
$('reload').onclick = () => devices(true)
media?.addEventListener('devicechange', () => devices())
devices()

source.onchange = async () => {
  const id = source.value
  release()
  notice()
  if (!id) return
  if (id === 'ask') return devices(true)
  source.value = id
  const version = switching
  try {
    const next = await media.getUserMedia({ audio:false, video:{
      deviceId: { exact:id }, width:{ ideal:3840 }, height:{ ideal:2160 },
      resizeMode:{ ideal:'none' }
    } })
    if (version !== switching || session) return next.getTracks().forEach(t => t.stop())
    stream = next
    next.getVideoTracks()[0].onended = () => {
      if (stream !== next) return
      if (session) finish('Источник отключён')
      else { release(); notice('Источник отключён. Выберите устройство снова.') }
    }
    video.srcObject = next
    await video.play()
    if (version !== switching) return
    video.hidden = $('disconnect').hidden = $('expandSetup').hidden = false
    $('placeholder').hidden = true
    $('resolution').textContent = video.videoWidth + ' × ' + video.videoHeight
  } catch (e) {
    if (version === switching) { release(); deviceError(e) }
  }
}
$('disconnect').onclick = () => { release(); notice() }
video.onresize = () => {
  if (video.videoWidth) $('resolution').textContent = video.videoWidth + ' × ' + video.videoHeight
}

const viewer = $('viewer')
const viewport = $('viewport')
const zoomButtons = viewer.querySelectorAll('[data-scale]')
let scale = 1
function zoom(value, center = false) {
  const image = $('viewerImage').hidden ? $('viewerVideo') : $('viewerImage')
  const width = image.videoWidth || image.naturalWidth
  const height = image.videoHeight || image.naturalHeight
  scale = value
  zoomButtons.forEach(button => button.setAttribute('aria-pressed', String(+button.dataset.scale === scale)))
  if (!width || !height) return
  $('viewerSize').textContent = width + ' × ' + height
  const x = center ? 0.5 : (viewport.scrollLeft + viewport.clientWidth / 2) / viewport.scrollWidth
  const y = center ? 0.5 : (viewport.scrollTop + viewport.clientHeight / 2) / viewport.scrollHeight
  viewport.classList.toggle('fit', !scale)
  image.style.width = scale ? width * scale + 'px' : '100%'
  image.style.height = scale ? height * scale + 'px' : '100%'
  viewport.scrollLeft = viewport.scrollWidth * x - viewport.clientWidth / 2
  viewport.scrollTop = viewport.scrollHeight * y - viewport.clientHeight / 2
}
function openViewer(frameImage) {
  const still = Boolean(frameImage)
  $('viewerTitle').textContent = still ? 'Кадр захвата' : 'Превью камеры'
  $('viewerSize').textContent = ''
  $('viewerImage').hidden = !still
  $('viewerVideo').hidden = still
  if (still) $('viewerImage').src = frameImage.src
  else $('viewerVideo').srcObject = stream
  viewer.showModal()
  zoom(1, true)
  viewport.focus()
}
$('viewerVideo').onresize = $('viewerImage').onload = () => {
  if (viewer.open) zoom(scale, true)
}
zoomButtons.forEach(button => { button.onclick = () => zoom(+button.dataset.scale) })
$('expandSetup').onclick = $('expandLive').onclick = video.onclick = liveVideo.onclick = () => openViewer()
$('debugEntries').addEventListener('click', event => {
  const button = event.target.closest('.expand-frame')
  if (button) openViewer(button.querySelector('img'))
})
$('closeViewer').onclick = () => viewer.close()
viewer.onclose = () => {
  $('viewerVideo').srcObject = null
  $('viewerImage').removeAttribute('src')
}
viewport.onpointerdown = event => {
  if (!scale || event.pointerType !== 'mouse' || event.button !== 0) return
  const x = event.clientX + viewport.scrollLeft
  const y = event.clientY + viewport.scrollTop
  viewport.setPointerCapture(event.pointerId)
  viewport.onpointermove = move => {
    viewport.scrollLeft = x - move.clientX
    viewport.scrollTop = y - move.clientY
  }
}
viewport.onlostpointercapture = () => { viewport.onpointermove = null }

function save() {
  interval.style.width = Math.max(2, interval.value.length + .5) + 'ch'
  if (interval.validity.valid) localStorage.interval = interval.value
  localStorage.detail = $('settings').elements.detail.value
}
if (+localStorage.interval >= 1 && +localStorage.interval <= 120) interval.value = localStorage.interval
if (localStorage.detail === 'long') $('settings').elements.detail.value = 'long'
$('settings').oninput = save
$('minus').onclick = () => { interval.stepDown(); save() }
$('plus').onclick = () => { interval.stepUp(); save() }
save()

function fit() {
  const list = $('answers')
  if (!list.childElementCount || !list.clientHeight) return
  const count = list.childElementCount
  const maxCols = Math.min(count, Math.max(1, Math.floor(list.clientWidth / 145)))
  for (let size = 38; size >= 14; size -= 2) {
    list.style.fontSize = size + 'px'
    const minCols = Math.ceil(count * size * 1.64 / list.clientHeight)
    for (let cols = Math.max(1,minCols); cols <= maxCols; cols++) {
      list.style.gridTemplateColumns = 'repeat(' + cols + ', minmax(0,1fr))'
      list.style.gridTemplateRows = 'repeat(' + Math.ceil(count / cols) + ', auto)'
      if (list.scrollHeight <= list.clientHeight && list.scrollWidth <= list.clientWidth) return
    }
  }
  list.style.gridTemplateColumns = '1fr'
  list.style.gridTemplateRows = 'repeat(' + count + ', auto)'
  list.lastElementChild.scrollIntoView({block:'nearest'})
}
window.addEventListener('resize', fit)

function render(s) {
  const rows = s.answers.rows()
  $('answers').replaceChildren(...rows.map(([number, text]) => {
    const li = document.createElement('li')
    const n = document.createElement('span')
    n.textContent = number + '.'
    li.append(n, document.createTextNode(text))
    return li
  }))
  $('message').textContent = rows.length ? '' : 'Ожидание вопросов…'
  fit()
}

function report(open) {
  if ($('report').hidden === !open) return
  $('report').hidden = !open
  $('details').setAttribute('aria-expanded', String(open))
  fit()
}
$('details').onclick = () => report($('report').hidden)
function debugPanel(open) {
  $('debugPanel').hidden = !open
  $('debugToggle').setAttribute('aria-expanded', String(open))
  fit()
}
$('debugToggle').onclick = () => debugPanel($('debugPanel').hidden)
$('debugClose').onclick = () => debugPanel(false)
function toolbar(show) {
  report(false)
  if (!show) debugPanel(false)
  $('bar').classList.toggle('quiet', !show)
  fit()
}
$('hide').onclick = () => toolbar(false)
document.addEventListener('pointermove', e => {
  if (session && e.clientY < 20 && $('bar').classList.contains('quiet')) toolbar(true)
})
$('session').addEventListener('pointerdown', e => {
  if (!session) return
  if ($('bar').classList.contains('quiet')) toolbar(true)
  else if (!e.target.closest('#report, #details')) report(false)
})
document.addEventListener('keydown', e => {
  if (!session || viewer.open || e.key !== 'Escape') return
  if (!$('report').hidden) report(false)
  else finish()
})

function feedback(s, text) {
  $('feedback').textContent = text
  $('feedback').title = text
  clearTimeout(s.feedbackTimer)
  s.feedbackTimer = setTimeout(() => { $('feedback').textContent = $('feedback').title = '' }, 3500)
}

function duration(start) {
  return ((performance.now() - start) / 1000).toFixed(1).replace('.', ',') + ' с'
}

function logRequest(s, text, failed = false) {
  s.exchange?.finish(text, duration(s.started), failed)
  s.exchange = null
  const li = document.createElement('li')
  const time = document.createElement('time')
  const label = document.createElement('span')
  const elapsed = document.createElement('small')
  time.textContent = new Date().toLocaleTimeString('ru-RU')
  label.textContent = (s.queue.active.manual ? 'Вручную' : 'Авто') + ' · ' + text
  elapsed.textContent = duration(s.started)
  if (failed) li.className = 'error'
  li.append(time, label, elapsed)
  $('history').prepend(li)
  if ($('history').childElementCount > 6) $('history').lastElementChild.remove()
}

function activity(s) {
  const now = performance.now()
  const count = s.queue.pending.length
  const wait = deadline => Math.max(0, Math.ceil((deadline - now) / 1000)) + ' с'
  const warning = s.noVideo ? 'Нет видеосигнала' : s.full ? 'Очередь заполнена' : ''
  const retry = s.retry ? 'Повтор через ' + wait(s.retryAt) : ''
  const active = s.queue.active
  let phase = s.result || 'Ждём новый кадр'
  if (active) phase = (s.stage === 'sending' ? 'Отправляем кадр' : 'Распознаём вопросы') +
    ' · ' + Math.floor((now - s.started) / 1000) + ' с'
  if (s.demo) phase = 'Деморежим'
  const state = warning || retry ? 'warning' : active ? 'busy' : 'ready'
  if (state === 'warning' && $('details').dataset.state !== state) toolbar(true)
  $('details').dataset.state = state
  const status = s.demo ? phase : 'Codex · ' + (warning || (retry ? 'Ошибка · ' + retry : phase))
  $('activity').textContent = status + (count ? ' · В очереди ' + count : '')
  $('phase').textContent = s.demo ? 'Примеры без отправки кадров в Codex' :
    [warning, retry ? s.error + '. ' + retry : active ?
      (active.manual ? 'Ручной захват' : 'Автозахват') + ' · ' + phase : phase].filter(Boolean).join(' · ')
  $('details').title = $('phase').textContent + ' — показать подробности'
  $('sent').textContent = s.sent
  $('queued').textContent = count
  $('total').textContent = $('answers').childElementCount
  $('failed').textContent = s.failed
  $('sampling').textContent = s.demo ? '' : 'Следующий захват через ' + wait(s.nextAt) +
    ' · Пропущено повторов: ' + s.skipped
  if (!$('answers').childElementCount) $('message').textContent = warning ||
    (retry ? s.error : active ? 'Распознаём вопросы…' : s.result || 'Ожидание вопросов…')
}

const frame = document.createElement('canvas')
const fullSize = frame.getContext('2d', { willReadFrequently:true })
const small = document.createElement('canvas')
small.width = 480
small.height = 270
const sample = small.getContext('2d', { willReadFrequently:true })

function capture(s, manual = false) {
  if (session !== s) return
  s.noVideo = video.readyState < 2 || !video.videoWidth || stream.getVideoTracks()[0].muted
  if (s.noVideo) return activity(s)
  // Sample the same frozen pixels that will be encoded. Video can change
  // its scaling path after the first frame when the preview is hidden.
  const scale = Math.min(1, 2560 / video.videoWidth, 1440 / video.videoHeight)
  const width = Math.round(video.videoWidth * scale)
  const height = Math.round(video.videoHeight * scale)
  if (frame.width !== width || frame.height !== height) {
    frame.width = width
    frame.height = height
    fullSize.imageSmoothingQuality = 'high'
  }
  fullSize.drawImage(video, 0, 0, width, height)
  sample.drawImage(frame, 0, 0, small.width, small.height)
  const pixels = sample.getImageData(0, 0, small.width, small.height).data
  const signature = new Uint8Array(pixels.length / 4)
  for (let i = 0; i < signature.length; i++) {
    const j = i * 4
    signature[i] = (pixels[j] + pixels[j+1]*2 + pixels[j+2]) >> 2
  }
  const state = s.queue.enqueue(signature, () => frame.toDataURL('image/jpeg', .92).split(',')[1], manual)
  s.full = state === 'full'
  if (state === 'duplicate') s.skipped++
  if (manual) {
    if (state === 'active') feedback(s, 'Этот кадр уже распознаётся')
    else if (s.full) feedback(s, 'Нет места в очереди')
    else {
      clearTimeout(s.retry)
      s.retry = null
      feedback(s, s.queue.active ? 'Кадр будет следующим' : 'Кадр снят вручную')
    }
  }
  if (!s.retry && !s.queue.active && s.queue.pending.length) processNext(s)
  else activity(s)
}

async function processNext(s) {
  if (session !== s) return
  const next = s.queue.take()
  if (!next) return activity(s)
  s.started = performance.now()
  s.sent++
  s.full = false
  s.stage = 'sending'
  activity(s)
  try {
    const known = s.answers.known()
    if (s.debug) s.exchange = startExchange(s.sent, next, known, s.detail)
    const r = await fetch('/frame', {
      method:'POST', headers:{'Content-Type':'application/json', Accept:'application/x-ndjson'},
      signal:s.controller.signal, body: JSON.stringify({jpeg:next.jpeg, known, detail:s.detail, debug:s.debug})
    })
    if (session !== s) return
    const data = await readFrameResponse(r, event => {
      if (session !== s) return
      s.stage = 'started'
      s.exchange?.update(event)
      activity(s)
    })
    if (session !== s) return
    s.exchange?.update(data)
    if (!r.ok || data.error || !Array.isArray(data.items)) throw new Error(data.error || 'Ошибка обработки кадра')
    s.answers.add(data.items)
    const added = s.answers.known().length - known.length
    const outcome = added ? 'Новых ответов: ' + added : 'Нет новых ответов'
    s.result = outcome + ' · ' + duration(s.started)
    logRequest(s, outcome)
    s.queue.finish(true)
    render(s)
    processNext(s)
  } catch (err) {
    if (session !== s) return
    s.error = err instanceof TypeError ? 'Локальный сервер недоступен' : err.message
    s.failed++
    logRequest(s, s.error, true)
    s.queue.finish(false)
    s.retryAt = performance.now() + 10000
    s.retry = setTimeout(() => { s.retry = null; processNext(s) }, 10000)
    activity(s)
  }
}

function begin(demo) {
  if (session) return
  if (demo) release()
  const s = session = { answers:new Answers(), queue:new FrameQueue(), controller:new AbortController(),
    detail:$('settings').elements.detail.value === 'long', demo,
    debug:!demo && $('debugMode').checked,
    sent:0, failed:0, skipped:0, interval: Number(interval.value)*1000 }
  $('history').replaceChildren()
  $('reportTitle').textContent = demo ? 'Демонстрация' : 'Запросы к Codex'
  $('recognize').hidden = $('details').hidden = $('hide').hidden = false
  $('feedback').textContent = ''
  $('setup').hidden = $('back').hidden = true
  $('session').hidden = $('stop').hidden = false
  $('debugToggle').hidden = !s.debug
  debugPanel(s.debug)
  if (s.debug) showLivePreview()
  render(s)
  toolbar(true)
  const samples = ['a','b','Авраам Линкольн','c','a, d','Тихий океан','b','12','a','c','Кислород','b']
  if (s.detail) samples[2] += ' был шестнадцатым президентом США. Он занимал этот пост с 1861 по 1865 год.'
  let index = 0
  function tick() {
    if (session !== s) return
    s.nextAt = performance.now() + s.interval
    if (!demo) return capture(s)
    s.answers.add([{number:index+1, question:'Пример ' + index, kind:'open', answer:samples[index++]}])
    render(s)
    activity(s)
    if (index === samples.length) finish('Демонстрация завершена')
  }
  $('recognize').onclick = demo ? tick : () => capture(s, true)
  s.timer = setInterval(tick, demo ? 950 : s.interval)
  if (!demo) s.clock = setInterval(() => activity(s), 500)
  tick()
}

$('settings').onsubmit = async e => {
  e.preventDefault()
  if (!stream || video.hidden) {
    if (source.options[1]?.value === 'ask') return devices(true)
    notice('Выберите источник видео и проверьте изображение перед стартом.')
    source.focus()
    return
  }
  if (!ready && !await checkStatus()) return $('info').showModal()
  if (stream && !session) { notice(); begin(false) }
}
$('demoBtn').onclick = () => { notice(); begin(true) }

function finish(reason = 'Тест завершён') {
  if (!session) return
  clearInterval(session.timer)
  clearInterval(session.clock)
  clearTimeout(session.feedbackTimer)
  $('recognize').onclick = null
  $('recognize').hidden = $('details').hidden = $('hide').hidden = true
  $('history').replaceChildren()
  clearTimeout(session.retry)
  session.exchange?.finish('Запрос отменён', duration(session.started), true)
  session.controller.abort()
  session = null
  release()
  frame.width = 0
  sample.clearRect(0, 0, small.width, small.height)
  $('feedback').textContent = reason
  $('feedback').title = ''
  $('back').hidden = false
  $('stop').hidden = true
  if (!$('answers').childElementCount) $('message').textContent = 'Нет ответов'
  toolbar(true)
}
$('stop').onclick = () => finish()
$('back').onclick = () => {
  clearDebug()
  debugPanel(false)
  $('debugMode').checked = false
  $('debugToggle').hidden = true
  $('answers').replaceChildren()
  $('session').hidden = true
  $('setup').hidden = false
  devices()
  checkStatus()
}
window.addEventListener('pagehide', () => { if (session) finish(); else release() })
