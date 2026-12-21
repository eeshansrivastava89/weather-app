import test from 'node:test'
import assert from 'node:assert/strict'
import { view } from './geography.mjs'
import { mountainScores, skyline } from './terrain.mjs'
import { mountainSnow, ridgeTemperature, visibleRise } from './snow.mjs'
import { seasons } from './year.mjs'
import { shiftDate } from '../clock/feed.mjs'

test('a broad ridge rotates the view through every compass sector, including across north', () => {
  for (let bearing = 0; bearing < 360; bearing += 15) {
    const rad = (bearing * Math.PI) / 180
    const hill = (x, y) =>
      700 + 1900 * Math.exp(-((x - 15000 * Math.sin(rad)) ** 2 + (y + 15000 * Math.cos(rad)) ** 2) / 30000000)
    const scores = mountainScores(hill)
    assert.equal(view(() => 10, scores).bearing, bearing)
    assert.equal(view(null, scores).bearing, bearing)
  }
})

test('flat and missing DEMs keep the shoreline or inland fallback, ignoring noise and sea floor', () => {
  for (const height of [
    null,
    () => null,
    () => 2200,
    (x) => (x < 0 ? -400 : 0),
    (x, y) => 8 * Math.sin(x + y),
  ]) {
    const scores = mountainScores(height)
    assert.equal(view(() => 10, scores).bearing, 90)
    assert.equal(view((x) => (x > 0 ? 80 : 10), scores).bearing, 270)
  }
})

test('camera favors the distant range over an equally steep nearby bluff', () => {
  const survey = (x, y) =>
    x > 3000 && Math.abs(y) < 1100 ? 300 : x < -17000 && Math.abs(y) < 6300 ? 1700 : 0
  assert.equal(view(null, mountainScores(survey)).bearing, 270)
})

test('crest height follows the maximum angle, excludes hidden peaks and uses rise from town', () => {
  const highland = (x) => 2600 + (x > 10500 ? 1600 : x > 6200 ? 1300 : 0)
  const { terrain, rises } = skyline(highland, 90)
  assert.equal(rises[1][72], 1300)
  assert.ok(terrain[1][72] > terrain[2][72])
  assert.equal(
    visibleRise(
      [
        [0.12, 0.02],
        [0.04, 0.08],
      ],
      [
        [600, 100],
        [1800, 850],
      ],
    ),
    850,
  )
  assert.equal(visibleRise(null, null), 0)
})

test('snow needs precipitation and cold, survives dry cold days and melts from lower bands first', () => {
  const update = mountainSnow([[2000]])
  assert.equal(update({ rain: 0, t: -10 }).trace, null)
  assert.equal(update({ rain: 20, t: 18 }).trace, null)
  const storm = update({ rain: 24, t: 6.5 })
  assert.ok(storm.trace > 500 && storm.trace < 1000)
  assert.ok(storm.cover > storm.trace && storm.cover < 1100)
  assert.deepEqual(update({ rain: 0, t: -4 }), storm)
  assert.deepEqual(update(null), storm)
  assert.ok(update({ rain: 0, t: 13 }).cover > storm.cover)
  assert.equal(update({ rain: 0, t: 26 }).trace, null)
  assert.equal(ridgeTemperature(5, 2000), -8)
  assert.equal(mountainSnow(null)({ rain: 100, t: -10 }), null)
  assert.equal(mountainSnow([[0]])({ rain: 100, t: -10 }), null)
  assert.equal(mountainSnow([[120]])({ rain: 20, t: 4 }).trace, null)
})

test('the same weather drives both hemispheres and a live forecast never paints mountain snow', () => {
  const days = Array.from({ length: 40 }, (_, i) => ({
    date: shiftDate('2026-01-01', i),
    rain: i === 39 ? 50 : 0,
    t: 5,
    high: 9,
    low: 1,
  }))
  const data = { samples: days, rises: [[2000]], weather: { current: { is_day: 1 } } }
  for (const lat of [46, 0, -46]) {
    const year = seasons(days, lat, data)
    assert.equal(year.at(-1).mountainSnow.trace, null)
    const history = seasons(days, lat, { ...data, weather: null })
    assert.ok(history.at(-1).mountainSnow.cover > 0)
    assert.equal(history.at(-1).snow, 0)
  }
})
