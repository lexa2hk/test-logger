import { chromium, webkit } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'

// This integration test binds to a private LAN address. Only synthetic data is used.
const server = spawn(process.execPath,['server.js'],{env:{...process.env,PORT:'0',PHONE_PORT:process.env.PHONE_PORT || '0'}})
let browser, mobile, pc, phone
try {
  const local = (await once(server.stdout,'data'))[0].toString().trim().split(' ').at(-1)
  browser = await chromium.launch({channel:'chrome', args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
  pc = await browser.newPage({viewport:{width:1280,height:800}})
  mobile = process.env.WEBKIT ? await webkit.launch() : browser
  phone = await mobile.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  const errors = []
  for (const page of [phone,pc]) {
    page.setDefaultTimeout(9000)
    page.on('pageerror', e=>errors.push(e.message))
  }
  await phone.addInitScript(()=>{
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => { throw new Error('Camera called on phone') }
  })
  let frames = 0
  await pc.route('**/status', r=>r.fulfill({json:{status:'ready'}}))
  await pc.route('**/frame', r=>{
    frames++
    return r.fulfill({json:{items:[
      {number:1,question:'One',kind:'single_choice',answer:'b'},
      {number:2,question:'Two',kind:'multiple_choice',answer:'a, d'},
      {number:3,question:'Three',kind:'extended',answer:'Авраам Линкольн'}
    ]}})
  })
  await pc.goto(local)
  await pc.click('nav .phone-link')
  await pc.click('#enablePhone')
  await pc.waitForSelector('#phoneAddress:visible')
  const url = await pc.textContent('#phoneAddress')
  console.log('Testing phone at',url)
  const post = (path, data, headers={})=>fetch(url+path,{method:'POST',
    headers:{origin:url,'Content-Type':'application/json',...headers},body:JSON.stringify(data)})
  assert.equal((await post('/state',{})).status,401)
  assert.equal((await post('/frame',{})).ok,false)
  assert.equal((await post('/join',{},{origin:'https://example.org'})).status,403)
  assert.equal((await fetch(url+'/app.js')).ok,false)
  const home = await phone.goto(url)
  assert.match(home.headers()['permissions-policy'],/camera=\(\)/)
  if (process.env.SHOTS) await phone.screenshot({path:'/tmp/testlogger-join.png'})
  await phone.tap('#join')
  await phone.waitForSelector('#code:visible')
  await pc.waitForSelector('#allowPhone:visible')
  assert.equal(await phone.textContent('#code'),await pc.textContent('#pairCode'))
  if (process.env.SHOTS) await pc.screenshot({path:'/tmp/testlogger-pair.png'})
  await pc.click('#denyPhone')
  await phone.waitForSelector('#join:visible')
  await phone.tap('#join')
  await pc.waitForSelector('#allowPhone:visible')
  assert.equal(await phone.textContent('#code'),await pc.textContent('#pairCode'))
  const key = await phone.evaluate(()=>sessionStorage.getItem('phoneKey'))
  const auth = {authorization:'Bearer '+key}
  assert.equal((await post('/command',{name:'start'},auth)).status,403)
  assert.equal((await (await post('/state',{},auth)).json()).state,undefined)
  await pc.click('#allowPhone')
  await phone.waitForSelector('#start:visible')
  assert.ok(await phone.isDisabled('#start'))
  assert.match(await phone.textContent('#status'),/камеру/)
  await pc.selectOption('#source',{index:1})
  await pc.waitForSelector('#video:visible')
  await pc.fill('#interval','120')
  await phone.waitForSelector('#start:enabled')
  const old = await (await post('/state',{},auth)).json()
  assert.deepEqual(Object.keys(old.state).sort(),['demo','interval','mode','ready','revision','rows','status'])
  assert.equal((await post('/command',{name:'anything',nonce:old.nonce},auth)).status,409)
  assert.equal((await post('/join',{})).status,409)
  await phone.tap('#start')
  await pc.waitForSelector('#answers li')
  await phone.waitForSelector('#rows li:nth-child(3)')
  assert.deepEqual(await phone.locator('#rows li').allTextContents(),await pc.locator('#answers li').allTextContents())
  assert.equal((await post('/command',{name:'recognize',nonce:old.nonce},auth)).status,409)
  assert.equal(frames,1)
  if (process.env.SHOTS) await phone.screenshot({path:'/tmp/testlogger-control.png'})
  await pc.reload()
  await pc.waitForSelector('#answers li:nth-child(3)')
  await pc.waitForSelector('#bar .phone-link.paired')
  await pc.waitForFunction(()=>document.querySelector('#video').readyState >= 2)
  assert.equal(await pc.textContent('#phoneAddress'),url)
  assert.equal(frames,1)
  let resume
  const blocked = new Promise(resolve=>{ resume = resolve })
  await pc.route('**/remote/sync', async r=>{ await blocked; await r.continue() })
  await phone.waitForFunction(()=>document.querySelector('#pairTitle').textContent==='Нет связи')
  assert.ok(await phone.locator('#control').isHidden())
  resume()
  await pc.unroute('**/remote/sync')
  await phone.waitForSelector('#rows li:nth-child(3)')
  assert.equal(frames,1)
  await phone.reload()
  await phone.waitForSelector('#rows li:nth-child(3)')
  assert.equal(frames,1)
  await phone.tap('#recognize')
  await pc.waitForFunction(()=>document.querySelector('#sent').textContent==='2')
  await phone.waitForFunction(()=>document.querySelector('#status').textContent.includes('Нет новых ответов'))
  assert.equal(frames,2)
  await phone.tap('#stop')
  await pc.waitForSelector('#back:visible')
  await phone.waitForSelector('#back:visible')
  assert.equal(await pc.evaluate(()=>document.querySelector('#video').srcObject),null)
  await phone.tap('#back')
  await pc.waitForSelector('#video:visible')
  await phone.waitForSelector('#start:enabled')
  assert.equal(await phone.locator('#rows li').count(),0)
  assert.equal(frames,2)
  await pc.click('nav .phone-link')
  await pc.click('#denyPhone')
  await phone.waitForSelector('#join:visible')
  assert.equal((await post('/state',{},auth)).status,401)
  await pc.click('#disablePhone')
  await pc.waitForSelector('#enablePhone:enabled')
  await assert.rejects(fetch(url))
  assert.deepEqual(errors,[])
  console.log('Passed: approval, camera ownership, commands, answers, reload, stale command, revocation and shutdown')
} catch(error) {
  for (const page of [pc,phone]) if (page) console.log((await page.locator('body').innerText()).slice(0,600))
  throw error
} finally {
  if (mobile && mobile !== browser) await mobile.close()
  await browser?.close()
  server.kill()
}
