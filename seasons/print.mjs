import { studio, colors, random, mix, emerge } from './studio.mjs'

import { atlas, glints, ridgeLimit } from './atlas.mjs'
import { identity } from './identity.mjs'
import { horizon } from './projection.mjs'

function grain(doc) {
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

// Keep the whole disc in open sky at every elevation. The sun and moon
// share a lane. Camera-relative azimuth still drives the painted shadows.
export function skyPosition(w, h, phone, bounds, base, s) {
  const elevation = s.night ? 0.5 : s.sun ? Math.sin((Math.max(0, s.sun.elevation) * Math.PI) / 180) : s.light
  const dial = bounds?.dial
  if (!dial) {
    const radius = Math.min(w * 0.104, h * 0.074)
    const x = w * (0.5 + 0.34 * (s.night ? -0.27 : (s.sun?.right ?? -0.27)))
    return { x, y: base - (0.285 + elevation * 0.26) * h, radius }
  }
  if (phone) {
    // Fit the lower-right crescent between the rim and the highest ridge.
    const floor = dial.y + dial.radius - 5
    let radius = Math.min(w * 0.088, dial.radius * 0.25)
    for (;;) {
      const x = Math.min(w - radius - 10, dial.x + dial.radius + radius)
      const high = floor - 1.85 * radius
      if (radius <= 6 || Math.hypot(x - dial.x, high - dial.y) >= dial.radius + radius + 8)
        return { x, y: floor - radius * (1 + 0.85 * elevation), radius }
      radius -= 1
    }
  }
  const top = bounds.textBottom + 12
  const scale = Math.min(w / 677, h / 555)
  const floor = Math.min(h * 0.61, base - (ridgeLimit - horizon) * scale - 6)
  const left = dial.x - dial.radius
  // On short screens use the open gutter beside the reading instead.
  const gutter = left - bounds.textRight
  const beside = floor - top < 64 && gutter > 32
  const radius = beside
    ? Math.min(h * 0.075, gutter / 2 - 6)
    : Math.max(10, Math.min(h * 0.066, (floor - top) / 2.85))
  const x = beside ? left - gutter / 2 : Math.min(w * 0.33, left - radius - 16)
  return { x, y: floor - radius * (1 + 0.85 * elevation), radius }
}

// Long washes of ink under a continuous canopy. Cloud cover controls
// opacity, not an inferred cloud altitude. Leave the reading area quiet.
function stratus({ c, grad }, p, s, w, base, assembly) {
  c.save()
  const silver = p.dark ? '#87919e' : '#c9d7da'
  for (let i = 0; i < 8; i++) {
    const r = random(s.seed + 550 + 101 * i)
    const y = base * (0.41 + 0.064 * i)
    const swell = base * (0.018 + r() * 0.047)
    const move = (1 - emerge(assembly, i * 0.025, 0.72)) * w * (i % 2 ? 0.25 : -0.25)
    const tone = i % 3 === 1 ? silver : mix(p.canopy[0], p.canopy[5], 0.18 + r() * 0.36)
    c.globalAlpha = p.deck * (0.11 + r() * 0.25) * (1 - i * 0.045)
    c.fillStyle = grad(y - 3 * swell, y + swell, tone + '00', tone + '68', tone)
    c.beginPath()
    let x = -0.28 * w + move
    c.moveTo(x, y - 3 * swell)
    c.lineTo(x, y)
    while (x < w) {
      const dx = w * (0.09 + 0.27 * r())
      const z = y + swell * (r() - 0.5)
      c.bezierCurveTo(x + dx * 0.26, z + r() * swell, x + dx * 0.71, z, x + dx, z)
      x += dx
    }
    c.lineTo(x, y - 3 * swell)
    c.fill()
  }
  c.restore()
}

// One transparent strip per clock, at the canvas pixel ratio. Only its
// opacity varies with cloud cover. Opening frames still move each layer.
function canopy(g, p, s, w, base, assembly, cache) {
  if (assembly < 1 || !cache) return stratus(g, p, s, w, base, assembly)
  const { c } = g
  const ratio = c.getTransform().a
  const key = [s.seed, p.dark, w, base, ratio].join('/')
  const top = Math.floor(0.2 * base * ratio)
  if (key !== cache.key) {
    const layer = cache.layer ??= c.canvas.ownerDocument.createElement('canvas')
    layer.width = c.canvas.width
    layer.height = Math.ceil(base * ratio) - top
    const ctx = layer.getContext('2d')
    ctx.setTransform(ratio, 0, 0, ratio, 0, -top)
    stratus(studio(ctx), { ...p, deck: 1 }, s, w, base, 1)
    cache.key = key
  }
  c.save()
  c.globalAlpha = p.deck
  c.resetTransform()
  c.drawImage(cache.layer, 0, top)
  c.restore()
}

function sky(g, p, s, w, h, base, disc, assembly, cache) {
  const { rect, dot, grad, c } = g
  const r = random(s.seed)
  const paper = p.dark ? '#191a21' : '#faf4e8'
  const shade = mix(p.sky, paper, s.night ? 0.1 : 0.49 - 0.31 * p.deck)
  const skyFill = grad(0, base, paper, mix(shade, paper, 0.7), shade, p.horizon)
  rect(0, 0, w, h, skyFill)
  if (p.deck) canopy(g, p, s, w, base, assembly, cache)
  const { x: sunX, y, radius } = disc
  c.save()
  if (s.air) {
    const { strength, warm, moisture, aod } = s.air
    p.mist = strength * moisture
    const cool = p.dark ? '#75788e' : '#d4dce0'
    const dust = p.dark ? '#96685a' : '#d3a16c'
    p.air = mix(mix(p.horizon, cool, 0.43 + moisture * 0.46), dust, 0.6 * warm)
    const film = grad(base * 0.18, base, p.air + '00', p.air + '88', p.air)
    c.globalAlpha = 0.85 * strength
    rect(0, base * 0.18, w, base * 0.82, film)
    const halo = c.createRadialGradient(sunX, y, radius * 0.65, sunX, y, radius * 2.9)
    halo.addColorStop(0, (s.night ? p.foam : p.sun) + 'ac')
    halo.addColorStop(1, p.air + '00')
    c.globalAlpha = strength * (1 - s.cloud) * 0.8
    rect(0, 0, w, base, halo)
    c.globalAlpha = (0.98 - s.cloud * 0.65) * Math.exp(-Math.min(2, aod ?? 0) * 0.65) * (1 - 0.4 * strength)
  } else c.globalAlpha = 0.98 - s.cloud * 0.65
  c.globalAlpha *= (1 - p.deck) * (1 - 0.68 * (p.mist ?? 0))
  if (s.night && p.deck < 1) {
    const stars = random(s.seed + 91)
    for (let i = 0; i < 110; i++) dot(w * stars(), stars() * base, 0.7, 0.7, '#fff8e1')
  }
  c.save()
  const lift = emerge(assembly, 0, 0.56)
  c.translate(sunX + (sunX < w / 2 ? -1 : 1) * radius * (1 - lift), y + 2 * radius * (1 - lift))
  c.scale(lift, lift)
  c.translate(-sunX, -y)
  if (s.night) {
    dot(sunX, y, radius * 0.64, radius * 0.64, '#fff8df')
  } else dot(sunX, y, radius, radius, p.darkUI ? '#ffc474' : p.sun)
  c.restore()
  c.globalAlpha = Math.sqrt(s.cloud) * (s.night ? 0.4 : 0.8) * (1 - 0.85 * p.deck)
  for (let i = 0; i < 65 && s.cloud > 0; i++) {
    const drift = 1 - emerge(assembly, (i % 5) * 0.05, 0.76)
    const x = r() * w + (i % 2 ? -1 : 1) * w * 0.52 * drift,
      z = base * (0.39 + r() * 0.58)
    rect(x - w * 0.17, z, w * (0.04 + r() * 0.33), r() * 3.5, (i % 2 ? p.horizon : paper) + '57')
  }
  // Flat bottomed banks, with the leading edge lit by the low sun.
  for (let i = 0; i < 12 && s.cloud > 0 && p.deck < 1; i++) {
    const drift = 1 - emerge(assembly, (i % 5) * 0.05, 0.76)
    const x = r() * w + (i % 2 ? -1 : 1) * w * 0.52 * drift,
      cy = (0.48 + r() * 0.46) * base
    const color = mix(p.horizon, p.far, s.cloud * r() * 0.93)
    c.globalAlpha =
      Math.min(1, Math.max(0, s.cloud * 12 - i)) *
      (0.15 + s.cloud * 0.57) *
      (s.night ? 0.58 : 1) *
      (1 - 0.55 * (s.air?.strength ?? 0)) * (1 - 0.94 * p.deck)
    const k = h * (0.012 + 0.026 * s.cloud)
    for (let j = 0; j < 14; j++) {
      const dx = (j - 7) * k * 0.88
      dot(x + dx, cy, k * (1 + 1.8 * r()), k * (0.3 + r() * 0.72) * (1 - Math.abs(j - 7) / 8), color)
    }
    rect(x - k * 9, cy, k * 16, 1, shade)
  }
  c.restore()
}

function currents(g, p, s, span, skyHeight, t) {
  const { c, dot, line } = g
  const r = random(s.seed)
  c.save()
  const mist = s.air
    ? s.air.strength * (0.42 + 0.45 * s.air.moisture)
    : s.city === 'rio'
      ? s.water * s.cloud
      : s.cloud * s.dayRain
  const drift = s.air?.wind != null ? 1 + Math.min(6, s.air.wind / 6) : 2 + s.wind * 4
  // High wind streaks wrap beyond the frame, even over dry inland views.
  c.globalAlpha = 0.29 * Math.sqrt(s.cloud) * (s.night ? 0.48 : 1) * (1 - 0.7 * p.deck)
  const cirrus = random(s.seed + 71)
  for (let j = 0; j < 14; j++) {
    const x = ((cirrus() * (span + 240) + t * drift * (1.5 + cirrus())) % (span + 240)) - 120
    const y = -skyHeight * (0.43 + cirrus() * 0.41)
    const width = 18 + cirrus() * 72
    const ink = j % 3 ? p.foam : p.far
    dot(x, y, width, 0.65 + cirrus() * 1.4, ink)
    line(x - 0.3 * width, y + 3, x + 0.88 * width, y + 3, ink, 0.6)
  }
  if (mist > 0.04) {
    c.globalAlpha = 0.23 * mist
    for (let i = 0; i < 18; i++) {
      const x = ((r() * (span + 240) + t * drift) % (span + 240)) - 120
      const y = -25 - r() * 88
      dot(x, y, 25 + r() * 66, r() * 6 + 2, p.air ?? p.foam)
      line(x - 52, y + 8, x + 19, y + 8, p.foam, 1)
    }
  }
  const wave = random(s.seed + 2)
  if (s.dry) {
    c.globalAlpha = 0.34 * (1 - s.water)
    for (let j = 0; j < 38; j++) {
      const x = span - ((wave() * span + t * (9 + wave() * 12)) % span)
      const y = 4 + wave() * 44 + Math.sin(j + t) * 4
      line(x, y, x + wave() * 19, y, p.stone, 1.1)
    }
  }
  c.restore()
}
// The weather index sets intensity. Keep light events quiet even on large screens.
export function precipitationStyle(intensity, span) {
  const strength = Math.sqrt(intensity)
  return {
    count: Math.floor(span * 1.04 * intensity * (0.28 + 0.72 * strength)),
    size: 0.5 + 0.5 * strength,
    opacity: 0.35 + 0.65 * strength,
  }
}
function particles(g, p, s, span, base, bottom, t) {
  const { line, dot } = g,
    r = random(s.seed)
  const gust = 0.21 + s.wind * 0.48
  const { count, size, opacity } = precipitationStyle(s.dayRain, span)
  g.c.save()
  g.c.globalAlpha *= opacity
  for (let i = 0; i < count; i++) {
    const y =
      ((r() + t * (s.flurries ? 0.12 : 0.96) * (0.7 + 0.5 * r())) % 1) * (base * 0.69 + bottom) - base * 0.69
    const x = ((r() * (span + 120) - y * 0.42 + span + 120) % (span + 120)) - 60
    if (s.flurries) dot(x + Math.sin(t * 2 + i) * 8, y, 1.5 * size, 1.5 * size, '#ffffffbc')
    else {
      const len = (7 + r() * 13) * size
      line(x, y, x - len * gust, y + len, '#f0f6ff80', 0.72)
      if (y > 0 && s.city !== 'auto') line(x - 1, y, x + 2, y, p.foam + 'bf', 0.78)
    }
  }
  g.c.restore()
  if (s.city === 'seattle' || (s.city === 'auto' && !s.dry && s.map?.trees > 0.065)) {
    const leaf = random(s.seed + 45)
    for (let i = 0; i < 42 * Math.max(s.bloom, s.autumn); i++) {
      const f = (leaf() + t * (0.09 + leaf() * 0.05)) % 1
      const x = (i % 2 ? span : 0) + (i % 2 ? -1 : 1) * (leaf() * 75 + Math.sin(i + t + f) * 18 + f * 47)
      dot(
        x,
        -165 + f * 255,
        2.6,
        1.4,
        s.bloom > s.autumn ? '#ffc0ba' : i % 3 ? '#c75024' : '#ffa53c',
        i + t * 2,
      )
    }
  }
}

export function landscape(land, air) {
  const skyCache = {}
  const g = studio(land.getContext('2d')),
    a = studio(air.getContext('2d')),
    texture = grain(land.ownerDocument)
  let w, h, phone, bounds, base, u, span, bottom, p, s
  function size({ width, height, ratio = 1, mobile = false, safeArea = null }) {
    bounds = safeArea?.bottom > safeArea?.top ? safeArea : null
    phone = mobile
    w = width
    h = height
    const d = ratio
    for (const { c } of [g, a]) {
      if (c.canvas.width !== Math.round(w * d)) c.canvas.width = Math.round(w * d)
      if (c.canvas.height !== Math.round(h * d)) c.canvas.height = Math.round(h * d)
      c.setTransform(d, 0, 0, d, 0, 0)
    }
  }
  function paint(state, dark = false, seconds = 0, assembly = 1) {
    s = state
    p = colors(s, dark)
    base = phone ? h - (h < 650 ? 100 : 124) : h * 0.84
    u = phone ? Math.min(w / 400, h / 670) : Math.min(w / 677, h / 555)
    if (!bounds) {
      u = Math.min(w / 285, h / 375)
      base = h - 62 * u
    }
    const skyBase = base
    if (phone && s.city === 'auto') {
      const peaks = s.terrain?.some((band) => band.some((a) => a > 0.05))
      if (peaks) base += 15
      else if (bounds && s.map && !s.map.distant) {
        // The host reserves a vertical window for the landscape. Fit the
        // foreground through row 63, leaving room for roofs above the horizon.
        u = Math.min(u, (bounds.bottom - bounds.top) / 126)
        base = bounds.bottom - 63 * u
      }
    }
    if (phone && bounds && s.map) {
      // Fit both the mapped skyline and its portraits below the dial.
      // Keep their depth order, and change the print scale only on resize.
      const { skyline } = identity(s)
      if (skyline > 85) {
        u = Math.min(u, (bounds.bottom - bounds.top - 4) / (skyline + 40))
        base = bounds.bottom - 40 * u
      }
    }
    span = w / u
    bottom = (h - base) / u
    const disc = skyPosition(w, h, phone, bounds, skyBase, s)
    sky(g, p, s, w, h, skyBase, disc, assembly, bounds ? skyCache : null)
    const { c, rect } = g
    c.save()
    c.translate(0, base)
    c.scale(w / 400, u)
    atlas(g, p, s, bottom, phone && bounds ? (base - bounds.top - 4) / u : null, assembly)
    c.restore()
    c.save()
    c.globalAlpha = 0.45
    rect(0, 0, w, base * 0.37, texture)
    c.restore()
    rect(0, base * 0.37, w, h, texture)
    atmosphere(seconds)
  }
  function atmosphere(t) {
    if (!s) return
    const { c } = a
    c.clearRect(0, 0, w, h)
    c.save()
    c.translate(0, base)
    c.scale(u, u)
    currents(a, p, s, span, base / u, t)
    c.save()
    c.scale(span / 400, 1)
    glints(a, p, s, t)
    c.restore()
    particles(a, p, s, span, base / u, bottom, t)
    c.restore()
  }
  return { size, paint, atmosphere }
}
