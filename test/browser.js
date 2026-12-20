import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

const server = spawn(process.execPath,['server.js'],{env:{...process.env,PORT:'0'}})
let browser
try {
  const url = (await once(server.stdout,'data'))[0].toString().trim().split(' ').at(-1)
  browser = await chromium.launch({channel:'chrome', args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
  const page = await browser.newPage({viewport:{width:1280,height:720}})
  const errors = []
  page.on('pageerror', e => errors.push(e))
  const requests = []
  const uploads = new Map()
  page.on('request', request=>{
    if (request.url().endsWith('/recovery')) {
      const {frame} = request.postDataJSON()
      if (frame) uploads.set(frame.id,frame.jpeg)
    }
  })
  await page.route('**/status', route => route.fulfill({ json:{status:'ready'} }))
  await page.route('**/frame', async route => {
    const input = route.request().postDataJSON()
    requests.push(input)
    const items = [{number:1,question:'One',kind:'single_choice',answer:requests.length === 1 ? 'a' : 'b'}]
    if (requests.length > 1) {
      for (let i=2;i<=60;i++) items.push({number:i, question:'Q'+i,kind:'extended',answer:i===3?'Авраам Линкольн':'b'})
    }
    await route.fulfill({ json:{items} })
  })
  await page.goto(url)
  await page.waitForSelector('#source option:nth-child(2)',{state:'attached'})
  await page.selectOption('#source',{index:1})
  await page.waitForSelector('#video:visible')
  await page.fill('#interval','1')
  await page.click('.segments label:last-child')
  await page.click('#start')
  await page.waitForSelector('#answers li:nth-child(60)',{timeout:12000})
  assert.equal(requests[0].detail,true)
  assert.equal(requests[0].debug,false)
  assert.ok(await page.locator('#liveVideo').evaluate(v=>!v.srcObject))
  assert.ok(await page.locator('#debugPanel').isHidden())
  assert.equal(await page.locator('.exchange').count(),0)
  assert.ok(uploads.get(requests[0].frameId).startsWith('/9j/'))
  assert.deepEqual(requests[0].known,[])
  assert.deepEqual(requests[1].known,[1])
  assert.equal(await page.locator('#answers li').first().textContent(),'1.a')
  assert.ok(await page.locator('#answers').evaluate(el=>el.scrollHeight<=el.clientHeight && el.scrollWidth<=el.clientWidth))
  await page.keyboard.press('Escape')
  assert.ok(await page.locator('#back').isVisible())
  assert.ok(await page.locator('#video').evaluate(v=>!v.srcObject))
  await page.click('#back')
  assert.equal(await page.locator('#answers li').count(),0)
  // One manual click should retry immediately even during the ten-second backoff.
  await page.unroute('**/frame')
  await page.evaluate(() => {
    window.cameraOpens = 0
    navigator.mediaDevices.getUserMedia = async () => {
      window.cameraOpens++
      const canvas = document.createElement('canvas')
      const video = canvas.captureStream(5)
      const ctx = canvas.getContext('2d')
      const timer = setInterval(() => {
        if (!video.active) return clearInterval(timer)
        ctx.fillStyle = window.previewColor || 'black'
        ctx.fillRect(0,0,300,150)
      }, 100)
      return video
    }
  })
  let attempts = 0
  let unblock
  const pause = new Promise(resolve => { unblock = resolve })
  await page.route('**/frame', async route => {
    attempts++
    if (attempts === 1) return route.fulfill({status:502,json:{error:'Нет связи с Codex'}})
    if (attempts === 9) await pause
    if (attempts >= 3) {
      const output = JSON.stringify({items:[{number:1,question:'<img src=x>',kind:'single_choice',answer:'z'}]})
      const start = {stage:'started',trace:{prompt:'Задание ' + attempts, schema:{type:'object'}}}
      return route.fulfill({ contentType:'application/x-ndjson',
        body: JSON.stringify(start) + '\n' + JSON.stringify({items:JSON.parse(output).items, output}) + '\n' })
    }
    await route.fulfill({json:{items:[{number:1,question:'One',kind:'single_choice',answer:'a'}]}})
  })
  await page.selectOption('#source',{index:1})
  await page.waitForSelector('#video:visible')
  await page.fill('#interval','120')
  await page.check('#debugMode')
  await page.click('#start')
  await page.waitForSelector('#details[data-state="warning"]')
  await page.click('#details')
  assert.match(await page.textContent('#phase'),/Повтор через/)
  assert.match(await page.textContent('#history'),/Нет связи с Codex/)
  assert.equal(await page.textContent('#failed'),'1')
  assert.match(await page.textContent('.exchange-status'),/Нет связи с Codex/)
  await page.click('#recognize')
  await page.waitForSelector('#answers li',{timeout:4000})
  assert.equal(attempts,2)
  await page.waitForFunction(() => document.getElementById('liveVideo').readyState >= 2)
  assert.ok(await page.locator('#liveVideo').evaluate(v=>v.srcObject === document.getElementById('video').srcObject))
  assert.equal(await page.textContent('#liveResolution'),'300 × 150')
  await page.click('#livePreview summary')
  assert.ok(await page.locator('#liveVideo').isHidden())
  await page.click('#livePreview summary')
  await page.evaluate(() => { window.previewColor = 'red' })
  await page.waitForFunction(() => {
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.drawImage(document.getElementById('liveVideo'),0,0)
    return ctx.getImageData(0,0,1,1).data[0] > 220
  })
  assert.equal(attempts,2)
  await page.click('#details')
  assert.match(await page.locator('#history li').first().textContent(),/Вручную/)
  await page.keyboard.press('Escape')
  assert.ok(await page.locator('#report').isHidden())
  await page.click('#hide')
  assert.ok(await page.locator('#bar').isHidden())
  await page.mouse.move(50,5)
  await page.waitForSelector('#bar:visible')
  for(let i=3;i<=8;i++){
    await page.click('#recognize')
    await page.waitForFunction(n => document.querySelectorAll('.exchange[data-state="ok"]').length===n-1,i)
  }
  assert.equal(await page.locator('.exchange').count(),8)
  assert.equal(await page.locator('#history li').count(),6)
  assert.match(await page.locator('.response').first().textContent(),/<img src=x>/)
  assert.equal(await page.locator('.question-types').first().textContent(),'№ 1 · Единственный выбор')
  assert.equal(await page.locator('.response img').count(),0)
  assert.equal(await page.textContent('#answers li'),'1.a')
  assert.ok(await page.locator('#debugPanel').isHidden())
  await page.click('#debugToggle')
  await page.click('#debugClose')
  await page.click('#debugToggle')
  assert.ok(await page.locator('#liveVideo').isVisible())
  assert.equal(await page.evaluate(() => window.cameraOpens),1)
  await page.click('#recognize')
  await page.waitForSelector('#details[data-state="busy"]')
  await page.click('#stop')
  unblock()
  assert.ok(await page.locator('#livePreview').isHidden())
  assert.ok(await page.locator('#liveVideo').evaluate(v=>!v.srcObject))
  assert.match(await page.locator('.exchange-status').first().textContent(),/отменён/)
  assert.equal(await page.locator('.exchange').count(),9)
  assert.ok(await page.locator('#recognize').isHidden())
  await page.click('#back')
  assert.equal(await page.locator('#history li').count(),0)
  assert.equal(await page.locator('.exchange').count(),0)
  assert.equal(await page.isChecked('#debugMode'),false)
  const count = requests.length
  await page.click('#demoBtn')
  await page.waitForSelector('#answers li:nth-child(3)')
  await page.waitForSelector('#answers li:nth-child(4)')
  const demo = await page.locator('#answers li').allTextContents()
  assert.equal(demo[0],'1.a')
  assert.equal(demo[1],'2.b, d')
  assert.match(demo[2],/шестнадцатым/)
  assert.equal(demo[3],'4.-2,50')
  assert.equal(requests.length,count)
  assert.deepEqual(errors,[])
  const crossOrigin = await fetch(url+'/frame',{method:'POST',headers:{Origin:'https://example.org','Content-Type':'application/json'},body:'{}'})
  assert.equal(crossOrigin.status,403)
  console.log('Passed: virtual camera, timed capture, session, 60 answers, cancellation, demo, origin check')
} finally {
  await browser?.close()
  server.kill()
}
