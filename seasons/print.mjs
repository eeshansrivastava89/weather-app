import { studio, colors, random, mix } from './studio.mjs'

import { atlas, glints } from './atlas.mjs'

function grain() {
  const paper = document.createElement('canvas')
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

function sky(g, p, s, w, h, base, sunX, phone) {
  const { rect, dot, grad, c } = g
  const r = random(s.seed)
  const paper = p.dark ? '#191a21' : '#faf4e8'
  const shade = mix(p.sky, paper, s.night ? 0.1 : 0.49)
  const skyFill = grad(0, base, paper, mix(shade, paper, 0.7), shade, p.horizon)
  rect(0, 0, w, h, skyFill)
  const radius = Math.min(w * 0.104, h * 0.074)
  const y = base - (phone ? 0.177 : 0.285) * h - s.light * h * (phone ? 0.12 : 0.114)
  c.save()
  c.globalAlpha = 0.98 - s.cloud * 0.65
  if (s.night) {
    const stars = random(s.seed + 91)
    for (let i = 0; i < 110; i++) dot(w * stars(), stars() * base, 0.7, 0.7, '#fff8e1')
    dot(sunX, y, radius * 0.64, radius * 0.64, '#fff8df')
  } else dot(sunX, y, radius, radius, p.darkUI ? '#ffc474' : p.sun)
  for (let i = 0; i < 65; i++) {
    const x = r() * w,
      z = base * (0.39 + r() * 0.58)
    rect(x - w * 0.17, z, w * (0.04 + r() * 0.33), r() * 3.5, (i % 2 ? p.horizon : paper) + '57')
  }
  // Flat bottomed banks, with the leading edge lit by the low sun.
  for (let i = 0; i < 12; i++) {
    const x = r() * w,
      cy = (0.48 + r() * 0.46) * base
    const color = mix(p.horizon, p.far, s.cloud * r() * 0.93)
    c.globalAlpha = (0.15 + s.cloud * 0.57) * (s.night ? 0.58 : 1)
    const k = h * (0.012 + 0.026 * s.cloud)
    for (let j = 0; j < 14; j++) {
      const dx = (j - 7) * k * 0.88
      dot(x + dx, cy, k * (1 + 1.8 * r()), k * (0.3 + r() * 0.72) * (1 - Math.abs(j - 7) / 8), color)
    }
    rect(x - k * 9, cy, k * 16, 1, shade)
  }
  c.restore()
}

function currents(g, p, s, span, t) {
  const { c, dot, line } = g
  const r = random(s.seed)
  c.save()
  const mist = s.city === 'rio' ? s.water * s.cloud : s.cloud * s.dayRain
  if (mist > 0.04) {
    c.globalAlpha = 0.31 * mist
    for (let i = 0; i < 18; i++) {
      const x = ((r() * (span + 240) + t * (2 + s.wind * 4)) % (span + 240)) - 120
      const y = -44 - r() * 82
      dot(x, y, 25 + r() * 66, r() * 6 + 2, p.foam)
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
function particles(g, p, s, span, base, bottom, t) {
  const { line, dot } = g,
    r = random(s.seed)
  const gust = 0.21 + s.wind * 0.48
  const drops = Math.floor(s.dayRain * span * 1.04)
  for (let i = 0; i < drops; i++) {
    const y =
      ((r() + t * (s.flurries ? 0.12 : 0.96) * (0.7 + 0.5 * r())) % 1) * (base * 0.69 + bottom) - base * 0.69
    const x = ((r() * (span + 120) - y * 0.42 + span + 120) % (span + 120)) - 60
    if (s.flurries) dot(x + Math.sin(t * 2 + i) * 8, y, 1.5, 1.5, '#ffffffbc')
    else {
      const len = 7 + r() * 13
      line(x, y, x - len * gust, y + len, '#f0f6ff80', 0.72)
      if (y > 0 && s.city !== 'auto') line(x - 1, y, x + 2, y, p.foam + 'bf', 0.78)
    }
  }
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
  const g = studio(land.getContext('2d')),
    a = studio(air.getContext('2d')),
    texture = grain()
  let w,
    h,
    phone,
    base,
    u,
    span,
    bottom,
    p,
    s,
    t = 0,
    last = 0
  function size(mobile) {
    phone = mobile
    w = land.clientWidth
    h = land.clientHeight
    const d = Math.min(devicePixelRatio, phone ? 2 : 1.5)
    for (const { c } of [g, a]) {
      c.canvas.width = Math.round(w * d)
      c.canvas.height = Math.round(h * d)
      c.setTransform(d, 0, 0, d, 0, 0)
    }
  }
  function paint(state, dark) {
    s = state
    p = colors(s, dark)
    base = phone ? h - (h < 650 ? 100 : 124) : h * 0.84
    u = phone ? Math.min(w / 400, h / 670) : Math.min(w / 677, h / 555)
    span = w / u
    bottom = (h - base) / u
    const sunX = w * (phone ? 0.888 : h < 440 ? 0.46 : 0.408)
    sky(g, p, s, w, h, base, sunX, phone)
    const { c, rect } = g
    c.save()
    c.translate(0, base)
    c.scale(w / 400, u)
    atlas(g, p, s, bottom)
    c.restore()
    c.save()
    c.globalAlpha = 0.45
    rect(0, 0, w, base * 0.37, texture)
    c.restore()
    rect(0, base * 0.37, w, h, texture)
  }
  function atmosphere(ms, reduce) {
    if (!s) return
    if (!reduce) t += Math.max(0, Math.min(0.08, (ms - last) * 0.001))
    last = ms
    const { c } = a
    c.clearRect(0, 0, w, h)
    c.save()
    c.translate(0, base)
    c.scale(u, u)
    currents(a, p, s, span, reduce ? 0 : t)
    c.save()
    c.scale(span / 400, 1)
    glints(a, p, s, reduce ? 0 : t)
    c.restore()
    particles(a, p, s, span, base / u, bottom, reduce ? 0 : t)
    c.restore()
  }
  return { size, paint, atmosphere }
}
