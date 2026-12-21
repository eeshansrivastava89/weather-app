// Unit sphere, east-positive longitude. Follow a great circle with a moving
// camera basis, avoiding the longitude discontinuity and a flip at the poles.
const rad = Math.PI / 180,
  tau = 2 * Math.PI
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a]
const unit = (v) => {
  const n = Math.hypot(...v)
  return v.map((x) => x / n)
}
const mix = (a, b, angle) => a.map((x, i) => Math.cos(angle) * x + Math.sin(angle) * b[i])
const point = (lon, lat) => [
  Math.cos(lon * rad) * Math.cos(lat * rad),
  Math.sin(lon * rad) * Math.cos(lat * rad),
  Math.sin(lat * rad),
]
const vector = (p) => point(p.longitude, p.latitude)
const east = (p) => point(p.longitude + 90, 0)
const smooth = (v) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, v)))

export function route(from, to) {
  const a = vector(from),
    b = vector(to),
    axis = cross(a, b)
  const angle = Math.atan2(Math.hypot(...axis), dot(a, b))
  const normal = Math.hypot(...axis) < 1e-10 ? cross(a, east(from)) : unit(axis)
  const along = cross(normal, a)
  const at = (t) => mix(a, along, angle * t)
  // Ease the camera roll from local north at departure to local north on arrival.
  const roll = (p, v) => Math.atan2(dot(east(p), normal), dot(east(p), cross(normal, v)))
  const start = roll(from, a),
    delta = roll(to, b) - start
  const turn = Math.atan2(Math.sin(delta), Math.cos(delta))
  function camera(t, tilt = 0) {
    const center = at(t)
    // A gentle bank exposes the curvature while keeping both pins on the sphere.
    const z = mix(center, normal, tilt)
    const x = mix(cross(normal, center), cross(z, cross(normal, center)), start + turn * t)
    return { x, y: cross(x, z), z }
  }
  return { at, camera, angle, km: 6371 * angle, duration: 1550 + 1400 * Math.min(1, angle / 1.5) }
}

// Natural Earth 1:110m land. Each little-endian ring holds a point count,
// then signed longitude and latitude pairs in hundredths of a degree.
export function coast(buffer) {
  const bytes = new DataView(buffer),
    rings = []
  for (let i = 0; i < bytes.byteLength;) {
    const n = bytes.getUint16(i, true)
    i += 2
    const ring = []
    for (let j = 0; j < n; j++, i += 4)
      ring.push(point(bytes.getInt16(i, true) / 100, bytes.getInt16(i + 2, true) / 100))
    rings.push(ring)
  }
  return rings
}
const grid = []
for (let i = -75; i <= 75; i += 15) grid.push(Array.from({ length: 181 }, (_, j) => point(j * 2, i)))
for (let i = 0; i < 360; i += 15) grid.push(Array.from({ length: 91 }, (_, j) => point(i, j * 2 - 90)))

function disc(c, r, fill, stroke, width = 1) {
  c.beginPath()
  c.arc(0, 0, r, 0, tau)
  if (fill) {
    c.fillStyle = fill
    c.fill()
  }
  if (stroke) {
    c.lineWidth = width
    c.strokeStyle = stroke
    c.stroke()
  }
}

// Join visible runs along the limb instead of drawing across the ocean.
function landPath(c, rings, { x, y, z }, scale) {
  c.beginPath()
  for (const ring of rings) {
    const first = ring.findIndex((p) => dot(z, p) >= 0)
    if (first < 0) continue
    let past = false,
      last = ring[first]
    c.moveTo(dot(x, ring[first]) * scale, dot(y, ring[first]) * scale)
    for (let j = 1; j <= ring.length; j++) {
      const p = ring[(first + j) % ring.length]
      if (dot(z, p) < 0) {
        past = true
        continue
      }
      const u = dot(x, p) * scale,
        v = dot(y, p) * scale
      if (past) {
        const a = Math.atan2(dot(y, last), dot(x, last)),
          b = Math.atan2(v, u)
        c.arc(0, 0, scale, a, b, Math.sin(b - a) < 0)
        past = false
      }
      c.lineTo(u, v)
      last = p
    }
    c.closePath()
  }
}
function trace(c, points, { x, y, z }, s) {
  let drawing = false
  for (const p of points) {
    if (dot(z, p) < 0) {
      drawing = false
      continue
    }
    const u = dot(x, p) * s,
      v = dot(y, p) * s
    if (drawing) c.lineTo(u, v)
    else c.moveTo(u, v)
    drawing = true
  }
}

export function globe(canvas, earth, trip, dark) {
  const c = canvas.getContext('2d')
  const size = Math.ceil(Math.max(480, Math.min(1200, canvas.clientWidth * 2)))
  canvas.width = canvas.height = size
  c.setTransform(size / 620, 0, 0, size / 620, size / 2, size / 2)
  const paper = dark ? '#221f1b' : '#f5ecd8',
    ink = dark ? '#f4ddbc' : '#42382d'
  const sea = dark ? '#142d39' : '#346175',
    land = dark ? '#bc9265' : '#e6cc99'
  const copper = dark ? '#ffa270' : '#9e3921',
    flare = '#ff6435'
  const ocean = c.createRadialGradient(-100, -124, 10, 0, 0, 266)
  ocean.addColorStop(0, dark ? '#40747b' : '#719fa0')
  ocean.addColorStop(0.65, sea)
  ocean.addColorStop(1, '#122f40')
  const shadow = c.createRadialGradient(-65, -80, 110, -32, -44, 320)
  shadow.addColorStop(0, '#fff7d827')
  shadow.addColorStop(0.62, '#271c2607')
  shadow.addColorStop(1, '#101120a3')
  // The graduated case stays fixed as the earth turns inside it.
  disc(c, 302, paper, ink + '55', 2)
  disc(c, 295, null, ink + '88')
  for (let i = 0; i < 180; i++) {
    c.rotate(tau / 180)
    c.fillStyle = i % 15 ? ink + '99' : copper
    c.fillRect(-0.8, -289, i % 15 ? 1.3 : 2.5, i % 15 === 0 ? 17 : i % 5 === 0 ? 12 : 6)
  }
  disc(c, 269, null, ink, 1.5)
  disc(c, 265, null, copper, 1.5)
  c.lineJoin = 'round'
  const path = Array.from({ length: 129 }, (_, i) => trip.at(i / 128))
  return (progress) => {
    const t = smooth((progress - 0.12) / 0.76)
    const local = trip.km < 550
    const middle = Math.sin(Math.PI * t)
    const zoom = local ? 1.05 / trip.angle : Math.min(7, Math.max(1, 0.94 / trip.angle))
    // Center both endpoints precisely as the dial disappears and returns.
    const along = local ? t * 0.62 + 0.19 : t + 0.15 * Math.sin(t * tau)
    const camera = trip.camera(along, local ? 0 : (middle * 0.36) / zoom)
    const scale = 262 * zoom * (1 + (local ? 0.1 : 0.7) * (1 - middle))
    c.save()
    disc(c, 262, sea)
    disc(c, 262, ocean)
    c.clip()
    if (local) compass(c, camera, scale)
    else {
      landPath(c, earth, camera, scale)
      c.lineWidth = 6
      c.strokeStyle = '#98d4cc55'
      c.stroke()
      c.fillStyle = land
      c.fill('evenodd')
      c.lineWidth = 1.3
      c.strokeStyle = '#fff1c1c7'
      c.stroke()
      c.beginPath()
      for (const points of grid) trace(c, points, camera, scale)
      c.strokeStyle = '#fff5ca55'
      c.lineWidth = 1.1
      c.stroke()
    }
    disc(c, 262, shadow)
    // Inked great-circle track, a luminous leading point and fine range rings.
    c.beginPath()
    trace(c, path, camera, scale)
    c.setLineDash([4, 6])
    c.strokeStyle = local ? '#fff6d8' : '#402618c9'
    c.lineWidth = 2.7
    c.stroke()
    c.setLineDash([])
    c.beginPath()
    const end = trip.at(t)
    trace(c, [...path.slice(0, 1 + Math.floor(t * 128)), end], camera, scale)
    c.lineCap = 'round'
    c.lineWidth = 7
    c.strokeStyle = '#fff3d8cc'
    c.stroke()
    c.lineWidth = 4
    c.strokeStyle = '#cf3619'
    c.stroke()
    for (const p of [path[0], path.at(-1), end]) {
      if (dot(camera.z, p) < 0) continue
      c.save()
      c.translate(dot(camera.x, p) * scale, dot(camera.y, p) * scale)
      if (p === end) {
        disc(c, 26 + 6 * Math.sin(t * Math.PI), flare + '36', '#fff9dd99', 1.6)
        disc(c, 16, flare + '55')
        disc(c, 9, '#ed4119', '#fff6d8', 3.5)
      } else disc(c, 6, '#8c301e', '#fff6d8', 2.5)
      c.restore()
    }
    c.restore()
  }
}

// World coastlines are too coarse for a journey across town. Draw a
// magnified bearing instrument with a true geographic grid instead.
function compass(c, camera, scale) {
  const lon = Math.atan2(camera.z[1], camera.z[0]) / rad
  const lat = Math.asin(camera.z[2]) / rad
  const span = 262 / (rad * scale)
  const step = 2 ** Math.floor(Math.log2(span / 2))
  const aspect = Math.max(0.001, Math.cos(lat * rad))
  const dx = step / aspect
  c.beginPath()
  for (let i = -4; i <= 4; i++) {
    const y = step * (Math.round(lat / step) + i)
    const x = dx * (Math.round(lon / dx) + i)
    const samples = Array.from({ length: 17 }, (_, j) => j - 8)
    if (Math.abs(y) <= 90)
      trace(
        c,
        samples.map((j) => point(lon + dx * j, y)),
        camera,
        scale,
      )
    trace(
      c,
      samples.map((j) => point(x, lat + step * j)),
      camera,
      scale,
    )
  }
  c.strokeStyle = '#d6eeed36'
  c.lineWidth = 1
  c.stroke()
  for (const r of [60, 120, 180, 240]) disc(c, r, null, '#d6eeed68', 1)
  for (let i = 0; i < 32; i++) {
    c.rotate(tau / 32)
    const length = i % 4 === 3 ? 72 : 12
    c.fillStyle = '#fae6bd99'
    c.fillRect(-1, -238, 2, length)
  }
  c.fillStyle = '#ffeac4'
  c.font = '500 29px ui-monospace,monospace'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  for (const [label, x, y] of [
    ['N', 0, -210],
    ['E', 210, 0],
    ['S', 0, 210],
    ['W', -210, 0],
  ]) {
    c.beginPath()
    c.arc(x, y, 18, 0, tau)
    c.fillStyle = '#1e3d49'
    c.fill()
    c.fillStyle = '#ffeac4'
    c.fillText(label, x, y)
  }
}
