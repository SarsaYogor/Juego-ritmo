import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Judge } from '../src/judge.ts'
import { inputTimestamp, Keyboard, KEYS } from '../src/keyboard.ts'
const charts = JSON.parse(
  readFileSync(new URL('../src/demo.json', import.meta.url), 'utf8'),
)

test('Los tres mapas predefinidos consiguen un 100 % con su reloj de referencia', () => {
  for (const notes of Object.values(charts)) {
    const j = new Judge(notes)
    const actions = notes.flatMap(n => [
      {time: n.time, lane: n.lane, down: true},
      {time: n.end ?? n.time + .04, lane: n.lane, down: false},
    ]).sort((a, b) => a.time - b.time)
    const held = new Set()
    for (const a of actions) {
      if (a.down) {
        assert.ok(!held.has(a.lane))
        held.add(a.lane)
        j.press(a.lane, a.time)
      } else {
        held.delete(a.lane)
        j.release(a.lane, a.time)
      }
    }
    j.advance(100)
    assert.ok(notes.some(n => n.end > n.time))
    assert.equal(j.accuracy, 100)
    assert.equal(j.misses, 0)
    assert.equal(j.best, notes.length)
    assert.equal(j.points, notes.length * 100)
  }
})
test('Pulsar los cuatro carriles en cada golpe no da puntos', () => {
  const j = new Judge(charts.hard)
  for (const n of charts.hard) {
    for (let lane = 0; lane < 4; lane++) j.press(lane, n.time)
    for (let lane = 0; lane < 4; lane++) j.release(lane, n.time + .03)
  }
  assert.equal(j.points, 0)
  assert.equal(j.ghosts, charts.hard.length * 3)
  j.advance(100)
  assert.ok(j.accuracy < 25)
})

test('Una sostenida cuenta una vez y permite tocar otros carriles', () => {
  const j = new Judge([{time: 1, lane: 0, end: 2}, {time: 1.5, lane: 2}])
  j.press(0, 1.07)
  j.advanceFrame(1.4)
  assert.equal(j.holds.size, 1)
  assert.equal(j.points, 0)
  j.press(2, 1.5)
  j.release(2, 1.53)
  j.release(0, 1.91)
  j.release(0, 2.01)
  j.advance(3)
  assert.deepEqual([j.points, j.best, j.hits, j.misses, j.ghosts], [175, 2, 2, 0, 0])
})
test('Soltar pronto o ignorar la cabeza pierde una vez; mantener hasta el final completa', () => {
  const notes = [{time: 1, lane: 3, end: 2}]
  const broken = new Judge(notes)
  broken.press(3, 1)
  broken.release(3, 1.90)
  broken.press(3, 1.95)
  broken.advance(3)
  assert.deepEqual([broken.hits, broken.misses, broken.ghosts], [0, 1, 1])
  const missed = new Judge(notes)
  missed.advance(3)
  assert.equal(missed.misses, 1)
  const completed = new Judge(notes)
  completed.press(3, 1)
  completed.advance(2)
  completed.release(3, 3)
  assert.equal(completed.holds.size, 0)
  assert.equal(completed.points, 100)
})
test('Ventanas, duplicados, omisión y tecla ajena', () => {
  const results = []
  const j = new Judge(
    [
      { time: 1, lane: 0 },
      { time: 2, lane: 1 },
      { time: 3, lane: 2 },
    ],
    (result) => results.push(result),
  )
  j.press(0, 0.94)
  assert.equal(j.points, 75)
  j.press(0, 1)
  j.press(3, 2)
  j.advance(2.13)
  j.press(2, 3.11)
  assert.deepEqual(results, [
    { kind: 'good', lane: 0, deltaMs: -60 },
    { kind: 'wrong', lane: 0 },
    { kind: 'wrong', lane: 3 },
    { kind: 'miss', lane: 1 },
    { kind: 'ok', lane: 2, deltaMs: 110 },
  ])
  assert.deepEqual([j.hits, j.ghosts, j.misses, j.best], [2, 2, 1, 1])
})
test('Un fotograma adelantado deja pasar una tecla encolada sin ampliar el margen', () => {
  const j = new Judge([
    { time: 1, lane: 3 },
    { time: 2, lane: 2 },
  ])
  j.advanceFrame(1.16)
  j.press(3, 1.125)
  assert.equal(j.hits, 1)
  j.advanceFrame(2.16)
  j.press(2, 2.126)
  assert.deepEqual([j.hits, j.misses, j.ghosts], [1, 1, 1])
})
test('D F J K se leen por carácter, se mantienen independientemente y se pueden volver a pulsar', () => {
  const keyboard = new Keyboard()
  const events = KEYS.map((key, lane) => ({
    key: key.toLowerCase(),
    code: 'Key' + ['H', 'B', 'C', 'V'][lane],
  }))
  for (const [lane, event] of events.entries())
    assert.deepEqual(keyboard.press(event), { lane, repeated: false })
  assert.equal(keyboard.held.size, 4)
  assert.deepEqual(keyboard.press({ ...events[2], repeat: true }), {
    lane: 2,
    repeated: true,
  })
  assert.equal(keyboard.press({ key: 'x', code: 'KeyJ' }), null)
  assert.equal(keyboard.press({ ...events[3], ctrlKey: true }), null)
  keyboard.release({ key: 'J', code: 'KeyC' })
  assert.deepEqual(keyboard.press(events[2]), { lane: 2, repeated: false })
  keyboard.clear()
  assert.deepEqual(keyboard.press({ key: 'Unidentified', code: 'KeyK' }), {
    lane: 3,
    repeated: false,
  })
})
test('Las marcas temporales antiguas por época y las ausentes usan el reloj correcto', () => {
  const origin = 1_700_000_000_000
  assert.equal(inputTimestamp(origin + 125, 150, origin), 125)
  assert.equal(inputTimestamp(125, 150, origin), 125)
  assert.equal(inputTimestamp(0, 150, origin), 150)
  assert.equal(inputTimestamp(170, 150, origin), 150)
})
test('El juicio usa tiempo absoluto y admite corrección de entrada tardía', () => {
  const j = new Judge([
    { time: 1, lane: 1 },
    { time: 120, lane: 3 },
  ])
  j.press(1, 1.17 - 0.17)
  j.advance(119.9)
  j.press(3, 120.17 - 0.17)
  assert.equal(j.accuracy, 100)
})
