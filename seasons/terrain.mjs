import { region, pixelReader } from './geography.mjs'

// Terrarium tiles encode metres as an unsigned fixed-point number with a bias.
export function metres(r, g, b) {
  return r * 256 + g + b / 256 - 32768
}

export async function relief(place, signal, pixels = pixelReader(), get, tiles = new Map()) {
  if (Math.abs(place.latitude) > 85) return null
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(12000)])
  const zoom = Math.floor(Math.log2((40075016.69 * Math.cos((place.latitude * Math.PI) / 180)) / 49000))
  const area = region(place, zoom)
  const grid = new Float32Array(512 * 512)
  await Promise.all(
    area.tiles.map(async ({ path }, i) => {
      if (!tiles.has(path)) {
        const url = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/' + path + '.png'
        tiles.set(path, pixels(url, 256, timeout, get))
      }
      const data = await tiles.get(path)
      const base = (i % 2) * 256 + Math.floor(i / 2) * 256 * 512
      for (let y = 0; y < 256; y++)
        for (let x = 0; x < 256; x++) {
          const k = (y * 256 + x) * 4
          grid[base + y * 512 + x] = data[k + 3] ? metres(data[k], data[k + 1], data[k + 2]) : NaN
        }
    }),
  )
  return (x, y) => {
    const col = Math.floor((area.x + x / area.metres) * 256),
      row = Math.floor((area.y + y / area.metres) * 256)
    if (col < 0 || col >= 512 || row < 0 || row >= 512) return null
    return localHeight(grid, row * 512 + col)
  }
}

export function localHeight(grid, i) {
  const z = grid[i]
  if (!Number.isFinite(z)) return null
  // The nearest four samples must support a peak. Use a median at sharp steps.
  if (
    Math.abs(z - grid[i - 1]) < 80 &&
    Math.abs(z - grid[i + 1]) < 80 &&
    Math.abs(z - grid[i + 512]) < 80 &&
    Math.abs(z - grid[i - 512]) < 80
  )
    return z
  const points = []
  for (let row = -1; row <= 1; row++)
    for (let col = -1; col <= 1; col++) {
      const v = grid[i + row * 512 + col]
      if (Number.isFinite(v)) points.push(v)
    }
  return points.sort((a, b) => a - b)[Math.floor(points.length / 2)]
}

// Find the point that actually forms the horizon along this ray. Keep
// its rise in metres as well as the angle used to draw it.
function sightline(height, origin, degrees, start, end, step) {
  const rad = (degrees * Math.PI) / 180
  const east = Math.sin(rad),
    south = -Math.cos(rad)
  let slope = 0,
    distance = 0,
    rise = 0
  for (let d = start; d < end; d += step) {
    const z = height(east * d, south * d)
    if (!Number.isFinite(z) || z < 0) continue
    const tangent = (z - origin) / d - d / 12742000
    if (tangent > slope) {
      slope = tangent
      distance = d
      rise = z - origin
    }
  }
  return { angle: Math.atan(slope), rise, distance }
}

// A coarse 360° survey shares the same tiles as the detailed final view.
// Reward a sustained ridge near the center and changes in the horizon.
// Ignore relief below about one degree and cap the influence of cliffs.
export function mountainScores(height) {
  const origin = height?.(0, 0)
  if (!Number.isFinite(origin)) return null
  const rays = Array.from({ length: 72 }, (_, i) => {
    const { angle, rise } = sightline(height, origin, i * 5, 2000, 24000, 370)
    // A nearby bluff can subtend the same angle as a mountain range.
    const prominence = Math.min(1, Math.max(0, (angle - 0.018) / 0.15))
    return prominence * 0.42 + Math.min(1, rise / 2000) * Math.min(1, prominence * 4) * 0.58
  })
  return Array.from({ length: 24 }, (_, i) => {
    let area = 0,
      texture = 0
    for (let k = -9; k <= 9; k++) {
      const ray = (i * 3 + k + 72) % 72
      const weight = 10 - Math.abs(k)
      area += rays[ray] * weight
      if (k > -9) texture += Math.abs(rays[ray] - rays[(ray + 71) % 72]) * weight
    }
    return (area + 0.55 * texture) / 100
  })
}

function smoothRay(values) {
  return values.map((a, i) => (2 * a + (values[i - 1] ?? a) + (values[i + 1] ?? a)) / 4)
}

// Sweep a 96° field. Smooth heights and angles with the same footprint.
export function skyline(height, bearing) {
  const origin = height(0, 0)
  if (!Number.isFinite(origin)) return null
  const terrain = [],
    distances = [],
    rises = []
  for (const [start, end] of [
    [2000, 6000],
    [6000, 13000],
    [13000, 24000],
  ]) {
    const rays = Array.from({ length: 145 }, (_, i) =>
      sightline(height, origin, bearing - 48 + (i * 2) / 3, start, end, 185),
    )
    distances.push(rays.map((r) => r.distance))
    terrain.push(smoothRay(rays.map((r) => r.angle)))
    rises.push(smoothRay(rays.map((r) => r.rise)).map(Math.round))
  }
  return { terrain, rises, distances }
}
