import test from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { samplePower } from './test/power-samples.mjs'
import { climate, fresh, rowsOf, powerURL } from './clock/weather.mjs'
import { shiftDate } from './clock/feed.mjs'
import { powerQuery, powerHit, fetchPower, PowerQueue } from './worker/power.mjs'
import worker, { Dataset } from './worker/index.mjs'

const origin = 'https://weather.eeshans.com'
const base = 'https://weather-api.eeshans.com/v1/power'
const url = base + '?latitude=40.75342&longitude=-73.93521'
const query = powerQuery(url)
const ask = (env, address = url) => worker.fetch(new Request(address, { headers: { origin } }), env)
const unpack = async (response) => JSON.parse(gunzipSync(await response.arrayBuffer()))

function fixture() {
  const storage = new Map(),
    objects = new Map()
  const state = { allowed: true, writes: 0, bytes: 0 }
  const env = {
    POWER_HISTORY: '1',
    CACHE: {
      get: async (k) => objects.get(k),
      put: async (k, body, metadata) => {
        state.writes++
        objects.set(k, { ...metadata, arrayBuffer: () => body })
      },
    },
    BUDGET: {
      getByName: (name) => ({
        fetch: async (u) => {
          assert.equal(name, 'weather-writes')
          state.bytes = Number(new URL(u).pathname.slice(1))
          return { ok: state.allowed }
        },
      }),
    },
  }
  const coordinator = new Dataset(
    { storage: { get: (key) => storage.get(key), put: (k, v) => storage.set(k, v) }, waitUntil() {} },
    env,
  )
  env.DATASETS = { getByName: () => ({ fetch: (u, o) => coordinator.fetch(new Request(u, o)) }) }
  return { env, state, objects }
}

test('the history endpoint accepts only enabled GETs and exact coordinates, never visitor-selected data sources or dates', async () => {
  const { env } = fixture()
  assert.equal((await ask({})).status, 400)
  assert.equal((await worker.fetch(new Request(url), env)).status, 403)
  assert.equal(
    (await worker.fetch(new Request(url, { method: 'POST', headers: { origin } }), env)).status,
    405,
  )
  for (const bad of [
    url + '&start=20240101',
    url + '&url=other',
    url + '&latitude=2',
    url.replace('40.75342', '91'),
    url.replace('longitude', 'zip'),
  ])
    assert.equal((await ask(env, bad)).status, 400)
  assert.notEqual(query.key, powerQuery(url.replace('40.75342', '40.75343')).key)
  assert.equal(query.key, powerQuery(url, new Date('2024-02-29')).key)
})

test('25 visitors share one POWER window, no live data, one budgeted write and identical bytes', async (t) => {
  const { env, state, objects } = fixture()
  const calls = t.mock.method(globalThis, 'fetch', async (u) => Response.json(samplePower(u)))
  const responses = await Promise.all(Array.from({ length: 25 }, () => ask(env)))
  assert.equal(responses.filter((r) => r.headers.get('X-Weather-Cache') === 'JOIN').length, 24)
  assert.equal(responses.filter((r) => r.headers.get('X-Weather-Cache') === 'MISS').length, 1)
  const buffers = await Promise.all(responses.map(async (r) => Buffer.from(await r.arrayBuffer())))
  assert.ok(buffers.every((b) => buffers[0].equals(b)))
  const payload = JSON.parse(gunzipSync(buffers[0]))
  assert.deepEqual(Object.keys(payload).sort(), ['point', 'rows'])
  assert.equal(payload.rows.length, 313)
  assert.deepEqual(
    payload.rows.slice(0, 307),
    rowsOf(samplePower(powerURL(query.point, query.start, query.end))),
  )
  assert.equal(state.writes, 1)
  assert.equal(state.bytes, buffers[0].length)
  assert.equal((await ask(env)).headers.get('X-Weather-Cache'), 'HIT')
  assert.equal(calls.mock.callCount(), 1)
  const meta = objects.get(query.key).customMetadata
  meta.fetched = '2000-01-01T00:00:00Z'
  assert.equal((await ask(env)).headers.get('X-Weather-Cache'), 'MISS')
  assert.equal(calls.mock.callCount(), 2)
})

test('coverage spans the leap day, stops at missing optional cloud data and expires without mixing dates', async () => {
  const now = new Date('2024-02-27T12:00:00Z')
  const q = powerQuery(url, now)
  const result = await fetchPower(q, async (u) => {
    const doc = samplePower(u)
    doc.properties.parameter.CLOUD_AMT[shiftDate(q.end, 3).replaceAll('-', '')] = -999
    return doc
  })
  const meta = { ...result, fetched: now.toISOString() }
  assert.equal(result.end, shiftDate(q.end, 2))
  assert.ok(powerHit(powerQuery(url, new Date('2024-02-29')), meta, +now + 2 * 86400000))
  assert.ok(!powerHit(powerQuery(url, new Date('2024-03-01')), meta, +now + 3 * 86400000))
  assert.ok(!powerHit(q, meta, +now + 7 * 86400000))
  assert.ok(!powerHit(q, meta, +now - 1))
})

test('incomplete days, wrong grid and unexpected units cannot poison shared storage', async (t) => {
  const { env, state } = fixture()
  let change
  t.mock.method(globalThis, 'fetch', async (u) => {
    const doc = samplePower(u)
    change(doc)
    return Response.json(doc)
  })
  const first = query.start.replaceAll('-', '')
  for (change of [
    (doc) => delete doc.properties.parameter.T2M[first],
    (doc) => (doc.properties.parameter.PRECTOTCORR[first] = -999),
    (doc) => (doc.properties.parameter.WS10M[first] = null),
    (doc) => (doc.properties.parameter.CLOUD_AMT[first] = 110),
    (doc) => doc.geometry.coordinates.reverse(),
    (doc) => (doc.parameters.T2M.units = 'F'),
    (doc) => (doc.header.time_standard = 'UTC'),
  ])
    assert.equal((await ask(env)).status, 502)
  assert.equal(state.writes, 0)
})

test('write denial and R2 failure still serve validated history', async (t) => {
  const { env, state } = fixture()
  t.mock.method(globalThis, 'fetch', async (u) => Response.json(samplePower(u)))
  state.allowed = false
  const res = await ask(env)
  assert.equal(res.headers.get('X-Weather-Cache'), 'BYPASS')
  assert.equal((await unpack(res)).rows.length, 313)
  state.allowed = true
  env.CACHE.get = env.CACHE.put = async () => {
    throw Error('unavailable')
  }
  assert.equal((await ask(env)).headers.get('X-Weather-Cache'), 'BYPASS')
  assert.equal(state.writes, 0)
})

function browser(t) {
  globalThis.document = {
    querySelector: (selector) => (selector === 'meta[name="power-api"]' ? { content: base } : null),
  }
  globalThis.location = { href: origin }
  t.after(() => {
    delete globalThis.document
    delete globalThis.location
  })
}
function live(timezone, temp) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(new Date())
  const time = Array.from({ length: 91 }, (_, i) => shiftDate(today, i - 90))
  return Response.json({
    timezone,
    current: { time: today + 'T00:00', temperature_2m: temp },
    daily: {
      time,
      temperature_2m_mean: time.map(() => 16),
      temperature_2m_min: time.map(() => 14),
      temperature_2m_max: time.map(() => 18),
      precipitation_sum: time.map(() => 2),
    },
  })
}
test('both sides of the date line get 365 days, a 30-day lead-in and an independent current reading', async (t) => {
  browser(t)
  const { env } = fixture()
  let temp = 12,
    zone,
    count = 0
  t.mock.method(globalThis, 'fetch', async (u, options) => {
    if (String(u).startsWith('https://api.open-meteo.com/')) {
      assert.equal(options.cache, 'no-store')
      return live(zone, temp++)
    }
    if (String(u).startsWith(base)) return ask(env, String(u))
    count++
    return Response.json(samplePower(u))
  })
  for (zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    const record = await climate(query.point, new AbortController().signal)
    assert.equal(record.days.length, 365)
    assert.equal(record.samples.length, 395)
    assert.equal(record.days[273].source, 'NASA POWER')
    assert.equal(record.days[274].source, 'Open-Meteo')
    assert.ok(record.samples.every((r, i) => r.date === shiftDate(record.samples[0].date, i)))
    assert.equal(record.weather.current.temperature_2m, temp - 1)
  }
  assert.equal(count, 1)
})

test('a throttled source enters cooldown and keeps the recent arc without retrying directly', async (t) => {
  browser(t)
  const { env } = fixture()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (u) => {
    if (String(u).startsWith(base)) return ask(env, String(u))
    if (String(u).startsWith('https://api.open-meteo.com')) return live('UTC', 14)
    calls++
    return new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
  })
  for (let i = 0; i < 2; i++) {
    const result = await climate(query.point, new AbortController().signal)
    assert.equal(result.days.length, 91)
    assert.equal(result.weather.current.temperature_2m, 14)
  }
  assert.equal(calls, 1)
})

test('if the Worker is offline or mismatched the browser never bypasses the NASA gate', async (t) => {
  browser(t)
  let direct = 0,
    attempts = 0
  const other = await fetchPower(powerQuery(url.replace('40.75342', '40.75341')), async (u) => samplePower(u))
  t.mock.method(globalThis, 'fetch', async (u) => {
    if (String(u).startsWith(base)) {
      if (attempts++) return new Response(other.body)
      throw Error('offline')
    }
    if (String(u).startsWith('https://api.open-meteo.com')) return live('UTC', 13)
    direct++
    return Response.json(samplePower(u))
  })
  for (let i = 0; i < 2; i++)
    assert.equal((await climate(query.point, new AbortController().signal)).days.length, 91)
  assert.equal(direct, 0)
})

test('a browser reading expires on the next quarter-hour even when loaded one minute ago', (t) => {
  const now = Date.now()
  const boundary = Math.floor(now / 900000) * 900000
  t.mock.method(Date, 'now', () => boundary + 30000)
  const weather = { timezone: 'UTC', current: { time: new Date(now).toISOString() } }
  assert.ok(fresh({ weather, loaded: boundary + 5000 }))
  assert.ok(!fresh({ weather, loaded: boundary - 30000 }))
})

test('the NASA queue releases a failed slot, serves waiters in order and bounds overload', async (t) => {
  const q = new PowerQueue()
  const { promise, resolve } = Promise.withResolvers()
  const order = []
  const jobs = Array.from({ length: 45 }, (_, i) =>
    q.run(async () => {
      order.push(i)
      await promise
      if (!i) throw Error('network')
      return { body: null, end: '2026-01-01' }
    }),
  )
  const overload = await q.run(() => assert.fail('overflow reached NASA'))
  assert.equal(overload.status, 503)
  assert.ok(overload.headers.has('Retry-After'))
  assert.deepEqual(order, [0, 1, 2, 3, 4])
  resolve()
  const done = await Promise.all(jobs)
  assert.equal(done[0].status, 502)
  assert.ok(done.slice(1).every((r) => r.ok))
  assert.deepEqual(
    order,
    Array.from({ length: 45 }, (_, i) => i),
  )
  assert.equal(q.active, 0)
})

test('the queue drops expired work without consuming a NASA slot', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const q = new PowerQueue()
  const { promise, resolve } = Promise.withResolvers()
  const jobs = Array.from({ length: 5 }, () => q.run(() => promise))
  const queued = q.run(() => assert.fail('expired job ran'))
  t.mock.timers.tick(3501)
  assert.equal((await queued).status, 503)
  resolve({ body: null, end: '2026-01-01' })
  await Promise.all(jobs)
  assert.equal(q.active, 0)
})

test('NASA throttling pauses queued cities and persists across coordinator restarts', async (t) => {
  const values = new Map()
  const storage = { get: (key) => values.get(key), put: (key, value) => values.set(key, value) }
  const q = new PowerQueue(storage)
  let calls = 0
  const jobs = Array.from({ length: 12 }, () =>
    q.run(async () => {
      calls++
      throw { status: 429, retry: 120 }
    }),
  )
  const responses = await Promise.all(jobs)
  assert.equal(calls, 5)
  assert.ok(responses.slice(5).every((r) => r.status === 503))
  const restored = new PowerQueue(storage)
  const busy = await restored.run(() => assert.fail('cooldown bypassed'))
  assert.equal(busy.status, 503)
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 121000)
  assert.ok((await restored.run(() => ({ body: null, end: '2026-01-01' }))).ok)
})

test('a short shared outage keeps recent days interactive and recovers only the missing archive', async (t) => {
  browser(t)
  let attempts = 0, readings = 0
  const recovered = Promise.withResolvers()
  const seen = []
  const { body } = await fetchPower(query, async (u) => samplePower(u))
  t.mock.method(globalThis, 'fetch', async (u) => {
    if (String(u).startsWith(base)) {
      if (!attempts++) return new Response(null, { status: 503, headers: { 'Retry-After': '1' } })
      return recovered.promise
    }
    readings++
    return live('UTC', 12)
  })
  const shown = Promise.withResolvers()
  const result = climate(query.point, new AbortController().signal, null, (d) => {
    seen.push(d.days.length)
    shown.resolve()
  })
  await shown.promise
  assert.deepEqual(seen, [91])
  assert.equal(attempts, 1)
  recovered.resolve(new Response(body))
  assert.equal((await result).days.length, 365)
  assert.equal(attempts, 2)
  assert.equal(readings, 1)
})

test('a failed retry settles the same preview and an aborted switch cancels the wait', async (t) => {
  browser(t)
  let attempts = 0
  t.mock.method(globalThis, 'fetch', async (u) => {
    if (!String(u).startsWith(base)) return live('UTC', 12)
    attempts++
    return new Response(null, { status: 502 })
  })
  let preview
  const result = await climate(query.point, new AbortController().signal, null, (d) => { preview = d })
  assert.equal(attempts, 2)
  assert.equal(result.days, preview.days)
  const controller = new AbortController()
  await assert.rejects(climate(query.point, controller.signal, null, () => controller.abort()), { name: 'AbortError' })
  assert.equal(attempts, 3)
})
