import { cloudDeck } from './air.mjs'
import { clamp } from '../clock/math.mjs'
export const pi = Math.PI
// A brief overshoot, then settle exactly on the projected geometry.
export function emerge(progress, delay, duration) {
  const t = clamp((progress - delay) / duration)
  if (!t || t === 1) return t
  const v = t - 1
  return 1 + 2.35 * v ** 3 + 1.35 * v ** 2
}
export function grain(doc) {
  const paper = doc.createElement('canvas')
  paper.width = paper.height = 172
  const ctx = paper.getContext('2d'),
    im = ctx.createImageData(172, 172)
  const r = random(13)
  for (let i = 0; i < im.data.length; i += 4) {
    im.data[i] = im.data[i + 1] = im.data[i + 2] = r() < 0.5 ? 255 : 0
    im.data[i + 3] = r() * 12
  }
  ctx.putImageData(im, 0, 0)
  return ctx.createPattern(paper, 'repeat')
}

export function random(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
// Palette colors are six-digit hex. Decode once per color rather than
// slicing and parsing six separate channels on every facade.
const channel = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))
export function mix(a, b, k) {
  const t = clamp(k)
  if (t === 0) return a
  if (t === 1) return b
  const x = parseInt(a.slice(1), 16),
    y = parseInt(b.slice(1), 16)
  const r = x >> 16,
    g = (x >> 8) & 255,
    blue = x & 255
  return (
    '#' +
    channel[Math.round(r + ((y >> 16) - r) * t)] +
    channel[Math.round(g + (((y >> 8) & 255) - g) * t)] +
    channel[Math.round(blue + ((y & 255) - blue) * t)]
  )
}
export function studio(c) {
  function rect(x, y, w, h, color) {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  function path(d, color, stroke, width = 1) {
    const p = new Path2D(d)
    if (color) {
      c.fillStyle = color
      c.fill(p)
    }
    if (stroke) {
      c.strokeStyle = stroke
      c.lineWidth = width
      c.stroke(p)
    }
  }
  function polygon(points, color) {
    c.beginPath()
    for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1])
    c.closePath()
    c.fillStyle = color
    c.fill()
  }
  function line(x, y, u, v, color, width = 1) {
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(u, v)
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke()
  }
  function dot(x, y, w, h, color, rot = 0) {
    c.beginPath()
    c.ellipse(x, y, w, h, rot, 0, 2 * pi)
    c.fillStyle = color
    c.fill()
  }
  function grad(y, z, ...colors) {
    const g = c.createLinearGradient(0, y, 0, z)
    colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col))
    return g
  }
  function at(x, y, scale, fn) {
    c.save()
    c.translate(x, y)
    c.scale(scale, scale)
    fn()
    c.restore()
  }
  return { c, path, rect, polygon, line, dot, grad, at }
}

// Palette order: high sky, horizon, sun, distant ridges, midtones, ink,
// illuminated stone, vegetation, water, reflected sky.
const palette = (s) => s.split(' ').map((color) => '#' + color)
const blend = (a, b, k) => a.map((col, i) => mix(col, b[i], k))
const winter = palette('92b1c8 ffdbb1 e87f48 8797ab 485e77 1c3149 e8d0aa 294d53 66899d d2d9d3')
const spring = palette('85c6cf ffe2c2 f38763 85a5a7 477576 193d4a f9daa7 437450 61a1a7 e4e4c9')
const summer = palette('57aece ffe7a6 ff9241 7794aa 38647b 14344c fbd78e 427259 34849c aeddd2')
const fall = palette('c78362 ffdda3 dd572b b37763 804444 382937 fbb578 b44920 746f76 f4bb83')
const rioCool = palette('65b4cf ffeab4 f5894a a1a396 426e70 193943 fff2d1 4d7550 3d9ca3 bde7cb')
const rioHot = palette('6fc4bf ffc182 f35927 b98773 526274 223748 ffd79d 1e634c 097f8a 8ee3c9')
const bombay = palette('cab09a ffd699 e66831 c08267 8b4d38 4b2b32 f6bb73 697042 a77562 ffd398')
const monsoon = palette('688d9a c4dad1 d4b582 74969c 415661 202c3f b4987f 305f4a 3b656c 9ac4bf')
const desert = palette('799fc4 ffbc7f f96831 b77368 985243 4b3033 ffbb71 8d753f bb6e44 f7cb71')
const overcast = palette('798d9d d4dcdb e7e4ce 8697a1 536a79 192f40 d2cdc0 244c46 517681 b7cbd0')
const cloudNight = palette('202736 6a6871 e7e1ca 5a6371 414958 131f2d b49578 1c3034 334a5a 9cabb4')
const night = palette('13192d 834855 ffdd9d 6e5d77 3b3b53 101929 a07056 223a42 25394b 86635c')
export function colors(s, dark) {
  const { city, sunlight, bloom, autumn, water, cloud, monsoon: rain } = s
  let day = blend(blend(blend(winter, summer, sunlight), spring, bloom), fall, autumn)
  if (city === 'rio' || (city === 'auto' && s.tropical)) day = blend(rioCool, rioHot, sunlight)
  if (city === 'mumbai') day = blend(bombay, monsoon, rain * 0.78 + water * 0.22)
  if (city === 'auto' && s.dry) day = blend(day, desert, 0.41 + 0.55 * sunlight)
  const weather = blend(day, monsoon, cloud * 0.36 + s.dayRain * 0.18)
  if (s.map) {
    // Water keeps its own hue, including along a river through desert.
    weather[8] = mix(s.tropical ? '#157f89' : '#2b617c', '#629998', s.water * 0.45 + cloud * 0.28)
    weather[9] = mix('#f7e9bb', '#8fcbc6', cloud * 0.55)
    if (s.tropical) weather[7] = mix('#517038', '#0f5348', s.water)
  }
  if (s.greenWeight) {
    const foliage = mix('#ad8a46', s.tropical ? '#144639' : '#265748', clamp((s.green - 0.13) / 0.55))
    weather[7] = mix(weather[7], foliage, s.greenWeight * 0.72 * (1 - 0.85 * s.autumn))
    weather[4] = mix(weather[4], foliage, 0.15 * s.greenWeight * (1 - s.autumn))
  }
  // Pervasive cloud turns direct light into diffuse skylight. Retain the
  // underlying season, plant signal and material hues in the land palette.
  const deck = cloudDeck(cloud)
  const dim = dark || s.night
  const light = dim ? blend(weather, night, s.night ? 0.94 : 0.75) : weather
  const canopy = dim ? cloudNight : overcast
  const weights = [1, 1, 1, 0.86, 0.74, 0.42, 0.62, 0.32, 0.8, 0.84]
  const [sky, horizon, sun, far, mid, ink, stone, leaf, sea, foam] = deck
    ? light.map((col, i) => mix(col, canopy[i], deck * weights[i])) : light
  const direct =
    s.sun && !s.night && s.sun.elevation > 0 ? (1 - deck) * (1 - 0.83 * s.cloud) * (1 - 0.8 * (s.air?.strength ?? 0)) : 0
  const right = s.sun?.right ?? 0
  const reach = direct ? 0.32 / Math.max(0.2, Math.sin((s.sun.elevation * Math.PI) / 180)) : 0
  const shadow = { x: -right * reach, y: (s.sun?.forward ?? 0) * reach * 0.24 }
  return {
    sky,
    horizon,
    sun,
    far,
    mid,
    ink,
    stone,
    leaf,
    sea,
    foam,
    deck,
    canopy,
    dark: dim,
    darkUI: dark,
    right,
    direct,
    shadow,
  }
}
