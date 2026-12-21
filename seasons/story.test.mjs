import test from 'node:test'
import assert from 'node:assert/strict'
import { settings } from './event-settings.mjs'
import { discover } from './events.mjs'
import { storyText, storyContext } from './story.mjs'
import { daylight } from './scene.mjs'
import { shiftDate } from '../clock/feed.mjs'

// Synthetic local dates and readings exercise the language, not the detector.
function pair(kind, before, after, start = '2025-12-18', evidence = {}) {
  const dates = Array.from({ length: 28 }, (_, i) => shiftDate(start, i))
  return {
    kind,
    before,
    after,
    dates,
    evidence,
    index: 27,
    source: 'fixture',
    tier: 'comparison',
    method: 'comparison',
    values: dates.map((_, i) => (i < 14 ? before : after)),
    windows: [
      [dates[0], dates[13]],
      [dates[14], dates[27]],
    ],
  }
}

function temperatures(e) {
  return {
    days: e.values.map((t, i) => ({
      source: 'NASA POWER',
      temperatureSource: e.source,
      date: e.dates[i],
      reading: { t, low: t - 3, high: i === 0 || i >= 21 ? 26.8 : t + 3 },
    })),
  }
}

test('a warm January can be a local story, with no assumptions about hemisphere or recurrence', () => {
  const e = pair('temperature', 14, 19)
  const scene = temperatures(e)
  const context = storyContext(e, scene)
  const us = storyText(e, false, context)
  assert.equal(us.headline, 'January heats up')
  assert.equal(us.tag, 'Local comparison')
  assert.equal(us.measure, 'Avg. temp · +9.0°F')
  assert.equal(us.caption, 'Highs hit 80°F on 7 days, up from 1.')
  assert.deepEqual(us.periods, ['Dec 18–31', 'Jan 1–14'])
  const metric = storyText(e, true, context)
  assert.equal(metric.headline, us.headline)
  assert.equal(metric.caption, 'Jan 1 averaged 19.0°C.')
  assert.deepEqual(storyText(e, false, JSON.parse(JSON.stringify(context))), us)
  assert.equal(storyText(pair('temperature', 25, 30, '2026-01-06'), true).headline, 'Hotter days')
  assert.equal(storyText(pair('temperature', -24, -10, '2026-06-17'), true).headline, 'Cold eases')
  assert.equal(storyText(pair('temperature', 3, -3), true).headline, 'Below freezing')
})

test('daily extremes require matching sources, dates and plausible complete highs and lows', () => {
  const e = pair('temperature', 14, 19)
  for (const change of [
    (d) => (d.reading.high = null),
    (d) => (d.reading.low = 30),
    (d) => d.reading.t++,
    (d) => (d.temperatureSource = 'other'),
    (d) => (d.source = 'other'),
    (d) => (d.date = '2020-12-20'),
    (d) => (d.current = {}),
  ]) {
    const scene = temperatures(e)
    change(scene.days[4])
    const context = storyContext(e, scene)
    assert.deepEqual(storyText(e, false, context), storyText(e, false))
    assert.equal(storyText(e, false, context).headline, 'Warmer days')
  }
  const cold = pair('temperature', -2, 8)
  assert.equal(
    storyText(cold, true, storyContext(cold, temperatures(cold))).caption,
    'Lows below 0°C · 0 days, down from 14.',
  )
})

test('editorial settings tune only words and leave the evidence and selected dates intact', () => {
  const e = pair('temperature', 14, 19)
  const scene = temperatures(e)
  const narrative = { warmHighC: 30, minChangeFraction: 0.65 }
  scene.eventSettings = settings({ narrative })
  const tuned = storyText(e, false, storyContext(e, scene))
  assert.equal(tuned.headline, 'Warmer days')
  assert.doesNotMatch(tuned.caption, /80°F/)
  const days = Array.from({ length: 200 }, (_, i) => ({
    date: shiftDate('2026-01-01', i),
    source: 'fixture',
    reading: { t: i < 100 ? 2 : 22 },
  }))
  assert.ok(discover(days).length)
  assert.deepEqual(discover(days), discover(days, { narrative }))
  assert.throws(() => settings({ narrative: { warmHighC: 36 } }))
  assert.throws(() => settings({ narrative: { minChangeFraction: 1.1 } }))
})

test('daylight follows local geometry through the equinox, polar day and polar night', () => {
  const light = (latitude, start) => {
    const e = pair('daylight', 0, 0, start)
    e.values = e.dates.map((date) => daylight(latitude, date))
    const average = (a) => a.reduce((s, v) => s + v, 0) / a.length
    e.before = average(e.values.slice(0, 14))
    e.after = average(e.values.slice(14))
    return storyText(e, true)
  }
  assert.equal(light(52, '2026-03-06').headline, 'Day overtakes night')
  assert.equal(light(-52, '2026-03-06').headline, 'Night overtakes day')
  assert.equal(light(78, '2026-02-01').headline, 'Daylight returns')
  assert.equal(light(78, '2026-04-10').headline, 'Midnight sun')
  assert.equal(light(78, '2026-10-18').headline, 'Polar night')
})

test('precipitation separates a single wet day from frequent wet days without guessing rain or monsoon', () => {
  const e = pair('precip', 4, 100, undefined, { threshold: 2, wetA: 2, wetB: 14 })
  e.values = [2, 2, ...Array(12).fill(0), ...Array(13).fill(7), 9]
  assert.equal(storyText(e, true).headline, 'Wet every day')
  assert.equal(storyText(e, true).caption, 'Wet days rose from 2 to 14 (≥2 mm).')
  const peak = {
    ...e,
    method: 'concentration',
    tier: 'event',
    before: 0.2,
    values: [0.2, ...Array(26).fill(0), 100],
    evidence: { offset: 27, peak: 100, share: 100 / 100.2 },
  }
  const text = storyText(peak, true)
  assert.equal(text.headline, 'One very wet day')
  assert.doesNotMatch(text.caption, /100%|rain|monsoon/i)
})

test('a modeled thaw needs lag evidence and stays distinct from snow cover on the ridge', () => {
  const town = pair('snow', 0.82, 0.13)
  const ridge = pair('ridge', 14, 0, undefined, { rise: 772 })
  const thaw = { ...town, method: 'lag', tier: 'event', evidence: { from: 11, to: 17 } }
  assert.equal(storyText(thaw, false).headline, 'A thaw in town')
  assert.match(storyText(thaw, false).caption, /32°F on Dec 29/)
  assert.equal(storyText(town, false).headline, 'Snow retreats')
  assert.equal(storyText(town, false).measure, 'Town snow model · −0.69')
  assert.equal(storyText(ridge, true).measure, 'Ridge snow model · −14 days')
  assert.match(storyText(ridge, true).caption, /772 m above town/)
})

test('visibility does not infer smog and a satellite profile retains its reference year', () => {
  const air = pair('visibility', 23000, 3000)
  for (const source of ['Open-Meteo noon visibility', 'IEM VIDP']) {
    const text = storyText({ ...air, source }, true)
    assert.equal(text.measure, 'Avg. visibility · −20.0 km')
    assert.match(text.caption, /at noon/)
    assert.match(text.caption, source.startsWith('IEM') ? /reported/ : /modeled/)
    assert.doesNotMatch(text.headline + text.caption, /smog|pollution|fog|dust/i)
  }
  const green = storyText(pair('green', 0.5, 0.7), false)
  assert.match(green.caption, /2025 satellite profile/)
  assert.equal(green.measure, 'Seasonal NDVI · +0.20')
})
