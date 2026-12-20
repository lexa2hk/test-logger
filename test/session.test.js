import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Answers, FrameQueue, similar } from '../public/session.js'

function item(number, question, answer, kind='open') { return {number, question, answer, kind} }

test('Keeps the first answer, sorted by actual number, including skipped numbers', () => {
  const answers = new Answers()
  answers.add([item(8,'Q8','eight'),item(3,'Q3','b)','choice')])
  answers.add([item(3,'Q 3','c','choice'),item(5,'Q5','А, В','choice')])
  assert.deepEqual(answers.rows(), [[3,'b'],[5,'А, В'],[8,'eight']])
  assert.deepEqual(answers.known(), [8,3,5])
  assert.deepEqual(new Answers().known(), [])
})

test('Unnumbered questions deduplicate across line wraps without losing math signs', () => {
  const a = new Answers()
  a.add([item(null,'  Сколько  2 + 2?','4'), item(null,'сколько\n2 + 2','wrong'),
    item(null,'Сколько 2 - 2?', '0')])
  assert.deepEqual(a.rows(), [[1,'4'],[2,'0']])
  a.add([item(5,'Сколько 2 + 2?','wrong'),item(null,'Сколько 2 + 2?','wrong')])
  assert.deepEqual(a.rows(), [[1,'0'],[5,'4']])
})

test('Ignores empty output and verbose choice answers', () => {
  const a = new Answers()
  a.add([item(2,'z','a because','choice'), item(3,'x','  ')])
  assert.deepEqual(a.rows(), [])
})

test('No duplicated queued or in-flight work, failed frame retries first', () => {
  const q = new FrameQueue()
  const a = new Uint8Array(100)
  const b = a.map(() => 180)
  assert.ok(similar(a,a.map(() => 9)))
  assert.ok(!similar(a,b))
  assert.equal(q.enqueue(a, ()=>'A'), 'queued')
  assert.equal(q.enqueue(a, assert.fail), 'duplicate')
  assert.equal(q.take().jpeg,'A')
  assert.equal(q.enqueue(a, assert.fail),'duplicate')
  q.enqueue(b, ()=>'B')
  assert.equal(q.take(),null)
  q.finish(false)
  assert.equal(q.take().jpeg,'A')
  q.finish(true)
  assert.equal(q.enqueue(a, assert.fail),'duplicate')
  assert.equal(q.take().jpeg,'B')
  q.finish(true)
  assert.equal(q.take(),null)
})

test('Manual capture promotes a waiting frame, bypasses history, and respects in-flight requests', () => {
  const q = new FrameQueue()
  const [a,b,c] = [0,80,160].map(value=>new Uint8Array(100).fill(value))
  q.enqueue(a, ()=>'A')
  q.take()
  assert.equal(q.enqueue(a, assert.fail, true), 'active')
  q.enqueue(b, ()=>'B')
  q.enqueue(c, ()=>'C')
  assert.equal(q.enqueue(c, ()=>'new C', true), 'prioritized')
  assert.equal(q.pending.length, 2)
  q.finish(true)
  assert.equal(q.take().jpeg, 'new C')
  q.finish(true)
  assert.equal(q.enqueue(a, ()=>'new A', true), 'queued')
  assert.equal(q.take().jpeg, 'new A')
  assert.equal(q.active.manual, true)
  q.finish(true)
  assert.equal(q.take().jpeg, 'B')
})

test('Mixed types preserve labels, numerical precision and complete explanations', () => {
  const a = new Answers()
  a.add([
    item(1,'Выберите один','(Б)','single_choice'),
    item(2,'Выберите несколько','[a]; c, a','multiple_choice'),
    item(3,'Число','−0,050','numeric'),
    item(4,'Объясните','Земля вращается.\nПоэтому освещение меняется.','extended'),
    item(5,'Один верный флажок','2','multiple_choice'),
    item(6,'Дробь','3 / 4','numeric'),
    item(7,'Ноль','0','numeric'),
    item(8,'Точное значение','12345678901234567890.00','numeric'),
    item(9,'Стандартная запись','1.25e-3','numeric')
  ])
  assert.deepEqual(a.rows(), [
    [1,'Б'],[2,'a, c'],[3,'-0,050'],[4,'Земля вращается. Поэтому освещение меняется.'],
    [5,'2'],[6,'3/4'],[7,'0'],[8,'12345678901234567890.00'],[9,'1.25e-3']
  ])
})

test('Invalid answers leave the question available for a later attempt', () => {
  const a = new Answers()
  a.add([
    item(1,'One','a, b','single_choice'),
    item(2,'Many','a, c because','multiple_choice'),
    item(3,'Numeric','42 кг','numeric'),
    item(4,'Fraction','2/0','numeric'),
    item(5,'Number','2 + 2 = 4','numeric'),
    item(6,'Text','  ','extended')
  ])
  assert.deepEqual(a.known(),[])
  a.add([item(1,'One','a','single_choice'),item(3,'Numeric','42','numeric')])
  assert.deepEqual(a.rows(),[[1,'a'],[3,'42']])
})
