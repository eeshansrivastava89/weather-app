import test from 'node:test'
import assert from 'node:assert/strict'
import { symbol } from './stories.mjs'
import { series } from '../seasons/vignette.mjs'
import { comparison, detail, storyText } from '../seasons/story.mjs'
import { discover } from '../seasons/events.mjs'
import { replay, hold } from './replay.mjs'

// Deterministic fixtures for threshold and time-boundary checks only.
function sample(n = 365) {
  return Array.from({ length: n }, (_, i) => ({
    date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10),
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
  const stops = discover(rows)
  assert.deepEqual(
    stops.map((s) => [s.index, s.kind]),
    [
      [68, 'snow'],
      [193, 'temperature'],
      [283, 'precip'],
    ],
  )
  assert.equal(comparison(stops[0], false).title, 'Town snow model')
  assert.equal(storyText(stops[0], false).headline, 'Snow retreats')
  assert.equal(comparison(stops[0], false).delta, '−1.00')
  assert.deepEqual(comparison(stops[1], true), {
    title: 'Average temperature',
    unit: '°C',
    before: '3.0',
    after: '17.0',
    delta: '+14.0°C',
  })
  assert.equal(comparison(stops[1], false).delta, '+25.2°F')
  assert.equal(comparison(stops[2], true).delta, '+112 mm')
  assert.equal(comparison(stops[2], false).delta, '+4.4 in')
  assert.equal(comparison({ kind: 'daylight', before: 12, after: 11.1 }).delta, '−54 min')
  assert.deepEqual(discover(rows), stops)
})

test('steady weather, missing signals and feed boundaries never force a highlight', () => {
  const rows = sample(45)
  rows.at(-1).reading.rain = 800
  assert.deepEqual(discover(rows), [])
  for (const [i, d] of rows.entries()) {
    d.source = i < 19 ? 'one' : 'two'
    d.reading.t = i < 19 ? 0 : 25
    d.air = { source: 'station', visibility: i < 19 ? 1000 : 18000, report: { limit: true } }
    d.greenWeight = 0.6
    d.green = i < 19 ? 0 : 0.85
  }
  assert.deepEqual(discover(rows), [])
  rows.forEach((d, i) => {
    d.air = i === 19 ? null : { source: 'model', visibility: i < 19 ? 1000 : 18000 }
  })
  assert.deepEqual(discover(rows), [])
})

test('a stable source can highlight visibility, seasonal greenery or daylight even without rain', () => {
  const rows = sample(45)
  rows.forEach((d, i) => {
    d.air = { source: 'model', visibility: i < 19 ? 1500 : 18500 }
  })
  assert.equal(discover(rows)[0].kind, 'visibility')
  rows.forEach((d, i) => {
    d.air = null
    d.greenWeight = 1
    d.green = i < 19 ? 0.1 : 0.42
  })
  assert.equal(discover(rows)[0].kind, 'green')
  assert.equal(storyText(discover(rows)[0]).headline, 'The land greens')
  rows.forEach((d, i) => {
    d.green = null
    d.length = 18 - i * 0.1
  })
  assert.deepEqual(discover(rows), [], 'a constant rate has no unusual window')
  rows.forEach((d, i) => {
    d.length = 18 - Math.max(0, i - 9) ** 2 * 0.004
  })
  const [light] = discover(rows)
  assert.equal(light.kind, 'daylight')
  assert.ok(light.before > light.after)
})

test('replay moves forward, holds real change dates and shows exactly two periods at each stop', () => {
  assert.equal(hold, 7000)
  for (const rows of [sample(), sample().map(() => sample(1)[0])]) {
    const track = replay(rows.length, discover(rows), 0)
    assert.ok(track.duration >= 12000 && track.duration <= 41000)
    assert.equal(track.at(0).position, 0)
    assert.ok(track.at(32).position > .9)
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
      for (const ms of holds.values()) assert.equal(ms, hold)
    }
    assert.deepEqual(track.at(track.duration), { position: 364, done: true })
  }
})

test('Play and Continue move on the first frame without shortening the story', () => {
  const marker = { index: 130 }
  for (const start of [0, 50]) {
    const track = replay(365, [marker], start)
    assert.ok(track.at(16).position > start)
    assert.ok(track.at(100).position > start + 3)
    assert.equal(track.at(100, true).position, start)
    const arrival = (marker.index - start) * 30
    assert.equal(track.at(arrival).stop, marker)
    assert.equal(track.at(arrival + hold - 1).stop, marker)
    assert.equal(track.at(arrival + hold).stop, undefined)
  }
})

test('continuing on a partial arc skips completed stops and never wraps', () => {
  for (const [length, start] of [
    [365, 193],
    [91, 68],
    [2, 0],
    [365, 363],
  ]) {
    const track = replay(length, discover(sample(length)), start)
    assert.equal(track.at(-1).position, start)
    assert.ok(track.stops.every((s) => s.index > start))
    assert.deepEqual(track.at(track.duration + 1), { position: length - 1, done: true })
  }
})

test('the story traces the selected 28 days and its caption uses the same values', () => {
  const rows = sample()
  const [snow, temp, rain] = discover(rows)
  for (const stop of [snow, temp, rain]) {
    assert.equal(stop.values.length, 28)
    assert.equal(stop.values.at(-1), stop.kind === 'precip' ? stop.after / 14 : stop.after)
    assert.ok(series(stop).every((p) => Number.isFinite(p.height)))
    assert.doesNotMatch(symbol(stop.kind), /undefined/)
  }
  const day = (i) => 'day ' + (i + 1)
  assert.equal(detail(snow, day, true), 'The snow model reached 0.00 on day 15.')
  assert.equal(detail(temp, day, false), 'day 15 averaged 62.6°F.')
  assert.equal(detail(rain, day, true), 'Wet days rose from 0 to 14 (≥1 mm).')
  assert.equal(replay(rows.length, [snow, temp, rain], snow.index).stops[0], temp)
})

test('four distinct comparisons still fit the replay budget and produce readable marks', () => {
  const rows = sample()
  rows.forEach((d, i) => {
    d.air = { source: 'model', visibility: i < 115 ? 13000 : 2000 }
  })
  const events = discover(rows)
  assert.equal(events.length, 4)
  const track = replay(rows.length, events, 0)
  assert.ok(track.duration <= 41000)
  for (const event of events) {
    assert.doesNotMatch(
      symbol(event.kind) + detail(event, (i) => event.dates[i], true),
      /undefined|NaN|Infinity/,
    )
  }
})

test('ridge days and custom periods have matching labels and artwork', () => {
  const days = sample()
  days.forEach((d, i) => {
    d.mountainSnow = { cover: i < 105 ? 400 : null }
  })
  const events = discover(
    days,
    { selection: { periodDays: 10 }, precip: { wetDayMm: 2 }, enabled: { snow: false } },
    772,
  )
  const [ridge, temp, rain] = events
  assert.equal(comparison(ridge, true).delta, '−10 days')
  assert.equal(comparison(ridge, true).title, 'Ridge snow model')
  assert.equal(detail(ridge, String, true), '772 m above town · 10 → 0 days of cover')
  assert.match(detail(ridge, String, false), /2,533 ft/)
  assert.doesNotMatch(symbol(ridge.kind), /undefined|NaN/)
  assert.equal(detail(temp, String, true), '10 averaged 17.0°C.')
  assert.match(detail(rain, String, true), /0 to 10 \(≥2 mm\)/)
})
