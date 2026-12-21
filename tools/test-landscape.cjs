// Run after prepare-site.mjs. All external requests use synthetic responses.
// The satellite tile is read locally from the same dist as the preview.
const test = require('node:test')
const assert = require('node:assert/strict')
const { Response } = require('miniflare')
const { gunzipSync } = require('node:zlib')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const preview = require('./landscape-preview.cjs')

async function checkRestart(t, route, source, expectedCalls) {
  const storage = mkdtempSync(join(tmpdir(), 'weather-cache-test-'))
  t.after(() => rmSync(storage, { recursive: true, force: true }))
  const url = 'http://127.0.0.1/v1/' + route + '?latitude=47.60621&longitude=-122.33207'
  let calls = 0,
    first
  for (let round = 0; round < 2; round++) {
    const mf = preview({
      port: 0,
      storage,
      source: async (url) => {
        calls++
        return source(url)
      },
    })
    try {
      await mf.ready
      const rs = await Promise.all(Array.from({ length: round ? 1 : 10 }, () => mf.dispatchFetch(url)))
      const modes = rs.map((r) => r.headers.get('X-Weather-Cache'))
      const bytes = await Promise.all(rs.map(async (r) => Buffer.from(await r.arrayBuffer())))
      if (!round) {
        assert.equal(modes.filter((m) => m === 'MISS').length, 1)
        assert.ok(modes.includes('JOIN'))
        first = bytes[0]
      } else assert.deepEqual(modes, ['HIT'])
      assert.equal(calls, expectedCalls)
      assert.ok(bytes.every((b) => b.equals(first)))
    } finally {
      await mf.dispose()
    }
  }
  return JSON.parse(route === 'current' ? first : gunzipSync(first))
}

test('workerd joins requests and a new instance reuses persisted R2 without map traffic', async (t) => {
  const { sample } = await import('../test/map-samples.mjs')
  const { view } = await checkRestart(t, 'landscape', (u) => new Response(sample(u)), 10)
  assert.ok(view.complete)
})

test('ten simultaneous history requests share one NASA fetch and survive a workerd restart', async (t) => {
  const { samplePower } = await import('../test/power-samples.mjs')
  const data = await checkRestart(
    t,
    'power',
    (u) => {
      assert.equal(new URL(u).hostname, 'power.larc.nasa.gov')
      return Response.json(samplePower(u))
    },
    1,
  )
  assert.equal(data.rows.length, 313)
  assert.deepEqual(Object.keys(data).sort(), ['point', 'rows'])
})

test('ten visitors and a restart reuse one local-calendar window with no current data', async (t) => {
  const { sampleRecent } = await import('../test/recent-samples.mjs')
  const data = await checkRestart(
    t,
    'recent',
    (u) => {
      const url = new URL(u)
      assert.equal(url.hostname, 'api.open-meteo.com')
      assert.equal(url.searchParams.get('past_days'), '90')
      assert.equal(url.searchParams.get('forecast_days'), '0')
      assert.ok(url.searchParams.has('current'))
      return Response.json(sampleRecent('America/Los_Angeles'))
    },
    1,
  )
  assert.equal(data.rows.length, 90)
  assert.deepEqual(Object.keys(data).sort(), ['point', 'rows', 'timezone'])
})

test('fifteen cities share five active NASA slots and warm reads skip NASA', async (t) => {
  const { samplePower } = await import('../test/power-samples.mjs')
  const storage = mkdtempSync(join(tmpdir(), 'weather-queue-test-'))
  t.after(() => rmSync(storage, { recursive: true, force: true }))
  let calls = 0,
    peak = 0,
    active = 0
  const mf = preview({
    port: 0,
    storage,
    source: async (u) => {
      calls++
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setTimeout(resolve, 80))
      active--
      return Response.json(samplePower(u))
    },
  })
  try {
    await mf.ready
    for (const mode of ['MISS', 'HIT']) {
      const results = await Promise.all(
        Array.from({ length: 15 }, async (_, i) => {
          const res = await mf.dispatchFetch(
            'http://127.0.0.1/v1/power?latitude=' + (20 + i) + '&longitude=-73.94',
          )
          await res.arrayBuffer()
          return res.headers.get('X-Weather-Cache') || res.status
        }),
      )
      assert.deepEqual(results, Array(15).fill(mode))
      assert.equal(peak, 5)
      assert.equal(calls, 15)
    }
  } finally {
    await mf.dispose()
  }
})

test('a NASA 429 survives restart and pauses new cities while cached cities keep working', async (t) => {
  const { samplePower } = await import('../test/power-samples.mjs')
  const storage = mkdtempSync(join(tmpdir(), 'weather-cooldown-test-'))
  t.after(() => rmSync(storage, { recursive: true, force: true }))
  let calls = 0
  for (let round = 0; round < 2; round++) {
    const mf = preview({
      port: 0,
      storage,
      source: async (u) => {
        calls++
        if (calls === 1) return Response.json(samplePower(u))
        return new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
      },
    })
    try {
      await mf.ready
      const ask = async (lat) => {
        const r = await mf.dispatchFetch('http://127.0.0.1/v1/power?latitude=' + lat + '&longitude=1')
        await r.arrayBuffer()
        return r
      }
      const warm = await ask(20)
      assert.equal(warm.headers.get('X-Weather-Cache'), round ? 'HIT' : 'MISS')
      const busy = await ask(25 + round)
      assert.equal(busy.status, round ? 503 : 429)
      assert.ok(Number(busy.headers.get('Retry-After')) > 0)
      assert.equal(calls, 2)
    } finally {
      await mf.dispose()
    }
  }
})

test('current requests share one interval across visitors and a Worker restart', async (t) => {
  const { sampleCurrent } = await import('../test/current-samples.mjs')
  const data = await checkRestart(
    t,
    'current',
    (u) => {
      const url = new URL(u)
      assert.equal(url.hostname, 'api.open-meteo.com')
      assert.equal(url.searchParams.get('past_days'), '0')
      assert.equal(url.searchParams.get('forecast_days'), '1')
      return Response.json(sampleCurrent())
    },
    1,
  )
  assert.deepEqual(data.doc, sampleCurrent())
  assert.deepEqual(Object.keys(data).sort(), ['doc', 'point'])
})
