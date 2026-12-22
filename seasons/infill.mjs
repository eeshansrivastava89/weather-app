// Optional imagery-derived outlines from the same Overture tiles as the
// roof tags. These never participate in camera selection or map ID joins.
import { bounds, rise } from './buildings.mjs'
import { contains } from './points.mjs'
import { blockAt, horizon, corridors } from './projection.mjs'
import { release } from './overture.mjs'

const sources = new Map([
  ['Google Open Buildings', 'google'],
  ['Microsoft ML Buildings', 'microsoft'],
])

export function detection(p, paths, extent, left, top, metres) {
  const dataset = p['@geometry_source']
  const inferred = sources.get(dataset)
  if (!inferred || paths.length !== 1 || p.has_parts || p.min_height || p.is_underground) return
  const path = paths[0]
  if (path.length < 6 || path.length > 48 || path.some((v) => v <= 0 || v >= extent)) return
  let source
  try {
    source = JSON.parse(p.sources).find((s) => s.dataset === dataset && !s.property)
  } catch {
    return
  }
  if (source?.provider !== inferred || source.license !== 'ODbL-1.0') return
  const confidence = source.confidence
  if (confidence != null || inferred === 'google') {
    if (!Number.isFinite(confidence) || confidence < 0.75 || confidence > 1) return
  }
  const ring = path.map((v, n) => Math.round((n % 2 ? top : left) + (v * metres) / extent))
  const box = bounds(ring)
  if (Math.min(box.width, box.depth) < 4 || Math.max(box.width, box.depth) > 90) return
  let area = 0
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    area += (ring[j] * ring[i + 1] - ring[i] * ring[j + 1]) / 2
  if (area < 24 || area < box.width * box.depth * 0.35) return
  return { ...box, ring, inferred, confidence: confidence ?? null }
}

// Reserve the entire bounding box, including courtyards. Two-metre cells
// deliberately leave a margin for misregistration between image dates.
function reservations(raw) {
  const side = Math.ceil(raw.metres) + 1
  const occupied = new Uint8Array(side * side)
  const col = (x) => Math.floor((x + raw.offsetX * raw.metres) / 2)
  const row = (y) => Math.floor((y + raw.offsetY * raw.metres) / 2)
  function reserve({ east, south, width, depth }, primary = false) {
    const l = Math.max(0, col(east - width / 2)),
      r = Math.min(side - 1, col(east + width / 2))
    const t = Math.max(0, row(south - depth / 2)),
      b = Math.min(side - 1, row(south + depth / 2))
    if (r < l || b < t) return false
    if (!primary)
      for (let y = t; y <= b; y++) for (let x = l; x <= r; x++) if (occupied[y * side + x]) return false
    for (let y = t; y <= b; y++) occupied.fill(1, y * side + l, y * side + r + 1)
    return true
  }
  for (const plan of raw.ground.buildings) reserve(bounds(plan.rings[0]), true)
  for (const lines of Object.values(raw.ground.paths))
    for (const line of lines)
      for (let j = 2; j < line.length; j += 2) {
        const x = line[j - 2],
          y = line[j - 1],
          dx = line[j] - x,
          dy = line[j + 1] - y
        const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 2))
        for (let i = 0; i <= n; i++) {
          const a = col(x + (dx * i) / n),
            b = row(y + (dy * i) / n)
          if (a >= 0 && a < side && b >= 0 && b < side) occupied[b * side + a] = 1
        }
      }
  return reserve
}

function blocked(code) {
  return code >= 256 || [80, 81, 10, 95, 31].includes(code)
}

export function fillGaps(map, raw, candidates) {
  if (!candidates.length || raw?.count !== 4 || !map.ground || map.ground.infill || !(map.radius > 0))
    return map
  const reserve = reservations(raw)
  const { bearing, range, radius } = map
  const step = radius / 120
  const mask = corridors(map)
  const cos = Math.cos((bearing * Math.PI) / 180),
    sin = Math.sin((bearing * Math.PI) / 180)
  const blocks = new Set(map.objects.filter((o) => o.kind === 'building').map((o) => blockAt(o.x, o.y)))
  const additions = new Map()
  let cells = 0
  // Keep the outcome independent of network completion order.
  candidates.sort((a, b) => b.confidence - a.confidence || a.east - b.east || a.south - b.south)
  next: for (const box of candidates) {
    const { east, south, width, depth, ring, inferred, confidence } = box
    const code = raw.sample(east, south)
    if (blocked(code)) continue
    const nearby = raw.nearby?.(east, south) ?? null
    const zone = raw.landUse(east, south)
    // Require independent built evidence, particularly for unscored outlines.
    if (code !== 50 && !(zone >= 51 && zone <= 54) && !(nearby > 0)) continue
    if (ring.some((v, i) => !(i % 2) && blocked(raw.sample(v, ring[i + 1])))) continue
    // A narrow waterway can pass between all four corners.
    for (let a = east - width / 2 + 2; a < east + width / 2; a += 4)
      for (let b = south - depth / 2 + 2; b < south + depth / 2; b += 4)
        if (blocked(raw.sample(a, b))) continue next
    if (!reserve(box)) continue
    const rings = [ring]
    // Use the same fixed area and cell centres as the original survey,
    // independent of the number of roofs that fit on the screen.
    for (
      let i = Math.max(-120, Math.floor((east - width / 2) / step));
      i < 120 && (i + 0.5) * step < east + width / 2;
      i++
    )
      for (
        let j = Math.max(-120, Math.floor((south - depth / 2) / step));
        j < 120 && (j + 0.5) * step < south + depth / 2;
        j++
      ) {
        const a = (i + 0.5) * step,
          b = (j + 0.5) * step
        if (contains(rings, a, b) && !blocked(raw.sample(a, b))) cells++
      }
    const x = 200 + ((east * cos + south * sin) * 200) / range
    const y = -2 + ((-east * sin + south * cos) * 48) / range
    if (x < 0 || x >= 400 || y < horizon || y >= horizon + 120) continue
    const key = blockAt(x, y)
    if (blocks.has(key) || additions.has(key) || mask[(Math.floor(y) - horizon) * 400 + Math.floor(x)] >= 2)
      continue
    const seed = Math.imul(east, 73856093) ^ Math.imul(south, 19349663)
    const plan = { rings, inferred, confidence, height: null, base: 0, nearby }
    if (zone >= 51 && zone <= 54) plan.zone = zone
    additions.set(key, { key, plan, x, y, seed: seed >>> 0 })
  }
  if (!additions.size && !cells) return map
  const buildings = map.ground.buildings.slice()
  const infill = { release, google: 0, microsoft: 0 }
  const drawn = new Set()
  const objects = []
  for (const { key, plan, x, y, seed } of [...additions.values()]
    .sort((a, b) => a.seed - b.seed)
    .slice(0, 480)) {
    drawn.add(key)
    infill[plan.inferred]++
    objects.push({ kind: 'building', index: buildings.push(plan) - 1, x, y, seed, h: rise(plan) })
  }
  for (const obj of map.objects)
    if (obj.kind !== 'roof' || !drawn.has(blockAt(obj.x, obj.y))) objects.push(obj)
  objects.sort((a, b) => (a.order ?? a.y) - (b.order ?? b.y))
  return {
    ...map,
    objects,
    ground: { ...map.ground, buildings, infill },
    mappedDensity: map.density,
    density: map.density + cells / (240 * 240),
  }
}
