import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { tileId, directory, readTiles, archiveTag } from './overture.mjs'
import { details, matchDetails, prepareBuildings, forms } from './architecture.mjs'
import { bounds } from './buildings.mjs'
import { profileFor, illustratedSites, profiles } from './profiles.mjs'
import { roofProfile, finish } from './roofs.mjs'

test('PMTiles IDs use Hilbert order and directory runs stop at gaps', () => {
  assert.deepEqual(
    [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
    ].map(([x, y]) => tileId(x, y, 1)),
    [1, 2, 3, 4],
  )
  const lookup = directory(Uint8Array.of(2, 1, 5, 3, 1, 10, 12, 4, 0))
  assert.equal(lookup(0), null)
  assert.equal(lookup(3).start, 3)
  assert.equal(lookup(4), null)
  assert.equal(lookup(6).start, 13)
  assert.throws(() => directory(Uint8Array.of(1, 1, 1, 1, 128)))
})
test('read only the pinned archive, handle shared directories and a missing tile', async () => {
  const id = tileId(0, 0)
  const varint = (n) => (n < 128 ? [n] : [128 + (n % 128), ...varint(Math.floor(n / 128))])
  const tile = gzipSync('fixture')
  const leaf = gzipSync(Buffer.from([1, ...varint(id), 1, tile.length, 1]))
  const root = gzipSync(Buffer.from([1, ...varint(id), 0, leaf.length, 1]))
  const header = Buffer.alloc(16384)
  header.write('PMTiles')
  header[7] = 3
  for (const [i, n] of [
    [8, 127],
    [16, root.length],
    [40, 16384],
    [56, 16384 + leaf.length],
  ])
    header.writeBigUInt64LE(BigInt(n), i)
  header.set([2, 2, 1], 97)
  header.set(root, 127)
  const bytes = Buffer.concat([header, leaf, tile])
  const seen = []
  const signal = new AbortController().signal
  const get = async (_, options) => {
    const [a, b] = options.headers.Range.slice(6).split('-').map(Number)
    seen.push(a)
    return new Response(bytes.subarray(a, b + 1), {
      status: 206,
      headers: { etag: archiveTag, 'content-length': b - a + 1 },
    })
  }
  const tiles = []
  const paths = ['14/0/0', '14/0/1']
  assert.equal(await readTiles(paths, signal, get, (b, i) => tiles.push([i, Buffer.from(b).toString()])), 1)
  assert.deepEqual(tiles, [[0, 'fixture']])
  assert.deepEqual(seen, [0, 16384, 16384 + leaf.length])
  for (const status of [200, 206, 429]) {
    await assert.rejects(
      readTiles(
        paths,
        signal,
        async () => new Response(header, { status, headers: { etag: 'wrong', 'content-length': 16384 } }),
        assert.fail,
      ),
    )
  }
  await assert.rejects(readTiles(paths, AbortSignal.abort(), get, assert.fail))
  assert.equal(seen.length, 3)
})
test('only sourced, plausible fields survive', () => {
  assert.equal(
    details({
      height: 231,
      '@height_source': 'ML',
      num_floors: -2,
      roof_shape: 'unknown',
      roof_color: 'red',
      roof_direction: 0,
    }),
    null,
  )
  assert.deepEqual(
    details({
      height: 72,
      '@height_source': 'OpenStreetMap',
      num_floors: 19,
      facade_material: 'brick',
      roof_shape: 'hipped',
      roof_direction: 0,
      roof_height: 5,
    }),
    { height: 72, floors: 19, wall: 'brick', roof: 'hipped', direction: 0, rise: 5 },
  )
  assert.equal(finish('#aa8844', 'brick'), '#aa8844')
})
const ring = [0, 0, 20, 0, 20, 10, 0, 10]
const plan = { osm: 122, rings: [ring], base: 0, height: null }
const row = { ...bounds(ring), ring, osm: 122, detail: { height: 18, roof: 'hipped' }, base: 0 }
const town = (...buildings) => ({
  ground: { buildings },
  objects: buildings.map((_, index) => ({ kind: 'building', index, h: 3 })),
})
test('keep IDs, part elevations and original mapped heights distinct from estimates', () => {
  const original = town(plan)
  const view = matchDetails(original, [row])
  assert.equal(view.ground.buildings[0].detail.match, 'id')
  assert.equal(view.ground.buildings[0].detail.height, 18)
  assert.equal(original.objects[0].h, 3)
  assert.equal(plan.detail, undefined)
  const part = matchDetails(town({ ...plan, height: 22, base: 7 }), [
    { ...row, base: 7, osm: null, part: true },
  ])
  assert.deepEqual(part.ground.buildings[0].detail, { part: true, roof: 'hipped', match: 'outline' })
  assert.equal(part.ground.buildings[0].height, 22)
})
test('reject ambiguous, displaced, stacked and same-box different outlines', () => {
  const original = town(plan)
  for (const rows of [
    [row, row],
    [{ ...row, east: 90 }],
    [{ ...row, base: 8 }],
    [{ ...row, osm: null, ring: [0, 0, 20, 0, 10, 10] }],
  ])
    assert.equal(matchDetails(original, rows), original)
  const twins = town(plan, plan)
  assert.equal(matchDetails(twins, [row]), twins)
  const court = town({ ...plan, rings: [ring, ring] })
  assert.equal(matchDetails(court, [{ ...row, osm: null }]), court)
})
test('missing optional archive never replaces the primary view', async () => {
  const map = town(plan)
  let requests = 0
  const done = prepareBuildings(
    { latitude: -42, longitude: 179.999 },
    new AbortController().signal,
    async () => {
      requests++
      return new Response(null, { status: 503 })
    },
  )
  assert.equal(await done(map), map)
  assert.equal(requests, 1)
})
test('camera-aligned roofs stay finite and inside the total height budget', () => {
  for (const roof of forms)
    for (const bearing of [0, 90, 237]) {
      const d = { roof, rise: 6, direction: 0 }
      const shape = roofProfile([ring], d, bearing, 30, 15)
      if (roof === 'flat') assert.equal(shape, null)
      else {
        assert.equal(shape.h, 3)
        for (const plane of shape.planes || []) assert.ok(plane.points.every(Number.isFinite))
      }
      assert.equal(roofProfile([ring, ring], d, bearing, 30, 15), null)
    }
  const profile = (roof, bearing = 0) => roofProfile([ring], { roof, direction: 0 }, bearing, 30, 15).planes
  assert.notDeepEqual(profile('gabled'), profile('gabled', 90))
  assert.equal(profile('gambrel').length, 8)
  assert.equal(profile('skillion').length, 5)
})
test('illustrations follow a resolved identity or structural type, never just a name or pin', () => {
  const icon = { qid: 45178, x: 150, y: 0, score: 0.4 }
  const local = { typeId: 39715, index: 0, x: 270, y: 2, score: 0.6 }
  assert.equal(profileFor({ name: 'Sydney Opera House', index: 0 }), undefined)
  assert.equal(profileFor({ ...icon, point: 102, match: 'point' }), undefined)
  assert.equal(profileFor({ ...icon, point: 101, match: 'linked point' }), undefined)
  assert.equal(profileFor({ ...icon, point: 102, match: 'linked point' }), 'shells')
  assert.equal(profileFor({ ...local, index: null, point: 102, match: 'linked point' }), undefined)
  const map = {
    ...town(plan, plan, plan),
    landmarks: [
      { ...icon, index: 1 },
      local,
      { ...local, index: 2, x: 271, score: 0.2 },
      { ...local, index: 1, x: 60 },
    ],
  }
  const drawn = illustratedSites(map, [])
  assert.deepEqual(
    drawn.map((s) => s.id),
    ['shells', 'beacon'],
  )
  assert.ok(drawn.every((s) => profiles[s.id] && s.scale <= 1))
})

test('specific structure tags survive broad categories without guessing from names', async () => {
  const { addPoint } = await import('./points.mjs')
  const points = []
  for (const subclass of ['clock_tower', 'tower', 'water_tower', 'windmill', 'watermill', 'observatory'])
    addPoint(points, { x: 0, y: 0, metres: 10 }, 0, { name: 'Clock Tower', subclass }, [[2, 2]], 4, 102)
  assert.deepEqual(points.map((point) => profileFor({ ...point, index: 0 })),
    ['clocktower', undefined, 'tank', 'mill', undefined, 'observatory'])
  assert.ok(points.every((point) => profileFor(point) === undefined))
  assert.equal(profileFor({ index: 1, typeId: 1440300 }), 'clocktower')
  assert.equal(profileFor({ index: 1, typeId: 62832 }), 'observatory')
})

test('reviewed sites need geometry, retain coordinates and never replace inferred outlines', () => {
  for (const [qid, id] of [
    [7252778, 'academy'], [7060175, 'depot'], [79306837, 'chapel'],
    [2942242, 'cathedral'], [2671118, 'xieng'], [448450, 'aloha'],
  ]) {
    const point = { qid, x: 82, y: 2, score: 1 }
    assert.equal(profileFor({ ...point, match: 'coordinate' }), undefined)
    const map = town(plan, { ...plan, inferred: true })
    map.landmarks = [{ ...point, index: 1 }]
    assert.deepEqual(illustratedSites(map, []), [])
    map.landmarks.push({ ...point, index: 0 }, { ...point, match: 'linked point', point: 102, x: 290 })
    const drawn = illustratedSites(map, [])
    assert.deepEqual(drawn.map((s) => [s.id, s.x, s.y]), [[id, 82, 2]])
  }
})
