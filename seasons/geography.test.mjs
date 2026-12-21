import test from 'node:test'
import assert from 'node:assert/strict'
import { region, classify, coverURL, sampler, view } from './geography.mjs'
import { project } from './projection.mjs'
import { projectRidges } from './atlas.mjs'
import { skyline, metres, localHeight } from './terrain.mjs'
import { polygons } from './vector.mjs'

test('the date line wraps vector tiles and never requests an invalid cover box', () => {
  const location = { latitude: 0, longitude: 179.999 }
  assert.equal(coverURL(location), null)
  assert.deepEqual(
    region(location).tiles.map((t) => t.path),
    ['14/16383/8191', '14/0/8191', '14/16383/8192', '14/0/8192'],
  )
  assert.equal(region({ latitude: 0, longitude: 0 }).x, 1)
  assert.equal(coverURL({ latitude: 89, longitude: 0 }), null)
  assert.equal(
    new URL(coverURL({ latitude: 10, longitude: 30 })).searchParams.get('LAYERS'),
    'esa-worldcover-map-10m-2021-v2_map',
  )
})
test('classifies WorldCover palette, rejects transparency and ambiguous pixels', () => {
  assert.deepEqual(
    [
      [0, 101, 0],
      [0, 99, 200],
      [251, 0, 0],
      [240, 150, 255],
      [255, 255, 76],
      [230, 124, 52],
    ].map((rgb) => classify(...rgb, 255)),
    [10, 80, 50, 40, 30, 0],
  )
  assert.equal(classify(0, 100, 200, 0), 0)
})
test('tile geometry retains signed deltas, holes, attributes and extent', () => {
  // Test-only protobuf fixture. Exterior 10x10, counter-wound 6x6 hole.
  const field = (id, data) => [id * 8 + 2, data.length, ...data]
  const str = (id, text) => field(id, Array.from(new TextEncoder().encode(text)))
  const coords = [9, 0, 0, 26, 20, 0, 0, 20, 19, 0, 15, 9, 4, 15, 26, 0, 12, 12, 0, 0, 11, 15]
  const feature = [...field(2, [0, 0]), 24, 3, ...field(4, coords)]
  const layer = [
    ...str(1, 'building'),
    ...field(2, feature),
    ...str(3, 'render_height'),
    ...field(4, [40, 30]),
    40,
    32,
    120,
    2,
  ]
  const bytes = new Uint8Array(field(3, layer))
  const output = []
  polygons(bytes, (key, props, rings, extent) => output.push([key, props.render_height, rings, extent]))
  assert.deepEqual(output, [
    [
      'building',
      30,
      [
        [0, 0, 10, 0, 10, 10, 0, 10],
        [2, 2, 2, 8, 8, 8, 8, 2],
      ],
      32,
    ],
  ])
  assert.throws(() => polygons(bytes.slice(0, -1), () => {}), /Truncated/)
  assert.throws(() => polygons(Uint8Array.of(0xff, 1), () => {}), /Unsupported/)
})
test('footprint pixels count once, missing tiles keep cover and no building height is inferred', () => {
  const area = region({ latitude: 0, longitude: 0 })
  const pixels = new Uint8Array(512 * 512 * 4)
  pixels.set([50, 50, 255])
  const cover = new Uint8Array(512 * 512).fill(10)
  const sample = sampler(area, [null, null, null, pixels], cover)
  assert.equal(sample(1, 1), 306)
  assert.equal(sample(-1, -1), 10)
  assert.equal(sample(6000, -4000), 0)
  assert.equal(sampler(area, null, null)(0, 0), 0)
})
test('camera puts a substantial shoreline in front and ignores a pond', () => {
  assert.equal(view((x) => (x < 0 ? 81 : 10)).bearing, 90)
  assert.equal(view((x, y) => (y < 0 ? 80 : 10)).bearing, 180)
  assert.equal(view((x, y) => (x * x + y * y < 500 ? 80 : 10)).bearing, 90)
})
test('all ridges use one vertical scale, preserving flats, saddles and peak order', () => {
  const terrain = [
    [0, 0.01, 0],
    [0.05, 0.1, 0.05],
    [0.25, 0.2, 0.25],
  ]
  for (const limit of [105, 134]) {
    const [near, mid, far] = projectRidges(terrain, limit)
    assert.equal(near[0], 0)
    assert.equal(far[0], limit)
    assert.equal(far[1], mid[1] * 2)
    assert.equal(mid[1], mid[0] * 2)
    assert.ok(near[1] < mid[0])
  }
  assert.deepEqual(projectRidges([[0, 0]], 105), [[0, 0]])
  assert.ok(projectRidges([[0.001]], 105)[0][0] < 2)
})
test('terrain angles track the camera and eliminate false peaks in sea-level data', () => {
  assert.equal(metres(127, 255, 128), -0.5)
  assert.equal(metres(128, 253, 0), 253)
  const dem = new Float32Array(512 * 4)
  dem[550] = 256
  assert.equal(localHeight(dem, 550), 0)
  const hill = (x, y) => (x > 3500 && Math.abs(y) < 500 ? 850 : 0)
  const east = skyline(hill, 90),
    west = skyline(hill, 270)
  assert.ok(east.terrain[0][72] > 0.2)
  assert.ok(west.terrain.flat().every((x) => x === 0))
  assert.equal(
    skyline(() => null, 90),
    null,
  )
})
test('a half-built grid yields half coverage, stable coastlines and no roofs on water', () => {
  const map = {
    sample: (x) => (x < 0 ? 81 : 266),
    ground: {
      paths: {},
      buildings: [-300, 300].map(x => ({rings:[[x,0,x+30,0,x+30,30,x,30]],height:30,base:0})),
    },
    offsetX: 1,
    offsetY: 1,
    range: 1800,
    metres: 1900,
    cover: true,
    count: 4,
    bearing: 0,
  }
  const a = project(map, 125)
  assert.equal(a.density, 0.5)
  assert.equal(a.water, 0.5)
  assert.ok(a.shore.length > 50)
  assert.ok(a.objects.some((o) => o.kind === 'building'))
  assert.ok(a.objects.every((o) => o.x >= 200))
  assert.ok(a.ripples.every(([x, y, w]) => x + w <= 200))
  assert.deepEqual(a.shore, project(map, 125).shore)
  assert.equal(project({ ...map, count: 3 }, 125).density, null)
})
test('a missing vector layer does not turn farmland into buildings or water', () => {
  const map = project({ sample: () => 40, bearing: 90, count: 0, metres: 2100, range: 1800, cover: true }, 54)
  assert.equal(map.density, null)
  assert.equal(map.shore.length, 0)
  assert.equal(map.fields, 1)
  assert.ok(map.objects.every((o) => o.kind === 'crop'))
})
