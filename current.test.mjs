import test from 'node:test'
import assert from 'node:assert/strict'
import worker, { Dataset } from './worker/index.mjs'
import { currentQuery } from './worker/current.mjs'
import { sampleCurrent } from './test/current-samples.mjs'
import { parseCurrent, intervalStart, intervalMs } from './clock/feed.mjs'
import { climate, fresh } from './clock/weather.mjs'

const origin = 'https://weather.eeshans.com'
const url = 'https://weather-api.eeshans.com/v1/current?latitude=40.74&longitude=-73.94'
const { point } = currentQuery(url)
const start = Date.parse('2026-02-28T23:59:59.000Z')
const ask = (env, address = url) => worker.fetch(new Request(address, { headers: { Origin: origin } }), env)

function setup(t) {
  t.mock.timers.enable({ apis: ['Date'], now: start })
  const objects = new Map(),
    sessions = new Map()
  const calls = []
  const state = { calls, objects, source: () => Response.json(sampleCurrent()), allow: true }
  t.mock.method(globalThis, 'fetch', async (u, opts) => {
    calls.push({ u, opts })
    return state.source()
  })
  const env = (state.env = {
    CURRENT_WEATHER: '1',
    CACHE: {
      get: async (k) => objects.get(k),
      put: async (k, body, meta) => {
        objects.set(k, { ...meta, text: async () => body })
      },
    },
    BUDGET: { getByName: () => ({ fetch: async () => ({ ok: state.allow }) }) },
    DATASETS: {
      getByName: (key) => {
        if (!sessions.has(key)) {
          const storage = new Map()
          const obj = new Dataset(
            { waitUntil() {}, storage: { get: (k) => storage.get(k), put: (k, v) => storage.set(k, v) } },
            env,
          )
          sessions.set(key, { fetch: (u, options) => obj.fetch(new Request(u, options)) })
        }
        return sessions.get(key)
      },
    },
  })
  return state
}

test('only the enabled origin and exact coordinates can request current weather', async () => {
  assert.equal((await ask({})).status, 400)
  assert.equal((await worker.fetch(new Request(url), { CURRENT_WEATHER: '1' })).status, 403)
  for (const extra of ['&current=x', '&zip=90210', '&latitude=1', '&time=now', '&url=x'])
    assert.throws(() => currentQuery(url + extra))
  assert.notEqual(currentQuery(url).key, currentQuery(url.replace('40.74', '40.74001')).key)
})

test('a burst shares one exact live lookup and one object until the next quarter-hour', async (t) => {
  const { calls, objects, env } = setup(t)
  const rs = await Promise.all(Array.from({ length: 100 }, () => ask(env)))
  const modes = rs.map((r) => r.headers.get('X-Weather-Cache'))
  assert.equal(modes.filter((m) => m === 'MISS').length, 1)
  assert.equal(modes.filter((m) => m === 'JOIN').length, 99)
  assert.equal(calls.length, 1)
  const { u, opts } = calls[0]
  const q = new URL(u).searchParams
  assert.equal(new URL(u).hostname, 'api.open-meteo.com')
  assert.equal(q.get('past_days'), '0')
  assert.equal(q.get('forecast_days'), '1')
  assert.equal(q.get('current').split(',').length, 6)
  assert.equal(q.get('daily').split(',').length, 4)
  assert.equal(opts.cache, 'no-store')
  assert.equal(rs[0].headers.get('Cache-Control'), 'no-store')
  assert.deepEqual(await rs[0].json(), { point, doc: sampleCurrent() })
  t.mock.timers.tick(999)
  assert.equal((await ask(env)).headers.get('X-Weather-Cache'), 'HIT')
  t.mock.timers.tick(1)
  const next = await ask(env)
  assert.equal(next.headers.get('X-Weather-Cache'), 'MISS')
  assert.equal((await next.json()).doc.current.time, '2026-03-01T00:00')
  assert.equal(calls.length, 2)
  assert.equal(objects.size, 1)
})

test('a stalled R2 write cannot publish yesterday’s reading after midnight', async (t) => {
  const { env } = setup(t)
  const put = env.CACHE.put
  env.CACHE.put = async (...args) => {
    t.mock.timers.tick(1000)
    await put(...args)
  }
  const late = await ask(env)
  assert.equal(late.status, 503)
  assert.equal(late.headers.get('Retry-After'), '1')
  const current = await ask(env)
  assert.equal((await current.json()).doc.current.time, '2026-03-01T00:00')
})

test('late provider publication never extends the old interval and recovers after cooldown', async (t) => {
  const state = setup(t)
  const first = sampleCurrent()
  await ask(state.env)
  t.mock.timers.tick(1000)
  state.source = () => Response.json(first)
  const delayed = await ask(state.env)
  assert.equal(delayed.status, 503)
  assert.equal(delayed.headers.get('Retry-After'), '20')
  state.source = () => Response.json(sampleCurrent())
  assert.equal((await ask(state.env)).status, 503)
  assert.equal(state.calls.length, 2)
  t.mock.timers.tick(20000)
  assert.equal((await ask(state.env)).headers.get('X-Weather-Cache'), 'MISS')
  assert.equal(state.calls.length, 3)
})

test('429 and unavailable storage never turn expired data into a successful hit', async (t) => {
  const state = setup(t)
  await ask(state.env)
  t.mock.timers.tick(1000)
  state.source = () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
  assert.equal((await ask(state.env)).status, 429)
  assert.equal((await ask(state.env)).status, 429)
  assert.equal(state.calls.length, 2)
  t.mock.timers.tick(60000)
  state.source = () => Response.json(sampleCurrent())
  state.allow = false
  assert.equal((await ask(state.env)).headers.get('X-Weather-Cache'), 'BYPASS')
  state.allow = true
  state.env.CACHE.get = state.env.CACHE.put = async () => {
    throw Error('offline')
  }
  assert.equal((await ask(state.env)).headers.get('X-Weather-Cache'), 'BYPASS')
})

test('invalid units, bad data and corrupt stored points cannot contaminate current weather', async (t) => {
  const state = setup(t)
  for (const change of [
    (d) => (d.current_units.precipitation = 'inch'),
    (d) => (d.current.interval = 3600),
    (d) => (d.current.temperature_2m = null),
    (d) => (d.current.cloud_cover = 101),
    (d) => (d.current.wind_speed_10m = -1),
    (d) => (d.current.is_day = 2),
    (d) => (d.current.weather_code = 101),
    (d) => (d.current.precipitation = -1),
    (d) => d.daily.time.push('2026-03-01'),
    (d) => (d.daily.temperature_2m_min[0] = 25),
    (d) => (d.daily_units.temperature_2m_min = '°F'),
    (d) => (d.daily.time[0] = '2026-03-01'),
  ]) {
    const doc = sampleCurrent()
    change(doc)
    assert.throws(() => parseCurrent(doc))
  }
  state.source = () => Response.json({ ...sampleCurrent(), daily: {} })
  assert.equal((await ask(state.env)).status, 502)
  assert.equal(state.objects.size, 0)
  state.source = () => Response.json(sampleCurrent())
  await ask(state.env)
  const object = [...state.objects.values()][0]
  object.text = () => JSON.stringify({ point: { latitude: 40, longitude: -73 }, doc: sampleCurrent() })
  assert.equal((await ask(state.env)).headers.get('X-Weather-Cache'), 'MISS')
})

test('a prolonged publication delay backs off but does not block the next interval', () => {
  const old = sampleCurrent(start)
  for (const [elapsed, retry] of [
    [0, 20],
    [60, 60],
    [300, 180],
    [899, 1],
  ]) {
    assert.throws(
      () => parseCurrent(old, start + (elapsed + 1) * 1000),
      (e) => e.retry === retry,
    )
  }
})

test('source offset disambiguates repeated local hours and supports fractional zones', () => {
  const autumn = Date.parse('2026-11-01T05:30Z')
  const early = sampleCurrent(autumn, 'America/New_York', -14400)
  const late = sampleCurrent(autumn + 3600000, 'America/New_York', -18000)
  assert.equal(early.current.time, late.current.time)
  assert.ok(parseCurrent(early, autumn))
  assert.ok(parseCurrent(late, autumn + 3600000))
  assert.throws(() => parseCurrent(early, autumn + 3600000))
  for (const [zone, offset] of [
    ['Asia/Kathmandu', 20700],
    ['Asia/Kolkata', 19800],
    ['Pacific/Kiritimati', 50400],
    ['Pacific/Pago_Pago', -39600],
  ]) {
    const doc = sampleCurrent(start, zone, offset)
    assert.ok(parseCurrent(doc, start))
    assert.throws(() => parseCurrent(doc, intervalStart(start) + intervalMs))
    assert.throws(() => parseCurrent(doc, start - intervalMs))
    assert.throws(() => parseCurrent({ ...doc, timezone: 'UTC' }, start))
  }
})

test('client validates the point and time, falls back on transport failure only and honors throttling', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: start })
  globalThis.document = { querySelector: (s) => ({ content: '/v1/' + s.split('"')[1].split('-')[0] }) }
  globalThis.location = { href: origin }
  t.after(() => {
    delete globalThis.document
    delete globalThis.location
  })
  let direct = 0
  const doc = sampleCurrent()
  const responses = [
    Response.json({ point, doc }),
    Response.json({ point: {}, doc }),
    new Response(null, { status: 429, headers: { 'Retry-After': '90' } }),
    null,
    Response.json({ point, doc }),
  ]
  t.mock.method(globalThis, 'fetch', async (u, opts) => {
    const { pathname, hostname } = new URL(u)
    if (hostname === 'api.open-meteo.com') {
      direct++
      return Response.json(doc)
    }
    if (pathname !== '/v1/current') return new Response(null, { status: 503 })
    assert.equal(opts.cache, 'no-store')
    const r = responses.shift()
    if (!r) throw Error('offline')
    return r
  })
  const load = () => climate(point, new AbortController().signal)
  const record = await load()
  assert.ok(fresh(record))
  assert.equal(record.weather.current.temperature_2m, 12.7)
  await assert.rejects(load(), /Wrong location/)
  await assert.rejects(load(), (e) => e.limit === 'temporary' && e.retry === 90)
  assert.equal(direct, 0)
  assert.equal((await load()).weather.current.temperature_2m, 12.7)
  assert.equal(direct, 1)
  t.mock.timers.tick(1000)
  assert.ok(!fresh(record))
  await assert.rejects(load(), /Waiting for current/)
  assert.equal(direct, 1)
})
