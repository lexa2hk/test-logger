import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

const server = spawn(process.execPath,['server.js'],{env:{...process.env,PORT:'0'}})
let browser
try {
  const url = (await once(server.stdout,'data'))[0].toString().trim().split(' ').at(-1)
  browser = await chromium.launch({channel:'chrome', args:['--use-fake-device-for-media-stream']})
  const page = await browser.newPage({viewport:{width:1280,height:720}})
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', e => errors.push(e))
  await page.addInitScript(() => {
    const media = navigator.mediaDevices
    media.enumerateDevices = async () => [{deviceId:'card',kind:'videoinput',label:'HDMI'}]
    media.getUserMedia = async constraints => {
      window.requested = constraints.video
      const canvas = document.createElement('canvas')
      canvas.width = 1920
      canvas.height = 1080
      const ctx = canvas.getContext('2d')
      const feed = canvas.captureStream(10)
      const draw = () => {
        ctx.fillStyle = 'white'
        ctx.fillRect(0,0,1920,1080)
        ctx.fillStyle = '#171a38'
        for(let i=0;i<5;i++){
          ctx.font = (12+2*i)+'px Arial'
          ctx.fillText('Какой город является столицей Италии?   a) Париж   b) Рим   c) Берлин',650,465+35*i)
        }
        ctx.fillStyle = 'black'
        for(let x=650;x<790;x+=2) ctx.fillRect(x,640,1,24)
      }
      draw()
      setInterval(draw,100)
      return feed
    }
  })
  let requests = 0
  await page.route('**/status', r=>r.fulfill({json:{status:'ready'}}))
  await page.route('**/frame', r=>{
    requests++
    return r.fulfill({json:{items:[{question:'Столица Италии?',number:1,kind:'single_choice',answer:'b'}]}})
  })
  await page.goto(url)
  await page.selectOption('#source','card')
  await page.waitForSelector('#video:visible')
  assert.equal(await page.evaluate(()=>window.requested.resizeMode.ideal),'none')
  await page.click('#expandSetup')
  await page.waitForFunction(()=>document.querySelector('#viewerVideo').videoWidth===1920)
  const view = page.locator('#viewerVideo')
  assert.equal((await view.boundingBox()).width,1920)
  await page.click('[data-scale="0"]')
  assert.ok((await view.boundingBox()).width<1280)
  await page.click('#closeViewer')
  await page.fill('#interval','120')
  await page.check('#debugMode')
  await page.click('#start')
  await page.waitForSelector('#answers li')
  await page.click('#expandLive')
  await page.waitForFunction(()=>document.querySelector('#viewerVideo').readyState>=2)
  assert.equal(await page.getAttribute('.zoom [aria-pressed=true]','data-scale'),'1')
  assert.equal((await view.boundingBox()).width,1920)
  assert.equal((await view.boundingBox()).height,1080)
  if (process.env.PREVIEW_SHOT) await page.screenshot({path:process.env.PREVIEW_SHOT})
  await page.click('[data-scale="2"]')
  assert.equal((await view.boundingBox()).width,3840)
  const left = () => page.locator('#viewport').evaluate(el=>el.scrollLeft)
  const before = await left()
  await page.mouse.move(600,300)
  await page.mouse.down()
  await page.mouse.move(500,300,{steps:4})
  await page.mouse.up()
  assert.equal(await left(),before+100)
  await page.keyboard.press('Escape')
  await page.waitForSelector('#viewer',{state:'hidden'})
  assert.ok(await page.locator('#stop').isVisible())
  await page.click('.attachment summary')
  await page.click('.expand-frame')
  await page.waitForFunction(()=>document.querySelector('#viewerImage').naturalWidth===1920)
  const contrast = await page.locator('#viewerImage').evaluate(img=>{
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img,-650,-640)
    const pixels = ctx.getImageData(0,10,140,1).data
    let diff = 0
    for(let i=0;i<pixels.length;i+=8) diff += pixels[i+4]-pixels[i]
    return diff/70
  })
  assert.ok(contrast>200,'Single pixel stripes lost contrast')
  await page.keyboard.press('Escape')
  await page.click('#stop')
  assert.equal(requests,1)
  assert.deepEqual(errors,[])
  console.log('Passed: 1080p camera, fit, 1:1, 2×, drag, Escape, JPEG stripe contrast',contrast)
} finally {
  await browser?.close()
  server.kill()
}
