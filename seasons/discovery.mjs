import { contains } from './points.mjs'
import { sectors, splits, edition } from './landmark-index.mjs'
import { bounds } from './buildings.mjs'
import { horizon } from './projection.mjs'
import { unpack } from '../clock/shared.mjs'

// All weights are relative to this view. No city list, population or
// minimum pageview count. Screen distances use the 400-unit plan.
export const landmarkSettings = {
  limit: 4,
  separation: 26,
  minimum: 0.42,
  weights: { prominence: 0.22, rarity: 0.13, relevance: 0.16, confidence: 0.26, attention: 0.23 },
  confidence: { identifier: 1, 'linked point': 0.96, footprint: 0.82, point: 0.55, coordinate: 0.68 },
  localPercentile: 0.75,
  unverifiedRadius: 0.85,
  minimumSample: 12,
  maxLinkMetres: 180,
  aliasMetres: 70,
  timeoutMs: 1200,
}

const radians = Math.PI / 180
const metres = 111195
const wrap = (degrees) => ((degrees + 540) % 360) - 180
const normalize = (s) =>
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\p{M}\p{P}\p{Z}]/gu, '')

// Split only dense sectors. A viewport can cross the antimeridian or
// touch a neighbor of a different resolution.
export function sectorKeys([lat, lon], radius) {
  const dy = radius / metres
  const dx = Math.min(180, dy / Math.max(0.001, Math.cos(lat * radians)))
  const keys = new Set()
  function visit(level, x, y) {
    const key = level + '-' + ((x + (36 << level)) % (36 << level)) + '-' + y
    if (sectors.has(key)) keys.add(key)
    if (!splits.has(key)) return
    for (const i of [x * 2, x * 2 + 1])
      for (const j of [y * 2, y * 2 + 1]) {
        const scale = 10 / (2 << level)
        if (
          i * scale > lon + 180 + dx ||
          (i + 1) * scale < lon + 180 - dx ||
          j * scale > lat + 90 + dy ||
          (j + 1) * scale < lat + 90 - dy
        )
          continue
        visit(level + 1, i, j)
      }
  }
  for (let i = Math.floor((lon + 180 - dx) / 10); i <= Math.floor((lon + 180 + dx) / 10); i++)
    for (let j = Math.floor((lat + 90 - dy) / 10); j <= Math.floor((lat + 90 + dy) / 10); j++) visit(0, i, j)
  return [...keys]
}

const distance = (a, b) => Math.hypot(a.east - b.east, a.south - b.south)
function candidates(ground, rows, settings) {
  const [lat, lon] = ground.origin
  const points = ground.points || []
  const used = new Set()
  const linked = []
  for (const [x, y, qid, name, kind, qrank, ids, precise, typeId] of rows) {
    const south = (lat - y / 1e5) * metres
    if (Math.abs(south) > 8000) continue
    const east = wrap(x / 1e5 - lon) * metres * Math.cos(lat * radians)
    if (Math.abs(east) > 8000) continue
    const item = { east, south, qid, name, kind, qrank, ids, precise, typeId }
    const match =
      points.find((p) => ids.includes(p.osm) && distance(item, p) <= settings.maxLinkMetres) ||
      points.find(
        (p) =>
          p.kind === kind &&
          distance(item, p) <= settings.aliasMetres &&
          normalize(p.name) === normalize(name),
      )
    if (match) {
      used.add(match)
      item.east = match.east
      item.south = match.south
      item.point = match.osm
      item.linked = ids.includes(match.osm)
      if (item.linked && match.structure) item.structure = match.structure
    }
    linked.push(item)
  }
  for (const p of points) if (!used.has(p)) linked.push({ ...p, point: p.osm, ids: [], qrank: 0 })
  return linked
}

// Never snap a point to the nearest building. Tile IDs can be synthetic
// after merging. Accept only typed IDs with geographic agreement, or one
// unambiguous containing outline. Never use QRank to resolve geometry.
function matchRoof(item, roofs, settings) {
  let hit,
    ambiguous = false
  for (const roof of roofs) {
    const { plan, east, south, width, depth } = roof
    const dx = Math.abs(east - item.east),
      dy = Math.abs(south - item.south)
    if (
      plan.osm &&
      [2, 3].includes(plan.osm % 10) &&
      (item.ids.includes(plan.osm) || plan.osm === item.point) &&
      dx <= width / 2 + settings.maxLinkMetres &&
      dy <= depth / 2 + settings.maxLinkMetres
    )
      return { roof, match: 'identifier' }
    if (
      item.kind === 'hotel' ||
      (!item.point && !item.precise) ||
      dx > width / 2 ||
      dy > depth / 2 ||
      !contains(plan.rings, item.east, item.south)
    )
      continue
    if (hit) ambiguous = true
    hit = roof
  }
  if (hit && !ambiguous) return { roof: hit, match: 'footprint' }
  return { match: item.linked ? 'linked point' : item.point ? 'point' : 'coordinate' }
}

export function discover(map, rows, settings = landmarkSettings) {
  const { ground, bearing, range } = map
  const cos = Math.cos(bearing * radians),
    sin = Math.sin(bearing * radians)
  const roofs = new Map()
  const sizes = []
  for (const obj of map.objects) {
    if (obj.kind !== 'building') continue
    const plan = ground.buildings[obj.index]
    if (plan.inferred || plan.base > 0) continue
    const roof = { obj, plan, ...bounds(plan.rings[0]) }
    roof.size = Math.sqrt(roof.width * roof.depth) + (plan.height || 0)
    sizes.push(roof.size)
    const radius = roof.width / 2 + settings.maxLinkMetres
    for (let i = Math.floor((roof.east - radius) / 200); i <= (roof.east + radius) / 200; i++) {
      if (!roofs.has(i)) roofs.set(i, [])
      roofs.get(i).push(roof)
    }
  }
  // Small rooms in larger structures are common POIs. When only an
  // unlinked point supports the match, require local architectural scale.
  sizes.sort((a, b) => a - b)
  const floor =
    sizes.length < settings.minimumSample
      ? 0
      : sizes[Math.floor((sizes.length - 1) * settings.localPercentile)]
  const pool = []
  const counts = new Map()
  let maxRank = 0,
    maxSize = 0
  for (const item of candidates(ground, rows, settings)) {
    const { east, south, kind, qrank } = item
    const x = 200 + ((east * cos + south * sin) * 200) / range
    const y = -2 + ((-east * sin + south * cos) * 48) / range
    if (x < 0 || x >= 400 || y < horizon || y >= horizon + 120) continue
    const { roof, match } = matchRoof(item, roofs.get(Math.floor(east / 200)) || [], settings)
    if (!roof && !item.qid && !['palace', 'lighthouse', 'stadium'].includes(kind)) continue
    const size = roof?.size || 0
    if (!item.qid && match === 'footprint') {
      if (size <= floor) continue
      // A tenant in an unmeasured building on the edge of the view
      // is weak evidence. A repeated name also fails to identify one site.
      if (!roof.plan.height && Math.hypot(east, south) > range * settings.unverifiedRadius) continue
      if (ground.points.some(p => p.osm !== item.point && p.name === item.name)) continue
    }
    maxSize = Math.max(maxSize, size)
    maxRank = Math.max(maxRank, qrank)
    counts.set(kind, (counts.get(kind) || 0) + 1)
    pool.push({ item, match, roof, x: roof?.obj.x ?? x, y: roof?.obj.y ?? y, size })
  }
  const ranked = pool
    .map(({ item, match, roof, x, y, size }) => {
      const { name, kind, qid, qrank, point } = item
      const factors = {
        prominence: maxSize ? Math.sqrt(size / maxSize) : 0,
        rarity: 1 / Math.sqrt(counts.get(kind)),
        relevance: Math.max(0, 1 - Math.hypot((x - 200) / 200, (y + 2) / 72) / Math.SQRT2),
        confidence: settings.confidence[match],
        attention: maxRank ? Math.sqrt(qrank / Math.max(100, maxRank)) : 0,
      }
      const score = Object.keys(factors).reduce((sum, k) => sum + settings.weights[k] * factors[k], 0)
      return { name, kind, typeId: item.typeId, ...(item.structure && { structure: item.structure }), qid, qrank, point, match, index: roof?.obj.index, score, factors, x, y }
    })
    .sort((a, b) => b.score - a.score || (a.qid || 0) - (b.qid || 0) || a.point - b.point)
  const selected = []
  for (const item of ranked) {
    if (selected.length >= settings.limit || item.score < settings.minimum) break
    if (
      selected.some(
        (s) =>
          (s.index != null && item.index != null && Math.abs(s.x - item.x) < settings.separation) ||
          (s.point && s.point === item.point) ||
          normalize(s.name) === normalize(item.name),
      )
    )
      continue
    selected.push(item)
  }
  return selected
}

function validRow(row) {
  if (!Array.isArray(row) || row.length !== 9 || !Number.isSafeInteger(row[8])) return false
  const [lon, lat, qid, name, kind, qrank, ids, precise] = row
  return (
    Number.isInteger(lon) &&
    Math.abs(lon) <= 18000000 &&
    Number.isInteger(lat) &&
    Math.abs(lat) <= 9000000 &&
    Number.isSafeInteger(qid) &&
    qid > 0 &&
    typeof name === 'string' &&
    name.length > 0 &&
    typeof kind === 'string' &&
    Number.isSafeInteger(qrank) &&
    qrank >= 0 &&
    Array.isArray(ids) &&
    ids.every(Number.isSafeInteger) &&
    typeof precise === 'boolean'
  )
}

// In-flight reuse stays within one city request so a canceled trip cannot
// poison the next request. A missed sector leaves the local map usable.
export function localShards(signal, get = fetch) {
  const cache = new Map()
  async function load(url) {
    try {
      const response = await get(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(landmarkSettings.timeoutMs)]),
      })
      const rows = await (await unpack(response)).json()
      if (Array.isArray(rows) && rows.every(validRow)) return rows
    } catch {}
    return null
  }
  return (url) => {
    if (!cache.has(url.href)) cache.set(url.href, load(url))
    return cache.get(url.href)
  }
}

function loadRows(origin, radius, read) {
  return Promise.all(
    sectorKeys(origin, radius).map((key) =>
      read(new URL('./landmark-data/' + key + '.bin', import.meta.url)),
    ),
  )
}

export function prepareDiscovery(point, signal) {
  const read = localShards(signal)
  void loadRows([point.latitude, point.longitude], 100, read)
  return (view) => enrichView(view, signal, read)
}

export async function enrichView(view, signal, read = localShards(signal)) {
  const { map } = view
  if (!map?.ground?.origin || map.landmarkEdition === edition) return view
  const shards = await loadRows(map.ground.origin, map.range * 1.85, read)
  signal.throwIfAborted()
  const landmarks = discover(map, shards.filter(Boolean).flat())
  return { ...view, map: { ...map, landmarks, landmarkEdition: shards.every(Boolean) ? edition : null } }
}
