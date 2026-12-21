import { isWater, isWood } from './geography.mjs'
import { random } from './studio.mjs'

// Orthographic projection, tilted toward the viewer. The dial sits above the
// horizon. Store runs of matching cover once, so playback never samples tiles.
export const horizon = -48
const depth = 120
export function project(map, seed) {
  const { sample, range, bearing } = map
  const angle = (bearing * Math.PI) / 180,
    cos = Math.cos(angle),
    sin = Math.sin(angle)
  const r = random(seed)
  const grid = new Uint16Array(400 * depth)
  const runs = [],
    shore = [],
    ripples = [],
    objects = []
  let trees = 0,
    fields = 0,
    bare = 0,
    water = 0,
    urban = 0
  for (let y = 0; y < depth; y++) {
    const b = ((y - 46) * range) / 48
    for (let x = 0; x < 400; x++) {
      const a = ((x - 200) * range) / 200
      const code = sample(a * cos - b * sin, a * sin + b * cos)
      grid[y * 400 + x] = code
      if (isWater(code)) water++
      if (code === 50 || code >= 256) urban++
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
      if (code >= 256) code = 50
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
  // Retain each block's tallest mapped sample. Survey an inner square at
  // footprint resolution even where the projection compresses the ground.
  const step = map.metres / 512
  if (map.count)
    for (let j = 0; j < 1024; j++) {
      const south = (j + 0.5 - map.offsetY * 512) * step
      for (let i = 0; i < 1024; i++) {
        const east = (i + 0.5 - map.offsetX * 512) * step
        const x = 200 + ((east * cos + south * sin) * 200) / range
        const y = -2 + ((-east * sin + south * cos) * 48) / range
        if (x < 0 || x >= 400 || y < horizon || y >= horizon + depth) continue
        const code = sample(east, south)
        if (code < 256) continue
        const key = Math.floor(x / 6) + Math.floor(y / 4) * 100
        const meters = (code - 256) * 3
        let block = blocks.get(key)
        if (!block) {
          block = { x, y, meters, n: 0 }
          blocks.set(key, block)
        }
        block.n += (step * step) / 26
        if (meters > block.meters) Object.assign(block, { x, y, meters })
      }
    }
  for (const { x, y, meters, n } of blocks.values()) {
    // Sparse, low-rise blocks leave visible gaps between roofs.
    if (meters < 12 && n < 9) continue
    const w = Math.min(10, 1.5 + Math.sqrt(n) * 0.46)
    const h = 1.8 + Math.min(121, Math.pow(meters, 0.92) * 0.48)
    objects.push({ kind: 'building', x, y, w, h, seed: r() * 1e8 })
  }
  // In built-up areas without detailed polygons draw flat roof texture
  // rather than assigning guessed tower heights or inflating the footprint count.
  for (let y = 0; y < depth; y += 6)
    for (let x = 0; x < 400; x += 8) {
      const col = Math.floor(x + r() * 5),
        row = Math.floor(y + r() * 4)
      if (
        col >= 400 ||
        grid[row * 400 + col] !== 50 ||
        blocks.has(Math.floor(col / 6) + Math.floor((row + horizon) / 4) * 100)
      )
        continue
      objects.push({
        kind: 'roof',
        x: col,
        y: row + horizon,
        w: 2 + r() * 4,
        h: 2 + r() * 3,
        seed: r() * 1e8,
      })
    }
  for (let j = 0; j < 2600; j++) {
    const x = Math.floor(r() * 400),
      y = Math.floor(r() * depth)
    const code = grid[y * 400 + x]
    const kind = isWood(code)
      ? 'tree'
      : code === 20 || code === 60
        ? 'scrub'
        : code === 40
          ? 'crop'
          : code === 30
            ? 'grass'
            : null
    if (kind) objects.push({ kind, x, y: horizon + y, h: 4 + r() * 12, seed: r() * 1e8 })
  }
  objects.sort((a, b) => a.y - b.y || a.x - b.x)
  const land = Math.max(1, grid.length - water)
  return {
    bearing,
    range,
    centerWater: isWater(sample(0, 0)),
    count: map.count,
    cover: map.cover,
    radius,
    density: map.count === 4 ? built / total : null,
    trees: trees / land,
    bare: bare / land,
    fields: fields / land,
    urban: urban / land,
    water: water / grid.length,
    runs,
    shore,
    ripples,
    objects,
  }
}
