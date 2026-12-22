import test from 'node:test'
import assert from 'node:assert/strict'
import { detection, fillGaps } from './infill.mjs'
import { discover, landmarkSettings } from './discovery.mjs'

const square = (x, y, r) => [x - r, y - r, x + r, y - r, x + r, y + r, x - r, y + r]
function candidate(provider = 'google', confidence = 0.9, ring = square(500, 500, 10), extras = {}) {
  const dataset = provider === 'google' ? 'Google Open Buildings' : 'Microsoft ML Buildings'
  return detection(
    {
      '@geometry_source': dataset,
      sources: JSON.stringify([{ dataset, provider, confidence, license: 'ODbL-1.0' }]),
      height: 400,
      num_floors: 75,
      ...extras,
    },
    [ring],
    1000,
    -500,
    -500,
    1000,
  )
}
const view = () => ({
  ground: { buildings: [], paths: {}, origin: [0, 0] },
  objects: [{ kind: 'roof', x: 200, y: -2 }],
  density: 0,
  radius: 480,
  bearing: 0,
  range: 1000,
})
const survey = () => ({
  count: 4,
  metres: 1000,
  offsetX: 0.5,
  offsetY: 0.5,
  sample: () => 50,
  landUse: () => 0,
  ground: { paths: {}, buildings: [] },
})

test('accept only supported single-building imagery with known rights and credible scores', () => {
  assert.equal(candidate('google', 0.75).inferred, 'google')
  assert.equal(candidate('microsoft', null).confidence, null)
  for (const c of [
    candidate('google', null),
    candidate('google', 0.749),
    candidate('microsoft', 0.3),
    candidate('other'),
    candidate('google', 0.95, square(10, 100, 10)),
    candidate('google', 0.95, square(100, 100, 2)),
    ...[{ sources: 'bad' }, { is_underground: 1 }, { min_height: 2 }, { has_parts: 1 }].map((p) =>
      candidate('google', 0.9, undefined, p),
    ),
  ])
    assert.equal(c, undefined)
})

test('one estimated street roof replaces texture without inventing a measured tower or landmark', () => {
  const a = view(),
    raw = survey()
  const boxes = [candidate('microsoft', null), candidate()]
  const filled = fillGaps(a, raw, boxes.slice())
  assert.deepEqual(filled, fillGaps(a, raw, boxes.reverse()))
  assert.equal(a.ground.buildings.length, 0)
  assert.equal(filled.objects.length, 1)
  assert.equal(filled.objects[0].h, 3)
  assert.equal(filled.ground.buildings[0].height, null)
  assert.equal(filled.ground.buildings[0].inferred, 'google')
  assert.equal(filled.ground.infill.google, 1)
  assert.equal(filled.mappedDensity, 0)
  assert.equal(filled.density, 25 / (240 * 240))
  assert.equal(fillGaps(filled, raw, boxes), filled)
  const [site] = discover(filled, [[0, 0, 42, 'Watermill', 'mill', 40, [12], true]], {
    ...landmarkSettings,
    minimum: 0,
  })
  assert.equal(site.index, undefined)
  assert.equal(site.match, 'coordinate')
})

test('protect courtyards, routes, conflicting land cover and incomplete surveys', () => {
  const a = view()
  for (const override of [
    { count: 3 },
    { sample: () => 0 },
    { sample: () => 80 },
    { sample: () => 10 },
    { sample: () => 31 },
    { sample: (x, y) => (x === 4 && y === 4 ? 81 : 50) },
    { ground: { buildings: [], paths: { street: [[-200, 5, 100, 5]] } } },
    { ground: { buildings: [{ rings: [square(0, 0, 40), square(0, 0, 30)] }], paths: {} } },
  ])
    assert.equal(fillGaps(a, { ...survey(), ...override }, [candidate()]), a)
  const town = fillGaps(a, { ...survey(), sample: () => 0, nearby: () => 8 }, [candidate('microsoft', null)])
  assert.equal(town.ground.buildings[0].nearby, 8)
  assert.equal(town.ground.buildings[0].height, null)
})

test('rotation keeps the real footprint center and the mapped roof retains its drawing cell', () => {
  const a = view()
  a.bearing = 90
  const box = candidate('google', 0.95, square(600, 500, 10))
  const b = fillGaps(a, survey(), [box])
  const o = b.objects.find((x) => x.kind === 'building')
  assert.equal(o.x, 200)
  assert.equal(o.y, -6.8)
  a.objects = [o]
  a.ground.buildings = [{ rings: [square(100, 0, 4)] }]
  assert.equal(fillGaps(a, survey(), [box]).ground.buildings.length, 1)
})
