import { portraitHeight } from './landmarks.mjs'
import { bounds } from './buildings.mjs'
import { horizon } from './projection.mjs'
import { nearbySites } from './sites.mjs'
const rad = Math.PI / 180

// Use the same tilted plane as traceGround. Beyond its back edge only
// sufficiently large silhouettes can appear in the 96 degree terrain fan.
export function visibleSites({ map, terrain, distances }) {
  if (!map?.ground?.origin) return []
  const [lat, lon] = map.ground.origin
  const { range, bearing } = map
  const sin = Math.sin(bearing * rad),
    cos = Math.cos(bearing * rad)
  const result = []
  for (const { id, name, height, east, north, distance } of nearbySites({ latitude: lat, longitude: lon })) {
    const cross = east * cos - north * sin,
      forward = north * cos + east * sin
    const angle = Math.atan2(cross, forward) / rad
    let x = 200 + (200 * cross) / range,
      y = -2 - (48 * forward) / range
    const far = y < horizon || id === 'corcovado'
    let scale = 1
    if (far) {
      if (!height || Math.abs(angle) > 44 || height / distance < 0.014) continue
      const ray = Math.round((angle + 48) * 1.5)
      if (
        terrain &&
        distances?.some(
          (band, k) =>
            band[ray] > 0 && band[ray] < distance && Math.tan(terrain[k][ray]) * distance >= height,
        )
      )
        continue
      x = 200 + (angle * 200) / 48
      y = horizon
      scale = Math.min(1, (height / distance) ** 0.72 * 3.9)
    }
    if (x < 12 || x > 388 || y > 48) continue
    result.push({ id, name, x, y, far, distance, scale })
  }
  // Two overlapping towers read as a single, inaccurate building.
  const selected = []
  for (const site of result.sort((a, b) => a.distance - b.distance)) {
    if (!selected.some((s) => Math.abs(s.x - site.x) < 23)) selected.push(site)
  }
  return selected.sort((a, b) => a.y - b.y)
}

// The local skyline and negative space matter even where no portrait
// exists. Rank mapped prominence against the adjacent strip of roofs.
// A neighborhood average never qualifies a tower.
const cache = new WeakMap()
export function identity(scene) {
  const { map } = scene
  const saved = cache.get(map)
  if (saved && saved.terrain === scene.terrain && saved.distances === scene.distances) return saved.result
  const sites = visibleSites(scene)
  const peaks = new Set()
  const candidates = []
  const roofs = new Float32Array(20)
  for (const obj of map.objects) {
    if (obj.kind !== 'building') continue
    const plan = map.ground.buildings[obj.index]
    const bin = Math.min(19, Math.max(0, Math.floor(obj.x / 20)))
    const { width, depth } = bounds(plan.rings[0])
    const area = (Math.sqrt(width * depth) * 200) / map.range
    const height = plan.height == null ? 0 : obj.h
    roofs[bin] = Math.max(roofs[bin], height)
    if (height < 13 && area < 7) continue
    candidates.push({ obj, bin, height, area: Math.min(26, area) * (plan.rings.length > 1 ? 1.6 : 1) })
  }
  for (const c of candidates) {
    const neighbors = ((roofs[c.bin - 1] || 0) + (roofs[c.bin + 1] || 0)) / 2
    c.score = c.area + c.height + Math.max(0, c.height - neighbors)
  }
  const anchors = [...sites]
  for (const { obj } of candidates.sort((a, b) => b.score - a.score)) {
    if (anchors.some((a) => Math.abs(a.x - obj.x) < 28)) continue
    peaks.add(obj)
    anchors.push(obj)
    if (peaks.size === 7) break
  }
  let skyline = 0
  for (const peak of peaks) skyline = Math.max(skyline, peak.h - peak.y)
  for (const site of sites) skyline = Math.max(skyline, portraitHeight(site) - site.y)
  const reflections = bankLight(map)
  const replaced = new Set()
  if (sites.length)
    for (const obj of map.objects) {
      if (
        obj.kind === 'building' &&
        sites.some((site) => !site.far && Math.abs(site.x - obj.x) < 7 && Math.abs(site.y - obj.y) < 2.5)
      )
        replaced.add(obj)
    }
  const result = { sites, peaks, skyline, reflections, replaced }
  cache.set(map, { result, terrain: scene.terrain, distances: scene.distances })
  return result
}

// Trace short broken columns of light from mapped waterfront buildings.
// Stop at the opposite bank. The same strokes persist across all dates.
function bankLight(map) {
  if (!map.water) return []
  const water = new Uint8Array(400 * 120)
  for (const [x, y, w, code] of map.runs) {
    if (code !== 80) continue
    const start = (y - horizon) * 400 + x
    water.fill(1, start, start + w)
  }
  const strokes = []
  const covered = new Set()
  for (const obj of map.objects) {
    if (obj.kind !== 'building' || obj.h < 8) continue
    const x = Math.floor(obj.x),
      start = Math.ceil(obj.y) - horizon
    if (x < 2 || x >= 398) continue
    let row = start
    while (row - start < 12 && !water[row * 400 + x]) row++
    if (row - start >= 12 || covered.has(row * 400 + x)) continue
    covered.add(row * 400 + x)
    const reach = Math.min(32, obj.h * 0.55)
    for (let j = 0; j < reach && water[(row + j) * 400 + x]; j++) {
      if (j % 2) continue
      const left = x - ((j + x) % 3)
      if (water[(row + j) * 400 + left] && water[(row + j) * 400 + left + 1])
        strokes.push([left, row + j + horizon, 1 - j / reach])
    }
  }
  return strokes
}
