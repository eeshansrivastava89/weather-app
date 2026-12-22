import { addPoint } from './points.mjs'
import { addBuildings } from './buildings.mjs'
import { heightGrid } from './height-grid.mjs'
import { groundPlan, addRoutes } from './ground.mjs'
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
export function pixelReader(decode = imagePixels) {
  return async (url, side, signal, get) => decode(await request(url, signal, get), side)
}

async function worldCover(place, signal, pixels, get, masks) {
  const url = coverURL(place)
  if (!url) return null
  if (masks?.has(url)) return masks.get(url)
  const bytes = await pixels(url, side, signal, get)
  const mask = new Uint8Array(side * side)
  for (let i = 0, j = 0; i < bytes.length; i += 4, j++)
    mask[j] = classify(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3])
  if (!mask.some(Boolean)) return null
  masks?.set(url, mask)
  return mask
}

const classes = { wood: 10, grass: 30, farmland: 40, rock: 60, sand: 60, ice: 70, wetland: 90 }
// Preserve open land separately from cover, heights and footprint occupancy.
// A mapped building inside a park still counts. A park is not necessarily wooded.
const openLand = new Set([
  'park',
  'garden',
  'recreation_ground',
  'playground',
  'pitch',
  'cemetery',
  'golf_course',
])
// Only tint already built-up cells. A school boundary alone cannot place a roof.
const zones = new Map([
  ['residential', 51],
  ['commercial', 52],
  ['retail', 52],
  ['industrial', 53],
  ['railway', 53],
  ['school', 54],
  ['college', 54],
  ['university', 54],
  ['hospital', 54],
])
export function raster(data, lines, building, points) {
  const pixels = new Uint8Array(side * side * 4)
  const rows = Array.from({ length: side }, () => [])
  polygons(
    data,
    (layer, props, paths, extent, fid) => {
      const use = layer === 'landuse' || layer === 'park'
      let code = use ? (openLand.has(props.class) ? 31 : zones.get(props.class)) : classes[props.class],
        height = 0
      if (layer === 'water') {
        if (props.class === 'swimming_pool' || props.brunnel === 'tunnel') return
        code = props.class === 'ocean' ? 81 : 80
      } else if (layer === 'building') {
        building?.(props, paths, extent, fid)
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
            if (use) {
              if (pixels[k + 3] !== 31) pixels[k + 3] = code
              continue
            }
            if (isWater(pixels[k]) || (pixels[k + 2] && !isWater(code))) continue
            pixels[k] = code
            pixels[k + 1] = height
            pixels[k + 2] = height ? 255 : 0
          }
        }
        xs.length = 0
      }
    },
    lines,
    points,
  )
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
export async function vectors(area, signal, get, plans, tileBytes) {
  const url = await template(signal, get)
  return Promise.all(
    area.tiles.map(async (tile, i) => {
      try {
        // A nearby district may share tiles, but plan coordinates depend on
        // the origin. Reuse the bytes and project them against the new point.
        const source = url.replace('{z}/{x}/{y}', tile.path)
        const saved = tileBytes?.get(source)
        let bytes = saved
        if (!bytes) {
          const r = await request(source, signal, get)
          bytes = new Uint8Array(await r.arrayBuffer())
          if (bytes.length > 12e6) throw Error('Oversized tile')
        }
        if (!plans) return raster(bytes)
        const tilePlan = { paths: {}, buildings: [], points: [] }
        const pixels = raster(
          bytes,
          (...args) => addRoutes(tilePlan, area, i, ...args),
          (...args) => addBuildings(tilePlan.buildings, area, i, ...args),
          (_, ...args) => addPoint(tilePlan.points, area, i, ...args),
        )
        // Retain only a successfully parsed tile, never a truncated response.
        if (!saved) tileBytes?.set(source, bytes)
        plans[i] = tilePlan
        return pixels
      } catch {
        return null
      }
    }),
  )
}

export function sampler(area, tiles, cover, landUse = false) {
  // Local tangent plane, east and south positive, all distances in metres.
  return (x, y) => {
    const i = Math.floor((x / width + 0.5) * side),
      j = Math.floor((y / width + 0.5) * side)
    const wc = !landUse && i >= 0 && j >= 0 && i < side && j < side ? cover?.[j * side + i] || 0 : 0
    const u = area.x + x / area.metres,
      v = area.y + y / area.metres
    if (u < 0 || v < 0 || u >= 2 || v >= 2 || !tiles) return wc
    const pixels = tiles[Math.floor(v) * 2 + Math.floor(u)]
    if (!pixels) return wc
    const offset = (Math.floor((v % 1) * side) * side + Math.floor((u % 1) * side)) * 4
    if (landUse) return pixels[offset + 3]
    const code = pixels[offset]
    if (pixels[offset + 2] > 120) return 256 + pixels[offset + 1]
    if (code === 80 || code === 81) return code
    if (pixels[offset + 3] === 31 || code === 30) return isWood(wc) || code === 10 ? 10 : 31
    if (classesSet.has(code) && (wc === 0 || wc === 50)) return code
    return wc === 80 ? 0 : wc
  }
}
const classesSet = new Set(Object.values(classes))
export const isWater = (code) => code === 80 || code === 81
export const isWood = (code) => code === 10 || code === 95

// Balance water in front with a visible ridge behind town. Keep east
// as a deterministic tie-breaker for flat, inland scenes.
export function view(sample, mountains, focus, urban) {
  let best = 0,
    bearing = 90,
    range = 2100
  for (let angle = 0; angle < 360; angle += 15) {
    const sn = Math.sin((angle * Math.PI) / 180),
      cs = Math.cos((angle * Math.PI) / 180)
    // Favor a view within the middle 60° of the terrain fan. Strong
    // relief or a broad waterfront can still win outside this sector.
    const offset = focus == null ? 180 : Math.abs(((angle - focus + 540) % 360) - 180)
    const relief = (mountains?.[angle / 15] ?? 0) + 0.24 * Math.max(0, 1 - (offset / 35) ** 2)
    if (relief > best) {
      best = relief
      bearing = angle
      range = 2100
    }
    if (!sample) continue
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
      // Weight a broad waterfront more than a narrow river or pond.
      const combined = relief + Math.max(0, score - 68) / 1800
      if (combined > best) {
        best = combined
        bearing = angle
        range = distance
      }
    }
  }
  // A long, narrow river can lose the area vote to dry land. Only reconsider
  // the default flat view. Require water across half the foreground transects.
  if (!best && sample) {
    let span = 15
    for (let angle = 0; angle < 360; angle += 15) {
      const sn = Math.sin((angle * Math.PI) / 180)
      const cs = Math.cos((angle * Math.PI) / 180)
      for (const distance of [2100, 3150]) {
        let score = 0
        for (let a = -15; a <= 15; a++) {
          const x = (a * distance) / 16
          let wet = 0
          for (let b = 4; b <= 46 && wet < 2; b++) {
            const y = (b * distance) / 40
            if (isWater(sample(x * cs - y * sn, x * sn + y * cs))) wet++
          }
          score += wet / 2
        }
        if (score > span) {
          span = score
          bearing = angle
          range = distance
        }
      }
    }
  }
  if (!best && range === 2100 && urban) return urban() ?? { bearing, range }
  return { bearing, range }
}

// Reuse a successful district survey, including clipped plans, when it wins.
export async function surveyDistrict(place, signal, get, tileBytes) {
  const area = region(place)
  const plans = []
  const tiles = await vectors(area, signal, get, plans, tileBytes)
  if (tiles.some((t) => !t)) return null
  return { tiles, plans, raw: surface(area, tiles, null, plans, place) }
}

export async function geography(
  place,
  parent,
  onFootprints,
  pixels = pixelReader(),
  get,
  { survey, blocks, tileBytes, masks } = {},
) {
  if (Math.abs(place.latitude) > 85) return null
  const area = region(place)
  const signal = AbortSignal.any([parent, AbortSignal.timeout(12000)])
  const plans = survey?.plans ?? []
  let covered = false
  const [tiles, nearby, cover] = await Promise.all([
    (survey ? Promise.resolve(survey.tiles) : vectors(area, signal, get, plans, tileBytes))
      .catch(() => null)
      .then((tiles) => {
        if (tiles && !covered && !parent.aborted && onFootprints)
          onFootprints(surface(area, tiles, null, plans, place))
        return tiles
      }),
    heightGrid(place, signal, get, blocks),
    worldCover(place, signal, pixels, get, masks)
      .catch(() => null)
      .finally(() => {
        covered = true
      }),
  ])
  parent.throwIfAborted()
  return surface(area, tiles, cover, plans, place, nearby)
}
function surface(area, tiles, cover, plans, place, nearby) {
  const count = tiles?.filter(Boolean).length || 0
  if (!count && !cover) return null
  const sample = sampler(area, tiles, cover)
  const ground = groundPlan(place)
  if (nearby)
    ground.heightSource = 'European Commission JRC GHS-BUILT-H ANBH 2018 R2023A, 3 arcsec, CC BY 4.0'
  ground.points = []
  for (const tile of plans) {
    if (!tile) continue
    ground.points.push(...tile.points)
    for (const building of tile.buildings) ground.buildings.push(building)
    for (const [kind, paths] of Object.entries(tile.paths)) {
      ground.paths[kind] ??= []
      for (const path of paths) ground.paths[kind].push(path)
    }
  }
  return {
    ground,
    nearby,
    landUse: sampler(area, tiles, null, true),
    sample,
    count,
    cover: !!cover,
    metres: area.metres,
    offsetX: area.x,
    offsetY: area.y,
  }
}
