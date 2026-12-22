import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { view } from './geography.mjs'
import { traceGround } from './ground.mjs'
import { identity, visibleSites } from './identity.mjs'
import { portraitHeight } from './landmarks.mjs'
import { cameraVersion, focusBearing, mapVersion } from './sites.mjs'

const pack = (id) =>
  JSON.parse(gunzipSync(readFileSync(new URL('./starter/' + id + '.bin', import.meta.url)))).view
const camera = (origin, bearing = 0, range = 2100) => ({
  ground: { origin, buildings: [], paths: {} },
  bearing,
  range,
  objects: [],
})

test('site anchors agree with projected paths at different camera bearings', () => {
  const map = camera([22.71792, 75.8333], 15, 3150)
  map.ground.paths.road = [
    [(75.85476 - 75.8333) * 111195 * Math.cos((22.71797 * Math.PI) / 180), -0.0001 * 111195],
  ]
  for (const angle of [15, 60, 180, 270]) {
    map.bearing = angle
    const [site] = visibleSites({ map })
    assert.equal(site.id, 'rajwada')
    traceGround(
      map,
      () => {},
      (x, y) => assert.ok(Math.hypot(x - site.x, y - site.y) < 0.001),
    )
  }
  assert.deepEqual(visibleSites({ map: { ...map, range: 500 } }), [])
})

test('real packs project nearby and distant portraits in depth order and leave other places alone', () => {
  for (const [id, expected] of Object.entries({
    seattle: ['needle'],
    bellevue: ['needle'],
    rio: ['corcovado'],
    mumbai: ['apollo'],
    nyc: ['empire', 'liberty'],
    albuquerque: [],
    interlaken: [],
    honolulu: [],
    kochi: [],
    cairo: [],
  })) {
    const scene = pack(id)
    const before = JSON.stringify(scene)
    const style = identity(scene)
    assert.deepEqual(
      style.sites.map((s) => s.id),
      expected,
    )
    assert.ok(style.sites.every((s) => portraitHeight(s) > 0))
    assert.equal(identity({ ...scene }), style)
    assert.equal(JSON.stringify(scene), before)
  }
  assert.ok(visibleSites(pack('bellevue'))[0].scale < visibleSites(pack('seattle'))[0].scale)
})

test('a nearer ridge can hide a distant tower, including after progressive terrain arrival', () => {
  const map = camera([48.85341, 2.3488], 285, 1800)
  const band = (n) => [Array(145).fill(n)]
  const terrain = band(0.15)
  assert.equal(identity({ map }).sites[0].id, 'eiffel')
  assert.deepEqual(identity({ map, terrain, distances: band(2600) }).sites, [])
  assert.equal(identity({ map, terrain, distances: band(7000) }).sites.length, 1)
  assert.deepEqual(visibleSites({ map: { ...map, bearing: 90 } }), [])
  assert.deepEqual(visibleSites({}), [])
})

test('camera can seek a distant anchor without overriding mountains or changing other map keys', () => {
  for (const [latitude, longitude, id] of [
    [48.85341, 2.3488, 'eiffel'],
    [25.07725, 55.30927, 'burj'],
  ]) {
    const point = { latitude, longitude }
    const focus = focusBearing(point)
    const { bearing, range } = view(() => 50, null, focus)
    assert.equal(visibleSites({ map: camera([latitude, longitude], bearing, range) })[0].id, id)
    assert.notEqual(mapVersion(point), cameraVersion)
    const mountains = Array(24).fill(0)
    mountains[6] = 1
    assert.equal(view(() => 50, mountains, focus).bearing, 90)
  }
  for (const latitude of [-85, -20, 0, 85]) {
    const point = { latitude, longitude: 179.97 }
    assert.equal(mapVersion(point), cameraVersion)
    assert.equal(focusBearing(point), undefined)
  }
})

test('rank isolated rooflines and broad footprints without treating an estimated height as a tower', () => {
  const map = camera([-34, 18])
  for (const [index, x, h, w] of [
    [0, 30, 20, 10],
    [1, 36, 50, 10],
    [2, 140, null, 8],
    [3, 260, null, 140],
  ]) {
    map.ground.buildings.push({ height: h, nearby: 22, rings: [[0, 0, w, 0, w, w, 0, w]] })
    map.objects.push({ index, kind: 'building', x, y: 0, h: h ?? 15 })
  }
  const style = identity({ map })
  assert.deepEqual(
    [...style.peaks].map((o) => o.index),
    [1, 3],
  )
  assert.deepEqual(style.sites, [])
  assert.deepEqual(style.reflections, [])
})

test('reflections stay inside mapped water and stop at the first bank', () => {
  const map = camera([0, 0])
  map.water = 0.1
  map.runs = [1, 2, 3, 5, 6, 7].map((y) => [80, y, 40, 80])
  map.ground.buildings.push({ rings: [[0, 0, 10, 0, 10, 10, 0, 10]], height: 80 })
  map.objects.push({ index: 0, kind: 'building', x: 90, y: 0, h: 40 })
  assert.deepEqual(
    identity({ map }).reflections.map(([, y]) => y),
    [1, 3],
  )
})

test('focal treatment follows real, isolated footprints without changing the map', () => {
  const map = camera([0, 0])
  const plan = { rings: [[0, 0, 20, 0, 20, 10, 0, 10]], height: 7 }
  map.objects = [40, 48, 120, 160, 200, 280, 370].map((x, index) => ({
    x, y: index, index, kind: 'building', h: 5,
  }))
  map.ground.buildings = map.objects.map(() => structuredClone(plan))
  map.ground.buildings[2].inferred = true
  map.objects[4].order = 3 // raised part over roof 3
  map.landmarks = map.objects.map(({ index }) => ({ index }))
  const original = structuredClone(map)
  const result = identity({ map })
  assert.deepEqual([...result.accents.keys()].map((o) => o.index), [0, 5])
  assert.ok(result.skyline > 5)
  assert.equal(result.sites.length, 0)
  assert.deepEqual(map, original)
  const copy = structuredClone(map)
  copy.landmarks = [{ match: 'coordinate', x: 40, y: 0 }]
  assert.equal(identity({ map: copy }).accents.size, 0)
})
