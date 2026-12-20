// Sends only the generated quiz image to Codex through the running local app.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { prompt } from '../codex.js'
const browser = await chromium.launch({channel:'chrome', args:['--use-fake-device-for-media-stream']})
try {
  const page = await browser.newPage()
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1240
    canvas.height = 720
    const ctx = canvas.getContext('2d')
    const draw = () => {
      ctx.fillStyle = 'white'
      ctx.fillRect(0,0,1240,720)
      ctx.fillStyle = '#181821'
      ctx.font = '32px Arial'
      const lines = ['1. Столица Италии?', 'a) Мадрид', 'b) Рим', 'c) Лондон', '',
        '2. Кто был шестнадцатым президентом США?', 'Ваш ответ __________________']
      lines.forEach((s,i)=>ctx.fillText(s,75,95+70*i))
    }
    const media = navigator.mediaDevices
    media.enumerateDevices = async () => [{deviceId:'sample', kind:'videoinput', label:'Sample card'}]
    media.getUserMedia = async () => {
      const feed = canvas.captureStream(5)
      draw()
      setInterval(draw,200)
      return feed
    }
  })
  let frames = 0
  page.on('request', r=>{ if (r.url().endsWith('/frame')) frames++ })
  page.on('pageerror', console.error)
  await page.goto('http://127.0.0.1:4317/')
  await page.waitForSelector('#status.ready')
  await page.selectOption('#source','sample')
  await page.waitForSelector('#video:visible')
  await page.fill('#interval','1')
  await page.check('#debugMode')
  await page.click('#start')
  await page.waitForFunction(() => document.querySelector('#activity').textContent.includes('Распознаём'))
  assert.equal(await page.textContent('.request pre'), prompt([], false))
  await page.click('.attachment summary')
  await page.waitForFunction(() => document.querySelector('.attachment img').naturalWidth === 1240)
  await page.click('#recognize')
  assert.match(await page.textContent('#feedback'), /уже распознаётся/)
  await page.reload()
  await page.waitForSelector('#recognize:enabled')
  await page.click('#details')
  assert.equal(await page.textContent('#sent'),'1')
  await page.waitForSelector('#answers li:nth-child(2)',{timeout:100000})
  await page.waitForTimeout(1400)
  const answers = await page.locator('#answers li').allTextContents()
  console.log(answers, 'Total requests:', frames)
  assert.match(answers[0],/^1\.b$/i)
  assert.match(answers[1],/Линкольн/)
  console.log(await page.locator('#history li').allTextContents(),await page.textContent('#activity'))
  assert.equal(frames,1)
  assert.equal(JSON.parse(await page.textContent('.response')).items.length,2)
  assert.equal(await page.textContent('#total'),'2')
  assert.match(await page.textContent('#history'),/Новых ответов: 2/)
  await page.keyboard.press('Escape')
  await page.click('#recognize')
  await page.waitForFunction(() => document.querySelectorAll('#history li').length===2, null, {timeout:100000})
  assert.equal(frames,2)
  assert.equal(await page.locator('.exchange').count(),2)
  assert.equal(await page.locator('.request pre').first().textContent(),prompt([1,2],false))
  assert.deepEqual(JSON.parse(await page.locator('.response').first().textContent()),{items:[]})
  assert.equal(await page.textContent('#total'),'2')
  console.log(await page.locator('#history li').allTextContents())
  assert.match(await page.locator('#history li').first().textContent(),/Вручную · Нет новых ответов/)
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.exchange').count(),2)
  await page.click('#back')
  assert.equal(await page.locator('.exchange').count(),0)
} finally { await browser.close() }
