import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { discover, enrichView, localShards, landmarkSettings, sectorKeys } from './discovery.mjs'
import { sectors, edition } from './landmark-index.mjs'
import { identity } from './identity.mjs'
import { addPoint } from './points.mjs'

const signal = new AbortController().signal
const town = (buildings = [], points = []) => ({
  range: 1200,
  bearing: 0,
  ground: { origin: [0, 0], buildings, points },
  objects: buildings.map((_, index) => ({ kind: 'building', index, x: 200, y: -2, h: 3 })),
})
const park = { rings: [[-30, -30, 30, -30, 30, 30, -30, 30]], height: null, osm: 342 }
const library = { name: '町立図書館', kind: 'civic', east: 0, south: 0, osm: 231 }
const hall = [0, 0, 55, 'Town Hall', 'civic', 0, [512], true]
const options = { ...landmarkSettings, minimum: 0 }

test('one local map point can identify a small roof without pageviews, height, or a city list', () => {
  const map = town([park], [library])
  map.landmarks = discover(map, [])
  assert.equal(map.landmarks.length, 1)
  const [item] = map.landmarks
  assert.equal(item.name, library.name)
  assert.equal(item.match, 'footprint')
  assert.equal(item.factors.attention, 0)
  assert.equal(item.index, 0)
  assert.equal(map.ground.buildings[0].height, null)
  assert.ok(identity({ map }).peaks.has(map.objects[0]))
  assert.deepEqual(discover(town(), []), [])
  assert.deepEqual(discover(map, [], { ...options, limit: 0 }), [])
})

test('a map-only point in a small room does not outrank surrounding architecture', () => {
  const large = { rings: [[-90, -90, 90, -90, 90, 90, -90, 90]], height: 50 }
  const block = Array.from({ length: 14 }, (_, i) => ({
    ...large,
    rings: [large.rings[0].map((v) => v + 200 + i * 100)],
  }))
  const map = town([park, ...block], [library])
  assert.deepEqual(discover(map, []), [])
  assert.equal(discover(map, [], { ...options, minimumSample: 20 })[0].name, library.name)
})

test('typed map keys take precedence, with a geographic guard against stale links', () => {
  const scene = town([park, { ...park, osm: 512 }])
  assert.equal(discover(scene, [hall])[0].index, 1)
  const far = [700, ...hall.slice(1)]
  assert.equal(discover(scene, [far], options)[0].index, undefined)
  const church = { ...library, osm: 512, name: 'Hôtel de Ville' }
  const [local] = discover(town([], [church]), [hall])
  assert.equal(local.match, 'linked point')
  assert.equal(local.point, 512)
})

test('attention cannot label courtyards, overlapping roofs, imprecise coordinates or a neighbor', () => {
  const popular = [...hall]
  popular[5] = 9e6
  const hole = [-5, -5, 5, -5, 5, 5, -5, 5]
  for (const [plans, row] of [
    [[{ ...park, rings: [...park.rings, hole] }], popular],
    [[park, park], popular],
    [[park], [...popular.slice(0, 7), false]],
    [[park], [32, ...popular.slice(1)]],
  ]) {
    const [match] = discover(town(plans), [row])
    assert.equal(match.index, undefined)
    assert.equal(match.match, 'coordinate')
  }
})

test('aliases merge only within local evidence, and tile buffers, shops and transit names are skipped', () => {
  const points = []
  const add = (props, x = 0) => addPoint(points, { x: 0, y: 0, metres: 500 }, 0, props, [[x, 0]], 4096, 31)
  add({ class: 'bus', subclass: 'bus_stop', name: 'Hôtel de Ville' })
  add({ class: 'library', subclass: 'books', name: 'Library' })
  add({ class: 'town_hall', name: 'Hall' }, 4096)
  add({ class: 'town_hall', name: 'Hôtel de Ville' })
  assert.equal(points.length, 1)
  const found = discover(town([park], points), [[0, 0, 12, 'Hotel-de-Ville', 'civic', 0, [123], true]])
  assert.equal(found.length, 1)
  assert.equal(found[0].point, 31)
  assert.equal(found[0].qid, 12)
})

test('the same sector lookup handles opposite shores of the date line and high latitudes', () => {
  const keys = sectorKeys([-17, 179.999], 5000)
  assert.equal(keys.length, 2)
  assert.deepEqual(keys, sectorKeys([-17, -179.999], 5000))
  const map = town()
  map.ground.origin = [80, 179.999]
  const [p] = discover(map, [[-17999900, 8000000, ...hall.slice(2)]], options)
  assert.ok(p.x > 200 && p.x < 210)
})

test('every shipped shard decodes, has unique identities and the expected spatial key', () => {
  const seen = new Set()
  for (const key of sectors) {
    const bytes = readFileSync(new URL('./landmark-data/' + key + '.bin', import.meta.url))
    const rows = JSON.parse(gunzipSync(bytes))
    assert.ok(rows.length > 0 && rows.length <= 2400)
    for (const [lon, lat, qid, name, kind, rank, ids, precise, typeId] of rows) {
      assert.ok(Number.isSafeInteger(typeId) && typeId > 0)
      if (kind === 'hotel') assert.ok(rank >= 9000 && ids.some((id) => [2, 3].includes(id % 10)))
      assert.ok(!seen.has(qid))
      seen.add(qid)
      assert.ok(name && kind && rank >= 0 && typeof precise === 'boolean')
      assert.ok(ids.length && ids.every((id) => Number.isSafeInteger(id) && [1, 2, 3].includes(id % 10)))
      assert.ok(sectorKeys([lat / 1e5, lon / 1e5], 0).includes(key))
    }
  }
  for (const id of [
    12495, 45178, 2981, 3514109, 3633969, 2241722, 7060175, 91621915, 806429, 7926703, 16593169, 2671118,
  ])
    assert.ok(seen.has(id))
  assert.ok(!seen.has(887869)) // demolished tower
})

test('selects named points from the offline world index without a place string', async () => {
  for (const [lat, lon, qid] of [
    [25.19722, 55.274166, 12495],
    [-33.857058, 151.214897, 45178],
    [23.2629, 77.3928, 3514109],
    [26.830675, 80.925291, 3633969],
    [48.853, 2.3498, 2981],
  ]) {
    const map = town()
    map.ground.origin = [lat, lon]
    map.range = 100
    const view = await enrichView({ map }, signal, (url) => JSON.parse(gunzipSync(readFileSync(url))))
    assert.ok(
      view.map.landmarks.some((p) => p.qid === qid),
      String(qid),
    )
    assert.equal(view.map.landmarkEdition, edition)
    assert.equal(await enrichView(view, signal, () => assert.fail('warm read')), view)
  }
})

test('bad or missing shards leave local evidence usable and retryable, cancellation propagates', async () => {
  const map = town([park], [library])
  map.ground.origin = [47.5622, 13.6493]
  for (const bad of [() => Promise.reject(Error('offline')), async () => new Response(gzipSync('[[]]'))]) {
    const view = await enrichView({ map }, signal, localShards(signal, bad))
    assert.equal(view.map.landmarkEdition, null)
    assert.equal(view.map.landmarks[0].name, library.name)
  }
  let calls = 0
  const read = localShards(signal, async () => {
    calls++
    return new Response(gzipSync('[]'))
  })
  await Promise.all([enrichView({ map }, signal, read), enrichView({ map }, signal, read)])
  assert.equal(calls, sectorKeys(map.ground.origin, 2220).length)
  await assert.rejects(enrichView({ map }, AbortSignal.abort(), read), { name: 'AbortError' })
})

test('unverified names in peripheral unmeasured buildings or repeated across sites can abstain', () => {
  const remote = { ...park, rings: [park.rings[0].map((v, i) => (i % 2 ? v + 1100 : v))] }
  const point = { ...library, south: 1100 }
  assert.deepEqual(discover(town([remote], [point]), []), [])
  assert.deepEqual(discover(town([park], [library, { ...library, osm: 321, east: 90 }]), []), [])
  assert.equal(discover(town([{ ...remote, height: 45 }], [point]), [])[0].name, library.name)
})

test('a hotel tenant cannot claim a roof by containment alone', () => {
  const hotel = [0, 0, 22, 'Hotel', 'hotel', 9500, [512], true]
  assert.equal(discover(town([park]), [hotel], options)[0].match, 'coordinate')
  assert.equal(discover(town([{ ...park, osm: 512 }]), [hotel], options)[0].match, 'identifier')
})

test('a village watermill can qualify from a named local map feature alone', () => {
  const points = []
  addPoint(
    points,
    { x: 0.5, y: 0.5, metres: 1000 },
    0,
    { subclass: 'watermill', name: 'Moulin' },
    [[500, 500]],
    1000,
    231,
  )
  const [site] = discover(town([park], points), [])
  assert.equal(site.kind, 'mill')
  assert.equal(site.match, 'footprint')
})
