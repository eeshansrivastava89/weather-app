import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { backtest } from '../analysis.mjs'
import { shiftDate } from '../live.mjs'
import { geometry, hit } from './dial.mjs'
import { adjustWindow, evaluate, methods, notebook } from './forecast.mjs'
import { climate, daylight, lesson } from './weather.mjs'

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
      assert.equal(hit(row.to[0] - 310, row.to[1] - 310, g), i)
      if (row.date.endsWith('01-01')) assert.ok(Math.abs(row.a) < 0.01)
      if (row.date.endsWith('04-01')) assert.ok(Math.abs(row.a - Math.PI / 2) < 0.03)
    }
  }
})
test('daylight follows the hemisphere and handles polar days', () => {
  const june = '2026-06-21'
  assert.equal(daylight(0, june), 12)
  assert.equal(daylight(80, june), 24)
  assert.equal(daylight(-80, june), 0)
  assert.ok(daylight(45, june) > daylight(45, '2026-12-21'))
})
test('lesson hides the next day and bounds both ends of the available history', () => {
  const mid = lesson(days, days[175].date)
  assert.equal(mid.rows.at(-1), days[176])
  assert.equal(mid.count, 90)
  assert.equal(lesson(days, '2027-01-01').rows.at(-1), days.at(-1))
  const early = lesson(days, days[0].date)
  assert.equal(early.count, 2)
  assert.equal(evaluate(early.rows, early.count, 7, 30).tests[0].pred.persistence, days[29].t)
  assert.throws(() => evaluate(early.rows, early.count + 1, 7, 30), /Insufficient/)
})
test('90-day scores agree with the existing backtest for all three horizons', () => {
  for (const h of [1, 3, 7]) {
    const models = backtest(days, h, 90)
    const { scores, tests } = evaluate(days, 90, h, 7)
    for (const m of models) {
      assert.equal(scores[m.key], m.mae)
      assert.deepEqual(
        tests.map((t) => t.pred[m.key]),
        m.rows.map((t) => t.pred),
      )
      assert.deepEqual(
        tests.map((t) => t.date),
        m.rows.map((t) => t.date),
      )
    }
    assert.equal(evaluate(days, 90, h, 1).scores.average, scores.persistence)
  }
})
test('changing all temperatures after the forecast cutoff cannot alter any prediction', () => {
  for (const h of [1, 3, 7]) {
    const pred = (rows) => evaluate(rows, 90, h, 30).tests.at(-1).pred
    assert.deepEqual(pred(days), pred(days.map((d, i) => (i >= days.length - h ? { ...d, t: 100 } : d))))
  }
})
test('standalone Python reproduces the selected day and average error for five models in both units', () => {
  const scripts = [],
    expected = []
  for (const rows of [days, days.slice(-90), days.slice(-38)]) {
    const { count } = lesson(rows, rows.at(-1).date)
    for (const h of [1, 3, 7]) {
      const results = evaluate(rows, count, h, h === 7 ? 30 : 7)
      for (const key of Object.keys(methods))
        for (const metric of [false, true]) {
          const i = metric ? 0 : count - 1
          const { source, model, score } = notebook(rows, results, key, i, metric)
          assert.ok(source.includes(model) && source.includes(score))
          scripts.push(source.replace('print(round(forecast, 1), round(mae, 2))', 'print(forecast,mae)'))
          const t = results.tests[i].pred[key]
          expected.push([metric ? t : t * 1.8 + 32, results.scores[key] * (metric ? 1 : 1.8)])
        }
    }
  }
  const actual = execFileSync('python3', ['-'], { input: scripts.join('\n'), encoding: 'utf8' })
    .trim()
    .split('\n')
  assert.equal(actual.length, expected.length)
  actual.forEach((line, i) =>
    line
      .split(' ')
      .map(Number)
      .forEach((x, j) =>
        assert.ok(Math.abs(x - expected[i][j]) < 1e-8, i + ' ' + line + ' vs ' + expected[i]),
      ),
  )
})
test('an archive limit leaves the missing arc blank and excludes today from learning', async (t) => {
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
  assert.equal(c.era, false)
  assert.equal(c.samples.at(-1).date, shiftDate(date, -1))
  assert.equal(lesson(c.samples, date).count, 54)
})

test('fast window changes preserve every forecast cutoff, model and score', () => {
  for (const h of [1, 3, 7]) {
    const board = evaluate(days, 90, h, 7)
    for (const w of [1, 30, 12, 7]) {
      adjustWindow(days, board, w)
      assert.deepEqual(board, evaluate(days, 90, h, w))
    }
  }
})
