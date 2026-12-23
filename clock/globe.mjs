import { grain } from '../seasons/studio.mjs'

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
  const km = 6371 * angle
  const local = km < 550
  const zoom = Math.max(1, .6 / Math.max(1e-8, Math.sin(angle / 2)))
  const bank = local ? 0 : (normal[2] < 0 ? .36 : -.36) / zoom

  // Interpolate the roll once between two north-up views. Recomputing
  // north during the turn would flip the camera on paths over the poles.
  function roll(center, z) {
    const horizontal = cross([0, 0, 1], z)
    const right = Math.hypot(...horizontal) < 1e-10 ? east(from) : unit(horizontal)
    const tangent = cross(normal, center)
    return Math.atan2(dot(right, cross(z, tangent)), dot(right, tangent))
  }
  const start = roll(a, a)
  const mid = at(.5)
  const delta = roll(mid, mix(mid, normal, bank)) - start
  const turn = Math.atan2(Math.sin(delta), Math.cos(delta))
  function camera(t, tilt = 0) {
    const center = at(t)
    const z = mix(center, normal, tilt)
    const tangent = cross(normal, center)
    const x = mix(tangent, cross(z, tangent), start + turn * Math.min(1, 2 * t))
    return { x, y: cross(x, z), z }
  }
  return { at, camera, angle, km, zoom, bank, local, duration: 1550 + 1400 * Math.min(1, angle / 1.5) }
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

const radius = 262
const steps = 96

// Project one great-circle track directly onto the visible hemisphere.
// Pull back to the midpoint and leave both cities in view after landing.
export function flightFrame(trip, progress) {
  const { local, zoom, bank } = trip
  const pan = smooth(progress / .8)
  const fraction = smooth((progress - .08) / .80)
  const scale = radius * zoom * (1 + .16 * (1 - pan))
  const camera = trip.camera(local ? .5 : .08 + .42 * pan, bank * pan)
  function project(t) {
    const p = trip.at(t)
    const x = dot(camera.x, p) * scale
    const y = dot(camera.y, p) * scale
    const visible = dot(camera.z, p) >= -1e-9 && Math.hypot(x, y) <= radius + 1e-8
    return { x, y, visible }
  }
  return { local, camera, scale, fraction, project }
}

function paintRoute(c, { project, fraction, local }) {
  c.lineCap = 'round'
  c.lineJoin = 'round'
  function track(start, end) {
    c.beginPath()
    let pen = false
    for (let i = 0; i <= Math.ceil((end - start) * steps); i++) {
      const { x, y, visible } = project(Math.min(start + i / steps, end))
      if (visible) {
        if (pen) c.lineTo(x, y)
        else c.moveTo(x, y)
      }
      pen = visible
    }
  }
  if (fraction < 1) {
    track(fraction, 1)
    c.setLineDash([3, 7])
    c.strokeStyle = local ? '#fff6d8' : '#472517a8'
    c.lineWidth = 2.5
    c.stroke()
    c.setLineDash([])
  }
  track(0, fraction)
  c.strokeStyle = '#fff3d8dd'
  c.lineWidth = 7
  c.stroke()
  c.strokeStyle = '#cf3b1c'
  c.lineWidth = 4
  c.stroke()
  const end = project(1)
  for (const [point, destination] of [[project(0), false], [end, true]]) {
    if (!point.visible) continue
    c.save()
    c.translate(point.x, point.y)
    disc(c, 13, '#10243455')
    disc(c, destination ? 10 : 7, destination ? '#cf421e' : '#14344a', '#fff4da', 4)
    if (destination) disc(c, 3, '#fff3cd')
    c.restore()
  }
  if (fraction > 0 && fraction < 1) {
    const point = project(fraction)
    if (point.visible) {
      c.save()
      c.translate(point.x, point.y)
      const glow = c.createRadialGradient(0, 0, 1, 0, 0, 27)
      glow.addColorStop(0, '#ffedb3')
      glow.addColorStop(.38, '#ff923cd9')
      glow.addColorStop(1, '#ff701500')
      disc(c, 27, glow)
      disc(c, 7, '#fff9dc')
      c.restore()
    }
  }
  return end
}

export function globe(canvas, earth, trip, dark, trail = []) {
  const c = canvas.getContext('2d')
  const size = Math.min(1440, Math.ceil(canvas.clientWidth * Math.min(devicePixelRatio, 2.5)))
  canvas.width = canvas.height = size
  c.setTransform(size / 620, 0, 0, size / 620, size / 2, size / 2)
  const texture = grain(canvas.ownerDocument)
  const ink = dark ? '#f4ddbc' : '#5d4936'
  const ocean = c.createRadialGradient(-109, -134, 12, -20, -25, 288)
  ocean.addColorStop(0, '#68abad')
  ocean.addColorStop(.5, '#286077')
  ocean.addColorStop(1, '#09233c')
  const land = c.createLinearGradient(-95, -240, 134, 238)
  land.addColorStop(0, '#fff0c7')
  land.addColorStop(.5, '#e7c28c')
  land.addColorStop(1, '#b47549')
  const shade = c.createRadialGradient(-90, -104, 80, -31, -47, 315)
  shade.addColorStop(0, '#fffce415')
  shade.addColorStop(.54, '#12273a05')
  shade.addColorStop(.84, '#12193670')
  shade.addColorStop(1, '#060c22e8')
  const rim = c.createRadialGradient(0, 0, 232, 0, 0, 265)
  rim.addColorStop(0, '#8bd9e900')
  rim.addColorStop(.82, '#8bd9e933')
  rim.addColorStop(1, '#d6fffede')
  const halo = c.createRadialGradient(0, 0, 260, 0, 0, 302)
  halo.addColorStop(0, dark ? '#72e6ff66' : '#13476445')
  halo.addColorStop(1, '#7cbfce00')

  function paintTrail(camera, scale) {
    if (!trail.length) return
    c.save()
    c.lineCap = 'round'
    c.lineJoin = 'round'
    for (const leg of trail) {
      const n = Math.max(16, Math.ceil(leg.angle * 36))
      c.beginPath()
      let pen = false
      for (let i = 0; i <= n; i++) {
        const p = leg.at(i / n)
        const x = dot(camera.x, p) * scale
        const y = dot(camera.y, p) * scale
        const visible = dot(camera.z, p) >= -1e-9 && Math.hypot(x, y) <= radius + 1e-8
        if (visible) {
          if (pen) c.lineTo(x, y)
          else c.moveTo(x, y)
        }
        pen = visible
      }
      c.strokeStyle = '#ffdfb064'
      c.lineWidth = 1.8
      c.stroke()
      for (const t of [0, 1]) {
        const p = leg.at(t)
        const x = dot(camera.x, p) * scale
        const y = dot(camera.y, p) * scale
        if (dot(camera.z, p) >= -1e-9 && Math.hypot(x, y) <= radius + 1e-8) {
          c.save()
          c.translate(x, y)
          disc(c, 3.6, '#ffdfb0cc', '#14344acc', 1.2)
          c.restore()
        }
      }
    }
    c.restore()
  }

  return (progress) => {
    const frame = flightFrame(trip, progress)
    const { camera, scale, local } = frame
    c.clearRect(-310, -310, 620, 620)
    c.save()
    disc(c, 302, halo)
    disc(c, 281, null, ink + '55')
    for (let i = 0; i < 180; i++) {
      c.fillStyle = ink + (i % 5 ? '60' : 'ae')
      c.fillRect(-.75, -282, 1.5, i % 15 === 0 ? -12 : i % 5 ? -4 : -8)
      c.rotate(tau / 180)
    }
    c.save()
    disc(c, radius, ocean)
    c.clip()
    if (local) compass(c, camera, scale)
    else {
      landPath(c, earth, camera, scale)
      c.lineJoin = 'round'
      c.lineWidth = 7
      c.strokeStyle = '#92d5ca48'
      c.stroke()
      c.fillStyle = land
      c.fill('evenodd')
      c.lineWidth = 1.2
      c.strokeStyle = '#fff2cebd'
      c.stroke()
      c.beginPath()
      for (const points of grid) trace(c, points, camera, scale)
      c.strokeStyle = '#fffcdf54'
      c.lineWidth = 1
      c.stroke()
    }
    disc(c, radius, shade)
    disc(c, radius, rim)
    disc(c, radius, texture)
    c.restore()
    disc(c, radius, null, dark ? '#b3dfed' : '#34556c', 1.2)
    if (!local) paintTrail(camera, scale)
    const end = paintRoute(c, frame)
    c.restore()
    return { x: 50 + end.x / 6.2, y: 50 + end.y / 6.2 }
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
