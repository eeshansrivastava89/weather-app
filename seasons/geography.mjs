import { polygons, cityPoints } from './vector.mjs'

// Use the actual footprint layer only at z14. The coarser layer merges buildings.

const side = 512
export function region({ latitude, longitude }, z = 14) {
  const N = 2 ** z
  const phi = (latitude * Math.PI) / 180
  const x = N * (longitude / 360 + 0.5),
    y = N * (0.5 - Math.asinh(Math.tan(phi)) / (2 * Math.PI))
  const metres = (40075016.69 * Math.cos(phi)) / N
  const tiles = []
  for (let j = Math.round(y) - 1; j <= Math.round(y); j++)
    for (let i = Math.round(x) - 1; i <= Math.round(x); i++) {
      tiles.push({ path: z + '/' + ((i + N) % N) + '/' + j })
    }
  return { tiles, metres, x: x - Math.round(x) + 1, y: y - Math.round(y) + 1 }
}
const width = 10000
export function coverURL({ latitude, longitude }) {
  const dy = width / 2 / 111320,
    dx = dy / Math.cos((latitude * Math.PI) / 180)
  if (Math.abs(longitude) + dx > 180 || Math.abs(latitude) + dy > 85) return null
  const bounds = [longitude - dx, latitude - dy, longitude + dx, latitude + dy]
    .map((x) => x.toFixed(6))
    .join(',')
  return (
    'https://mapproxy.terrascope.be/mapproxy/service?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=esa-worldcover-map-10m-2021-v2_map&STYLES=&SRS=EPSG:4326&BBOX=' +
    bounds +
    '&WIDTH=' +
    side +
    '&HEIGHT=' +
    side +
    '&FORMAT=image/png'
  )
}
// WorldCover WMS is a rendered layer. Match to its legend and reject ambiguous blends.
const legend = [
  [10, 0, 100, 0],
  [20, 255, 187, 34],
  [30, 255, 255, 76],
  [40, 240, 150, 255],
  [50, 250, 0, 0],
  [60, 180, 180, 180],
  [70, 240, 240, 240],
  [80, 0, 100, 200],
  [90, 0, 150, 160],
  [95, 0, 207, 117],
  [100, 250, 230, 160],
]
export function classify(r, g, b, a) {
  if (a < 200) return 0
  let id = 0,
    score = 58 ** 2
  for (const [k, x, y, z] of legend) {
    const d = (x - r) ** 2 + (y - g) ** 2 + (z - b) ** 2
    if (d < score) {
      score = d
      id = k
    }
  }
  return id
}
export async function imagePixels(response, n) {
  const img = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' })
  try {
    if (img.width !== n || img.height !== n) throw Error('Unexpected image size')
    const el = document.createElement('canvas')
    el.width = el.height = n
    const c = el.getContext('2d', { willReadFrequently: true })
    c.drawImage(img, 0, 0)
    return c.getImageData(0, 0, n, n).data
  } finally {
    img.close()
  }
}
export async function request(url, signal, get = fetch) {
  const res = await get(url, { signal, redirect: 'manual', referrerPolicy: 'no-referrer' })
  if (!res.ok) throw Error('Map unavailable')
  return res
}
async function worldCover(place, signal, decode, get) {
  const url = coverURL(place)
  if (!url) return null
  const bytes = await decode(await request(url, signal, get), side)
  const mask = new Uint8Array(side * side)
  for (let i = 0, j = 0; i < bytes.length; i += 4, j++)
    mask[j] = classify(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3])
  return mask.some(Boolean) ? mask : null
}

const classes = { wood: 10, grass: 30, farmland: 40, rock: 60, sand: 60, ice: 70, wetland: 90 }
// Encode OSM class, estimated render height and footprint occupancy in separate channels.
function raster(data) {
  const pixels = new Uint8Array(side * side * 4)
  const rows = Array.from({ length: side }, () => [])
  polygons(data, (layer, props, paths, extent) => {
    let code = classes[props.class],
      height = 0
    if (layer === 'water') {
      if (props.class === 'swimming_pool' || props.brunnel === 'tunnel') return
      code = props.class === 'ocean' ? 81 : 80
    } else if (layer === 'building') {
      code = 50
      height = Math.min(255, Math.max(1, Math.round((props.render_height || 0) / 3)))
    }
    if (!code) return
    // Even-odd fill at pixel centers. Never blend height and class channels
    // along a boundary. Use the same coverage rule in the Worker and browser.
    const scale = side / extent
    let top = side,
      bottom = 0
    for (const path of paths) {
      for (let i = 0, j = path.length - 2; i < path.length; j = i, i += 2) {
        const x0 = path[j] * scale,
          y0 = path[j + 1] * scale,
          x1 = path[i] * scale,
          y1 = path[i + 1] * scale
        const first = Math.max(0, Math.ceil(Math.min(y0, y1) - 0.5))
        const end = Math.min(side, Math.ceil(Math.max(y0, y1) - 0.5))
        if (first >= end) continue
        top = Math.min(first, top)
        bottom = Math.max(end, bottom)
        for (let y = first; y < end; y++) rows[y].push(x0 + ((y + 0.5 - y0) * (x1 - x0)) / (y1 - y0))
      }
    }
    for (let y = top; y < bottom; y++) {
      const xs = rows[y].sort((a, b) => a - b)
      for (let i = 0; i < xs.length; i += 2) {
        const end = Math.min(side, Math.ceil(xs[i + 1] - 0.5))
        for (let x = Math.max(0, Math.ceil(xs[i] - 0.5)); x < end; x++) {
          const k = (y * side + x) * 4
          pixels[k] = code
          pixels[k + 1] = height
          pixels[k + 2] = height ? 255 : 0
        }
      }
      xs.length = 0
    }
  })
  return pixels
}
let source
async function template(signal, get) {
  if (source && source.expires > Date.now()) return source.url
  const { tiles } = await (await request('https://tiles.openfreemap.org/planet', signal, get)).json()
  const url = tiles[0]
  if (!/^https:\/\/tiles\.openfreemap\.org\/planet\/[\w-]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/.test(url))
    throw Error('Unexpected vector tile URL')
  source = { url, expires: Date.now() + 3600000 }
  return url
}
export async function mappedCenter(point, signal, get) {
  const z = 9,
    n = 2 ** z
  const a = region(point, z)
  const path = a.tiles[Math.floor(a.x) + 2 * Math.floor(a.y)].path
  const [, x, y] = path.split('/').map(Number)
  const url = await template(signal, get)
  const response = await request(url.replace('{z}/{x}/{y}', path), signal, get)
  let center
  cityPoints(new Uint8Array(await response.arrayBuffer()), (_, props, paths, extent) => {
    if (props.class !== 'city' || ![props.name, props['name:en'], props['name:latin']].includes(point.name))
      return
    const [u, v] = paths[0]
    center = [
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + v / extent)) / n))) * 180) / Math.PI,
      ((x + u / extent) / n) * 360 - 180,
    ]
  })
  return center
}
export async function vectors(area, signal, get) {
  const url = await template(signal, get)
  return Promise.all(
    area.tiles.map(async (tile) => {
      try {
        const r = await request(url.replace('{z}/{x}/{y}', tile.path), signal, get)
        const bytes = new Uint8Array(await r.arrayBuffer())
        if (bytes.length > 12e6) throw Error('Oversized tile')
        return raster(bytes)
      } catch {
        return null
      }
    }),
  )
}

export function sampler(area, tiles, cover) {
  // Local tangent plane, east and south positive, all distances in metres.
  return (x, y) => {
    const i = Math.floor((x / width + 0.5) * side),
      j = Math.floor((y / width + 0.5) * side)
    const wc = i >= 0 && j >= 0 && i < side && j < side ? cover?.[j * side + i] || 0 : 0
    const u = area.x + x / area.metres,
      v = area.y + y / area.metres
    if (u < 0 || v < 0 || u >= 2 || v >= 2 || !tiles) return wc
    const pixels = tiles[Math.floor(v) * 2 + Math.floor(u)]
    if (!pixels) return wc
    const offset = (Math.floor((v % 1) * side) * side + Math.floor((u % 1) * side)) * 4
    const code = pixels[offset]
    if (pixels[offset + 2] > 120) return 256 + pixels[offset + 1]
    if (code === 80 || code === 81) return code
    if (classesSet.has(code) && wc === 0) return code
    return wc === 80 ? 0 : wc
  }
}
const classesSet = new Set(Object.values(classes))
export const isWater = (code) => code === 80 || code === 81
export const isWood = (code) => code === 10 || code === 95

// Frame the city from the nearest substantial water, looking inland. Give small
// ponds little influence. Use east for inland scenes when no shoreline stands out.
export function view(sample) {
  let best = 0,
    bearing = 90,
    range = 2100
  for (let angle = 0; angle < 360; angle += 15) {
    const sn = Math.sin((angle * Math.PI) / 180),
      cs = Math.cos((angle * Math.PI) / 180)
    for (const distance of [1800, 3150]) {
      let score = 0
      for (let a = -12; a <= 12; a++)
        for (let b = 1; b <= 11; b++) {
          const x = (a * distance) / 13,
            y = (b * distance) / 12
          const front = sample(x * cs - y * sn, x * sn + y * cs)
          const back = sample(x * cs + y * sn, x * sn - y * cs)
          score += (+isWater(front) - +isWater(back)) * (13 - b * 0.55) * (1 - Math.abs(a) * 0.035)
        }
      score /= distance === 1800 ? 1 : 1.6
      if (score > Math.max(68, best)) {
        best = score
        bearing = angle
        range = distance
      }
    }
  }
  return { bearing, range }
}

export async function geography(place, parent, onFootprints, decode = imagePixels, get) {
  if (Math.abs(place.latitude) > 85) return null
  const area = region(place)
  const signal = AbortSignal.any([parent, AbortSignal.timeout(12000)])
  let covered = false
  const [tiles, cover] = await Promise.all([
    vectors(area, signal, get)
      .catch(() => null)
      .then((tiles) => {
        if (tiles && !covered && !parent.aborted && onFootprints) onFootprints(surface(area, tiles, null))
        return tiles
      }),
    worldCover(place, signal, decode, get)
      .catch(() => null)
      .finally(() => {
        covered = true
      }),
  ])
  parent.throwIfAborted()
  return surface(area, tiles, cover)
}
function surface(area, tiles, cover) {
  const count = tiles?.filter(Boolean).length || 0
  if (!count && !cover) return null
  const sample = sampler(area, tiles, cover)
  const { bearing, range } = view(sample)
  return {
    sample,
    bearing,
    range,
    count,
    cover: !!cover,
    metres: area.metres,
    offsetX: area.x,
    offsetY: area.y,
  }
}
