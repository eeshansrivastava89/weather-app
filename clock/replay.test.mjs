import test from 'node:test'
import assert from 'node:assert/strict'
import { changes, comparison, replay } from './replay.mjs'

// Deterministic fixtures for threshold and time-boundary checks only.
function sample(n = 365) {
  return Array.from({ length: n }, (_, i) => ({
    source: 'test',
    reading: { t: i < 180 ? 3 : 17, rain: i < 270 ? 0 : 8 },
    length: 12,
    snow: i < 55 ? 1 : 0,
    greenWeight: 0,
    green: null,
    air: null,
  }))
}

test('replay finds separated changes and pairs two actual fortnights, with units', () => {
  const rows = sample()
  const stops = changes(rows)
  assert.deepEqual(
    stops.map((s) => [s.index, s.kind]),
    [
      [68, 'snow'],
      [193, 'temperature'],
      [283, 'precip'],
    ],
  )
  assert.equal(comparison(stops[0], false).story, 'Snow recedes')
  assert.equal(comparison(stops[0], false).delta, '−1.00')
  assert.deepEqual(comparison(stops[1], true), {
    title: 'Average temperature',
    before: '3.0',
    after: '17.0',
    delta: '+14.0°C',
  })
  assert.equal(comparison(stops[1], false).delta, '+25.2°F')
  assert.equal(comparison(stops[2], true).delta, '+112 mm')
  assert.equal(comparison(stops[2], false).delta, '+4.4 in')
  assert.equal(comparison({ kind: 'daylight', before: 12, after: 11.1 }).delta, '−54 min')
  assert.deepEqual(changes(rows), stops)
})

test('steady weather, missing signals and feed boundaries never force a highlight', () => {
  const rows = sample(45)
  rows.at(-1).reading.rain = 800
  assert.deepEqual(changes(rows), [])
  for (const [i, d] of rows.entries()) {
    d.source = i < 19 ? 'one' : 'two'
    d.reading.t = i < 19 ? 0 : 25
    d.air = { source: 'station', visibility: i < 19 ? 1000 : 18000, report: { limit: true } }
    d.greenWeight = 0.6
    d.green = i < 19 ? 0 : 0.85
  }
  assert.deepEqual(changes(rows), [])
  rows.forEach((d, i) => {
    d.air = i === 19 ? null : { source: 'model', visibility: i < 19 ? 1000 : 18000 }
  })
  assert.deepEqual(changes(rows), [])
})

test('a stable source can highlight visibility, seasonal greenery or daylight even without rain', () => {
  const rows = sample(45)
  rows.forEach((d, i) => {
    d.air = { source: 'model', visibility: i < 19 ? 1500 : 18500 }
  })
  assert.equal(changes(rows)[0].kind, 'visibility')
  rows.forEach((d, i) => {
    d.air = null
    d.greenWeight = 1
    d.green = i < 19 ? 0.1 : 0.42
  })
  assert.equal(changes(rows)[0].kind, 'green')
  assert.equal(comparison(changes(rows)[0]).story, 'Greener')
  rows.forEach((d, i) => {
    d.green = null
    d.length = 18 - i * 0.1
  })
  const [light] = changes(rows)
  assert.equal(light.kind, 'daylight')
  assert.ok(light.before > light.after)
})

test('replay moves forward, holds real change dates and finishes in 12–18 seconds', () => {
  for (const rows of [sample(), sample().map(() => sample(1)[0])]) {
    const track = replay(rows, 0, true)
    assert.ok(track.duration >= 12000 && track.duration <= 18000)
    assert.equal(track.at(550).position, 0)
    for (const reduced of [true, false]) {
      let previous = 0
      const holds = new Map()
      for (let ms = 0; ms < track.duration; ms += 10) {
        const { position, stop } = track.at(ms, reduced)
        assert.ok(position >= previous && position <= 364)
        if (reduced) assert.ok(Number.isInteger(position))
        if (stop) {
          assert.equal(position, stop.index)
          holds.set(stop.index, (holds.get(stop.index) || 0) + 10)
        }
        previous = position
      }
      assert.equal(holds.size, track.stops.length)
      for (const ms of holds.values()) assert.equal(ms, 2500)
    }
    assert.deepEqual(track.at(track.duration), { position: 364, done: true })
  }
})

test('continuing on a partial arc skips completed stops and never wraps', () => {
  for (const [length, start] of [
    [365, 193],
    [91, 68],
    [2, 0],
    [365, 363],
  ]) {
    const track = replay(sample(length), start, false)
    assert.equal(track.at(-1).position, start)
    assert.ok(track.stops.every((s) => s.index > start))
    assert.deepEqual(track.at(track.duration + 1), { position: length - 1, done: true })
  }
})
