import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { districtCandidate, needsSurvey, preferDistrict, urbanHeading } from './district.mjs'
import { visibleSites } from './identity.mjs'
import { scaledRise } from './buildings.mjs'
import { camera, districtView, silhouette } from './view.mjs'
import { relief } from './terrain.mjs'
import { heightGrid, heightTag } from './height-grid.mjs'
import { region, vectors, view, pixelReader } from './geography.mjs'
import { gridSample, sample } from '../test/map-samples.mjs'
import { pngPixels } from '../worker/png.mjs'

const rows = JSON.parse(readFileSync(new URL('./centers.json', import.meta.url)))
const dubai = { latitude: 25.07725, longitude: 55.30927 }
const signal = new AbortController().signal
const fixture = (cover, blocks, height = 80) => ({
  count: 4,
  metres: 2200,
  sample(x) {
    return x < (cover * 2 - 1) * 1000 ? 266 : 0
  },
  ground: {
    buildings: Array.from({ length: blocks }, (_, i) => {
      const x = (i % 6) * 170 - 450,
        y = Math.floor(i / 6) * 170 - 340
      return { height, rings: [[x, y, x + 10, y, x + 10, y + 10, x, y + 10]] }
    }),
  },
})

test('only an exact indexed city can propose another district, regardless of its search label', async () => {
  const proposal = districtCandidate({ ...dubai, place: 'Test' }, rows)
  const { point, bearing } = proposal
  assert.equal(proposal.anchor, 'Burj Khalifa')
  const [tower] = visibleSites({
    map: { ground: { origin: [point.latitude, point.longitude] }, bearing, range: 1550 },
  })
  assert.equal(tower.id, 'burj')
  assert.ok(tower.x > 100 && tower.x < 160 && !tower.far)
  assert.equal(districtCandidate({ ...dubai, latitude: 25.07726 }, rows), undefined)
  for (const [name, lat, lon, , alternate] of rows.filter((row) =>
    ['Buenos Aires', 'Shanghai'].includes(row[0]),
  )) {
    assert.deepEqual(districtCandidate({ latitude: lat, longitude: lon }, rows), { name, alternate })
  }
  const fixed = await camera({ latitude: 47.60621, longitude: -122.33207 }, 'seattle', signal)
  assert.equal(fixed.bearing, 42)
})

test('require both independent mapped height and coverage evidence', () => {
  const home = fixture(0.04, 0),
    downtown = fixture(0.3, 30)
  assert.ok(needsSurvey(home))
  assert.ok(preferDistrict(home, downtown))
  assert.ok(!needsSurvey(downtown))
  assert.ok(!preferDistrict(home, fixture(0.35, 1, 828)))
  assert.ok(!preferDistrict(home, fixture(0.5, 40, null)))
  assert.ok(!preferDistrict(home, { ...downtown, count: 3 }))
  assert.ok(!preferDistrict({ ...home, count: 3 }, downtown))
  assert.ok(!preferDistrict(downtown, fixture(0.5, 40)))
  assert.ok(preferDistrict(fixture(0.29, 2), downtown))
  assert.ok(!preferDistrict(fixture(0.6, 2), downtown))
})

test('urban projection respects terrain, shoreline and east-facing anchors', () => {
  const raw = fixture(0.5, 30)
  const resolve = () => urbanHeading(raw)
  assert.equal(urbanHeading(fixture(0.2, 2)), undefined)
  assert.deepEqual(
    view(() => 50, null, null, resolve),
    resolve(),
  )
  const mountains = Array(24).fill(0)
  mountains[6] = 1
  assert.deepEqual(
    view(() => 50, mountains, null, resolve),
    { bearing: 90, range: 2100 },
  )
  assert.deepEqual(
    view(() => 50, null, 90, resolve),
    { bearing: 90, range: 2100 },
  )
  assert.equal(view((x, y) => (y < 0 ? 80 : 50), null, null, resolve).bearing, 180)
})

test('the portrait and the distant city agree on a bearing, and the skyline shrinks with distance', () => {
  const profile = [{ x: 0, y: 0, height: 100 }]
  const a = silhouette(profile, 5, 0, true)[0],
    b = silhouette(profile, 15, 0, true)[0]
  assert.equal(a.x, b.x)
  assert.equal(a.x, 142)
  assert.ok(a.h > b.h)
  assert.ok(scaledRise(330, 123, 184 / 828) < scaledRise(356, 123, 184 / 828))
  assert.equal(scaledRise(null, 3, 184 / 828), 3)
  assert.equal(scaledRise(330, 123, Infinity), 123)
})

test('insufficient evidence skips the survey and cancelled lookups cannot replace local geometry', async () => {
  const proposed = districtCandidate(dubai, rows)
  const noCall = () => assert.fail('unexpected request')
  assert.equal(await districtView(dubai, fixture(0.5, 60), proposed, signal, null, noCall, {}), undefined)
  await assert.rejects(
    districtView(dubai, fixture(0.03, 0), proposed, AbortSignal.abort(), null, noCall, {}),
    { name: 'AbortError' },
  )
})

test('adjacent map origins reuse tiles while retaining distinct local coordinates', async () => {
  const requests = new Set(),
    grid = gridSample(14)
  const get = async (url, options) => {
    const range = options.headers?.Range
    const id = range ?? url
    assert.ok(!requests.has(id))
    requests.add(id)
    return range
      ? new Response(grid(range), {
          status: 206,
          headers: { etag: heightTag, 'content-length': grid(range).length },
        })
      : new Response(sample(url))
  }
  const terrain = new Map(),
    blocks = new Map(),
    tiles = new Map()
  const origins = []
  for (const place of [dubai, { ...dubai, latitude: 25.07735 }]) {
    const plans = []
    const pixels = await vectors(region(place), signal, get, plans, tiles)
    assert.ok(pixels.every(Boolean))
    origins.push(plans[0].buildings[0].rings[0][1])
    assert.equal((await relief(place, signal, pixelReader(pngPixels), get, terrain))(0, 0), 0)
    assert.equal((await heightGrid(place, signal, get, blocks))(0, 0), 14)
  }
  assert.notEqual(origins[0], origins[1])
})
