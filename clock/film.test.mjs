import assert from 'node:assert/strict'
import test from 'node:test'
import { shiftDate } from './feed.mjs'
import { screenplay } from './film.mjs'
import { yearExtremes } from './stories.mjs'
import { storyContext, storyText } from '../seasons/story.mjs'

function fixture(kind, a, b, half = 14) {
  const days = Array.from({ length: half * 2 }, (_, i) => {
    const t = i < half ? a : b
    return {
      date: shiftDate('2025-12-22', i),
      source: 'fixture',
      reading: { t, low: i < 6 ? -0.1 : 0, high: t + 2 },
    }
  })
  const dates = days.map((d) => d.date)
  const event = {
    kind,
    source: 'fixture',
    dates,
    index: dates.length - 1,
    date: dates.at(-1),
    method: 'comparison',
    values: days.map((d) => d.reading.t),
    before: a,
    after: b,
    windows: [
      [dates[0], dates[half - 1]],
      [dates[half], dates.at(-1)],
    ],
    evidence: { threshold: 1, wetA: 2, wetB: 4 },
  }
  return { days, events: [event] }
}

test('the supporting fact uses the same six unrounded daily lows in the film and print', () => {
  const year = fixture('temperature', 3, 8)
  for (const metric of [false, true]) {
    const reel = screenplay(year, metric)
    const text = storyText(reel.event, metric, storyContext(reel.event, year))
    assert.equal(text.caption, 'Lows below ' + (metric ? '0°C' : '32°F') + ' · 0 days, down from 6.')
    assert.deepEqual(
      reel.change.days,
      year.days.map((d) => d.reading.low < 0),
    )
    assert.equal(reel.change.before, 6)
    assert.equal(reel.change.after, 0)
    assert.ok(reel.label.includes(text.caption))
    assert.equal(reel.event.date, year.days.at(-1).date)
  }
})

test('a mixed source, incomplete or ongoing day never supports the freezing claim', () => {
  for (const key of ['source', 'current', 'date', 'missing']) {
    const year = fixture('temperature', 3, 8)
    const day = year.days[3]
    if (key === 'missing') delete day.reading.high
    else day[key] = 'invalid'
    const reel = screenplay(year, false)
    assert.equal(reel.change, undefined)
    assert.deepEqual(reel.words.readings, ['37.4°F', '46.4°F'])
    assert.ok(!reel.label.includes('freezing'))
  }
})

test('hot days follow the local units and configured period length', () => {
  const year = fixture('temperature', 17, 25, 10)
  for (const [i, d] of year.days.entries()) Object.assign(d.reading, { low: 15, high: i < 10 ? 22 : 26.8 })
  const us = screenplay(year, false)
  assert.deepEqual([us.change.before, us.change.after], [0, 10])
  assert.ok(us.label.includes('Highs hit 80°F on 10 days, up from 0.'))
  assert.equal(screenplay(year, true).change, undefined)
})

test('daylight and total precipitation follow the rounded printed figures', () => {
  const light = screenplay(fixture('daylight', 12.34, 11.57), false)
  assert.deepEqual(light.words.readings, ['12h 20m', '11h 34m'])
  assert.equal(light.words.delta, '−46 min')
  const wet = screenplay(fixture('precip', 5, 32), true)
  assert.deepEqual(wet.words.readings, ['5 mm', '32 mm'])
  assert.match(wet.label, /5 mm.*32 mm/)
  assert.equal(wet.words.delta, '+27 mm')
})

test('no visible difference or unsupported model story falls back to a dated range', () => {
  const year = fixture('temperature', 12, 12)
  year.events.unshift({ kind: 'ridge' })
  for (const scene of [year, { days: year.days.slice(0, 1) }]) {
    const reel = screenplay(scene, true)
    assert.equal(reel.event, undefined)
    assert.equal(reel.day.date, scene.days[Math.floor((scene.days.length - 1) / 2)].date)
    assert.match(reel.label, /low .*°C, high .*°C/)
    assert.deepEqual(
      reel.figures,
      [reel.day.reading.low, reel.day.reading.high].map((n) => Math.round(n) + '°C'),
    )
  }
})

test('yearExtremes derives hottest, coldest, wettest and longest days from loaded records', () => {
  const days = [
    { date: '2026-01-10', length: 8.5, reading: { low: -4, high: 3, rain: 0 } },
    { date: '2026-06-21', length: 16.0, reading: { low: 14, high: 26, rain: 12.4 } },
    { date: '2026-08-05', length: 14.5, reading: { low: 18, high: 35, rain: 0 } },
  ]
  assert.deepEqual(
    yearExtremes(days).map(({ kind, date }) => [kind, date]),
    [
      ['hot', '2026-08-05'],
      ['cold', '2026-01-10'],
      ['wet', '2026-06-21'],
      ['daylight', '2026-06-21'],
    ],
  )
  assert.deepEqual(yearExtremes([days[0]]), [])
})
