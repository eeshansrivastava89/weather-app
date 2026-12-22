import test from 'node:test'
import assert from 'node:assert/strict'
import { panel, challenge } from './tools/geography/places.mjs'
import { grid, cell } from './tools/geography/grids.mjs'
import { assessLandmark, measure, peaks, percentile, spearman } from './tools/geography/metrics.mjs'
import { deflateSync } from 'node:zlib'

test('study has distinct coordinates, a showcase list and separate discovery challenges', () => {
  assert.equal(panel.length, 36)
  assert.equal(new Set(panel.map((p) => p.key)).size, 36)
  assert.equal(new Set(panel.map((p) => [p.latitude, p.longitude].join())).size, 36)
  assert.equal(new Set(panel.map((p) => p.country)).size, 24)
  assert.equal(panel.filter((p) => p.target).length, 15)
  assert.equal(panel.filter((p) => challenge[p.key] && !p.target).length, 10)
})
test('missing observations are different from zero and ties use mean ranks', () => {
  assert.equal(percentile([null, 0, 10, Infinity]), 5)
  assert.equal(percentile([]), null)
  assert.equal(
    spearman([
      [0, 1],
      [2, 2],
    ]),
    null,
  )
  const seq = [0, 1, 1, 3, 4, 5, 6]
  assert.equal(spearman(seq.map((x) => [x, 0])), null)
  assert.equal(spearman(seq.map((x) => [x, -x])), -1)
  assert.equal(spearman(seq.map((x) => [x, x]).concat([[0, null]])), 1)
})
test('surface and volume decode different TIFF layouts, wrapping longitude and rejecting missing blocks', async () => {
  assert.deepEqual(cell(0, 180), cell(0, -180))
  for (const [kind, n, ptr, index] of [
    ['S', 2, 4, 2896],
    ['V', 4, 8, 3984],
  ]) {
    const point = { latitude: -22, longitude: 179.99 }
    const [x, y] = cell(point.latitude, point.longitude)
    const id = Math.floor(y / 512) * 844 + Math.floor(x / 512)
    const block = Buffer.alloc(512 * 512 * n)
    block.writeUIntLE(117, ((y % 512) * 512 + (x % 512)) * n, n)
    const data = deflateSync(block)
    const patch = await grid(kind, async (url, tag, offset, size) => {
      if (offset !== index) return data
      const bytes = Buffer.alloc(size)
      bytes.writeUInt32LE(9000000, id * ptr)
      bytes.writeUInt32LE(data.length, 352792 * ptr + id * 4)
      return bytes
    })
    assert.deepEqual((await patch(point, 0)).cells, [117])
    const missing = await grid(kind, async (u, t, i, size) => Buffer.alloc(size))
    await assert.rejects(missing(point, 0), /Missing/)
  }
})
const gridData = () => ({
  width: 101,
  x0: -5000,
  y0: -5000,
  dx: 100,
  dy: 100,
  s: Array(10201).fill(2000),
  v: Array(10201).fill(10000),
})
test('a secondary peak is separated from home and its volume never supplies invented heights', () => {
  const reference = gridData()
  assert.equal(peaks(reference), null)
  for (let y = 45; y <= 55; y++) for (let x = 65; x <= 75; x++) reference.v[y * 101 + x] *= 3
  const peak = peaks(reference)
  assert.equal(peak.ratio, 3)
  assert.equal(peak.east, 2000)
  assert.equal(peak.south, 0)
  reference.v.fill(0)
  assert.equal(peaks(reference), null)
})
const map = {
  range: 2000,
  radius: 1000,
  density: 0.1,
  bearing: 90,
  ground: { origin: [0, 0], buildings: [{ rings: [[90, -10, 110, -10, 110, 10, 90, 10]], nearby: 44 }] },
  objects: [{ kind: 'building', index: 0, x: 200, y: -4.4, h: 12 }],
  landmarks: [],
}
test('inverse projection respects camera bearing and excludes neighborhood estimates', () => {
  const pack = {
    view: { frame: { point: { latitude: 0, longitude: 0 } }, map },
    reference: gridData(),
    place: { key: 'fixture' },
  }
  const m = measure(pack)
  assert.ok(m.maxShift < 1e-6)
  assert.equal(m.difference, -10)
  assert.equal(m.tagged, 0)
  assert.equal(m.heightGap, null)
  assert.equal(m.skyline, null)
  assert.equal(m.found, null)
  assert.throws(
    () => measure({ ...pack, view: { ...pack.view, frame: { point: { latitude: 1, longitude: 2 } } } }),
    /origin/,
  )
})
test('exact ID recall measures placement even across the antimeridian and rejects namesakes', () => {
  const m = {
    ...map,
    bearing: 0,
    ground: { origin: [0, 179.999] },
    landmarks: [{ name: 'Other', qid: 12, x: 222.239, y: -2 }],
  }
  const hit = assessLandmark(m, [12, 'Site', 0, -179.999])
  assert.equal(hit.hit, true)
  assert.ok(hit.inside && hit.anchorGap < 1e-5)
  assert.equal(assessLandmark(m, [13, 'Other', 0, 179.999]).hit, false)
  assert.equal(assessLandmark(m, [13, 'Other', 5, 179.999]).inside, false)
})

test('visual comparison ignores a uniform light shift and keeps spatial differences', async () => {
  const { distance } = await import('./tools/geography/metrics.mjs')
  assert.ok(distance([10, 50, 125], [20, 60, 135]) < 1e-10)
  assert.ok(distance([0, 25, 75], [75, 25, 0]) > 0)
  assert.throws(() => distance([], []), /descriptor/)
})
