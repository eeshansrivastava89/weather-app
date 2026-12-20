// Layered, seeded ink landscapes. Geography is illustrative. Weather controls the light.
import { daylight } from './weather.mjs'
import { mean } from '../analysis.mjs'
const pi = Math.PI
const limit = (x) => Math.max(0, Math.min(1, x))
const lerp = (a, b, t) => a + (b - a) * t
function random(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296
}
const colors = (hex) => hex.split(' ').map((c) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16)))
const mix = (a, b, t) => a.map((c, i) => Math.round(lerp(c, b[i], limit(t))))
const rgb = (c, a = 1) => 'rgba(' + c.join(',') + ',' + a + ')'
// sky, mist, sun, ridge, shaded mountain, forest, near, water, needles
const palettes = [
  colors('99b9ce f5ede0 da714a a1afbc 526d82 3b6370 233e47 a6c3ca 203c42'),
  colors('9ac7c7 f7efcb e59740 98b2a4 526f6e 496d59 234940 96bab0 173b34'),
  colors('83bbc7 fbeac3 ee8e36 9cb0a0 63797b 456c65 1c4b46 8db6b4 1b3c37'),
  colors('d5af8a f8e3ba cd5731 bf8e64 925442 914631 553e33 d1a171 3e3430'),
]
const night = colors('16202e 805349 fbd596 594b51 403b47 252e3a 141e2e 344351 101721')
export function seasons(days, latitude) {
  const temps = days.map((d) => d.t)
  const wetness = days.map((d) => limit(Math.sqrt(d.rain / 12)))
  const low = Math.min(...temps),
    range = Math.max(12, Math.max(...temps) - low)
  return days.map((d, i) => {
    const length = daylight(latitude, d.date)
    const recent = mean(temps.slice(Math.max(0, i - 13), i + 1))
    const heat = limit((recent - low) / range)
    const solar = limit((length - 8) / 8)
    const warming =
      daylight(latitude, new Date(Date.parse(d.date) + 604800000).toISOString().slice(0, 10)) > length
    const cycle = limit((solar * 0.43 + heat * 0.57 - 0.16) / 0.68)
    const angle = warming ? 2 * cycle : 4 - 2 * cycle
    return {
      length,
      heat,
      angle,
      wet: mean(wetness.slice(Math.max(0, i - 6), i + 1)),
      rain: wetness[i],
      breeze: 0.3,
      snow: limit((12 - recent) / 14),
    }
  })
}
function ridge(w, h, points, rough, rand) {
  const y = new Float32Array(w)
  function edge(a, b, c, d) {
    if (c - a <= 1) {
      y[a] = b
      return
    }
    const x = (a + c) >> 1,
      m = (b + d) / 2 + (rand() - 0.5) * rough * h * ((c - a) / w) ** 0.79
    edge(a, b, x, m)
    edge(x, m, c, d)
  }
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1],
      [x1, y1] = points[i]
    edge(Math.floor(w * x0), h * y0, Math.floor(w * x1), h * y1)
  }
  return y
}
function silhouette(c, y, base, color) {
  c.fillStyle = color
  c.beginPath()
  c.moveTo(0, base)
  for (let i = 0; i < y.length; i++) c.lineTo(i, y[i])
  c.lineTo(y.length, base)
  c.fill()
}
function fir(c, x, y, h, col, r) {
  c.fillStyle = col
  c.beginPath()
  c.moveTo(x, y - h)
  const b = 9 + Math.floor(h / 17)
  const width = h * (0.09 + 0.13 * r())
  for (const sign of [1, -1]) {
    for (let j = 1; j <= b; j++) {
      const i = sign === 1 ? j : b - j + 1,
        l = i / b,
        d = sign * width * (0.5 + 0.6 * r()) * l
      const top = y - h + h * 0.94 * l
      c.lineTo(x + d * 0.24, top - (h / b) * 0.9)
      c.lineTo(x + d, top)
      c.lineTo(x + d * 0.23, top - (h / b) * 0.22)
    }
    if (sign === 1) c.lineTo(x, y)
  }
  c.fill()
}
function noise() {
  const cv = document.createElement('canvas')
  cv.width = cv.height = 240
  const c = cv.getContext('2d'),
    img = c.createImageData(240, 240),
    r = random(14)
  for (let i = 0; i < img.data.length; i += 4) {
    const n = r() > 0.5 ? 255 : 0
    img.data.set([n, n, n, r() * 10], i)
  }
  c.putImageData(img, 0, 0)
  return cv
}
export function landscape(land, air) {
  const c = land.getContext('2d'),
    a = air.getContext('2d')
  const grain = noise()
  const drops = Array.from({ length: 220 }, (_, i) => {
    const r = random(i * 824 + 7)
    return [r(), r(), r()]
  })
  let w,
    h,
    mobile,
    base = 0,
    light = 0,
    look,
    nightMode
  let shape, ratio
  function size(isPhone) {
    w = land.clientWidth
    h = land.clientHeight
    mobile = isPhone
    ratio = Math.min(devicePixelRatio, 1.6)
    for (const el of [land, air]) {
      el.width = Math.ceil(w * ratio)
      el.height = Math.ceil(h * ratio)
      el.getContext('2d').scale(ratio, ratio)
    }
    const r = random(54)
    const summit = mobile ? 0.57 : 0.56
    base = h * (mobile ? 0.86 : 0.838)
    shape = [
      ridge(
        w,
        h,
        [
          [0, 0.58],
          [0.2, 0.66],
          [0.35, 0.59],
          [0.58, 0.64],
          [0.81, 0.52],
          [1, 0.41],
        ],
        0.33,
        r,
      ),
      ridge(
        w,
        h,
        [
          [0, 0.67],
          [0.11, 0.705],
          [0.23, 0.68],
          [0.3, summit + 0.105],
          [0.34, summit + 0.091],
          [0.41, summit],
          [0.427, summit + 0.01],
          [0.44, summit + 0.008],
          [0.477, summit + 0.054],
          [0.53, 0.65],
          [0.67, 0.72],
          [0.9, 0.53],
          [1, 0.52],
        ],
        0.21,
        r,
      ),
      ridge(
        w,
        h,
        [
          [0, 0.63],
          [0.21, 0.74],
          [0.4, 0.77],
          [0.6, 0.7],
          [0.76, 0.72],
          [1, 0.595],
        ],
        0.23,
        r,
      ),
      ridge(
        w,
        h,
        [
          [0, 0.71],
          [0.08, 0.74],
          [0.2, 0.8],
          [0.34, 0.8],
          [0.56, 0.85],
          [0.71, 0.78],
          [0.83, 0.76],
          [1, 0.68],
        ],
        0.17,
        r,
      ),
    ]
    if (mobile) {
      const peaks = ridge(
        w,
        h,
        [
          [0, 0.6],
          [0.08, 0.655],
          [0.19, 0.58],
          [0.28, 0.705],
          [0.44, 0.74],
          [0.6, 0.7],
          [0.87, 0.55],
          [1, 0.63],
        ],
        0.25,
        r,
      )
      shape[1] = peaks
    }
  }
  function paint(state, dark) {
    const r = random(511)
    const { angle, wet, length, heat, snow } = state
    look = state
    nightMode = dark
    const k = Math.floor(angle) % 4
    const [sky, mist, sun, far, slate, forest, near, water, pine] = palettes[k].map((v, j) => {
      const tone = mix(v, palettes[(k + 1) % 4][j], angle % 1)
      return dark
        ? mix(tone, night[j], j === 2 ? 0.92 : 0.94)
        : mix(tone, [129, 146, 154], wet * (j < 2 ? 0.34 : 0.13))
    })
    const top = c.createLinearGradient(0, 0, 0, base)
    top.addColorStop(0, rgb(sky))
    top.addColorStop(0.75, rgb(mist))
    top.addColorStop(1, rgb(mist))
    c.fillStyle = top
    c.fillRect(0, 0, w, h)
    // Translucent veil behind the reading, continuous with the rest of the sky.
    const veil = c.createRadialGradient(w * 0.1, h * 0.33, 0, w * 0.1, h * 0.33, w * (mobile ? 1.03 : 0.49))
    const paper = dark ? [24, 20, 15] : [250, 244, 229]
    veil.addColorStop(0, rgb(paper, 0.98))
    veil.addColorStop(0.5, rgb(paper, 0.76))
    veil.addColorStop(1, rgb(paper, 0))
    c.fillStyle = veil
    c.fillRect(0, 0, w, base)
    light = w * (mobile ? 0.886 : 0.411)
    const solar = limit((length - 7) / 11)
    const y = mobile ? Math.min(h * 0.362, 237) - solar * 34 : h * (0.402 - solar * 0.22)
    const radius = Math.min(w * (mobile ? 0.074 : 0.042), h * 0.075)
    const halo = c.createRadialGradient(light, y, radius * 0.5, light, y, radius * 3.4)
    halo.addColorStop(0, rgb(sun, 0.36))
    halo.addColorStop(1, rgb(sun, 0))
    c.fillStyle = halo
    c.fillRect(0, 0, w, base)
    c.fillStyle = rgb(sun, 0.94 - wet * 0.19)
    c.beginPath()
    c.arc(light, y, radius, 0, pi * 2)
    c.fill()
    if (dark) {
      c.fillStyle = rgb(paper, 0.18)
      for (let i = 0; i < 160; i++) c.fillRect(w * r(), h * 0.55 * r(), 1.5, 1.5)
    }
    // Long brush-like cloud banks.
    for (let i = 0; i < 32; i++) {
      const x = r() * w,
        yy = h * (0.04 + 0.6 * r()),
        wide = w * (0.026 + r() * 0.14)
      c.fillStyle = rgb(mist, r() * 0.2 + 0.06)
      c.beginPath()
      c.moveTo(x - wide, yy)
      for (let j = 0; j <= 70; j++) {
        const u = j / 70
        c.lineTo(
          x + (u * 2 - 1) * wide,
          yy - Math.sin(u * pi) ** 2 * (2 + Math.sin(u * 9) ** 2 * 3 + r() * 2),
        )
      }
      c.fill()
    }
    silhouette(c, shape[0], base, rgb(mix(mist, far, 0.6)))
    // Faceted, wind-scoured ridges. Each stroke follows a descending contour.
    const mt = shape[1]
    silhouette(c, mt, base, rgb(mix(far, slate, 0.5)))
    for (let x = 0; x < w; x++) {
      const ym = mt[x],
        side = mt[Math.max(0, x - 7)] > ym
      const extent = Math.max(0, Math.min(base - ym, (0.018 + r() * 0.092) * h * (0.65 + snow)))
      const snowy = (mobile || (x > w * 0.29 && x < w * 0.54)) && ym < h * (mobile ? 0.68 : 0.61) + snow * 34
      const drift = (x - w * 0.42) * 0.23 + (r() - 0.5) * w * 0.033
      c.fillStyle = snowy
        ? rgb(mix(slate, dark ? [159, 149, 145] : [255, 250, 235], side ? 0.84 : 0.42), 0.74)
        : rgb(side ? mist : slate, 0.21)
      c.beginPath()
      c.moveTo(x, ym)
      c.lineTo(x + 1.7, ym + 0.5)
      c.lineTo(x + drift * 0.38, ym + extent * 0.49)
      c.lineTo(x + drift, ym + extent)
      c.lineTo(x - 0.9 + drift * 0.36, ym + extent * 0.44)
      c.fill()
    }
    const haze = c.createLinearGradient(0, h * 0.55, 0, base)
    haze.addColorStop(0, rgb(mist, 0))
    haze.addColorStop(1, rgb(mist, 0.8))
    c.fillStyle = haze
    c.fillRect(0, h * 0.5, w, base - h * 0.5)
    for (let i = 2; i < 4; i++) {
      const color = i === 2 ? mix(far, forest, 0.63) : forest
      silhouette(c, shape[i], base, rgb(color))
      for (let x = 0; x < w; x += 1 + r() * 2) {
        const height = (i - 1) * (2 + r() * 6)
        fir(c, x, shape[i][Math.floor(x)] + 1, height, rgb(color), r)
      }
    }
    const lake = c.createLinearGradient(0, base, 0, h)
    lake.addColorStop(0, rgb(mix(mist, water, 0.27)))
    lake.addColorStop(1, rgb(water))
    c.fillStyle = lake
    c.fillRect(0, base, w, h - base)
    for (let i = 0; i < w * 1.75; i++) {
      const x = w * r(),
        y = lerp(base, h, r()),
        lit = Math.abs(x - light) < radius * r() * 1.5
      c.fillStyle = rgb(lit ? mix(mist, sun, 0.4) : r() > 0.5 ? mist : slate, lit ? 0.73 : r() * 0.43)
      c.fillRect(x, y, 2 + r() * w * 0.025, 0.4 + r() * 0.8)
    }
    for (const sign of [1, -1]) {
      c.save()
      if (sign < 0) {
        c.translate(w, 0)
        c.scale(-1, 1)
      }
      for (let j = 0; j < 2; j++) {
        const edge = w * (sign > 0 ? 0.32 : 0.435) * (1 - j * 0.41),
          shore = base + (j * 0.06 + 0.013) * h
        const count = Math.ceil(edge)
        const profile = Array.from(
          { length: count },
          (_, i) => shore - (1 - i / count) ** 1.35 * h * (j === 0 ? 0.073 : 0.061),
        )
        const col = rgb(j ? pine : near)
        silhouette(c, profile, shore, col)
        for (let x = 0; x < edge; x += 1 + r() * 4) {
          const y = profile[Math.floor(x)],
            t = 1 - x / edge
          fir(c, x, y + 2, 2 + t * (6 + r() * h * (j ? 0.13 : 0.05)), col, r)
          c.fillStyle = rgb(j ? pine : near, 0.25)
          c.fillRect(x, shore, 4, t * r() * h * 0.04)
        }
      }
      c.restore()
    }
    if (!mobile) {
      const shade = c.createRadialGradient(
        w * 0.108,
        h * 0.49,
        0,
        w * 0.108,
        h * 0.49,
        Math.max(w * 0.295, 300),
      )
      shade.addColorStop(0, rgb(paper, 0.81))
      shade.addColorStop(0.52, rgb(paper, 0.58))
      shade.addColorStop(1, rgb(paper, 0))
      c.fillStyle = shade
      c.fillRect(0, 0, w, h)
    }
    c.fillStyle = c.createPattern(grain, 'repeat')
    c.fillRect(0, 0, w, h)
  }
  function atmosphere(ms, reduce) {
    if (!look) return
    a.clearRect(0, 0, w, h)
    const t = reduce ? 0 : ms / 1000
    const { wet, rain, breeze } = look
    // Drifting thin clouds across the sun, and glints moving on the lake.
    a.fillStyle = nightMode ? '#edcaa41a' : '#fff9e14b'
    for (let j = 0; j < 7; j++) {
      const x = (((j * 0.373 + t * (0.006 + breeze * 0.01)) % 1.4) - 0.2) * w
      a.beginPath()
      a.ellipse(x, h * (0.11 + j * 0.044), w * (0.085 + 0.018 * (j % 3)), 1 + (j % 4), -0.025, 0, 2 * pi)
      a.fill()
    }
    for (let i = 0; i < 35; i++) {
      a.globalAlpha = 0.27 + 0.26 * Math.sin(i * 4 + t * 1.8)
      a.fillStyle = '#fff9dd'
      a.fillRect(
        light + (Math.sin(i * 54) + Math.sin(i * 7 + t) * 0.08) * w * 0.043,
        base + Math.sin(i * 63) ** 2 * (h - base),
        5 + (i % 17),
        1.5,
      )
    }
    a.globalAlpha = 1
    if (wet < 0.75) {
      a.strokeStyle = nightMode ? '#efe8dcaa' : '#44392d99'
      a.lineWidth = 1.3
      for (let j = 0; j < 5; j++) {
        const x = light + Math.sin(t * 0.09) * w * 0.035 + (j - 2.5) * (mobile ? 10 : 19),
          y = h * (mobile ? 0.355 : 0.467) + Math.sin(j * 21) * 9 + Math.sin(t * 0.36) * 6
        const wing = 3 + Math.sin(j * 7 + t * 2) * 1.7
        a.beginPath()
        a.moveTo(x - 6, y - wing)
        a.quadraticCurveTo(x - 1, y - wing, x, y)
        a.quadraticCurveTo(x + 1, y - wing, x + 6, y - wing)
        a.stroke()
      }
    }
    a.strokeStyle = nightMode ? '#faf3e746' : '#30505b40'
    a.lineWidth = 1
    a.beginPath()
    for (const [u, v, z] of drops) {
      if (z > rain) continue
      const x = ((u + 1 - ((t * 0.06 * breeze) % 1)) % 1) * w,
        y = ((v + t * (0.36 + z * 0.3)) % 1) * h
      a.moveTo(x, y)
      a.lineTo(x - breeze * 4, y + 4 + z * 8)
    }
    a.stroke()
  }
  return { size, paint, atmosphere }
}
