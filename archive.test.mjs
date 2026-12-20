import test from 'node:test'
import assert from 'node:assert/strict'
import worker, { dataset, Dataset, retrieve, WriteBudget } from './worker/index.mjs'
import { archiveUrl, historyFields, shiftDate, sourceUrl } from './live.mjs'
import { evaluationWindow, readRuns, leads } from './verification.mjs'

const point = { latitude: 40.7484, longitude: -73.9967, timezone: 'America/New_York' }
const now = new Date('2026-01-01T02:00:00Z')
const end = '2025-12-23'
const url = archiveUrl('history', point, end)
const query = dataset(url, now)
const origin = 'https://weather.eeshans.com'

function archive(start, end, value = 10) {
  const time = []
  for (let d = start; d <= end; d = shiftDate(d, 1)) time.push(d)
  const daily = { time }
  for (const name of historyFields.split(',')) daily[name] = time.map(() => value)
  return { daily, daily_units: { temperature_2m_max: '°C' }, utc_offset_seconds: -18000 }
}
const full = () => archive(shiftDate(end, -734), end)
function memory() {
  const values = new Map()
  return {
    get: (k) => values.get(k),
    put: (k, v) => values.set(k, v),
    transaction(fn) {
      return fn(this)
    },
  }
}
function fixture(allowed = true) {
  const cache = new Map()
  const env = {
    CACHE: {
      get: (key) => cache.get(key),
      put(key, body, metadata) {
        cache.set(key, { ...metadata, text: () => body, json: () => JSON.parse(body) })
      },
    },
    BUDGET: { getByName: () => ({ fetch: () => ({ ok: allowed }) }) },
  }
  const ctx = { storage: memory(), waitUntil() {} }
  const instance = new Dataset(ctx, env)
  const ask = (q = query) =>
    instance.fetch(new Request('https://internal/', { method: 'POST', body: JSON.stringify(q) }))
  return { cache, ask, env, ctx }
}
test('only allow the site, fixed routes, exact parameters, and local calendar windows', async () => {
  assert.equal((await worker.fetch(new Request(url))).status, 403)
  assert.equal((await worker.fetch(new Request(url, { method: 'POST', headers: { origin } }))).status, 405)
  for (const bad of [
    url + '&url=http://invalid',
    url + '&end=' + end,
    url.replace(end, '2025-12-24'),
    url.replace('history', 'anything'),
    url.replace('40.7484', '99'),
    url.replace('-73.9967', 'NaN'),
    url.replace('America%2FNew_York', 'Bad%2FPlace'),
  ])
    assert.throws(() => dataset(bad, now))
  assert.notEqual(query.key, dataset(url.replace('40.7484', '40.74841'), now).key)
  assert.notEqual(query.key, dataset(url.replace('America%2FNew_York', 'America%2FChicago'), now).key)
  const grid = { latitude: 40.75, longitude: -74 }
  const reference = dataset(archiveUrl('reference', grid, '2025-12-24'), now)
  const params = new URL(sourceUrl(reference.kind, reference.point, reference.end)).searchParams
  assert.equal(params.get('timezone'), 'UTC')
  assert.equal(params.get('elevation'), 'nan')
  assert.equal(params.get('cell_selection'), 'nearest')
  assert.equal(params.get('start_date'), '2025-09-26')
})

test('100 concurrent readers share one fetch, identical bytes and a durable hit after restart', async (t) => {
  const { ask, cache, env, ctx } = fixture()
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(full()))
  const readers = await Promise.all(Array.from({ length: 100 }, () => ask()))
  assert.equal(readers.filter((r) => r.headers.get('X-Weather-Cache') === 'JOIN').length, 99)
  assert.equal(new Set(await Promise.all(readers.map((r) => r.text()))).size, 1)
  assert.equal(cache.size, 1)
  assert.equal((await new Dataset(ctx, env).load(query)).mode, 'HIT')
  assert.equal(fetch.mock.callCount(), 1)
})

test('daily rollover fetches just new days and 60 revised days and preserves the full window', async (t) => {
  const { ask } = fixture()
  const next = shiftDate(end, 1)
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    const q = new URL(url).searchParams
    return Response.json(archive(q.get('start_date'), q.get('end_date'), q.get('end_date') === end ? 1 : 2))
  })
  await ask()
  const res = await ask({ ...query, end: next })
  assert.equal(res.headers.get('X-Weather-Cache'), 'UPDATE')
  const { daily } = await res.json()
  assert.deepEqual(daily.time, archive(shiftDate(next, -734), next).daily.time)
  assert.deepEqual(daily.temperature_2m_max, [...Array(674).fill(1), ...Array(61).fill(2)])
  assert.equal(new URL(fetch.mock.calls[1].arguments[0]).searchParams.get('start_date'), shiftDate(end, -59))
})

test('a change of grid or UTC offset discards the incremental merge and refreshes all days', async (t) => {
  const { ask } = fixture()
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    const q = new URL(url).searchParams
    const result = archive(q.get('start_date'), q.get('end_date'))
    if (q.get('end_date') !== end) result.utc_offset_seconds = -14400
    return Response.json(result)
  })
  await ask()
  assert.equal((await ask({ ...query, end: shiftDate(end, 1) })).headers.get('X-Weather-Cache'), 'MISS')
  assert.equal(fetch.mock.callCount(), 3)
})

test('no negative or partial response enters R2 and Retry-After suppresses repeated fetches', async (t) => {
  const { ask, cache } = fixture()
  const incomplete = full()
  incomplete.daily.temperature_2m_mean[0] = null
  const answers = [
    Response.json({}),
    Response.json(incomplete),
    Response.json({ reason: 'Daily API limit' }, { status: 429, headers: { 'Retry-After': '120' } }),
  ]
  const fetch = t.mock.method(globalThis, 'fetch', async () => answers.shift())
  assert.equal((await ask()).status, 502)
  assert.equal((await ask()).headers.get('X-Weather-Cache'), 'BYPASS')
  assert.equal((await ask()).status, 429)
  const retry = await ask()
  assert.equal(retry.status, 429)
  assert.match((await retry.json()).reason, /daily/i)
  assert.ok(Number(retry.headers.get('Retry-After')) > 0)
  assert.equal(fetch.mock.callCount(), 3)
  assert.equal(cache.size, 0)
})

test('a full write budget stops storage and preserves valid results', async (t) => {
  const storage = memory()
  const gate = new WriteBudget({ storage })
  const reserve = (bytes) => gate.fetch(new Request('https://internal/' + bytes))
  assert.equal((await reserve(200000000)).status, 204)
  assert.equal((await reserve(1)).status, 429)
  storage.put('usage', { date: new Date().toISOString().slice(0, 10), count: 20000, bytes: 1 })
  assert.equal((await reserve(1)).status, 429)
  const { ask, cache } = fixture(false)
  t.mock.method(globalThis, 'fetch', async () => Response.json(full()))
  const res = await ask()
  assert.equal(res.headers.get('X-Weather-Cache'), 'BYPASS')
  assert.deepEqual(await res.json(), full())
  assert.equal(cache.size, 0)
})

test('every block alignment covers exactly 96 starts, reuses full blocks, rejects custom bounds', () => {
  let prior = new Set()
  for (let i = 0; i < 40; i++) {
    const today = shiftDate('2024-02-15', i)
    const { batches, dates } = evaluationWindow(today)
    const starts = new Set(),
      keys = new Set()
    for (const b of batches) {
      const before = b.initTimesBefore.slice(0, 10),
        after = b.initTimesAfter.slice(0, 10)
      const grid = { latitude: 20, longitude: 10 }
      const url = archiveUrl('gefs', grid, before, after)
      const item = dataset(url, new Date(today))
      assert.throws(() => dataset(url.replace(after, '1990-01-01'), new Date(today)))
      keys.add(item.key)
      for (let d = shiftDate(after, 1); d < before; d = shiftDate(d, 1)) {
        assert.ok(!starts.has(d))
        starts.add(d)
      }
    }
    assert.equal(starts.size, 96)
    if (i) assert.ok([...keys].filter((k) => prior.has(k)).length >= 8)
    for (const d of dates) for (const h of leads) assert.ok(starts.has(shiftDate(d, -h)))
    prior = keys
  }
})

test('the shared GEFS payload preserves every validated member at all three leads', async (t) => {
  const batch = evaluationWindow('2025-12-24').batches[0]
  const grid = { latitude: 40.75, longitude: -74 }
  const forecasts = []
  for (
    let d = shiftDate(batch.initTimesAfter, 1);
    d < batch.initTimesBefore.slice(0, 10);
    d = shiftDate(d, 1)
  ) {
    const leadTimeHours = [0, 12, 24, 48, 72, 96, 168]
    forecasts.push({
      initTime: d + 'T00:00:00Z',
      leadTimeHours,
      validTimes: leadTimeHours.map((h) => new Date(Date.parse(d) + h * 3600000).toISOString()),
      ensembleMembers: Array.from({ length: 31 }, (_, member) => ({
        member,
        data: { temperature_2m: leadTimeHours.map((h) => h / 3 - member) },
      })),
    })
  }
  const result = {
    dataProduct: { id: 'noaa-gefs-forecast-35-day' },
    point: { selected: grid },
    variables: { temperature_2m: { unit: 'degree_Celsius' } },
    forecasts,
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ results: [result] }))
  const { data, complete } = await retrieve({ point: grid, kind: 'gefs', batch })
  assert.equal(complete, true)
  assert.deepEqual(readRuns(data.results[0], grid, batch), readRuns(result, grid, batch))
  result.forecasts[0].ensembleMembers.pop()
  assert.equal((await retrieve({ point: grid, kind: 'gefs', batch })).complete, false)
})
