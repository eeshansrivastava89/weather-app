import { bounds } from './buildings.mjs'
import { mix } from './studio.mjs'

const colors = {
  brick: '#b35334',
  stone: '#bda98d',
  sandstone: '#d6955d',
  limestone: '#e9d6ac',
  glass: '#578798',
  metal: '#79899a',
  concrete: '#a49e97',
  wood: '#90502b',
  timber: '#805441',
  plaster: '#f4deb6',
  slate: '#50556a',
  copper: '#438879',
  tiles: '#b55739',
  roof_tiles: '#bf5534',
  thatch: '#bb9157',
  steel: '#88939e',
  zinc: '#617479',
  grass: '#66874b',
}
export function finish(color, material) {
  return color || colors[material]
}

// The plan is already rotated into camera space. Undo the tilt to
// measure the ridge direction, then project its endpoints back.
export function roofProfile(rings, d, bearing, height, wall) {
  if (!d?.roof || d.roof === 'flat' || rings.length !== 1 || wall <= 0) return null
  const ring = rings[0]
  const { width, depth, east, south } = bounds(ring)
  if (width < 1.3 || depth < 0.16) return null
  const tilt = 48 / 200
  let angle,
    longest = 0
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const dx = ring[i] - ring[j],
      dy = (ring[i + 1] - ring[j + 1]) / tilt
    const length = dx * dx + dy * dy
    if (length > longest) {
      longest = length
      angle = Math.atan2(dy, dx)
    }
  }
  if (d.across) angle += Math.PI / 2
  if (d.direction != null) angle = ((d.direction - bearing) * Math.PI) / 180
  const u = Math.cos(angle),
    v = Math.sin(angle)
  const pitch =
    height && d.rise ? (wall * d.rise) / height : Math.min(6, 0.52 * Math.min(width, depth / tilt))
  const h = Math.min(pitch, wall * 0.7)
  if (h < 0.32) return null
  if (['dome', 'round', 'onion', 'cone'].includes(d.roof)) return { h, east, south, width, round: d.roof }
  if (d.roof === 'skillion') {
    // The bearing describes the downhill direction. Lift the opposite edge.
    const across = []
    for (let i = 0; i < ring.length; i += 2) across.push(ring[i] * v - (ring[i + 1] * u) / tilt)
    const lo = Math.min(...across),
      span = Math.max(...across) - lo
    if (span < 0.1) return null
    const points = ring.map((value, i) =>
      i % 2 ? value - h * (1 - (across[(i - 1) / 2] - lo) / span) : value,
    )
    const planes = []
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
      planes.push({
        points: [
          ring[j],
          ring[j + 1],
          ring[i],
          ring[i + 1],
          points[i],
          points[i + 1],
          points[j],
          points[j + 1],
        ],
        end: true,
        light: ring[i + 1] > ring[j + 1],
      })
    planes.push({ points, light: v > 0 })
    return { h, planes }
  }
  const a = Math.min(width / (2 * Math.abs(u)), depth / (2 * tilt * Math.abs(v)))
  const reach = { pyramidal: 0, hipped: 0.53, half_hipped: 0.74, mansard: 0.46 }[d.roof] ?? 0.94
  const ridge = (x, y) => {
    const t = Math.max(-a, Math.min(a, (x - east) * u + ((y - south) * v) / tilt)) * reach
    return [east + t * u, south + t * v * tilt - h]
  }
  const planes = []
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const x = ring[j],
      y = ring[j + 1],
      xx = ring[i],
      yy = ring[i + 1]
    const r = ridge(x, y),
      s = ridge(xx, yy)
    const dot = (xx - x) * u + ((yy - y) * v) / tilt
    const end = reach > 0.9 && Math.abs(dot) < 0.42 * Math.hypot(xx - x, (yy - y) / tilt)
    const plane = { y: (y + yy) / 2, end, light: yy > y }
    if (d.roof === 'gambrel' || d.roof === 'mansard') {
      const fold = (x, y, [rx, ry]) => [x + 0.29 * (rx - x), y + 0.29 * (ry - y) - 0.41 * h]
      const left = fold(x, y, r),
        right = fold(xx, yy, s)
      planes.push(
        { ...plane, points: [x, y, xx, yy, ...right, ...left] },
        { ...plane, points: [...left, ...right, ...s, ...r], upper: true },
      )
    } else planes.push({ ...plane, points: [x, y, xx, yy, ...s, ...r] })
  }
  return { h, planes: planes.sort((a, b) => a.y - b.y) }
}

export function drawRoof(g, p, profile, color, stone, shade) {
  const { h, east: x, south: y, width, round, planes } = profile
  const shadow = mix(color, p.ink, 0.4)
  if (round) {
    const r = width / 2
    g.c.save()
    g.c.translate(x, y)
    g.c.scale(r, h)
    const side =
      round === 'cone'
        ? 'L0 -1L1 0'
        : round === 'onion'
          ? 'C-1.25 -.54 -.15 -.62 0 -1 C.15 -.62 1.25 -.54 1 0'
          : 'A1 1 0 0 1 1 0'
    g.path('M-1 0' + side + 'Q0 .24 -1 0Z', color)
    g.path('M0 -1Q.72 -.15 .12 .1L1 0' + (round === 'cone' ? 'Z' : 'Q1 -.9 0 -1'), shadow)
    g.c.restore()
    return
  }
  for (const plane of planes) {
    const bright = plane.light === p.right > 0
    const paint = plane.end ? (bright ? stone : shade) : bright ? color : shadow
    g.polygon(plane.points, plane.upper ? mix(paint, p.foam, 0.23) : paint)
  }
}
