import test from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { recentQuery, recentHit, fetchRecent } from './worker/recent.mjs'
import { sampleRecent } from './test/recent-samples.mjs'
import { parseRecent, shiftDate } from './clock/feed.mjs'
import { climate } from './clock/weather.mjs'
import worker from './worker/index.mjs'

const url = 'https://weather-api.eeshans.com/v1/recent?latitude=40.74&longitude=-73.94'
const query = recentQuery(url)
test('recent route is opt-in, exact-coordinate and rejects client-selected dates and sources', async () => {
  const disabled = await worker.fetch(
    new Request(url, { headers: { Origin: 'https://weather.eeshans.com' } }),
    {},
  )
  assert.equal(disabled.status, 400)
  for (const extra of [
    '&start=20260101',
    '&latitude=1',
    '&url=x',
    '&current=temperature_2m',
    '&timezone=UTC',
  ])
    assert.throws(() => recentQuery(url + extra))
  assert.notEqual(query.key, recentQuery(url.replace('40.74', '40.74001')).key)
})

test('local midnight expires sharing across 23-hour, 25-hour, leap and date-line days', () => {
  for (const [timezone, end, first, next] of [
    ['America/New_York', '2024-03-09', '2024-03-10T05:00Z', '2024-03-11T04:00Z'],
    ['America/New_York', '2024-11-02', '2024-11-03T04:00Z', '2024-11-04T05:00Z'],
    ['Pacific/Kiritimati', '2024-02-28', '2024-02-28T10:00Z', '2024-02-29T10:00Z'],
    ['Pacific/Pago_Pago', '2024-02-29', '2024-03-01T11:00Z', '2024-03-02T11:00Z'],
  ]) {
    const meta = { end, fetched: first, timezone }
    assert.ok(recentHit(meta, new Date(first)))
    assert.ok(recentHit(meta, new Date(Date.parse(next) - 1)))
    assert.ok(!recentHit(meta, new Date(next)))
    assert.ok(!recentHit({ ...meta, timezone: 'bad' }, new Date(first)))
  }
})

test('preserve provider field selection but never share the current interval, today or extra fields', async () => {
  const doc = sampleRecent()
  const { body, end, timezone } = await fetchRecent(query, async (u) => {
    const q = new URL(u).searchParams
    assert.equal(q.get('forecast_days'), '0')
    assert.equal(q.get('past_days'), '90')
    assert.equal(
      q.get('current'),
      'temperature_2m,weather_code,precipitation,wind_speed_10m,cloud_cover,is_day',
    )
    return doc
  })
  const stored = JSON.parse(gunzipSync(body))
  assert.deepEqual(stored, { point: query.point, timezone, rows: parseRecent(doc) })
  assert.equal(end, doc.daily.time.at(-1))
  assert.equal(stored.rows.length, 90)
})

test('the cache rejects missing days, duplicates, wrong units, shifted dates or corrupt values', async () => {
  for (const change of [
    (d) => d.daily.time.pop(),
    (d) => (d.daily.time[3] = d.daily.time[2]),
    (d) => (d.daily.time = d.daily.time.map((x) => shiftDate(x, 1))),
    (d) => (d.daily_units.precipitation_sum = 'inch'),
    (d) => (d.daily.wind_speed_10m_mean[3] = null),
    (d) => (d.daily.temperature_2m_min[4] = 40),
    (d) => (d.daily.precipitation_sum[4] = -1),
    (d) => (d.daily.cloud_cover_mean[4] = 104),
    (d) => (d.daily.weather_code[4] = null),
    (d) => (d.timezone = 'invalid'),
  ]) {
    const doc = sampleRecent()
    change(doc)
    await assert.rejects(fetchRecent(query, async () => doc))
  }
})

function browser(t, recent) {
  globalThis.document = {
    querySelector: (s) =>
      s.includes('current') ? null : { content: s.includes('recent') ? '/v1/recent' : '/v1/power' },
  }
  globalThis.location = { href: 'https://weather.eeshans.com/' }
  t.after(() => {
    delete globalThis.document
    delete globalThis.location
  })
  const counts = { live: 0, recent: 0, direct: 0 }
  const doc = sampleRecent()
  const today = shiftDate(doc.daily.time.at(-1), 1)
  t.mock.method(globalThis, 'fetch', async (u, opts) => {
    const { pathname, searchParams, hostname } = new URL(u)
    if (pathname === '/v1/recent') {
      counts.recent++
      return recent(doc)
    }
    if (pathname === '/v1/power') return new Response(null, { status: 503 })
    assert.equal(hostname, 'api.open-meteo.com')
    assert.equal(opts.cache, 'no-store')
    if (searchParams.get('forecast_days') === '0') {
      counts.direct++
      return Response.json(doc)
    }
    assert.equal(searchParams.get('past_days'), '0')
    assert.equal(searchParams.get('forecast_days'), '1')
    counts.live++
    return Response.json({
      timezone: 'UTC',
      current: { temperature_2m: 10 + counts.live, time: today + 'T12:00' },
      daily: {
        time: [today],
        temperature_2m_mean: [11],
        temperature_2m_min: [8],
        temperature_2m_max: [16],
        precipitation_sum: [0],
      },
    })
  })
  return counts
}
const load = (old, onProgress) => climate(query.point, new AbortController().signal, old, onProgress)

test('today appears while recent history loads and refreshes independently of it', async (t) => {
  const delayed = Promise.withResolvers()
  const counts = browser(t, () => delayed.promise)
  const shown = Promise.withResolvers()
  const result = load(null, shown.resolve)
  const partial = await shown.promise
  assert.equal(partial.days.length, 1)
  assert.equal(partial.weather.current.temperature_2m, 11)
  const { body } = await fetchRecent(query, async () => sampleRecent())
  delayed.resolve(new Response(body))
  const first = await result
  assert.equal(first.days.length, 91)
  assert.equal(first.days[0].wind, 5)
  const next = await load({ ...first, loaded: first.loaded - 901000 })
  assert.equal(next.weather.current.temperature_2m, 12)
  assert.deepEqual(counts, { live: 2, recent: 1, direct: 0 })
})

test('a transport outage permits a recent-only fetch without reusing its current temperature', async (t) => {
  const counts = browser(t, () => {
    throw Error('offline')
  })
  const data = await load()
  assert.equal(data.days.length, 91)
  assert.equal(data.weather.current.temperature_2m, 11)
  assert.equal(counts.direct, 1)
})

test('a provider limit or mismatched cache entry leaves live conditions available', async (t) => {
  const { body } = await fetchRecent({ ...query, point: { latitude: 1, longitude: 2 } }, async () =>
    sampleRecent(),
  )
  const responses = [
    new Response(body),
    new Response(null, { status: 429 }),
    new Response(null, { status: 503 }),
  ]
  const counts = browser(t, () => responses.shift())
  for (let i = 0; i < 3; i++) {
    const data = await load()
    assert.equal(data.days.length, 1)
    assert.equal(data.weather.current.temperature_2m, 11 + i)
  }
  assert.equal(counts.direct, 0)
})
