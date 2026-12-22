import { detection, fillGaps } from './infill.mjs'
import { bounds, rise } from './buildings.mjs'
import { region } from './geography.mjs'
import { buildingDetails } from './vector.mjs'
import { readTiles, release } from './overture.mjs'

export const forms = new Set([
  'flat',
  'gabled',
  'hipped',
  'half_hipped',
  'saltbox',
  'gambrel',
  'mansard',
  'pyramidal',
  'dome',
  'round',
  'skillion',
  'onion',
  'cone',
])
const material =
  /^(brick|stone|sandstone|limestone|glass|metal|concrete|wood|timber|plaster|slate|copper|tiles|roof_tiles|thatch|steel|zinc|grass)$/
const color = /^#[0-9a-f]{6}$/i

// Do not treat an inferred number of floors, an ML estimate or a
// neighborhood average as a measured height. Keep the original map intact.
export function details(p) {
  const d = {}
  if (forms.has(p.roof_shape)) d.roof = p.roof_shape
  if (d.roof && d.roof !== 'flat') {
    if (Number.isFinite(p.roof_height) && p.roof_height > 0 && p.roof_height <= 120) d.rise = p.roof_height
    if (p.roof_orientation === 'across') d.across = true
    if (Number.isFinite(p.roof_direction) && p.roof_direction >= 0 && p.roof_direction <= 360)
      d.direction = p.roof_direction
  }
  if (color.test(p.roof_color)) d.roofColor = p.roof_color
  if (color.test(p.facade_color)) d.color = p.facade_color
  if (material.test(p.facade_material)) d.wall = p.facade_material
  if (material.test(p.roof_material)) d.tile = p.roof_material
  if (Number.isInteger(p.num_floors) && p.num_floors > 0 && p.num_floors <= 200) d.floors = p.num_floors
  if (
    Number.isFinite(p.height) &&
    p.height > 0 &&
    p.height <= 1000 &&
    p['@height_source'] === 'OpenStreetMap'
  )
    d.height = p.height
  return Object.keys(d).length ? d : null
}

// One-to-one matches in the original ground plane. OpenMapTiles often
// merges geometries, so an identifier alone is insufficient.
function similarity(a, b) {
  const dx = Math.abs(a.east - b.east),
    dy = Math.abs(a.south - b.south)
  const overlap = (x, y, d) => Math.max(0, Math.min(x, y, (x + y) / 2 - d))
  const shared = overlap(a.width, b.width, dx) * overlap(a.depth, b.depth, dy)
  return shared / (a.width * a.depth + b.width * b.depth - shared)
}

export function matchDetails(map, samples) {
  const bins = new Map()
  for (const sample of samples) {
    const k = Math.floor(sample.east / 60)
    if (!bins.has(k)) bins.set(k, [])
    bins.get(k).push(sample)
  }
  const buildings = map.ground.buildings
  const claims = new Map()
  for (let i = 0; i < buildings.length; i++) {
    const plan = buildings[i],
      a = bounds(plan.rings[0])
    if (!a.width || !a.depth) continue
    const k = Math.floor(a.east / 60)
    let best,
      score = 0,
      second = 0
    for (let j = k - 1; j <= k + 1; j++)
      for (const b of bins.get(j) || []) {
        if (Math.abs(a.south - b.south) > 12 || Math.abs(a.east - b.east) > 12) continue
        if (!!plan.base !== !!b.base || (plan.base && Math.abs(plan.base - b.base) > 1)) continue
        const same = b.osm && b.osm === plan.osm
        const overlap = similarity(a, b)
        if (overlap < (same ? 0.64 : 0.88)) continue
        // Require closely corresponding vertices in both directions when
        // source IDs cannot be compared. Never snap to a nearby box.
        if (!same && (plan.rings.length > 1 || !similarOutline(plan.rings[0], b.ring))) continue
        const value = overlap + (same ? 1 : 0)
        if (value > score) {
          second = score
          score = value
          best = b
        } else second = Math.max(second, value)
      }
    if (!best || score - second < 0.06) continue
    const existing = claims.get(best)
    if (existing) existing.ambiguous = true
    else claims.set(best, { i, match: score > 1 ? 'id' : 'outline' })
  }
  const updated = buildings.slice()
  let count = 0
  for (const [sample, { i, match, ambiguous }] of claims) {
    if (ambiguous) continue
    const plan = buildings[i]
    const detail = { ...sample.detail, match }
    if (sample.part) detail.part = true
    if (plan.height != null) delete detail.height
    if (detail.height && detail.height <= plan.base) delete detail.height
    if (!Object.keys(detail).some((k) => k !== 'match' && k !== 'part')) continue
    updated[i] = { ...plan, detail }
    count++
  }
  if (!count) return map
  const objects = map.objects.map((obj) => {
    if (obj.kind !== 'building') return obj
    const height = updated[obj.index].detail?.height
    return height ? { ...obj, h: rise({ height }) } : obj
  })
  return { ...map, objects, ground: { ...map.ground, buildings: updated, architecture: { release, count } } }
}

function similarOutline(a, b) {
  if (a.length * b.length > 40000) return false
  function near(p, q) {
    for (let i = 0; i < p.length; i += 2) {
      let j = 0
      while (j < q.length && (Math.abs(p[i] - q[j]) > 2 || Math.abs(p[i + 1] - q[j + 1]) > 2)) j += 2
      if (j === q.length) return false
    }
    return true
  }
  return near(a, b) && near(b, a)
}

export async function architecture(point, parent, get = fetch, candidates) {
  const area = region(point)
  const signal = AbortSignal.any([parent, AbortSignal.timeout(2600)])
  const samples = []
  const tiles = area.tiles
    .map((t, i) => ({ ...t, i, d: Math.hypot((i % 2) + 0.5 - area.x, Math.floor(i / 2) + 0.5 - area.y) }))
    .sort((a, b) => a.d - b.d)
  try {
    await readTiles(
      tiles.map((t) => t.path),
      signal,
      get,
      (bytes, index) => {
        const i = tiles[index].i
        const left = ((i % 2) - area.x) * area.metres,
          top = (Math.floor(i / 2) - area.y) * area.metres
        const batch = [], detected = []
        buildingDetails(bytes, (layer, p, paths, extent) => {
          if (p.is_underground) return
          if (p['@geometry_source'] !== 'OpenStreetMap') {
            if (layer === 'building' && candidates && detected.length < 12000) {
              const box = detection(p, paths, extent, left, top, area.metres)
              if (box) detected.push(box)
            }
            return
          }
          const detail = details(p)
          if (!detail) return
          const id = /"record_id":"([wr])(\d+)@/.exec(p.sources)
          const osm = id ? Number(id[2]) * 10 + (id[1] === 'w' ? 2 : 3) : null
          for (const path of paths) {
            if (path.length < 6 || path.length > 2000 || path.some((v) => v < 0 || v > extent)) continue
            const ring = path.map((v, n) => Math.round((n % 2 ? top : left) + (v * area.metres) / extent))
            let area2 = 0
            for (let j = 0, k = ring.length - 2; j < ring.length; k = j, j += 2)
              area2 += ring[k] * ring[j + 1] - ring[j] * ring[k + 1]
            if (area2 < 16) continue
            batch.push({
              ...bounds(ring),
              ring,
              osm,
              base: p.min_height || 0,
              part: layer === 'building_part',
              detail,
            })
          }
        })
        // Commit only complete tiles. Bound each tile separately so arrival
        // order cannot give one neighborhood the whole budget.
        for (const box of detected) candidates.push(box)
        for (const record of batch) samples.push(record)
      },
    )
  } catch {
    /* Roof data is independent of the primary map. */
  }
  parent.throwIfAborted()
  return samples
}

// Bound any extra wait after the main view becomes usable. A failed
// supplement never invalidates the weather, original outlines or terrain.
export function prepareBuildings(point, parent, get) {
  const controller = new AbortController()
  const signal = AbortSignal.any([parent, controller.signal])
  const candidates = []
  const data = architecture(point, signal, get, candidates).catch(() => {
    candidates.length = 0
    return []
  })
  return async (map, raw) => {
    const timer = setTimeout(() => controller.abort(), 1000)
    try {
      const rows = await data
      return fillGaps(rows.length ? matchDetails(map, rows) : map, raw, candidates)
    } finally {
      clearTimeout(timer)
    }
  }
}
