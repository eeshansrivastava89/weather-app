import test from 'node:test'
import assert from 'node:assert/strict'
import { addRoutes, groundPlan, simplify, traceGround } from './ground.mjs'
import { raster, region, sampler, view } from './geography.mjs'
import { project } from './projection.mjs'

const origin = { latitude: 0, longitude: 0 }
const area = { x: 1, y: 1, metres: 1000 }
const plan = () => groundPlan(origin)

// Synthetic vector tiles in a 32-unit square. The line has two independent
// sections and the second MoveTo is relative to the first section's last point.
function feature(layer, kind, type, coords) {
  const field = (key, data) => [key * 8 + 2, data.length, ...data]
  const string = (key, s) => field(key, new TextEncoder().encode(s))
  return field(3, [
    ...string(1, layer),
    ...field(2, [...field(2, [0, 0]), 24, type, ...field(4, coords)]),
    ...string(3, 'class'),
    ...field(4, string(1, kind)),
    40,
    32,
    120,
    2,
  ])
}
const square = [9, 0, 0, 26, 64, 0, 0, 64, 63, 0, 15]
const line = [9, 0, 16, 10, 32, 0, 9, 15, 16, 10, 48, 0]

test('line tiles retain disjoint paths in metres and skip polygon transport labels', () => {
  const ground = plan()
  const tile = new Uint8Array([
    ...feature('transportation', 'rail', 2, line),
    ...feature('waterway', 'river', 2, line),
    ...feature('transportation', 'primary', 3, square),
  ])
  raster(tile, (...args) => addRoutes(ground, area, 3, ...args))
  const expected = [
    [0, 250, 500, 250],
    [250, 500, 1000, 500],
  ]
  assert.deepEqual(ground.paths, { rail: expected, river: expected })
})

test('tile buffers clip to the same edge across the date line without joining outside bends', () => {
  const ground = plan()
  const tile = region({ latitude: 0, longitude: 180 })
  const edge = Math.round(tile.metres / 2)
  const add = (i, path) => addRoutes(ground, tile, i, 'transportation', { class: 'primary' }, [path], 100)
  add(2, [50, 0, 105, 0, 105, 50, 50, 50])
  add(3, [-5, 0, 50, 0])
  assert.deepEqual(ground.paths.avenue, [
    [-edge, 0, 0, 0],
    [0, edge, -edge, edge],
    [0, 0, edge, 0],
  ])
})

test('surface paths exclude tunnels, culverts, intermittent streams and construction', () => {
  const ground = plan()
  for (const props of [
    { class: 'primary', brunnel: 'tunnel' },
    { class: 'rail', location: 'underground' },
    { class: 'primary_construction' },
    { class: 'minor', brunnel: 'bridge' },
  ])
    addRoutes(ground, area, 3, 'transportation', props, [[0, 0, 10, 10]], 10)
  for (const props of [
    { class: 'river', brunnel: 'culvert' },
    { class: 'stream', intermittent: 1 },
    { class: 'canal' },
  ])
    addRoutes(ground, area, 3, 'waterway', props, [[0, 0, 10, 10]], 10)
  assert.deepEqual(Object.keys(ground.paths), ['bridge', 'river'])
})

test('green space overrides generic urban cover while mapped buildings and water retain priority', () => {
  const cover = new Uint8Array(512 * 512).fill(50)
  const park = feature('landuse', 'park', 3, square)
  const water = feature('water', 'lake', 3, square)
  const building = feature('building', 'building', 3, square)
  const use = feature('landuse', 'industrial', 3, square)
  function sample(data, zone = false) {
    const tiles = [null, null, null, raster(new Uint8Array(data))]
    return sampler(area, tiles, cover, zone)(100, 100)
  }
  assert.equal(sample([...park, ...use]), 31)
  assert.equal(sample([...building, ...park]), 257)
  assert.equal(sample([...water, ...building, ...park]), 80)
  assert.equal(sample(use, true), 53)
  assert.equal(sample(use), 50)
  assert.equal(sampler(area, null, cover, true)(100, 100), 0)
})

test('a saved ground plan reprojects without the clock, DOM or network and preserves route endpoints', () => {
  const ground = plan()
  ground.paths = { street: [[0, 0, 1, 2, 500, 0]], rail: [[0, 0, 0, 500]] }
  const saved = JSON.parse(JSON.stringify(simplify(ground, 1000)))
  const read = (bearing) => {
    const output = []
    traceGround(
      { ground: saved, bearing, range: 1000 },
      (kind) => output.push(kind),
      (x, y, start) => output.push([Math.round(x), Math.round(y), start]),
    )
    return output
  }
  assert.deepEqual(read(0), [
    'street',
    [200, -2, true],
    [300, -2, false],
    'rail',
    [200, -2, true],
    [200, 22, false],
  ])
  assert.deepEqual(read(90), [
    'street',
    [200, -2, true],
    [200, -26, false],
    'rail',
    [200, -2, true],
    [300, -2, false],
  ])
  assert.deepEqual(saved.origin, [0, 0])
  assert.equal(saved.units, 'm')
  assert.match(saved.source, /OpenStreetMap/)
})

test('a mapped corridor breaks up roof texture without changing source footprint density', () => {
  const ground = plan()
  ground.paths.avenue = [[0, -2000, 0, 2000]]
  const input = {
    sample: () => 257,
    ground,
    count: 4,
    metres: 1000,
    offsetX: 1,
    offsetY: 1,
    bearing: 0,
    range: 1000,
  }
  const map = project(input, 1)
  assert.equal(map.density, 1)
  assert.ok(map.objects.length > 100)
  assert.ok(map.objects.every((obj) => Math.floor(obj.x) !== 200))
  assert.deepEqual(map, project(input, 1))
  const missing = project({ ...input, sample: () => 31, count: 0, ground: plan() }, 1)
  assert.ok(missing.runs.every((run) => run[3] === 31))
  assert.ok(!missing.objects.some((obj) => obj.kind === 'roof'))
  assert.equal(missing.density, null)
})

test('a long narrow river can enter the foreground on flat land without overriding prominent relief', () => {
  const river = (x, y) => (Math.abs(y + 2600) < 65 ? 80 : 50)
  assert.deepEqual(view(river), { bearing: 180, range: 3150 })
  assert.deepEqual(
    view((x, y) => river(y, -x)),
    { bearing: 270, range: 3150 },
  )
  assert.equal(view(river, [1, ...Array(23).fill(0)]).bearing, 0)
  assert.deepEqual(
    view(() => 50),
    { bearing: 90, range: 2100 },
  )
})

test('land use changes only the tint of built-up cells and never creates buildings in fields', () => {
  const base = { bearing: 0, range: 1800, metres: 2000, count: 0, ground: plan(), landUse: () => 52 }
  const urban = project({ ...base, sample: () => 50 }, 5)
  const unzoned = project({ ...base, sample: () => 50, landUse: () => 0 }, 5)
  assert.deepEqual(urban.objects, unzoned.objects)
  assert.ok(urban.runs.every((run) => run[3] === 52))
  const fields = project({ ...base, sample: () => 40 }, 5)
  assert.equal(fields.fields, 1)
  assert.ok(fields.objects.every((obj) => obj.kind === 'crop'))
})

test('a missing tile leaves a gap in the road network and retains the other three tiles', async () => {
  const { geography } = await import('./geography.mjs')
  const area = region(origin)
  const bytes = new Uint8Array(feature('transportation', 'primary', 2, line))
  const source = async (url) => {
    if (url.endsWith('/planet'))
      return Response.json({ tiles: ['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'] })
    if (!url.endsWith('.pbf') || url.endsWith(area.tiles[1].path + '.pbf'))
      return new Response(null, { status: 503 })
    return new Response(bytes)
  }
  const result = await geography(origin, new AbortController().signal, null, undefined, source)
  assert.equal(result.count, 3)
  assert.equal(result.ground.paths.avenue.length, 6)
  for (const [x, y] of result.ground.paths.avenue) assert.ok(x < 0 || y >= 0)
  assert.equal(result.cover, false)
})
