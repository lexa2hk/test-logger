import { chromium } from 'playwright-core'
import { analyze } from '../codex.js'
import { Answers } from '../public/session.js'
import assert from 'node:assert/strict'

const browser = await chromium.launch({ channel: 'chrome' })
let jpeg
try {
  const page = await browser.newPage({ viewport: {width: 1100, height: 980} })
  await page.setContent(`<body style="font:24px/1.35 Arial;padding:12px 40px">
    <style>input,textarea{font:inherit}input[type=radio],input[type=checkbox]{width:20px;height:20px}</style>
    <p>1. Сколько будет 2 + 2? Выберите один вариант.</p>
    <input type="radio"> a) 3<br><input type="radio"> b) 4<br><input type="radio"> c) 5
    <p>2. Столица Италии?</p><input placeholder="Ваш ответ">
    <p>3. Какие числа чётные? Выберите все верные варианты.</p>
    <input type="checkbox"> a) 2<br><input type="checkbox"> b) 3<br><input type="checkbox"> c) 4
    <p>4. Вычислите (−5) / 2. Введите число с двумя знаками после запятой.</p>
    <input type="number" placeholder="Число">
    <p>5. Объясните, почему на Земле сменяются день и ночь.</p>
    <textarea rows="4" cols="52"></textarea></body>`)
  jpeg = await page.screenshot({ type: 'jpeg' })
} finally { await browser.close() }
const items = await analyze(jpeg, [2], true, new AbortController().signal)
items.sort((a,b)=>a.number-b.number)
console.log(items)
assert.deepEqual(items.map(i => [i.number,i.kind]), [
  [1,'single_choice'], [3,'multiple_choice'], [4,'numeric'], [5,'extended']
])
const answers = new Answers()
answers.add(items)
const rows = new Map(answers.rows())
assert.equal(rows.get(1).toLowerCase(),'b')
assert.equal(rows.get(3).toLowerCase(),'a, c')
assert.match(rows.get(4),/^-2[.,]50$/)
assert.match(rows.get(5),/вращ/i)
