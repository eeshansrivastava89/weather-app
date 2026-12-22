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
    // The exact WMS extent always needs a fresh read, even if terrain is already warm.
    if (stats.broken && (u.endsWith('.png') || u.includes('terrascope.be/'))) return new Response(null, { status: 503 })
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

test('one cold landscape can recover one transient tile within its original deadline', async () => {
  const { mapReader } = await import('./worker/landscape.mjs')
  const url = 'https://mapproxy.terrascope.be/mapproxy/service'
  const options = { signal: AbortSignal.timeout(2000) }
  for (const failure of [400, 502, 'network']) {
    const counts = { mapCalls: 0 }
    const get = mapReader(counts, async (_, opts) => {
      assert.equal(opts, options)
      if (counts.mapCalls === 2) return new Response('tile')
      if (failure === 'network') throw Error('reset')
      return new Response('gateway', { status: failure, headers: { 'content-type': 'text/html' } })
    })
    const resource = failure === 'network' ? 'https://s3.amazonaws.com/elevation-tiles-prod/test' : url
    assert.equal(await (await get(resource, options)).text(), 'tile')
    await get(url, options).catch(() => null)
    assert.equal(counts.mapCalls, 3)
  }
  for (const [status, headers] of [
    [429, {}],
    [503, { 'Retry-After': '10' }],
    [400, { 'content-type': 'text/xml' }],
  ]) {
    const counts = { mapCalls: 0, upstream429: 0 }
    const get = mapReader(counts, async () => new Response(null, { status, headers }))
    assert.equal((await get(url, options)).status, status)
    assert.equal(counts.mapCalls, 1)
    assert.equal(counts.upstream429, Number(status === 429))
  }
})

test('a failed shared view hands off only reusable, validated inputs at the requested coordinates', async (t) => {
  const { landscapeFor } = await import('./seasons/year.mjs')
  const { tileStore, recoveryBody } = await import('./worker/map-layers.mjs')
  const { mapVersion } = await import('./seasons/sites.mjs')
  const { gridSample } = await import('./test/map-samples.mjs')
  const { heightURL, heightTag } = await import('./seasons/height-grid.mjs')
  const signal = new AbortController().signal
  const point = query.point
  const read = gridSample(18)
  const calls = []
  let missing
  const source = async (url, opts) => {
    const key = String(url)
    calls.push(key)
    if (missing?.(key)) throw Error('missing')
    if (key.startsWith(origin + '/seasons/atlas/'))
      return new Response(readFileSync(new URL('.' + new URL(key).pathname, import.meta.url)))
    if (key !== heightURL) return new Response(sample(key))
    const bytes = read(opts.headers.Range)
    return new Response(bytes, {
      status: 206,
      headers: { etag: heightTag, 'content-length': String(bytes.length) },
    })
  }
  const build = (layers) => landscapeFor(point, signal, null,
    { decode: pngPixels, get: source, assets: origin + '/seasons/', layers })
  const normalize = ({ mapped, ...view }) => JSON.parse(JSON.stringify(view))
  const full = await build()
  assert.ok(full.complete && full.map.ground.heightSource)
  const raster = calls.find((s) => s.endsWith('.png'))
  const vector = calls.find((s) => s.endsWith('.pbf'))
  const cover = calls.find((s) => s.includes('terrascope.be/'))
  globalThis.document = { querySelector: () => ({ content: url }) }
  globalThis.location = { href: origin }
  t.after(() => {
    delete globalThis.location
    delete globalThis.document
  })
  let body
  t.mock.method(globalThis, 'fetch', async () => new Response(body, {
    status: 502, headers: { 'Content-Type': 'application/gzip' },
  }))
  for (const resource of [raster, vector, cover]) {
    const inputs = tileStore()()
    missing = (url) => url === resource
    const partial = await build(inputs)
    assert.equal(partial.complete, false)
    body = await recoveryBody(point, inputs, mapVersion(point))
    assert.ok(body)
    let recovered = null
    await sharedView({ ...point, longitude: 0 }, signal, () => { recovered = false })
    assert.equal(recovered, null)
    await sharedView(point, signal, (layers) => { recovered = layers })
    assert.ok(recovered)
    calls.length = 0
    missing = null
    const repaired = await build(recovered)
    assert.deepEqual(calls, [resource])
    assert.deepEqual(normalize(repaired), normalize(full))
    inputs.cooldowns.add(new URL(resource).hostname)
    body = await recoveryBody(point, inputs, mapVersion(point))
    await sharedView(point, signal, (layers) => { recovered = layers })
    calls.length = 0
    assert.equal((await build(recovered)).complete, false)
    assert.deepEqual(calls, [])
    body = body.slice(0, -5)
    let bad = false
    await sharedView(point, signal, () => { bad = true })
    assert.equal(bad, false)
  }
})

test('the public tile cache is bounded, expires without sliding and never shares work in flight', async (t) => {
  const { tileStore } = await import('./worker/map-layers.mjs')
  const create = tileStore(8, 100)
  let now = 0
  t.mock.method(Date, 'now', () => now)
  const a = create()
  const data = new Uint8Array([1, 2, 3, 4])
  a.terrain.set('tile', Promise.resolve(data))
  assert.equal(create().terrain.has('tile'), false)
  await a.terrain.get('tile')
  now = 99
  assert.equal(create().terrain.get('tile'), data)
  assert.equal(create().tileBytes.has('tile'), false)
  now = 100
  assert.equal(create().terrain.has('tile'), false)
  for (const key of ['a', 'b', 'c']) a.tileBytes.set(key, data)
  assert.equal(create().tileBytes.has('a'), false)
  assert.equal(a.tileBytes.get('a'), data)
  const rejected = Promise.reject(Error('failed'))
  a.terrain.set('rejected', rejected)
  await assert.rejects(rejected)
  assert.equal(create().terrain.has('rejected'), false)
})

test('a stalled last raster stops before its replacement and parent cancellation never retries', async () => {
  const { mapReader } = await import('./worker/landscape.mjs')
  const url = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/10/1/2.png'
  for (const cancel of [true, false]) {
    const parent = new AbortController()
    const counts = { mapCalls: 0 }
    let stopped = false
    const get = mapReader(counts, async (_, { signal }) => {
      if (counts.mapCalls === 2) {
        assert.ok(stopped)
        return new Response('ok')
      }
      return new Promise((_, reject) => signal.addEventListener('abort', () => {
        stopped = true
        reject(signal.reason)
      }))
    }, 5)
    const request = get(url, { signal: parent.signal }, (res) => res.text())
    if (cancel) {
      parent.abort()
      await assert.rejects(request, { name: 'AbortError' })
    } else assert.equal(await request, 'ok')
    assert.equal(counts.mapCalls, cancel ? 1 : 2)
  }
})

test('the compact directory reconstructs the pinned BigTIFF offsets and skips the index round trip', async () => {
  const { decodeDirectory, heightDirectory } = await import('./worker/height-directory.mjs')
  const { heightGrid, heightTag } = await import('./seasons/height-grid.mjs')
  const { gzipSync } = await import('node:zlib')
  const packed = readFileSync(new URL('./seasons/height-index.bin', import.meta.url))
  const signal = new AbortController().signal
  const wrong = gunzipSync(packed)
  wrong[800] ^= 1
  await assert.rejects(decodeDirectory(new Response(gzipSync(wrong))), /Wrong height/)
  assert.equal(await heightDirectory(async () => new Response(null, { status: 404 }), '/', signal), null)
  const directory = await heightDirectory(async () => new Response(packed), '/', signal)
  assert.equal(directory.getBigUint64(0, true), 2645053682n)
  assert.equal(directory.getBigUint64(directory.byteLength - 8, true), 5973408511n)
  for (const point of [query.point, { latitude: -35.5, longitude: 149.1 }, { latitude: 0, longitude: 179.999 }]) {
    const requests = []
    const get = async (_, { headers }) => {
      const [start, end] = headers.Range.slice(6).split('-').map(Number)
      if (start < 3000000) {
        const data = directory.buffer.slice(start - 4416, end - 4416 + 1)
        return new Response(data, { status: 206, headers: { etag: heightTag, 'content-length': String(data.byteLength) } })
      }
      requests.push(headers.Range)
      return new Response(null, { status: 503 })
    }
    await heightGrid(point, signal, get)
    const ranges = requests.splice(0)
    assert.ok(ranges.length)
    const blocks = new Map()
    blocks.directory = () => directory
    await heightGrid(point, signal, get, blocks)
    assert.deepEqual(requests, ranges)
  }
})

test('a transient height lookup shares the map retry without bypassing version checks or cooldowns', async () => {
  const { mapReader } = await import('./worker/landscape.mjs')
  const { heightGrid, heightURL, heightTag } = await import('./seasons/height-grid.mjs')
  const { gridSample } = await import('./test/map-samples.mjs')
  for (const failure of ['transport', 502, 429, 'version']) {
    const ranges = []
    const read = gridSample(12)
    let vectors = 0
    const get = mapReader(null, async (url, opts) => {
      if (url !== heightURL) {
        vectors++
        return new Response(null, { status: 502 })
      }
      const range = opts.headers.Range
      ranges.push(range)
      if (ranges.length === 1) {
        if (failure === 'transport') throw Error('reset')
        if (typeof failure === 'number') return new Response(null, { status: failure })
      }
      const bytes = read(range)
      return new Response(bytes, {
        status: 206,
        headers: { etag: failure === 'version' ? 'other' : heightTag, 'content-length': String(bytes.length) },
      })
    })
    const signal = new AbortController().signal
    const grid = await heightGrid(query.point, signal, get)
    if (failure === 429 || failure === 'version') {
      assert.equal(grid, null)
      assert.equal(ranges.length, 1)
    } else {
      assert.equal(grid(0, 0), 12)
      assert.equal(ranges[1], ranges[0])
      assert.equal((await get('https://tiles.openfreemap.org/planet', { signal })).status, 502)
      assert.equal(vectors, 1)
    }
  }
})
