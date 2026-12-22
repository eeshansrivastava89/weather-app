import { bounds } from '../../seasons/buildings.mjs'
import { identity } from '../../seasons/identity.mjs'

export function percentile(values, q = 0.5) {
  const a = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!a.length) return null
  const k = q * (a.length - 1)
  return a[Math.floor(k)] + (k % 1) * (a[Math.ceil(k)] - a[Math.floor(k)])
}
function rank(a) {
  return a.map((n) => a.reduce((s, x) => s + (x < n ? 1 : x === n ? 0.5 : 0), 0) - a.length / 2)
}
export function spearman(pairs) {
  const valid = pairs.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
  if (valid.length < 6) return null
  const [a, b] = [0, 1].map((i) => rank(valid.map((v) => v[i])))
  const dot = (x, y) => x.reduce((sum, v, i) => sum + v * y[i], 0)
  const d = Math.sqrt(dot(a, a) * dot(b, b))
  return d ? dot(a, b) / d : null
}

// Compare 1 km square windows using a summed area table. Require separation
// and a local maximum. A hill of high volume is only a camera suggestion.
export function peaks({ width, x0, y0, dx, dy, v }) {
  const rows = v.length / width,
    stride = width + 1
  const table = new Float64Array(stride * (rows + 1))
  for (let j = 1; j <= rows; j++) {
    let sum = 0
    for (let i = 1; i <= width; i++) {
      sum += v[(j - 1) * width + i - 1]
      table[j * stride + i] = table[(j - 1) * stride + i] + sum
    }
  }
  const w = Math.round(500 / dx),
    h = Math.round(500 / dy)
  const all = []
  if (v.every((t) => t === v[0])) return null
  let home
  for (let y = h; y < rows - h; y++)
    for (let x = w; x < width - w; x++) {
      const a = x - w,
        b = x + w + 1,
        t = (y - h) * stride,
        z = (y + h + 1) * stride
      const m3 = table[z + b] - table[z + a] - table[t + b] + table[t + a]
      const east = x0 + x * dx,
        south = y0 + y * dy,
        distance = Math.hypot(east, south)
      if (distance <= 4000) all.push({ east, south, distance, m3 })
      if (!home || distance < home.distance) home = { distance, m3 }
    }
  if (!home) return null
  all.sort((a, b) => b.m3 - a.m3)
  const candidate = all.find(
    (p) =>
      p.distance >= 1500 &&
      p.m3 > 0 &&
      !all.some((q) => q.m3 > p.m3 && Math.hypot(q.east - p.east, q.south - p.south) <= 500) &&
      all.some((q) => q.m3 < p.m3 && Math.hypot(q.east - p.east, q.south - p.south) <= 500),
  )
  if (!candidate) return null
  return { ...candidate, home: home.m3, ratio: home.m3 ? candidate.m3 / home.m3 : null }
}

export function measure({ view, reference: r, place }) {
  const { map } = view
  const { ground, range, radius } = map
  if (r.s.length !== r.v.length || !r.s.length || r.s.length % r.width !== 0 || !radius)
    throw Error('Missing reference')
  if (ground.origin[0] !== view.frame.point.latitude || ground.origin[1] !== view.frame.point.longitude)
    throw Error('Wrong grid origin')
  const angle = (map.bearing * Math.PI) / 180
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  const bins = Array.from({ length: 12 }, () => [[], []])
  const matched = new Map()
  let tagged = 0,
    maxShift = 0,
    drawn = 0
  const outlines = ground.buildings
  const index = (x, y) => Math.round((x - r.x0) / r.dx) + r.width * Math.round((y - r.y0) / r.dy)
  for (const o of map.objects) {
    if (o.kind !== 'building') continue
    const b = outlines[o.index],
      { east, south } = bounds(b.rings[0])
    const cross = ((o.x - 200) * range) / 200,
      depth = ((o.y + 2) * range) / 48
    maxShift = Math.max(
      maxShift,
      Math.hypot(east - cross * cos + depth * sin, south - cross * sin - depth * cos),
    )
    drawn++
    const h = b.height ?? b.detail?.height
    if (!(h > 0)) continue
    tagged++
    if (Math.abs(east) > radius || Math.abs(south) > radius) continue
    const i = index(east, south)
    if (!matched.has(i)) matched.set(i, [])
    matched.get(i).push(h)
  }
  const area = r.dx * r.dy,
    errors = []
  let surface = 0,
    total = 0
  for (let i = 0; i < r.s.length; i++) {
    const east = r.x0 + (i % r.width) * r.dx,
      south = r.y0 + Math.floor(i / r.width) * r.dy
    if (Math.abs(east) > radius || Math.abs(south) > radius) continue
    surface += r.s[i]
    total += area
    if (r.s[i] < 0.05 * area || !r.v[i]) continue
    const mean = r.v[i] / r.s[i]
    const sample = matched.get(i)
    if (sample) errors.push(percentile(sample) - mean)
    const u = (east * cos + south * sin) / (radius * (Math.abs(cos) + Math.abs(sin)))
    const bin = bins[Math.max(0, Math.min(11, Math.floor((u + 1) * 6)))]
    if (sample) bin[0].push(percentile(sample))
    bin[1].push(mean)
  }
  const profile = bins.map((pair) =>
    pair.map((series) => (series.length >= 2 ? percentile(series, 0.9) : null)),
  )
  const skyline = profile.filter((pair) => pair.every(Number.isFinite))
  const { sites, accents } = identity(view)
  const watch = place.target
  const found = watch == null ? null : sites.some((s) => s.id === watch || s.qid === watch)
  const density = total ? surface / total : null
  return {
    key: place.key,
    name: place.name,
    country: place.country,
    drawn,
    tagged,
    maxShift,
    density,
    inferred: outlines.filter((b) => b.inferred).length,
    mappedCoverage: map.mappedDensity ?? map.density,
    coverage: map.density,
    difference: density == null || map.density == null ? null : 100 * (map.density - density),
    pairs: errors.length,
    heightGap: errors.length >= 10 ? percentile(errors.map(Math.abs)) : null,
    profile,
    skyline: spearman(skyline),
    bins: skyline.length,
    landmarks: map.landmarks.length,
    emphasized: accents.size,
    sites: sites.map((s) => s.name),
    watch,
    found,
    peak: peaks(r),
  }
}

// The independent list never changes camera placement or discovery.
export function assessLandmark(map, [id, label, latitude, longitude]) {
  const [lat, lon] = map.ground.origin
  const east = (((longitude - lon + 540) % 360) - 180) * 111195 * Math.cos((lat * Math.PI) / 180)
  const south = (lat - latitude) * 111195
  const a = (map.bearing * Math.PI) / 180
  const x = 200 + ((east * Math.cos(a) + south * Math.sin(a)) * 200) / map.range
  const y = -2 + ((-east * Math.sin(a) + south * Math.cos(a)) * 48) / map.range
  const inside = x >= 0 && x < 400 && y >= -48 && y < 72
  const hit = map.landmarks.find((t) => t.qid === id)
  return {
    id,
    label,
    inside,
    hit: !!hit,
    anchorGap: hit ? Math.hypot(((hit.x - x) * map.range) / 200, ((hit.y - y) * map.range) / 48) : null,
  }
}

// Coarse, lighting-normalized silhouette and texture comparisons. Exclude
// the common top sky, use the same window and dimensions in every view.
export function distance(a, b) {
  if (!a?.length || a.length !== b?.length) throw Error('Mismatched descriptors')
  const mean = (x) => x.reduce((sum, v) => sum + v, 0) / x.length
  const left = mean(a),
    right = mean(b)
  let square = 0
  for (let i = 0; i < a.length; i++) square += (a[i] - left - (b[i] - right)) ** 2
  return Math.sqrt(square / a.length)
}
