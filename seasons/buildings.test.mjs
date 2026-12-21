import test from 'node:test'
import assert from 'node:assert/strict'
import { addBuildings, bounds, projectBuilding, rise } from './buildings.mjs'
import { project } from './projection.mjs'
import { groundPlan } from './ground.mjs'
import { heightGrid, heightTag, heightURL } from './height-grid.mjs'
import { gridSample } from '../test/map-samples.mjs'

const square = [0, 0, 40, 0, 40, 20, 0, 20]
const court = [10, 5, 10, 15, 30, 15, 30, 5]
const place = { latitude: -33.45694, longitude: -70.64827 }
function add(out, props, paths = [square]) {
  addBuildings(out, { x: 1, y: 1, metres: 100 }, 3, props, paths, 100)
}

test('detached buildings, courtyards and footprint scale survive a JSON round trip', () => {
  const out = []
  add(out, { render_height: 12.5, colour: '#D8a010' }, [square, court, [70, 70, 90, 70, 90, 90, 70, 90]])
  const [first, second] = JSON.parse(JSON.stringify(out))
  assert.deepEqual(first, { rings: [square, court], height: 12.5, base: 0, color: '#D8a010' })
  assert.equal(second.rings.length, 1)
  const north = projectBuilding(first, 0, 1000)
  const east = projectBuilding(first, 90, 1000)
  assert.equal(north.faces.length, 2)
  assert.equal(north.rings.length, 2)
  assert.ok(bounds(north.rings[0]).width > bounds(east.rings[0]).width)
  assert.deepEqual(first.rings, [square, court])
})

test('tile buffers clip to the seam and hidden 3D shells and invalid parts are omitted', () => {
  const out = []
  add(out, { hide_3d: 1 })
  add(out, { render_min_height: 12, render_height: 10 })
  add(out, { location: 'underground' })
  add(out, { colour: 'url(test)', render_height: 5 }, [[-10, 0, 15, 0, 15, 20, -10, 20]])
  assert.deepEqual(out, [{ height: null, base: 0, rings: [[0, 0, 15, 0, 15, 20, 0, 20]] }])
})

function scene(nearby) {
  const ground = groundPlan(place)
  add(ground.buildings, { render_height: 5 })
  add(ground.buildings, { render_height: 41 }, [[70, 0, 90, 0, 90, 20, 70, 20]])
  return project(
    { ground, nearby, metres: 1000, range: 1000, bearing: 0, count: 4, sample: () => 0, landUse: () => 52 },
    17,
  )
}
test('a neighborhood estimate never overwrites an outline height or creates a tower', () => {
  const map = scene(() => 72)
  const [a, b] = map.ground.buildings
  assert.deepEqual([a.height, a.nearby, b.height, b.nearby], [null, 72, 41, null])
  assert.equal(a.zone, 52)
  assert.equal(rise(a), rise({ nearby: 24 }))
  assert.ok(rise(a) < rise(b))
  assert.equal(scene().ground.buildings[0].nearby, null)
  assert.equal(map.density, scene().density)
  assert.deepEqual(
    map,
    scene(() => 72),
  )
})

test('raised parts follow a matching podium even if the input order is reversed', () => {
  const ground = groundPlan(place)
  for (const [base, h] of [
    [50, 90],
    [40, 50],
    [0, 40],
    [100, 110],
  ])
    add(ground.buildings, { render_height: h, render_min_height: base })
  add(ground.buildings, { render_min_height: 40, render_height: 150 }, [[70, 0, 90, 0, 90, 20, 70, 20]])
  const map = project({ ground, metres: 1000, range: 1000, bearing: 0, count: 4, sample: () => 0 }, 3)
  assert.deepEqual(
    map.objects.map((o) => map.ground.buildings[o.index].height),
    [40, 50, 90],
  )
})

const signal = new AbortController().signal
test('height reads are bounded, wrap at the date line and preserve missing values', async () => {
  for (const value of [12.34, 0, -1, NaN]) {
    const sample = gridSample(value),
      ranges = []
    const read = await heightGrid({ latitude: 0, longitude: 179.999 }, signal, async (url, opts) => {
      assert.equal(url, heightURL)
      assert.equal(opts.redirect, 'manual')
      const range = opts.headers.Range
      const block = sample(range)
      ranges.push(range)
      return new Response(block, {
        status: 206,
        headers: { etag: heightTag, 'content-length': block.length },
      })
    })
    assert.equal(ranges.length, 3)
    assert.equal(read(-300, 0), value > 0 ? 12.3 : null)
    assert.equal(read(300, 0), value > 0 ? 12.3 : null)
    assert.equal(read(1e6, 0), null)
  }
})

test('a changed file, ignored range, corrupt payload or provider outage leaves heights unknown', async () => {
  for (const response of [
    new Response('unbounded'),
    new Response(null, { status: 302 }),
    new Response('bad', { status: 206, headers: { etag: 'other' } }),
    new Response(new Uint8Array(16), { status: 206, headers: { etag: heightTag, 'content-length': 16 } }),
  ]) {
    assert.equal(await heightGrid(place, signal, async () => response), null)
  }
  assert.equal(
    await heightGrid(place, signal, async () => {
      throw Error('unavailable')
    }),
    null,
  )
  const parent = AbortSignal.abort()
  await assert.rejects(
    heightGrid(place, parent, async () => {
      parent.throwIfAborted()
    }),
    { name: 'AbortError' },
  )
})
