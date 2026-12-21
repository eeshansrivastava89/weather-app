import test from 'node:test'
import assert from 'node:assert/strict'
import worker, { Dataset, WriteBudget } from './worker/index.mjs'
import { sampleCurrent } from './test/current-samples.mjs'
import { sampleRecent } from './test/recent-samples.mjs'
import { samplePower } from './test/power-samples.mjs'
import { currentQuery } from './worker/current.mjs'
import { recentQuery } from './worker/recent.mjs'
import { powerQuery } from './worker/power.mjs'
import { recordUsage, usage } from './worker/usage.mjs'

const url = 'https://example.test/?latitude=40.7446&longitude=-73.9345'
function fixture(t) {
  const events = [],
    data = new Map(),
    names = new Map(),
    instances = new Map()
  t.mock.method(console, 'log', (row) => events.push(row))
  const env = {
    WEATHER_USAGE: '1',
    CACHE: {
      get: async (key) => data.get(key),
      put: async (key, body, meta) => data.set(key, { ...meta, text: () => body, arrayBuffer: () => body }),
    },
    BUDGET: { getByName: () => ({ fetch: async () => ({ ok: true }) }) },
    DATASETS: {
      idFromName(name) {
        if (!names.has(name)) names.set(name, 'id' + names.size)
        return names.get(name)
      },
      getByName(name) {
        if (!instances.has(name)) {
          const storage = new Map()
          const obj = new Dataset(
            { waitUntil() {}, storage: { get: (k) => storage.get(k), put: (k, v) => storage.set(k, v) } },
            env,
          )
          instances.set(name, { fetch: (u, o) => obj.fetch(new Request(u, o)) })
        }
        return instances.get(name)
      },
    },
  }
  const ask = (q) =>
    env.DATASETS.getByName(q.key).fetch('https://internal/', { method: 'POST', body: JSON.stringify(q) })
  return { env, ask, events }
}
test('usage counts every visitor but shares provider, write and R2 costs once per cold wave', async (t) => {
  const { ask, events } = fixture(t)
  t.mock.method(globalThis, 'fetch', async (u) =>
    Response.json(
      String(u).includes('nasa.gov')
        ? samplePower(u)
        : String(u).includes('past_days=90')
          ? sampleRecent()
          : sampleCurrent(),
    ),
  )
  for (const query of [currentQuery(url), recentQuery(url), powerQuery(url)]) {
    const rs = await Promise.all(Array.from({ length: 10 }, () => ask(query)))
    assert.ok(rs.every((r) => r.ok))
    await ask(query)
  }
  const total = (k) => events.reduce((n, e) => n + e[k], 0)
  assert.equal(events.length, 33)
  assert.equal(total('workerCalls'), 33)
  assert.equal(total('objectCalls'), 37)
  assert.equal(total('hits'), 3)
  assert.equal(total('joins'), 27)
  assert.equal(total('r2Reads'), 6)
  assert.equal(total('r2Puts'), 3)
  assert.ok(total('r2Bytes') > 0)
  assert.equal(total('openCalls'), 2)
  assert.equal(total('openUnits'), 1 + ((13 / 10) * 90) / 14)
  assert.equal(total('nasaCalls'), 1)
  assert.equal(new Set(events.map((e) => e.locationId)).size, 1)
  assert.doesNotMatch(JSON.stringify(events), /40\.7446|73\.9345|latitude|longitude|https:|zip/i)
})
test('cooldowns, failed requests and denied storage do not inflate upstream totals', async (t) => {
  const { ask, env, events } = fixture(t)
  t.mock.method(globalThis, 'fetch', async (u) =>
    String(u).includes('nasa.gov') ? new Response(null, { status: 429 }) : Response.json(sampleCurrent()),
  )
  env.BUDGET.getByName = () => ({ fetch: async () => ({ ok: false }) })
  await ask(currentQuery(url))
  await ask(powerQuery(url))
  await ask(powerQuery(url))
  await ask(powerQuery(url.replace('40.7446', '40.7447')))
  assert.deepEqual(
    events.map((e) => e.cache),
    ['BYPASS', 'ERROR', 'ERROR', 'ERROR'],
  )
  assert.deepEqual(
    events.map((e) => e.nasaCalls),
    [0, 1, 0, 0],
  )
  assert.deepEqual(
    events.map((e) => e.upstream429),
    [0, 1, 0, 0],
  )
  assert.equal(events[0].r2Puts, 0)
  assert.equal(events[0].objectCalls, 2)
  assert.notEqual(events[0].locationId, events[3].locationId)
})
test('daily IDs rotate, monitoring is opt-in and reporting errors never block weather', async (t) => {
  const { ask, env, events } = fixture(t)
  const query = currentQuery(url)
  for (const started of [0, 86400000]) recordUsage(env, query, usage(), started, false, new Response())
  assert.notEqual(events[0].locationId, events[1].locationId)
  t.mock.method(globalThis, 'fetch', async () => Response.json(sampleCurrent()))
  env.WEATHER_USAGE = '0'
  assert.ok((await ask(query)).ok)
  env.WEATHER_USAGE = '1'
  env.DATASETS.idFromName = () => {
    throw Error('telemetry unavailable')
  }
  assert.ok((await ask(query)).ok)
  assert.equal(events.length, 2)
})

import { aggregates, cacheReport, consistentCounts, query } from './tools/usage.mjs'

test('daily report uses UTC windows and limits queries to weather events', () => {
  const now = Date.parse('2026-01-02T02:00Z')
  const today = query('2026-01-02', ['locationId', 'openUnits'], false, now)
  assert.equal(today.timeframe.to, now)
  assert.deepEqual(
    today.parameters.filters.map((f) => f.value),
    ['weather-archive', 'weather_v1'],
  )
  assert.equal(today.parameters.calculations[0].operator, 'uniq')
  const prev = query('2026-01-01', ['requests'], true, now)
  assert.equal(prev.timeframe.to + 1, today.timeframe.from)
  assert.throws(() => query('2026-02-30', [], false, now))
  assert.throws(() => query('2026-01-03', [], false, now))
})

test('report distinguishes true hits from joins and shows sampling or absent data', () => {
  const calculations = Object.entries({ requests: 10, hits: 4, joins: 3, failures: 1 }).map(
    ([alias, value]) => ({
      alias,
      aggregates: [{ value, groups: [{ key: 'route', value: 'recent' }], sampleInterval: 2 }],
    }),
  )
  const { rows, sampled } = aggregates({ run: { status: 'COMPLETED' }, calculations })
  assert.ok(sampled)
  assert.deepEqual(cacheReport(rows).recent, { requests: 10, hits: 4, joins: 3, failed: 1, hitRate: '40.0%' })
  assert.deepEqual(cacheReport(new Map()), {})
  assert.throws(() => aggregates({ run: { status: 'FAILED' } }))
})

test('retired API routes cannot invoke storage or providers', async () => {
  const headers = { Origin: 'https://weather.eeshans.com' }
  for (const name of ['history', 'climate', 'reference', 'previous', 'gefs']) {
    const req = new Request('https://example.test/v1/' + name + '?latitude=40&longitude=-73&timezone=UTC', {
      headers,
    })
    assert.equal((await worker.fetch(req, {})).status, 400)
  }
})

test('daily write budget limits both bytes and the number of writes', async () => {
  const values = new Map()
  const storage = {
    get: (key) => values.get(key),
    put: (key, value) => values.set(key, value),
    transaction(fn) {
      return fn(this)
    },
  }
  const gate = new WriteBudget({ storage })
  const reserve = (bytes) => gate.fetch(new Request('https://internal/' + bytes))
  assert.equal((await reserve(200000000)).status, 204)
  assert.equal((await reserve(1)).status, 429)
  storage.put('usage', { date: new Date().toISOString().slice(0, 10), count: 20000, bytes: 1 })
  assert.equal((await reserve(1)).status, 429)
})

test('report rejects inconsistent snapshots while Cloudflare ingests requests', () => {
  const routes = new Map([
    ['current', { requests: 6 }],
    ['recent', { requests: 12 }],
  ])
  assert.ok(consistentCounts(routes, { requests: 18 }, { workerCalls: 18 }))
  assert.equal(consistentCounts(routes, { requests: 19 }, { workerCalls: 20 }), false)
  assert.equal(consistentCounts(routes, { requests: 18 }, { workerCalls: 20 }), false)
  assert.equal(consistentCounts(routes, { requests: 19 }, { workerCalls: 18 }), false)
})
