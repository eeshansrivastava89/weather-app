import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import worker, { Dataset } from './worker/index.mjs'
import { landscapeQuery } from './worker/landscape.mjs'
import { pngPixels } from './worker/png.mjs'
import { sharedView } from './seasons/local.mjs'
import { sample, png } from './test/map-samples.mjs'

const origin = 'https://weather.eeshans.com'
const url = 'https://weather-api.eeshans.com/v1/landscape?latitude=47.60621&longitude=-122.33207'
const query = landscapeQuery(url)
test('shared maps are opt-in, fixed-source GETs and use exact coordinates', async () => {
  const get = new Request(url, { headers: { origin } })
  assert.equal((await worker.fetch(get, {})).status, 400)
  const env = { LANDSCAPES: '1' }
  assert.equal((await worker.fetch(new Request(url), env)).status, 403)
  assert.equal(
    (await worker.fetch(new Request(url, { method: 'POST', headers: { origin } }), env)).status,
    405,
  )
  for (const bad of [
    url + '&url=external',
    url + '&latitude=1',
    url.replace('47.60621', 'NaN'),
    url.replace('47.60621', '89'),
    url.replace('47.60621', '047.60621'),
    url.replace('longitude', 'other'),
  ]) {
    assert.equal((await worker.fetch(new Request(bad, { headers: { origin } }), env)).status, 400)
  }
  assert.notEqual(query.key, landscapeQuery(url.replace('47.60621', '47.60622')).key)
})

test('map decoder honors PNG row filters, indexed color and source bounds', async () => {
  for (let method = 0; method <= 4; method++) {
    const raw = Buffer.from([0, 10, 12, 14, 20, 22, 24, method, 3, 3, 3, 3, 3, 3])
    const values = await pngPixels(new Response(png(2, 2, raw)), 2)
    assert.equal(values[8], [3, 3, 13, 8, 13][method])
    assert.equal(values[12], [3, 6, 23, 17, 23][method])
  }
  assert.deepEqual(
    [...(await pngPixels(new Response(png(1, 3, Buffer.from([0, 0]), [0, 100, 0])), 1))],
    [0, 100, 0, 255],
  )
  await assert.rejects(pngPixels(new Response(png(1, 3, Buffer.alloc(2))), 2))
  await assert.rejects(pngPixels(new Response(png(1, 2, Buffer.alloc(5))), 1))
  await assert.rejects(pngPixels(new Response(Buffer.alloc(1)), 512))
})

function fixture(t) {
  const objects = new Map()
  const stats = { calls: 0, writes: 0, bytes: 0, allowed: true, broken: false }
  t.mock.method(globalThis, 'fetch', async (source) => {
    const u = String(source)
    stats.calls++
    if (u.startsWith(origin + '/seasons/atlas/'))
      return new Response(readFileSync(new URL('.' + new URL(u).pathname, import.meta.url)))
    if (stats.broken && u.endsWith('.png')) return new Response(null, { status: 503 })
    return new Response(sample(u))
  })
  const env = {
    LANDSCAPES: '1',
    CACHE: {
      get: async (key) => objects.get(key),
      put: async (key, body, meta) => {
        stats.writes++
        objects.set(key, { ...meta, arrayBuffer: async () => body })
      },
    },
    BUDGET: {
      getByName: (name) => ({
        fetch: async (u) => {
          assert.equal(name, 'weather-writes')
          stats.bytes = Number(new URL(u).pathname.slice(1))
          return { ok: stats.allowed }
        },
      }),
    },
  }
  const instance = new Dataset({ waitUntil() {} }, env)
  env.DATASETS = { getByName: () => ({ fetch: (u, o) => instance.fetch(new Request(u, o)) }) }
  const ask = () => worker.fetch(new Request(url, { headers: { origin } }), env)
  return { stats, ask, objects, env }
}

test('one compressed map serves simultaneous visitors, excludes weather, and expires after 30 days', async (t) => {
  const { stats, ask, objects } = fixture(t)
  const responses = await Promise.all(Array.from({ length: 25 }, ask))
  const modes = responses.map((r) => r.headers.get('X-Weather-Cache'))
  assert.equal(modes.filter((m) => m === 'JOIN').length, 24)
  assert.equal(modes.filter((m) => m === 'MISS').length, 1)
  assert.equal(stats.writes, 1)
  const bytes = await Promise.all(responses.map(async (r) => Buffer.from(await r.arrayBuffer())))
  assert.ok(bytes.every((b) => b.equals(bytes[0])))
  assert.equal(bytes[0].length, stats.bytes)
  const data = JSON.parse(gunzipSync(bytes[0]))
  assert.deepEqual(Object.keys(data).sort(), ['point', 'view'])
  assert.ok(data.view.complete && data.view.terrain.length === 3 && data.view.profile.green.length === 12)
  assert.ok(data.view.map.objects.some((o) => o.kind === 'building'))
  const count = stats.calls
  assert.equal((await ask()).headers.get('X-Weather-Cache'), 'HIT')
  assert.equal(stats.calls, count)
  const meta = objects.get(query.key).customMetadata
  assert.equal(meta.heights, 'fallback')
  meta.fetched = new Date(Date.now() - 3600000).toISOString()
  assert.equal((await ask()).headers.get('X-Weather-Cache'), 'MISS')
  const next = objects.get(query.key).customMetadata
  next.heights = 'grid'
  next.fetched = new Date(Date.now() - 29 * 86400000).toISOString()
  assert.equal((await ask()).headers.get('X-Weather-Cache'), 'HIT')
  next.fetched = new Date(Date.now() - 30 * 86400000).toISOString()
  assert.equal((await ask()).headers.get('X-Weather-Cache'), 'MISS')
  assert.equal(stats.writes, 3)
})

test('missing geography cannot persist, write denial and storage outage still deliver complete maps', async (t) => {
  const { stats, ask, env } = fixture(t)
  stats.broken = true
  assert.equal((await ask()).status, 502)
  assert.equal(stats.writes, 0)
  stats.broken = false
  stats.allowed = false
  assert.equal((await ask()).headers.get('X-Weather-Cache'), 'BYPASS')
  assert.equal(stats.writes, 0)
  stats.allowed = true
  env.CACHE.get = env.CACHE.put = async () => {
    throw Error('offline')
  }
  const response = await ask()
  assert.equal(response.headers.get('X-Weather-Cache'), 'BYPASS')
  assert.ok(JSON.parse(gunzipSync(await response.arrayBuffer())).view.complete)
})

test('a shared view must match the requested point and cannot supersede a cancellation', async (t) => {
  const { ask } = fixture(t)
  const response = await ask()
  globalThis.document = { querySelector: () => ({ content: url }) }
  globalThis.location = { href: origin }
  t.after(() => {
    delete globalThis.location
    delete globalThis.document
  })
  t.mock.method(globalThis, 'fetch', async () => response.clone())
  const signal = new AbortController().signal
  assert.ok((await sharedView(query.point, signal)).complete)
  assert.equal(await sharedView({ ...query.point, longitude: 0 }, signal), null)
  await assert.rejects(sharedView(query.point, AbortSignal.abort()), { name: 'AbortError' })
})
