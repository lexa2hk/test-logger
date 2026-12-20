import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'

// Substitute only the CLI process. Exercise the real HTTP stream and cancellation.
const stub = `
import child from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { promisify } from 'node:util'
const run = promisify(child.execFile)
let calls = 0
child.execFile = () => { throw new Error('Unexpected CLI call') }
child.execFile[promisify.custom] = (file,args,options) => {
  const n = args[0] === 'exec' ? ++calls : 0
  if (n) console.log('capture',n)
  const data = {items:[{number:n, question:'Q'+n, kind:'numeric', answer:String(n)}]}
  const code = 'process.stdin.resume(); setTimeout(()=>console.log(' +
    JSON.stringify(JSON.stringify(data)) + '),' + (n===1 || n>=3 ? 2500 : 10) + ')'
  const task = run(process.execPath,['-e',n ? code : ''],options)
  task.child.once('exit',(_,signal)=>{ if (signal && n) console.log('cancel',n) })
  return task
}
syncBuiltinESMExports()
`
const server = spawn(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(stub),'server.js'],
  {env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit']})
let browser
try {
  const url = (await once(server.stdout,'data'))[0].toString().trim().split(' ').at(-1)
  let calls = ''
  server.stdout.on('data',data=>{ calls+=data })
  browser = await chromium.launch({channel:'chrome'})
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(9000)
  await page.addInitScript(()=>{
    const media = navigator.mediaDevices
    media.enumerateDevices = async ()=>[{kind:'videoinput',deviceId:'hdmi',label:'HDMI'}]
    media.getUserMedia = async constraints=>{
      if (constraints.video.deviceId.exact !== 'hdmi') throw new Error('Wrong camera')
      if (sessionStorage.blocked) throw new DOMException('Denied','NotAllowedError')
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      const stream = canvas.captureStream(10)
      window.paint = color=>{ ctx.fillStyle = color; ctx.fillRect(0,0,300,150) }
      window.paint('black')
      setInterval(()=>ctx.fillRect(0,0,300,150),100)
      return stream
    }
  })
  await page.goto(url)
  await page.selectOption('#source','hdmi')
  await page.waitForSelector('#video:visible')
  await page.fill('#interval','120')
  await page.check('#debugMode')
  await page.click('#start')
  const started = () => page.waitForFunction(()=>document.querySelector('.exchange-status')?.textContent.includes('Codex запущен'))
  await started()
  await page.evaluate(()=>window.paint('white'))
  await page.waitForFunction(()=>{
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.drawImage(document.querySelector('#video'),0,0)
    return ctx.getImageData(0,0,1,1).data[0] > 220
  })
  await page.click('#recognize')
  await page.waitForFunction(()=>document.querySelector('#queued').textContent==='1')
  await page.reload()
  await started()
  assert.equal(await page.textContent('#sent'),'1')
  assert.equal(await page.textContent('#queued'),'1')
  await page.waitForSelector('#answers li:nth-child(2)')
  assert.equal(calls,'capture 1\ncapture 2\n')
  await page.evaluate(()=>{sessionStorage.blocked='yes'})
  await page.reload()
  await page.waitForSelector('#reconnect:enabled')
  assert.deepEqual(await page.locator('#answers li').allTextContents(),['1.1','2.2'])
  assert.equal(await page.locator('.exchange[data-state="ok"]').count(),2)
  assert.match(await page.locator('.request pre').first().textContent(),/уже отвечены .*\[1\]/i)
  assert.equal(await page.locator('#history li').count(),2)
  await page.evaluate(()=>{delete sessionStorage.blocked})
  await page.click('#reconnect')
  await page.waitForFunction(()=>document.querySelector('#liveVideo').readyState>=2)
  assert.equal(await page.inputValue('#interval'),'120')
  await page.click('#recognize')
  await started()
  // The result arrives while the page is between navigations.
  await page.route('**/app.js',async route=>{
    await new Promise(resolve=>setTimeout(resolve,3000))
    await route.continue()
  },{times:1})
  await page.reload()
  await page.waitForSelector('#answers li:nth-child(3)')
  assert.equal(calls,'capture 1\ncapture 2\ncapture 3\n')
  await page.click('#recognize')
  await started()
  await page.click('#stop')
  await page.reload()
  await page.waitForSelector('#back:visible')
  assert.equal(await page.locator('#answers li').count(),3)
  assert.equal(await page.evaluate(()=>document.querySelector('#video').srcObject),null)
  assert.match(calls,/capture 4\ncancel 4/)
  await page.click('#back')
  await page.reload()
  await page.waitForSelector('#setup:visible')
  assert.equal(await page.locator('#answers li').count(),0)
  await page.click('#demoBtn')
  await page.waitForSelector('#answers li:nth-child(2)')
  await page.reload()
  await page.waitForSelector('#answers li:nth-child(3)')
  assert.equal(await page.textContent('#activity'),'Деморежим')
  assert.deepEqual(errors,[])
  console.log('Passed: in-flight reload, queued capture, debug log, reconnect, offline completion, stop, reset, demo')
} finally {
  await browser?.close()
  server.kill()
}
