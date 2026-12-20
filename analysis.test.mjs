import test from 'node:test'
import assert from 'node:assert/strict'
import { sampleDays } from './test/series.mjs'
import { backtest, bins, describe, fit, mean, regression, sampleMeans, score } from './analysis.mjs'
import { ensembleRows, parseForecast } from './live.mjs'

const series = sampleDays()
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} ≠ ${b}`)

test('backtests reject too little training history and include leap day', () => {
  assert.throws(() => backtest(series.slice(0, 365), 7, 365), /Insufficient training history/)
  const throughLeapDay = series.filter((d) => d.date <= '2024-03-01')
  for (const model of backtest(throughLeapDay, 7, 3)) {
    assert.deepEqual(
      model.rows.map((row) => row.date),
      ['2024-02-28', '2024-02-29', '2024-03-01'],
    )
  }
})
test('population moments, midrank ties and zero variance', () => {
  const s = describe([1, 2, 2, 3], 2)
  close(s.m, 2)
  close(s.s, Math.sqrt(0.5))
  close(s.rank, 50)
  close(s.z, 0)
  assert.equal(describe([5, 5], 5).z, null)
  const warm = describe(
    Array.from({ length: 30 }, (_, i) => i),
    29,
  )
  assert.equal(warm.below, 29)
  close(warm.rank, (100 * 29.5) / 30)
})
test('bins include the maximum exactly once and keep a fixed reference extent', () => {
  assert.deepEqual(bins([0, 1, 2, 3, 4], 2).counts, [2, 3])
  assert.deepEqual(bins([2, 3], 2, [0, 10]).counts, [2, 0])
})
test('least squares reproduces a line and handles flat data', () => {
  const model = regression([1, 2, 3], [7, 5, 3])
  close(model.r, -1)
  close(model.predict(4), 1)
  assert.equal(regression([4, 4], [1, 2]).r, null)
  close(regression([4, 4], [1, 2]).predict(9), 1.5)
})
test('simulation samples with replacement and respects sample size', () => {
  const seq = [0, 0.999, 0.4, 0.4]
  assert.deepEqual(
    sampleMeans([1, 5], 2, 2, () => seq.shift()),
    [3, 1],
  )
})
test('models reproduce constant series and use direct multi-day targets', () => {
  const trend = Array.from({ length: 180 }, (_, i) => i)
  for (const h of [1, 3, 7]) {
    for (const v of Object.values(fit(Array(180).fill(7), h))) close(v, 7)
    const p = fit(trend, h)
    close(p.persistence, 179)
    close(p.average, 176)
    close(p.linear, 179 + h)
    close(p.analog, 174)
  }
})
test('signed bias, MAE, RMSE and inclusive coverage use the same targets', () => {
  const s = score([
    { pred: 4, actual: 2, radius: 2 },
    { pred: 0, actual: 1, radius: 0 },
  ])
  close(s.bias, 0.5)
  close(s.mae, 1.5)
  close(s.rmse, Math.sqrt(2.5))
  close(s.coverage, 0.5)
})
test('changing future values cannot affect any fit or calibration at the cutoff', () => {
  for (const h of [1, 3, 7]) {
    const base = backtest(series, h, 30)
    const changed = backtest(
      series.map((d, i) => (i <= series.length - 30 - h ? d : { ...d, t: 200 })),
      h,
      30,
    )
    for (const model of base) {
      const a = model.rows[0],
        b = changed.find((s) => s.key === model.key).rows[0]
      assert.notEqual(a.actual, b.actual)
      close(a.pred, b.pred)
      close(a.radius, b.radius)
    }
  }
})
test('manual persistence forecast and rolling calibration agree over 365 targets', () => {
  const h = 7
  const result = backtest(series, h, 365).find((s) => s.key === 'persistence')
  for (const [i, row] of result.rows.entries()) {
    const origin = series.length - 365 + i - h
    close(row.pred, series[origin].t)
    const errors = Array.from({ length: 60 }, (_, k) =>
      Math.abs(series[origin - k].t - series[origin - k - h].t),
    ).sort((a, b) => a - b)
    close(row.radius, errors[47])
  }
  close(result.mae, mean(result.rows.map((r) => Math.abs(r.pred - r.actual))))
})
test('live dates use location time, reject stale results and preserve missing values', () => {
  const data = {
    timezone: 'America/Los_Angeles',
    current: { time: '2025-01-01T19:00', temperature_2m: 0 },
    daily: { time: ['2024-12-31', '2025-01-01', '2025-01-02'], temperature_2m_mean: [null, 0, 1] },
  }
  const result = parseForecast(data, 'Test', '01234', new Date('2025-01-02T03:00Z'))
  assert.equal(result.history.length, 1)
  assert.equal(result.history[0].t, null)
  assert.equal(result.outlook.length, 2)
  assert.equal(result.outlook[0].t, 0)
  assert.throws(() => parseForecast(data, 'Test', '01234', new Date('2025-01-03T03:00Z')), /out-of-date/)
})
test('ensemble uses complete runs, matching dates and interpolated percentiles', () => {
  const time = Array.from({ length: 8 }, (_, i) => '2024-01-0' + (i + 1))
  const daily = { time, temperature_2m_max: Array(8).fill(0) }
  for (let i = 1; i <= 9; i++) daily['temperature_2m_max_member0' + i] = Array(8).fill(i)
  daily.temperature_2m_max_member10 = [100, 100, 100, 100, null, 100, 100, 100]
  const r = ensembleRows(daily, time)[0]
  assert.equal(r.values.length, 10)
  close(r.median, 4.5)
  close(r.hi, 8.1)
  close(r.lo, 0.9)
  assert.throws(() => ensembleRows(daily, time.slice().reverse()))
  assert.throws(() => ensembleRows({ time }, time))
})
test('higher interval targets never narrow a band or change a point forecast', () => {
  const tests = [50, 80, 95].map((target) => backtest(series, 3, 90, target))
  for (const [i, model] of tests[0].entries()) {
    for (const [j, row] of model.rows.entries()) {
      const mid = tests[1][i].rows[j],
        high = tests[2][i].rows[j]
      assert.ok(row.radius <= mid.radius && mid.radius <= high.radius)
      close(row.pred, high.pred)
    }
  }
})
test('five models handle seasonal, flat, trending, alternating and spiky series at each horizon', () => {
  const inputs = [
    series,
    sampleDays(() => 0),
    sampleDays((i) => i / 10),
    sampleDays((i) => (i % 2 ? 20 : -20)),
    sampleDays((i) => (i % 31 ? 0 : 50)),
  ]
  for (const days of inputs) {
    for (const horizon of [1, 3, 7]) {
      const results = backtest(days, horizon, 365)
      assert.equal(results.length, 5)
      for (const m of results) {
        assert.ok(m.rows.every((row) => Number.isFinite(row.pred) && Number.isFinite(row.radius)))
        assert.ok(m.mae <= m.rmse + 1e-9 && m.coverage >= 0 && m.coverage <= 1)
        assert.equal(m.rows.at(-1).date, days.at(-1).date)
      }
    }
  }
})

import { locations, nearDate, shiftDate, pairedHighs, historyFor } from './live.mjs'
import { fan, wheelOffset, wheel } from './charts.mjs'

test('climate window wraps New Year and includes February 29 only when it occurs', () => {
  const reference = Array.from({ length: 10958 }, (_, i) => ({ date: shiftDate('1991-01-01', i), high: i }))
  assert.equal(reference.at(-1).date, '2020-12-31')
  assert.equal(nearDate(reference, '2026-01-01').length, 450)
  assert.equal(nearDate(reference, '2024-02-29').length, 428)
  assert.equal(nearDate(reference, '2026-02-21').length, 450)
})
test('fixed-lead verification excludes partial days and compares common dates', () => {
  const reference = [
    { date: '2025-02-01', high: 1 },
    { date: '2025-02-02', high: 2 },
    { date: '2025-02-03', high: 3 },
  ]
  const hourly = {
    time: reference.flatMap((d) =>
      Array.from({ length: 24 }, (_, i) => d.date + 'T' + String(i).padStart(2, '0') + ':00'),
    ),
  }
  for (const h of [1, 3, 7])
    hourly['temperature_2m_previous_day' + h] = hourly.time.map((_, i) => (i % 24) - h)
  hourly.temperature_2m_previous_day3[12] = null
  hourly.time.splice(-2)
  assert.deepEqual(pairedHighs(reference, hourly), [
    { date: '2025-02-02', actual: 2, predictions: [22, 20, 16] },
  ])
})
test('location lookup keeps leading zeros and disambiguates city names', async (t) => {
  const response = (data) => new Response(JSON.stringify(data))
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/us/02139'))
      return response({
        places: [
          { 'place name': 'Cambridge', 'state abbreviation': 'MA', latitude: '42.36', longitude: '-71.1' },
        ],
      })
    return response({
      results: [
        { name: 'Paris', country: 'France', latitude: 48.85, longitude: 2.35 },
        { name: 'Paris', country: 'United States', admin1: 'Texas', latitude: 33.66, longitude: -95.55 },
      ],
    })
  })
  assert.equal((await locations('02139'))[0].zip, '02139')
  assert.equal((await locations('Paris')).length, 2)
  assert.equal((await locations('Paris, France'))[0].latitude, 48.85)
})
test('history requests end eight days before the location date and need contiguous means', async (t) => {
  const time = Array.from({ length: 735 }, (_, i) => shiftDate('2026-04-01', i - 742))
  const daily = { time }
  for (const k of [
    'temperature_2m_mean',
    'temperature_2m_min',
    'temperature_2m_max',
    'wind_speed_10m_mean',
    'precipitation_sum',
  ])
    daily[k] = time.map(() => 1)
  const p = { outlook: [{ date: '2026-04-01' }], latitude: 0, longitude: 0, timezone: 'UTC' }
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(new URL(url).searchParams.get('end_date'), '2026-03-24')
    return new Response(JSON.stringify({ daily }))
  })
  assert.equal((await historyFor(p)).length, 735)
  daily.temperature_2m_mean[40] = null
  await assert.rejects(historyFor(p), /Incomplete/)
})
test('rolling wheel places January first, renders extreme temperatures and draws 365 spokes', () => {
  const days = series
    .slice(-365)
    .map((d, i) => ({ ...d, low: i === 0 ? -55 : d.low, high: i === 364 ? 49 : d.high }))
  assert.equal(days[wheelOffset(days)].date.slice(5), '01-01')
  const svg = wheel(days, 364, false)
  assert.equal(svg.match(/class="range"/g).length, 365)
  assert.doesNotMatch(svg, /NaN|Infinity|undefined/)
})

test('one forecast plot overlays all complete member paths, both ranges and eight daily medians', () => {
  const time = series.slice(-8).map((d) => d.date)
  const daily = { time }
  for (let i = 0; i < 31; i++)
    daily['temperature_2m_max_member' + i] = series.slice(-8).map((d) => d.high - i / 10)
  const days = ensembleRows(daily, time)
  for (const width of [292, 600]) {
    const chart = fan(days, width, (x) => x * 1.8 + 32)
    assert.equal(chart.match(/class="member"/g).length, 31)
    assert.equal(chart.match(/class="mark"/g).length, 8)
    for (const cls of ['inner', 'outer', 'observed']) assert.ok(chart.includes('class="' + cls + '"'))
    assert.doesNotMatch(chart, /NaN|undefined|Infinity/)
  }
})

test('daily archive reuse requires matching coordinates, timezone and local date window', async (t) => {
  const archive = sampleDays()
  const location = { latitude: 48.85, longitude: 2.35 }
  const recent = { archive, location, timezone: 'Europe/Paris' }
  const tomorrow = shiftDate(archive.at(-1).date, 9)
  const point = {
    ...location,
    timezone: recent.timezone,
    outlook: [{ date: shiftDate(tomorrow, -1) }],
  }
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ reason: 'Daily API request limit exceeded.' }, { status: 429 }),
  )
  assert.equal(await historyFor(point, undefined, recent), archive)
  assert.equal(request.mock.callCount(), 0)
  for (const change of [
    { latitude: 49 },
    { longitude: 3 },
    { timezone: 'UTC' },
    { outlook: [{ date: tomorrow }] },
  ]) {
    await assert.rejects(historyFor({ ...point, ...change }, undefined, recent), { limit: 'daily' })
  }
  assert.equal(request.mock.callCount(), 4)
})
