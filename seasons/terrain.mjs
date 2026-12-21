import { region, imagePixels, request } from './geography.mjs'

// Terrarium tiles encode metres as an unsigned fixed-point number with a bias.
export function metres(r, g, b) {
  return r * 256 + g + b / 256 - 32768
}

export async function relief(place, signal, decode = imagePixels, get) {
  if (Math.abs(place.latitude) > 85) return null
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(12000)])
  const zoom = Math.floor(Math.log2((40075016.69 * Math.cos((place.latitude * Math.PI) / 180)) / 49000))
  const area = region(place, zoom)
  const grid = new Float32Array(512 * 512)
  await Promise.all(
    area.tiles.map(async ({ path }, i) => {
      const response = await request(
        'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/' + path + '.png',
        timeout,
        get,
      )
      const data = await decode(response, 256)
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

// Sweep a 96° field. Within each distance band take the highest elevation
// angle along a ray. Drop bathymetry and account for Earth's curvature.
export function skyline(height, bearing) {
  const origin = height(0, 0)
  if (!Number.isFinite(origin)) return null
  return [
    [2000, 6000],
    [6000, 13000],
    [13000, 24000],
  ]
    .map(([start, end]) =>
      Array.from({ length: 145 }, (_, i) => {
        const rad = ((bearing - 48 + (i * 2) / 3) * Math.PI) / 180
        let best = 0
        for (let d = start; d < end; d += 185) {
          const z = height(d * Math.sin(rad), -d * Math.cos(rad))
          if (z != null) best = Math.max(best, Math.atan2(z - Math.max(0, origin) - (d * d) / 12742000, d))
        }
        return best
      }),
    )
    .map((angles) =>
      angles.map((a, i) => {
        // The DEM is coarser than the canvas. Soften steps between adjacent rays.
        return (2 * a + (angles[i - 1] ?? a) + (angles[i + 1] ?? a)) / 4
      }),
    )
}
