import { chromium } from 'playwright-core'
import { analyze } from '../codex.js'
import assert from 'node:assert/strict'

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: {width: 900, height: 480} })
await page.setContent(`<body style="font:26px Arial;padding:30px"><p>1. Сколько будет 2 + 2?</p>a) 3<br>b) 4<br>c) 5<p>2. Столица Италии?</p><input placeholder="Ваш ответ" style="font-size:22px"></body>`)
const jpeg = await page.screenshot({ type: 'jpeg' })
await browser.close()
const items = await analyze(jpeg, [2], false, new AbortController().signal)
console.log(items)
assert.equal(items.length, 1)
assert.equal(items[0].number, 1)
assert.equal(items[0].answer.toLowerCase(), 'b')
