import test from 'node:test'
import assert from 'node:assert/strict'
import { shiftDate } from './live.mjs'
import { evaluation, evaluate, leads, readRuns, readReference, matchedDays, score } from './verification.mjs'

// Synthetic temperatures are confined to these tests. No network or current clock required.
const point = { latitude: 42.04, longitude: -87.63 }
const grid = { latitude: 42, longitude: -87.75 }
const makeJob = () => evaluation(point, '2024-03-10')
const time = (date) => date + 'T00:00:00Z'
function fixture(batch) {
  const forecasts = []
  for (let d = shiftDate(batch.initTimesAfter, 1); time(d) < batch.initTimesBefore; d = shiftDate(d, 1)) {
    forecasts.push({
      initTime: time(d),
      leadTimeHours: [24, 72, 168],
      validTimes: leads.map((h) => time(shiftDate(d, h))),
      ensembleMembers: Array.from({ length: 31 }, (_, member) => ({
        member,
        data: { temperature_2m: leads.map((h) => 30 - member + h) },
      })),
    })
  }
  return {
    dataProduct: { id: 'noaa-gefs-forecast-35-day' },
    point: { selected: grid },
    variables: { temperature_2m: { unit: 'degree_Celsius' } },
    forecasts,
  }
}
function era(dates) {
  return {
    ...grid,
    utc_offset_seconds: 0,
    hourly_units: { temperature_2m: '°C' },
    hourly: {
      time: dates.map((d) => d + 'T00:00'),
      temperature_2m: dates.map(() => 16),
    },
  }
}

test('exclusive queries cover exactly 96 runs for 90 common target dates across leap day and New Year', () => {
  const job = makeJob()
  assert.equal(job.dates.at(-1), '2024-03-02')
  assert.ok(job.dates.includes('2024-02-29'))
  assert.ok([10, 11].includes(job.batches.length))
  for (const batch of job.batches) {
    const { runs } = readRuns(fixture(batch), point, batch)
    assert.ok(runs.size <= 10)
    for (const [date, row] of runs) {
      assert.ok(!job.runs.has(date))
      job.runs.set(date, row)
    }
  }
  assert.equal(job.runs.size, 96)
  job.reference = readReference(era(job.dates), grid)
  const days = matchedDays(job)
  assert.equal(days.filter(Boolean).length, 90)
  assert.deepEqual(
    days[0].forecasts.map((xs) => xs[15]),
    [16, 18, 22],
  )
  delete job.runs.get(shiftDate(job.dates[0], -7))[7]
  job.reference.delete(job.dates[1])
  for (const lead of leads) assert.equal(score(matchedDays(job), lead, 80).n, 88)
})

test('rejects incorrect grids, timestamps, products, units and incomplete or duplicate member IDs', () => {
  const batch = makeJob().batches[0]
  const result = fixture(batch)
  const read = () => readRuns(result, point, batch)
  const [a, b, c, d] = result.forecasts
  a.ensembleMembers[0].member = 1
  b.ensembleMembers.pop()
  c.ensembleMembers[5].data.temperature_2m[0] = null
  d.validTimes[2] = d.validTimes[0]
  const { runs } = read()
  assert.equal(runs.size, 8)
  assert.deepEqual(Object.keys(runs.get(c.initTime.slice(0, 10))), ['3', '7'])
  assert.deepEqual(Object.keys(runs.get(d.initTime.slice(0, 10))), ['1', '3'])
  assert.throws(() => readRuns(result, { ...point, latitude: 10 }, batch))
  assert.throws(() => readRuns({ ...result, dataProduct: { id: 'wrong' } }, point, batch))
  assert.throws(() => readRuns({ ...result, variables: {} }, point, batch))
  d.initTime = d.initTime.replace('T00', 'T06')
  assert.throws(read)
})

test('ERA5 checks the grid and retains only numeric temperatures at midnight UTC, including zero', () => {
  const result = era(makeJob().dates)
  result.hourly.temperature_2m[0] = 0
  result.hourly.temperature_2m[1] = null
  result.hourly.time[2] = result.hourly.time[2].replace('T00', 'T01')
  const reference = readReference(result, grid)
  assert.equal(reference.size, 88)
  assert.equal(reference.values().next().value, 0)
  assert.throws(() => readReference(result, point))
  assert.throws(() => readReference({ ...result, utc_offset_seconds: 3600 }, grid))
  assert.throws(() => readReference({ ...result, hourly_units: { temperature_2m: '°F' } }, grid))
})

test('coverage includes boundaries, excludes gaps, interpolates ranks and keeps bias separate from absolute error', () => {
  const xs = Array.from({ length: 31 }, (_, i) => i)
  const days = [3, 27, 2, 29].map((actual) => ({ actual, forecasts: [xs, xs, xs] }))
  days.push(null)
  const result = score(days, 3, 80)
  assert.deepEqual(
    result.rows.map((r) => r?.outcome),
    ['inside', 'inside', 'below', 'above', undefined],
  )
  assert.equal(result.coverage, 50)
  assert.equal(result.width, 24)
  assert.equal(result.mae, 12.75)
  assert.equal(result.bias, -0.25)
  assert.equal(score(days, 3, 50).rows[0].low, 7.5)
  assert.equal(score(days, 3, 90).rows[0].high, 28.5)
  assert.equal(score([null], 3, 80).coverage, null)
})

test('on-demand requests match grid, bound concurrency, preserve good batches and retry only failures', async (t) => {
  const job = makeJob()
  let post = 0,
    get = 0,
    inflight = 0,
    max = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!options.body) {
      get++
      const p = new URL(url).searchParams
      assert.equal(p.get('latitude'), '42')
      assert.equal(p.get('longitude'), '-87.75')
      assert.equal(p.get('elevation'), 'nan')
      assert.equal(p.get('cell_selection'), 'nearest')
      assert.equal(p.get('timezone'), 'UTC')
      return Response.json(era(job.dates))
    }
    const [q] = JSON.parse(options.body).queries
    assert.deepEqual(q.location, point)
    if (++post === 1) return new Response(null, { status: 500 })
    max = Math.max(max, ++inflight)
    await new Promise((resolve) => setImmediate(resolve))
    inflight--
    return Response.json({ results: [fixture(q)] })
  })
  const run = () => evaluate(job, new AbortController().signal, () => {})
  await run()
  assert.ok(job.problem)
  assert.equal(job.completed.size, job.batches.length - 1)
  // The first missing block invalidates 14 target dates across the three leads.
  assert.equal(matchedDays(job).filter(Boolean).length, 76)
  await run()
  await run()
  assert.equal(job.problem, '')
  assert.equal(post, job.batches.length + 1)
  assert.equal(get, 1)
  assert.equal(max, 5)
  assert.equal(matchedDays(job).filter(Boolean).length, 90)
})
for (const status of [429, 503]) {
  test(`archive HTTP ${status} halts queued requests and produces no fake score`, async (t) => {
    const job = makeJob()
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status }))
    await evaluate(job, new AbortController().signal, () => {})
    assert.equal(fetch.mock.callCount(), 5)
    assert.match(job.problem, /busy/)
    assert.equal(score(matchedDays(job), 1, 80).coverage, null)
  })
}
test('a late response after changing location cannot publish old results', async (t) => {
  const job = makeJob(),
    controller = new AbortController()
  let changes = 0
  t.mock.method(globalThis, 'fetch', async () => Response.json({ results: [fixture(job.batches[0])] }))
  const work = evaluate(job, controller.signal, () => changes++)
  controller.abort()
  await work
  assert.equal(job.runs.size, 0)
  assert.equal(changes, 0)
})

test('resuming a partial evaluation keeps completed batches and reproduces every score', async (t) => {
  const job = makeJob()
  const expected = makeJob()
  expected.reference = readReference(era(job.dates), grid)
  for (const batch of job.batches) {
    const { runs } = readRuns(fixture(batch), point, batch)
    for (const [date, steps] of runs) expected.runs.set(date, steps)
  }
  const first = new AbortController()
  const requested = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!options.body) return Response.json(era(job.dates))
    const [query] = JSON.parse(options.body).queries
    requested.push(query.initTimesBefore)
    return Response.json({ results: [fixture(query)] })
  })
  await evaluate(job, first.signal, () => {
    if (job.completed.size === 3) first.abort()
  })
  assert.equal(job.completed.size, 3)
  const missing = job.batches.filter((b) => !job.completed.has(b))
  requested.length = 0
  await evaluate(job, new AbortController().signal, () => {})
  assert.deepEqual(requested, missing.map((b) => b.initTimesBefore))
  const actualDays = matchedDays(job)
  const expectedDays = matchedDays(expected)
  for (const lead of leads) {
    for (const band of [50, 80, 90]) {
      assert.deepEqual(score(actualDays, lead, band), score(expectedDays, lead, band))
    }
  }
})

test('a delayed or unavailable reference can resume with all 96 NOAA runs already loaded', async (t) => {
  const job = makeJob()
  let asks = 0,
    posts = 0
  const controller = new AbortController()
  let release
  const waiting = new Promise((resolve) => {
    release = resolve
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.body) {
      posts++
      return Response.json({ results: [fixture(JSON.parse(options.body).queries[0])] })
    }
    asks++
    if (asks === 1) await waiting
    if (asks === 2) return new Response(null, { status: 503 })
    return Response.json(era(job.dates))
  })
  await evaluate(job, controller.signal, () => {
    if (job.completed.size === job.batches.length) {
      controller.abort()
      release()
    }
  })
  assert.equal(job.reference, undefined)
  const retry = () => evaluate(job, new AbortController().signal, () => {})
  await retry()
  assert.match(job.problem, /ERA5/)
  await retry()
  assert.equal(matchedDays(job).filter(Boolean).length, 90)
  assert.equal(posts, job.batches.length)
  assert.equal(asks, 3)
})
