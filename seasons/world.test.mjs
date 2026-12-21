import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { fresh } from '../clock/weather.mjs'
import { shiftDate } from '../clock/feed.mjs'
import { frameAt } from './scene.mjs'
import { composeYear, examples, places, seasons } from './year.mjs'
import { candidate, hasCluster, silhouette } from './view.mjs'
import { address, monthly, interpolate, seasonalSignal } from './satellite.mjs'
import { groundVersion } from './ground.mjs'
import { saveView, readView, starter } from './local.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url))
const tile = (n) => gunzipSync(read('./atlas/' + n + '.bin'))
const pack = (key) => JSON.parse(gunzipSync(read('./starter/' + key + '.bin')))

test('the same city index finds nearby centers on four continents and leaves isolated locations alone', () => {
  const rows = JSON.parse(read('./centers.json'))
  for (const [latitude, longitude, expected] of [
    [49.26636, -122.95263, 'Vancouver'],
    [42.04114, -87.69006, 'Chicago'],
    [-33.79798, 151.28826, 'Sydney'],
    [1.403, 103.91, 'Singapore'],
    [51.55, -0.296, 'London'],
    [0, -160, undefined],
  ])
    assert.equal(candidate({ latitude, longitude }, rows)?.name, expected)
  const across = candidate({ latitude: 0, longitude: 179.94 }, [['Across', 0, -179.96, 80000]])
  assert.ok(across.km > 11 && across.km < 12)
  assert.equal(across.bearing, 90)
  assert.equal(
    candidate({ latitude: 0, longitude: 0 }, [
      ['Here', 0, 0, 250000],
      ['Next', 0, 0.05, 180000],
    ]),
    undefined,
  )
})

test('a single tower or flat district cannot stand in for a skyline', () => {
  const towers = Array.from({ length: 6 }, (_, i) => ({ x: i * 160, y: 0, height: 45 + 10 * i }))
  assert.equal(hasCluster(towers), true)
  assert.equal(hasCluster(towers.map((t) => ({ ...t, x: 0 }))), false)
  assert.equal(hasCluster(towers.map((t) => ({ ...t, height: 60 }))), false)
  const near = silhouette(towers, 4, 0)[0],
    far = silhouette(towers, 30, 0)[0]
  assert.ok(near.h > far.h && near.w > far.w && near.x > far.x)
  assert.equal(silhouette(towers, 4, 90)[0].x, 200)
})

test('all satellite tiles include matching neighbor samples across longitude seams', () => {
  for (let n = 0; n < 72; n += 12) {
    let left = tile(n + 11)
    for (let i = 0; i < 12; i++) {
      const right = tile(n + i)
      assert.equal(right.length, 302 * 302 * 24)
      for (let j = 0; j < 302; j++) {
        const start = j * 302 * 24,
          edge = start + 300 * 24
        assert.ok(left.subarray(edge, edge + 48).equals(right.subarray(start, start + 48)))
      }
      left = right
    }
  }
  assert.deepEqual(address({ latitude: -90, longitude: 180 }), { tile: 60, x: 0, y: 299 })
})

test('masked months and sparse coverage fade out while valid samples wrap the new year', () => {
  const bytes = Buffer.alloc(302 * 302 * 24, 255)
  for (let i = 0; i < 2; i++) bytes.fill(80, 24 * i, 24 * i + 24)
  assert.equal(monthly(bytes, 0, 0).low, null)
  bytes.fill(30, 48, 58)
  assert.equal(monthly(bytes, 0, 0).low, null)
  bytes.fill(30, 48, 72)
  assert.equal(monthly(bytes, 0, 0).low, 0.8)
  const months = Array(12).fill(null)
  months[11] = 0.25
  assert.deepEqual(interpolate(months, -0.5), { value: 0.25, weight: 0.5 })
  months[0] = 0.75
  assert.deepEqual(interpolate(months, -0.5), { value: 0.5, weight: 1 })
  assert.equal(seasonalSignal(null, '2026-01-01'), null)
})

test('regional greenness changes foliage but satellite snow alone never adds snow', () => {
  const {
    view: { profile },
  } = pack('interlaken')
  assert.ok(seasonalSignal(profile, '2026-07-16').green > seasonalSignal(profile, '2026-01-16').green)
  const samples = Array.from({ length: 365 }, (_, i) => ({
    date: shiftDate('2026-01-01', i),
    rain: 0,
    t: 16,
    high: 19,
  }))
  const a = seasons(samples, 46, { samples })
  const b = seasons(samples, 46, { samples, profile: { ...profile, snow: Array(12).fill(1) } })
  assert.ok(b.some((d, i) => Math.abs(a[i].bud - d.bud) > 0.1))
  assert.ok(b.every((d, i) => d.snow === 0 && d.dayRain === a[i].dayRain))
})

test('every starter matches the satellite grid and has continuous POWER history without a current reading', () => {
  for (const place of [...places, ...examples]) {
    const { latitude, longitude, view, older, weather } = pack(place.key)
    assert.equal(latitude, place.latitude)
    assert.equal(longitude, place.longitude)
    assert.equal(weather, undefined)
    assert.equal(view.complete, true)
    assert.equal(view.map.count, 4)
    const { ground } = view.map
    assert.equal(ground.version, groundVersion)
    assert.match(ground.heightSource, /GHS-BUILT-H/)
    assert.ok(ground.buildings.length > 0)
    const buildings = view.map.objects.filter((o) => o.kind === 'building')
    assert.equal(buildings.length, ground.buildings.length)
    for (const obj of buildings) {
      const plan = ground.buildings[obj.index]
      assert.ok(plan.rings[0].length >= 6)
      assert.notEqual(plan.height, 5)
      assert.ok(plan.height == null || plan.nearby == null)
    }
    assert.deepEqual(ground.origin, [view.frame.point.latitude, view.frame.point.longitude])
    assert.ok(ground.paths.avenue || ground.paths.road || ground.paths.street)
    assert.equal(view.map.bearing, view.frame.bearing)
    assert.equal(view.distances.length, 3)
    for (const [i, band] of view.distances.entries()) {
      assert.equal(band.length, 145)
      assert.ok(band.every((m) => m === 0 || (m >= [2000, 6000, 13000][i] && m < [6000, 13000, 24000][i])))
    }
    assert.equal(view.rises.length, 3)
    for (const band of view.rises) {
      assert.equal(band.length, 145)
      assert.ok(band.every((h) => Number.isInteger(h) && h >= 0))
    }
    const { tile: n, x, y } = address(place)
    assert.deepEqual(view.profile, monthly(tile(n), x, y))
    assert.equal(older.length, 338)
    assert.ok(
      older.every(
        (d, i) =>
          d.source === 'NASA POWER' &&
          d.date === shiftDate(older[0].date, i) &&
          [d.t, d.low, d.high, d.rain].every(Number.isFinite),
      ),
    )
  }
})

test('the current reading expires on a local date change, clock reversal or after 15 minutes', () => {
  const record = {
    loaded: Date.now(),
    weather: { timezone: 'UTC', current: { time: new Date().toISOString() } },
  }
  assert.ok(fresh(record))
  assert.ok(!fresh({ ...record, loaded: record.loaded - 900000 }))
  assert.ok(!fresh({ ...record, loaded: record.loaded + 900000 }))
  record.weather.current.time = '2000-01-01T00:00'
  assert.ok(!fresh(record))
})

test('saved views omit the search label and ZIP, reject incomplete maps and cap storage at eight locations', async (t) => {
  const store = new Map()
  const cache = {
    put: (k, v) => store.set(k, v),
    keys: () => [...store.keys()],
    delete: (k) => store.delete(k),
    match: (k) => store.get(k)?.clone(),
  }
  globalThis.caches = { open: () => cache }
  globalThis.document = {}
  t.after(() => {
    delete globalThis.caches
    delete globalThis.document
  })
  const place = { latitude: 1, longitude: 1, place: 'Sample City', zip: '12345' }
  const view = { frame: { point: place }, mapped: Date.now() }
  const item = { place, view, weather: { ...place, timezone: 'UTC' }, older: [], loaded: Date.now() }
  await saveView(item)
  assert.equal(store.size, 0)
  view.complete = true
  for (let i = 0; i < 10; i++) {
    place.longitude = i
    await saveView(item)
  }
  assert.equal(store.size, 8)
  const saved = await readView(place)
  assert.deepEqual(saved.view.frame.point, { latitude: 1, longitude: 9 })
  assert.deepEqual(saved.weather, { timezone: 'UTC' })
})

test('starter files expire and cannot supply a different location', async (t) => {
  const place = places[0]
  const payload = read('./starter/' + place.key + '.bin')
  const { saved } = pack(place.key)
  const signal = new AbortController().signal
  globalThis.document = {}
  t.after(() => {
    delete globalThis.document
  })
  t.mock.method(globalThis, 'fetch', async () => new Response(payload))
  const now = t.mock.method(Date, 'now', () => saved + 1000)
  assert.ok((await starter(place, signal)).view.complete)
  assert.equal(await starter({ ...place, latitude: 0 }, signal), null)
  const oldGeometry = pack(place.key)
  delete oldGeometry.view.map.ground
  globalThis.fetch.mock.mockImplementation(async () => new Response(gzipSync(JSON.stringify(oldGeometry))))
  assert.deepEqual(await starter(place, signal), { older: oldGeometry.older })
  const legacy = pack(place.key)
  delete legacy.view.rises
  globalThis.fetch.mock.mockImplementation(async () => new Response(gzipSync(JSON.stringify(legacy))))
  const historyOnly = await starter(place, signal)
  assert.equal(historyOnly.view, undefined)
  assert.deepEqual(historyOnly.older, legacy.older)
  now.mock.mockImplementation(() => saved + 30 * 86400000)
  assert.equal(await starter(place, signal), null)
})

test('all ten starter landscapes replay from portable data with no clock or provider', (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Offline replay attempted a request'))
  for (const place of [...places, ...examples]) {
    const { view, older } = pack(place.key)
    const year = composeYear({ ...view, place, days: older, samples: older })
    const saved = JSON.parse(JSON.stringify(year))
    const first = frameAt(saved, older[0].date)
    const last = frameAt(saved, older.at(-1).date)
    assert.equal(first.map, last.map)
    assert.equal(first.frame.bearing, view.frame.bearing)
    assert.equal(first.seed, view.seed)
    assert.equal(last.reading.rain, older.at(-1).rain)
    assert.ok(first.credits.includes('NASA POWER'))
    assert.ok(first.gaps.includes('visibility'))
    assert.ok(first.gaps.includes('solar angle'))
    assert.deepEqual(last.mountainSnow, year.days.at(-1).mountainSnow)
  }
})
