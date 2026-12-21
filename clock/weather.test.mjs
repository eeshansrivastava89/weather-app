import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shiftDate } from './feed.mjs'
import { geometry, hit, markerPosition } from './dial.mjs'
import { daylight } from '../seasons/scene.mjs'
import { climate } from './weather.mjs'

// Deterministic test data never enters the browser.
function series(date, length) {
  return Array.from({ length }, (_, i) => {
    const t = Math.sin(i / 20) * 7 + (i % 13)
    return { date: shiftDate(date, i), t, low: t - 4, high: t + 6, rain: i % 5 }
  })
}
const days = series('2025-12-23', 365)

test('January is north and each day round-trips through pointer coordinates, even on partial clocks', () => {
  for (const rows of [days, series('2026-04-01', 91), series('2025-11-30', 70)]) {
    const g = geometry(rows)
    for (const [i, row] of g.rows.entries()) {
      const [x, y] = markerPosition(row)
      assert.equal(hit(x, y, g), i)
      assert.equal(hit(row.to[0] - 310, row.to[1] - 310, g), i)
      if (row.date.endsWith('01-01')) assert.ok(Math.abs(row.a) < 0.01)
      if (row.date.endsWith('04-01')) assert.ok(Math.abs(row.a - Math.PI / 2) < 0.03)
    }
  }
})
test('daylight follows the hemisphere and handles polar days', () => {
  const june = '2026-06-21'
  assert.equal(Math.round(daylight(0, june) * 60), 727)
  assert.equal(Math.round(daylight(47.60621, june) * 60), 959)
  assert.equal(daylight(80, june), 24)
  assert.equal(daylight(-80, june), 0)
  assert.ok(daylight(45, june) > daylight(45, '2026-12-21'))
})
test('an archive limit leaves the missing arc blank and preserves today', async (t) => {
  const date = new Date().toISOString().slice(0, 10)
  const rows = series(shiftDate(date, -90), 91)
  const daily = { time: rows.map((d) => d.date) }
  for (const [name, key] of Object.entries({
    temperature_2m_mean: 't',
    temperature_2m_min: 'low',
    temperature_2m_max: 'high',
    precipitation_sum: 'rain',
  }))
    daily[name] = rows.map((d) => d[key])
  t.mock.method(globalThis, 'fetch', async (url) =>
    String(url).startsWith('https://api.open-meteo.com/')
      ? Response.json({ current: { time: date + 'T00:00', temperature_2m: 20 }, timezone: 'UTC', daily })
      : Response.json({ reason: 'Daily limit' }, { status: 429 }),
  )
  const c = await climate({ latitude: 25, longitude: 30, place: 'Test' }, new AbortController().signal)
  assert.equal(c.days.length, 91)
  assert.equal(c.full, false)
  assert.equal(c.samples.at(-1).date, date)
})
