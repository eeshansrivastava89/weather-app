import { pointLookup } from './points.mjs'
import { bounds, rise, supportedParts } from './buildings.mjs'
import { simplify, traceGround } from './ground.mjs'
import { isWater, isWood } from './geography.mjs'
import { random } from './studio.mjs'

// Orthographic projection, tilted toward the viewer. The dial sits above the
// horizon. Store runs of matching cover once, so playback never samples tiles.
export const horizon = -48
const depth = 120
// Sample along routes in drawing space so thin diagonal lines survive even
// where one ground row compresses tens of metres. Reserve major corridors.
export const blockAt = (x, y) => Math.floor(x / 6) + Math.floor(y / 4) * 100
export function corridors(map) {
  const mask = new Uint8Array(400 * depth)
  let weight, x0, y0
  traceGround(
    map,
    (kind) => {
      weight = kind === 'street' ? 1 : kind === 'road' || kind === 'stream' ? 2 : 3
    },
    (x, y, first) => {
      if (!first) {
        const n = Math.ceil(Math.max(Math.abs(x - x0), Math.abs(y - y0)))
        for (let i = 0; i <= n; i++) {
          const a = Math.floor(x0 + ((x - x0) * i) / n)
          const b = Math.floor(y0 + ((y - y0) * i) / n) - horizon
          if (a < 0 || a >= 400 || b < 0 || b >= depth) continue
          const k = b * 400 + a
          mask[k] = Math.max(mask[k], weight)
        }
      }
      x0 = x
      y0 = y
    },
  )
  return mask
}

export function project(map, seed) {
  const { sample, range, bearing } = map
  const angle = (bearing * Math.PI) / 180,
    cos = Math.cos(angle),
    sin = Math.sin(angle)
  const r = random(seed)
  const ground = map.ground && simplify(map.ground, range)
  const mask = corridors({ ground, bearing, range })
  const grid = new Uint16Array(400 * depth)
  const zones = new Uint8Array(grid.length)
  const runs = [],
    shore = [],
    ripples = [],
    objects = []
  let trees = 0,
    fields = 0,
    bare = 0,
    water = 0,
    ocean = 0,
    urban = 0
  for (let y = 0; y < depth; y++) {
    const b = ((y - 46) * range) / 48
    for (let x = 0; x < 400; x++) {
      const a = ((x - 200) * range) / 200
      const code = sample(a * cos - b * sin, a * sin + b * cos)
      grid[y * 400 + x] = code
      if (isWater(code) || code === 31) mask[y * 400 + x] = 4
      if (code === 81) ocean++
      if (isWater(code)) water++
      if (code === 50 || code >= 256) {
        urban++
        const use = map.landUse?.(a * cos - b * sin, a * sin + b * cos)
        if (use >= 51 && use <= 54) zones[y * 400 + x] = use
      }
      if (isWood(code)) trees++
      if (code === 40) fields++
      if (code === 60 || code === 20) bare++
    }
  }
  for (let y = 0; y < depth; y++) {
    let start = 0,
      last
    for (let x = 0; x <= 400; x++) {
      const i = y * 400 + x
      let code = grid[i]
      if (code >= 256 || code === 50) code = zones[i] || 50
      if (code === 81) code = 80
      if (isWater(code) && x < 400) {
        if (
          (y && !isWater(grid[i - 400])) ||
          (x && !isWater(grid[i - 1])) ||
          (x < 399 && !isWater(grid[i + 1])) ||
          (y < depth - 1 && !isWater(grid[i + 400]))
        )
          shore.push([x, horizon + y])
      }
      if (x === 400 || code !== last) {
        if (x > start) {
          runs.push([start, horizon + y, x - start, last])
          if (last === 80 && x - start > 5) {
            for (let j = start; j < x - 4; j += 9 + r() * 27)
              ripples.push([j, horizon + y, Math.min(x - j, 2 + r() * 14), r() * 6.28])
          }
        }
        start = x
        last = code
      }
    }
  }
  // A fixed area around the lookup point, wholly inside the four detailed tiles.
  // Use the union of rasterized polygons, so overlapping parts count only once.
  const radius = Math.min(1000, map.metres * 0.48)
  const blocks = new Map()
  const pick = random(seed + 117)
  let total = 0,
    built = 0
  for (let j = -120; j < 120; j++)
    for (let i = -120; i < 120; i++) {
      const a = ((i + 0.5) * radius) / 120,
        b = ((j + 0.5) * radius) / 120
      const code = sample(a, b)
      total++
      if (code >= 256) built++
    }
  // Pick a real outline per small screen cell, before discarding the full
  // survey. Favor prominent roofs, with seeded variation among similar ones.
  if (ground) ground.buildings = []
  const named = pointLookup(ground?.points)
  const candidates = []
  for (const building of map.ground?.buildings || []) {
    const { east, south, width, depth: length } = bounds(building.rings[0])
    const x = 200 + ((east * cos + south * sin) * 200) / range
    const y = -2 + ((-east * sin + south * cos) * 48) / range
    if (x < 0 || x >= 400 || y < horizon || y >= horizon + depth) continue
    const occupied = mask[(Math.floor(y) - horizon) * 400 + Math.floor(x)]
    if (occupied === 4 || (occupied >= 2 && building.height < 12)) continue
    const score = (building.height ?? 5) + 0.16 * Math.min(65, Math.sqrt(width * length)) + 4 * pick()
    const priority = named(building, east, south, width, length) ? 24 : 0
    candidates.push({ x, y, east, south, width, length, score: score + priority, building })
  }
  for (const item of supportedParts(candidates)) {
    const key = blockAt(item.x, item.y)
    if (item.score > (blocks.get(key)?.score ?? 0)) blocks.set(key, item)
  }
  function retain({ x, y, east, south, building }, order) {
    const nearby = building.height == null ? (map.nearby?.(east, south) ?? null) : null
    const zone = map.landUse?.(east, south)
    const outline = { ...building, nearby }
    if (zone >= 51 && zone <= 54) outline.zone = zone
    const index = ground.buildings.push(outline) - 1
    objects.push({
      kind: 'building',
      x,
      y,
      index,
      h: rise(outline),
      seed: pick() * 1e8,
      ...(order != null && { order }),
    })
  }
  for (const item of blocks.values()) {
    retain(item)
    for (const part of item.parts || []) retain(part, item.y)
  }
  // In the tightly compressed ground plane a square block could cross several
  // streets. Trim low roofs on either side of the sampled footprint.
  function roofWidth(x, y, w) {
    const row = Math.floor(y) - horizon
    const col = Math.floor(x)
    const index = row * 400 + col
    if (mask[index] >= 2 || mask[index - 400] >= 3 || mask[index - 800] === 4) return 0
    if (mask[index] === 1) w = Math.min(w, 3.5)
    for (let i = 1; i < w / 2; i++) {
      if (col < i || col + i >= 400 || mask[index - i] >= 2 || mask[index + i] >= 2) return i * 2 - 0.5
    }
    return w
  }
  // With only built cover, draw a low texture. Keep it out of both the
  // outline survey and the footprint density calculation.
  for (let y = 0; y < depth; y += 5)
    for (let x = 0; x < 400; x += 7) {
      const col = Math.floor(x + r() * 5),
        row = Math.floor(y + r() * 4)
      const code = grid[row * 400 + col]
      if (col >= 400 || (code !== 50 && code < 256) || blocks.has(blockAt(col, row + horizon))) continue
      const w = roofWidth(col, row + horizon, 2 + r() * 4)
      if (w < 1.5) continue
      const a = ((col - 200) * range) / 200,
        b = ((row - 46) * range) / 48
      const nearby = map.nearby?.(a * cos - b * sin, a * sin + b * cos)
      objects.push({
        kind: 'roof',
        x: col,
        y: row + horizon,
        w,
        h: nearby ? Math.min(8, nearby * 0.39) : 1.5 + r() * 1.8,
        ...(nearby && { nearby }),
        seed: r() * 1e8,
      })
    }
  for (let j = 0; j < 2600; j++) {
    const x = Math.floor(r() * 400),
      y = Math.floor(r() * depth)
    if (mask[y * 400 + x] === 2 || mask[y * 400 + x] === 3) continue
    const code = grid[y * 400 + x]
    const kind = isWood(code)
      ? 'tree'
      : code === 20 || code === 60
        ? 'scrub'
        : code === 40
          ? 'crop'
          : code === 30 || code === 31
            ? 'grass'
            : null
    if (!kind) continue
    let h = 4 + r() * 12
    // Keep near-bank trees from concealing an entire narrow waterway.
    for (let i = 1; i <= Math.min(y, h); i++) {
      if (mask[(y - i) * 400 + x] >= 3) {
        h = i
        break
      }
    }
    if (h >= 3) objects.push({ kind, x, y: horizon + y, h, seed: r() * 1e8 })
  }
  objects.sort((a, b) => (a.order ?? a.y) - (b.order ?? b.y))
  const land = Math.max(1, grid.length - water)
  return {
    bearing,
    range,
    ground,
    centerWater: isWater(sample(0, 0)),
    count: map.count,
    cover: map.cover,
    radius,
    density: map.count === 4 ? built / total : null,
    trees: trees / land,
    bare: bare / land,
    fields: fields / land,
    urban: urban / land,
    ocean: ocean / grid.length,
    water: water / grid.length,
    runs,
    shore,
    ripples,
    objects,
  }
}
