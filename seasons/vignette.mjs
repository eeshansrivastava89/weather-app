// A small panoramic print, independent of the host, date format and units.
// The sky is an illustration. The lower strip alone is a plot of daily values.
import { clamp } from '../clock/math.mjs'
import { chartMinSpan } from './event-settings.mjs'

const tau = Math.PI * 2
const { cos, sin } = Math
const noise = (i) => (sin(i * 41.773 + 51.3) * 895.13 + 896) % 1
export const periodInks = ['#92deff', '#ffb37e']
const chartHeight = 52
const inks = {
  ridge: ['#12273b', '#315d7c', '#ffbd87', '#101f32'],
  snow: ['#142842', '#6489ac', '#ebcfe0', '#121e33'],
  precip: ['#102737', '#336384', '#9bcac0', '#0b2029'],
  daylight: ['#191d3d', '#c25453', '#ffcb72', '#201d33'],
  temperature: ['#341c31', '#c44132', '#ffbd62', '#24192a'],
  visibility: ['#292937', '#938594', '#ffda9c', '#1d2130'],
  green: ['#092f33', '#428468', '#ffdb83', '#0b2324'],
}

export function palette(event) {
  if (event.kind === 'temperature' && (event.after < event.before || event.after <= 0))
    return ['#14263d', '#2f79a9', '#b1f0e9', '#111e36']
  return inks[event.kind]
}

// The two windows share one domain in source units. Center small changes
// in the minimum span, respecting physical limits at either end.
function domain(kind, values) {
  if (kind === 'ridge' || kind === 'snow') return [0, 1]
  const hi = Math.max(...values)
  if (kind === 'precip') return [0, Math.max(chartMinSpan.precip, hi)]
  const lo = Math.min(...values)
  const span = Math.max(chartMinSpan[kind], hi - lo)
  const floor = kind === 'temperature' ? -Infinity : kind === 'green' ? -1 : 0
  const ceiling = kind === 'daylight' ? 24 : kind === 'green' ? 1 : Infinity
  return [Math.max(floor, Math.min(ceiling - span, (lo + hi - span) / 2)), span]
}

export function series(event) {
  const { values, kind, evidence } = event
  const start = evidence.offset ?? evidence.from ?? values.length - (evidence.run ?? 0)
  const end = evidence.to ?? start + (evidence.duration ?? evidence.run ?? 0) - 1
  const [min, span] = domain(kind, values)
  const step = 300 / values.length
  return values.map((v, i) => ({
    x: 50 + (i + 0.5) * step,
    height: chartHeight * clamp((v - min) / span),
    width: step * 0.68,
    ink: periodInks[Number(i >= values.length / 2)],
    bars: kind === 'precip' || kind === 'ridge',
    focus: i >= start && i <= end,
  }))
}

// The daily chart occupies the same 300 × 52 strip in every illustration.
// One fixed midpoint identifies the boundary even without color.
function plot(c, points) {
  const base = 150
  c.save()
  c.fillStyle = '#cedde93d'
  c.fillRect(50, base, 300, 1)
  c.setLineDash([3, 4])
  c.strokeStyle = '#deeaf577'
  c.lineWidth = 1.2
  c.beginPath()
  c.moveTo(200, base - chartHeight - 2)
  c.lineTo(200, base + 5)
  c.stroke()
  c.setLineDash([])

  if (points[0].bars) {
    for (const { x, height, ink, width } of points) {
      if (!height) continue
      c.fillStyle = ink
      c.beginPath()
      c.roundRect(x - width / 2, base - height, width, height, Math.min(1.6, height / 2))
      c.fill()
    }
  } else {
    const first = points[0], last = points.at(-1)
    const shade = c.createLinearGradient(0, base - chartHeight, 0, base)
    shade.addColorStop(0, '#91dfff44')
    shade.addColorStop(1, '#91dfff00')
    c.fillStyle = shade
    c.beginPath()
    c.moveTo(first.x, base)
    for (const p of points) c.lineTo(p.x, base - p.height)
    c.lineTo(last.x, base)
    c.fill()

    const ink = c.createLinearGradient(50, 0, 350, 0)
    ink.addColorStop(0.5, first.ink)
    ink.addColorStop(0.5, last.ink)
    c.lineWidth = 4
    c.lineJoin = 'round'
    c.strokeStyle = ink
    c.beginPath()
    for (const p of points) c.lineTo(p.x, base - p.height)
    c.stroke()
    for (const p of [first, last]) {
      c.fillStyle = p.ink
      c.beginPath()
      c.arc(p.x, base - p.height, 4, 0, tau)
      c.fill()
    }
  }
  // Underline only the days explicitly identified by the detector.
  c.fillStyle = '#fff2ceaa'
  const step = 300 / points.length
  for (const p of points) if (p.focus) c.fillRect(p.x - step / 2, base + 6, step, 1.5)
  c.restore()
}

// Fixed coordinates keep the same crop in a dial, a print and a standalone piece.
export function drawStory(c, event, seconds, points) {
  const { kind, values, before, after } = event
  const [top, mid, horizon, base] = palette(event)
  const rising = after > before
  const t = seconds
  const sway = sin(t * 1.4)
  // Blend the illustration across space. Every daily mark is visible from frame one.
  const blend = (x) => clamp((x - 125) / 150)
  const local = (x) => before + (after - before) * blend(x)
  function gradient(y, h, ...colors) {
    const g = c.createLinearGradient(0, y, 0, h)
    colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v))
    return g
  }
  function disc(x, y, r, color) {
    c.fillStyle = color
    c.beginPath()
    c.arc(x, y, r, 0, tau)
    c.fill()
  }
  function line(x, y, u, v, ink, w = 1) {
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(u, v)
    c.lineWidth = w
    c.strokeStyle = ink
    c.stroke()
  }
  function shape(color, ...pairs) {
    c.beginPath()
    for (let i = 0; i < pairs.length; i += 2) c.lineTo(pairs[i], pairs[i + 1])
    c.closePath()
    c.fillStyle = color
    c.fill()
  }
  function sun(x, y, r, color = '#fff1be') {
    for (let i = 4; i > 0; i--) disc(x, y, r + i * 6, color + '1d')
    disc(x, y, r, color)
  }
  function hills(y, ink, seed = 1, height = 12) {
    c.beginPath()
    c.moveTo(0, 135)
    for (let x = 0; x <= 400; x += 4) {
      const v = sin(x / 47 + seed) * 0.7 + sin(x / 21 + seed * 3) * 0.3 + noise(x * seed) * 0.18
      c.lineTo(x, y + v * height)
    }
    c.lineTo(400, 135)
    c.fillStyle = ink
    c.fill()
  }
  c.save()
  c.beginPath()
  c.scale(1, .77)
  c.rect(0, 0, 400, 127)
  c.clip()
  c.fillStyle = gradient(0, 93, top, mid, horizon)
  c.fillRect(0, 0, 400, 166)
  if (kind === 'snow') {
    sun(rising ? 116 : 284, 62, 25, '#ffebd8')
    hills(84, '#8298bd', 7, 16)
    hills(92, '#375072', 3, 14)
    const drift = gradient(68, 120, '#eafcff', '#749ebd')
    for (let j = 0; j < 2; j++) {
      for (let i = 0; i < 17; i++) {
        const x = i * 26 - 4 + j * 11
        const depth = clamp(local(x))
        const h = (j ? 78 : 53) * (0.46 + 0.64 * noise(i + 21 * j))
        const bottom = 98 + j * 15 + sin(x / 50) * 6
        const tint = j ? base : '#264467'
        for (let k = 0; k < 4; k++) {
          const w = (0.13 + 0.035 * k) * h,
            y = bottom - h * (1 - 0.19 * k)
          shape(tint, x - w, y + 0.39 * h, x, y, x + w, y + 0.39 * h)
          const cap = 0.36 * h * depth
          shape('#f0faff', x - w * depth, y + cap, x, y, x + w * depth, y + cap, x, y + cap * 0.7)
        }
        c.globalAlpha = depth
        c.fillStyle = drift
        c.beginPath()
        c.ellipse(x, bottom, 27, 9, 0, 0, tau)
        c.fill()
        c.globalAlpha = 1
      }
    }
    // At town level the same index dusts roofs and trees. Ridge stories
    // use days of cover on the peaks instead.
    for (let i = 0; i < 8; i++) {
      const x = 48 + i * 44 + noise(i + 4) * 10
      const y = 117 - (20 + 16 * noise(i + 2))
      const h = 14
      c.fillStyle = i % 2 ? '#22344e' : '#344969'
      c.fillRect(x - 17, y, 34, 120 - y)
      shape(base, x - 21, y, x - 9, y - h, x + 8, y - h, x + 21, y)
      const cap = h * clamp(local(x))
      shape('#eff7ff', x - 9, y - h, x + 8, y - h, x + 8 + cap, y - h + cap, x - 9 - cap, y - h + cap)
      for (let j = 0; j < 3; j++) {
        c.fillStyle = noise(3 * i + j) > 0.35 ? '#ffd398' : base
        c.fillRect(x - 12 + j * 10, y + 5, 5, 7)
      }
    }
  } else if (kind === 'ridge') {
    const cover = (x) => clamp(local(x) / (values.length / 2))
    sun(rising ? 109 : 291, 66, 27)
    hills(88, '#8c84a0', 4, 23)
    function peak(x, y, w, ink) {
      const snow = cover(x)
      const h = 126 - y
      shape(
        ink,
        x - w,
        126,
        x - w * 0.46,
        y + h * 0.38,
        x - w * 0.33,
        y + h * 0.35,
        x,
        y,
        x + w * 0.22,
        y + h * 0.24,
        x + w * 0.31,
        y + h * 0.22,
        x + w,
        126,
      )
      shape(
        '#101f38aa',
        x,
        y,
        x + w * 0.22,
        y + h * 0.24,
        x + w * 0.31,
        y + h * 0.22,
        x + w,
        126,
        x + w * 0.23,
        126,
        x - w * 0.04,
        y + h * 0.56,
        x + w * 0.09,
        y + h * 0.38,
      )
      for (let j = 1; j < 7; j++)
        line(x - w * 0.06 * j, y + h * 0.068 * j, x - w * 0.17 * j, 126, '#ccf5ff35', 1.4)
      if (snow <= 0) return
      const s = h * snow * 0.77
      shape(
        '#f7f4ea',
        x - s * 0.93,
        y + s,
        x,
        y,
        x + s * 0.9,
        y + s * 0.98,
        x + s * 0.41,
        y + s * 0.62,
        x + s * 0.38,
        y + s * 0.81,
        x + s * 0.04,
        y + s * 0.47,
        x - s * 0.32,
        y + s * 0.91,
        x - s * 0.32,
        y + s * 0.62,
      )
      shape(
        '#85bbd8',
        x,
        y,
        x + s * 0.9,
        y + s * 0.98,
        x + s * 0.41,
        y + s * 0.62,
        x + s * 0.38,
        y + s * 0.81,
        x + s * 0.04,
        y + s * 0.47,
        x + s * 0.12,
        y + s * 0.38,
      )
    }
    peak(69, 56, 110, '#53688b')
    peak(344, 61, 107, '#53688b')
    peak(229, 42, 132, '#506a89')
    peak(142, 19, 130, '#304c6a')
    hills(111, base, 2, 12)
    for (let i = 0; i < 36; i++) {
      const x = i * 11.6
      const y = 111 + sin(x / 28) * 6
      const h = 5 + noise(i) * 19
      shape(base, x - 5, y + 5, x, y - h, x + 5, y + 5)
    }
  } else if (kind === 'precip') {
    sun(rising ? 83 : 317, 75, 20)
    hills(92, '#326177', 3)
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < 14; i++) {
        const x = i * 33 - 15 + 4 * sin(t * 0.45 + k + i)
        const strength = local(x) / Math.max(before, after, 1)
        const y = 27 - k * 13 + strength * 16 + 10 * noise(i + k)
        disc(x, y - 15, 22 + noise(i + 5) * 18, ['#7a9bab', '#426e89', '#163144'][k])
      }
    }
    c.fillStyle = gradient(92, 132, '#478598', base)
    c.fillRect(0, 92, 400, 40)
    const max = Math.max(...values) || 1
    for (const [i, value] of values.entries()) {
      const p = Math.sqrt(value / max)
      const x = points[i].x
      for (let j = 0; j < Math.ceil(p * 11); j++) {
        const seed = i * 29 + j
        const y = 22 + ((noise(seed) * 74 + t * (85 + 65 * noise(seed + 1))) % 74)
        const u = x + noise(seed + 7) * 12
        line(u, y, u - 2 - p * 2, y + 5 + p * 9, '#d1f4ffbb', 1 + noise(seed + 2))
      }
      if (!value) continue
      const f = (noise(i) + t * 1.5) % 1
      c.beginPath()
      c.ellipse(x, 95 + noise(30 + i) * 19, f * 17 * p, f * 4 * p, 0, 0, tau)
      c.strokeStyle = '#defaff'
      c.globalAlpha = 1 - f
      c.lineWidth = 1.3
      c.stroke()
      c.globalAlpha = 1
    }
  } else if (kind === 'daylight') {
    const length = clamp(after / 24)
    for (let i = 1; i < 60; i++) disc(noise(i) * 400, noise(100 + i) * 62, noise(23 + i) * 1.4, '#fff6d2c0')
    for (const [i, hours] of [before, after].entries()) {
      const a = (Math.PI * hours) / 48
      c.beginPath()
      c.ellipse(200, 98, 168, 81 - i * 11, 0, 1.5 * Math.PI - a, 1.5 * Math.PI + a)
      c.setLineDash(i ? [] : [3, 5])
      c.lineWidth = i ? 3 : 2
      c.strokeStyle = i ? '#ffe6a3' : periodInks[0]
      c.stroke()
    }
    c.setLineDash([])
    const angle = (0.62 * cos(t * 0.75 + 1)) * Math.PI * 0.5 * length
    if (length > 0) sun(200 + 168 * sin(angle), 98 - 70 * cos(angle), 17)
    hills(96, '#883843', 2)
    hills(110, base, 7)
  } else if (kind === 'visibility') {
    sun(rising ? 300 : 100, 51, 26)
    for (let layer = 0; layer < 4; layer++) {
      for (let i = 0; i < 34; i++) {
        const x = i * 13 - 16 + layer * 4
        const h = 15 + noise(i + layer * 42) * (68 - layer * 14)
        const y = 101 - h + layer * 6
        c.fillStyle = ['#ae8381', '#766477', '#46455b', base][layer]
        c.fillRect(x, y, 15, 125 - y)
        if (i % 4 === 1) c.fillRect(x + 4, y - 7, 6, 9)
        if (i % 5 === 1) line(x + 7, y - 16, x + 7, y, base)
      }
      for (let i = 0; i < 24; i++) {
        const x = i * 20 - 30 + sin(t * 0.4 + layer) * 20
        c.globalAlpha = 0.53 * (1 - clamp(local(x) / 24000)) + 0.075
        c.fillStyle = '#fff0d5'
        c.beginPath()
        c.ellipse(
          x,
          53 + layer * 15 + sin(i + layer) * 10,
          40 + noise(i) * 55,
          11 + noise(i + 9) * 7,
          0,
          0,
          tau,
        )
        c.fill()
      }
      c.globalAlpha = 1
    }
  } else if (kind === 'green') {
    sun(rising ? 100 : 300, 67, 24)
    hills(84, '#4c8261', 3, 15)
    hills(99, '#214c49', 7, 14)
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 16; i++) {
        const x = i * 28 + j * 13
        const sample = Math.round(clamp((x - 50) / 300) * (values.length - 1))
        const vigor = clamp(values[sample])
        const size = (0.42 + vigor * 0.55) * (0.64 + 0.5 * noise(i + j * 23))
        c.save()
        c.translate(x, 121 + j * 17)
        c.scale(size, size)
        c.rotate(0.7 * sin(i * 4 + j) + 0.06 * sin(t * 1.7 + i))
        const ink = j ? '#062d30' : noise(i) < vigor ? '#95b859' : '#e8a34f'
        line(0, 0, 0, -90, ink, 2)
        for (let l = 1; l < 8; l++) {
          const y = -11 * l,
            w = (11 + 14 * sin((Math.PI * l) / 8)) * (0.6 + vigor * 0.6)
          for (const side of [-1, 1]) {
            c.beginPath()
            c.moveTo(0, y)
            c.quadraticCurveTo(side * w * 0.3, y - 16, side * w, y - 18)
            c.quadraticCurveTo(side * w * 0.72, y - 4, 0, y)
            c.fillStyle = ink
            c.fill()
          }
        }
        c.restore()
      }
  } else {
    // Contours follow the actual daily means. The disc sits over the
    // warmest sample, even in a cooling story.
    const warm = rising && after > 0
    const x = points[values.indexOf(Math.max(...values))].x
    for (let i = 0; i < 48; i++) {
      const a = (i * tau) / 48
      line(x + 34 * cos(a), 55 + 34 * sin(a), x + 140 * cos(a), 55 + 140 * sin(a), '#fff0ba33', 2)
    }
    sun(x, 55 + 2 * sway, 32, warm ? '#fff4a7' : '#ebffff')
    for (let j = 0; j < 8; j++) {
      c.beginPath()
      c.moveTo(-18, 140)
      for (let i = -1; i < points.length; i++) {
        const p = points[Math.max(i, 0)]
        const u = i < 0 ? -18 : p.x
        const y = 83 + j * 6 - 32 * (p.height / chartHeight) * (1 - j * 0.08) + 3 * sin(u / 32 + t + j * 0.45)
        c.quadraticCurveTo(u, y, u + 150 / points.length, y)
      }
      c.lineTo(420, 82 + j * 6)
      c.lineTo(420, 140)
      c.fillStyle = warm ? '#51173566' : '#14274366'
      c.fill()
      c.strokeStyle = warm ? '#ffc58aaa' : '#c8f7ffbb'
      c.lineWidth = 1.8
      c.stroke()
    }
  }
  c.fillStyle = gradient(82, 126, base + '00', base)
  c.fillRect(0, 82, 400, 84)
  c.fillStyle = gradient(0, 22, top, top + '00')
  c.fillRect(0, 0, 400, 22)
  c.restore()
  plot(c, points)
}
