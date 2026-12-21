import { mean, clamp } from './math.mjs'
const tau = 2 * Math.PI
const month = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')
const mono = 'ui-monospace,Menlo,monospace'
const center = 310
const polar = (a, r) => [center + Math.sin(a) * r, center - Math.cos(a) * r]
const tint = (t) =>
  ['#3a627d', '#527d95', '#6297a6', '#809d91', '#ba995a', '#d58a44', '#cd612f', '#ac3921'][
    Math.min(7, Math.max(0, Math.floor(t / 5) + 2))
  ]
export const fmtDate = (date, opts) =>
  new Date(date + 'T12:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...opts })
export function geometry(days) {
  const jan = days.findIndex((row) => row.date.endsWith('01-01'))
  // Keep north fixed even when the available arc does not include January.
  const first = days[0].date
  const origin = jan >= 0 ? jan : (Date.parse(first.slice(0, 4) + '-01-01') - Date.parse(first)) / 86400000
  const min = Math.floor(Math.min(...days.map((d) => d.low)) / 5) * 5
  const max = Math.ceil(Math.max(...days.map((d) => d.high)) / 5) * 5
  const radius = (n) => 104 + (145 * (n - min)) / Math.max(max - min, 5)
  const peak = Math.max(1, ...days.map((d) => d.rain))
  const angles = days.map((day, i) => ((i - origin + 0.5) / 365) * tau)
  const rows = days.map((d, i) => {
    const a = angles[i]
    const at = (r) => polar(a, r)
    return {
      ...d,
      a,
      from: at(radius(d.low)),
      to: at(radius(d.high)),
      line: at(radius(mean(days.slice(Math.max(0, i - 6), i + 1).map((d) => d.t)))),
      rainFrom: at(92),
      rainTo: at(92 - 32 * Math.sqrt(d.rain / peak)),
    }
  })
  return { rows, origin, min, max, radius }
}
// Unit vector from the center to the dated tick. CSS sets the outer radius.
export function markerPosition(row) {
  return [Math.sin(row.a), -Math.cos(row.a)]
}
export function hit(x, y, geo) {
  const angle = Math.atan2(x, -y) / tau
  const index = (Math.floor(((angle + 1) % 1) * 365) + geo.origin + 365) % 365
  const last = geo.rows.length - 1
  if (index <= last) return index
  return index - last < 365 - index ? last : 0
}
export function dial(canvas, { miniature = false } = {}) {
  const c = canvas.getContext('2d')
  const base = document.createElement('canvas')
  let ctx = c,
    theme,
    small
  function line(p, q, color, width = 1, dash = []) {
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.setLineDash(dash)
    ctx.beginPath()
    ctx.moveTo(...p)
    ctx.lineTo(...q)
    ctx.stroke()
    ctx.setLineDash([])
  }
  function circle(p, r, fill, stroke, width = 1) {
    ctx.beginPath()
    ctx.arc(...p, r, 0, tau)
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill()
    }
    if (stroke) {
      ctx.lineWidth = width
      ctx.strokeStyle = stroke
      ctx.stroke()
    }
  }
  function text(s, p, size, color, align = 'center', font = mono) {
    ctx.fillStyle = color
    ctx.font = '500 ' + size + 'px ' + font
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.fillText(s, ...p)
  }
  function path(points, col, width) {
    ctx.beginPath()
    ctx.strokeStyle = col
    ctx.lineWidth = width
    ctx.lineJoin = 'round'
    points.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)))
    ctx.stroke()
  }
  function setup(geo, metric, dark, archived = false) {
    theme = dark
      ? ['#f1e5ce', '#201d18', '#c7bdaf', '#ed9676', '#80bfd2', '#f7ebd92f']
      : ['#2b241e', '#f9f3e6', '#615448', '#a63c22', '#316578', '#3e403631']
    const [ink, paper, soft, rust, blue, rule] = theme
    const w = miniature ? 310 : canvas.clientWidth
    small = w < 450
    const res = miniature ? 620 : Math.ceil(w * Math.min(3, Math.max(2, devicePixelRatio)))
    canvas.width = canvas.height = base.width = base.height = res
    ctx = base.getContext('2d')
    ctx.scale(res / 620, res / 620)
    ctx.lineCap = 'round'
    const { rows, radius, min, max } = geo
    const hub = [310, 310]
    circle(hub, 302, paper + 'e9', paper + '88', 5)
    circle(hub, 298, null, rule)
    circle(hub, 259, null, soft, 1)
    circle(hub, 93, paper + '55', rule)
    circle(hub, 53, null, rule)
    const step = metric ? 10 : 20
    const scales = []
    for (let t = -160; t < 180; t += step) {
      const z = metric ? t : (t - 32) / 1.8
      if (z < min || z > max) continue
      scales.push([t, radius(z)])
      ctx.setLineDash([1, 4])
      circle(hub, radius(z), null, rule, 1.25)
      ctx.setLineDash([])
    }
    for (const [i, d] of rows.entries()) {
      const a = d.a
      const first = d.date.endsWith('-01')
      line(
        polar(a, 260),
        polar(a, first ? 276 : i % 5 === 0 ? 270 : 265),
        first ? ink : soft,
        first ? 1.6 : 0.85,
      )
      if (first) {
        line(polar(a, 94), polar(a, 254), rule)
        const mid = (a + (tau * 14.6) / 365 + tau) % tau
        ctx.save()
        ctx.translate(...polar(mid, 282))
        ctx.rotate(mid + (Math.cos(mid) < 0 ? Math.PI : 0))
        ctx.letterSpacing = '2px'
        text(month[+d.date.slice(5, 7) - 1], [0, 0], small ? 18 : 14, ink)
        ctx.restore()
      }
      if (d.rain) line(d.rainFrom, d.rainTo, blue, miniature ? 3 : 1.3)
      line(d.from, d.to, tint(d.t), miniature ? 3.8 : 2.12)
    }
    path(
      rows.map((d) => d.line),
      paper,
      4.5,
    )
    path(
      rows.map((d) => d.line),
      ink,
      2.15,
    )
    if (!small)
      for (const [t, r] of scales) {
        const p = polar(0.075, r)
        ctx.fillStyle = paper + 'dd'
        ctx.fillRect(p[0] - 13, p[1] - 8, 26, 16)
        text(t + '°', p, 11, soft)
      }
    // Anchor today outside the month labels, clear of the movable hand.
    ctx.save()
    ctx.translate(...hub)
    ctx.rotate(rows.at(-1).a)
    const half = small ? 14 : 10
    ctx.beginPath()
    ctx.moveTo(0, -292)
    ctx.lineTo(-half, -308)
    ctx.lineTo(half, -308)
    ctx.closePath()
    ctx.fillStyle = dark ? '#ff5144' : '#c81a20'
    if (!archived) ctx.fill()
    ctx.strokeStyle = paper
    ctx.lineWidth = 2
    if (!archived) ctx.stroke()
    ctx.restore()
    ctx = c
    c.setTransform(res / 620, 0, 0, res / 620, 0, 0)
  }
  function draw({ geo, index, reveal = 1, position = index, replayFrom, comparing }) {
    if (!theme) return
    const [, paper, , rust] = theme
    c.clearRect(0, 0, 620, 620)
    const d = geo.rows[index]
    if (reveal < 1) {
      // The case blooms from the hub. Three engraving passes chase
      // each other around it, with a glint at the tip of each stroke.
      const hub = [center, center]
      const bloom = 1 - (1 - clamp(reveal / 0.52)) ** 3
      c.save()
      c.globalAlpha = bloom
      circle(hub, 302 * bloom, paper + 'e9', theme[5], 2)
      c.restore()
      for (const [inner, outer, delay, duration, direction] of [
        [256, 310, 0.04, 0.65, 1],
        [94, 256, 0.18, 0.74, 1],
        [0, 94, 0.23, 0.55, -1],
      ]) {
        const f = clamp((reveal - delay) / duration)
        if (!f) continue
        const start = -Math.PI / 2
        const angle = direction * tau * f * f * (3 - 2 * f)
        const end = start + angle
        c.save()
        c.beginPath()
        c.arc(center, center, outer, start, end, direction < 0)
        c.arc(center, center, inner, end, start, direction > 0)
        c.closePath()
        c.clip()
        c.drawImage(base, 0, 0, 620, 620)
        c.restore()
        if (f < 1) {
          c.save()
          c.globalAlpha = Math.sin(Math.PI * f)
          circle(polar(angle, outer - 9), 8, rust + '40')
          circle(polar(angle, outer - 9), 3.5, rust)
          c.restore()
        }
      }
    } else c.drawImage(base, 0, 0, 620, 620)
    const reach = 1 - (1 - clamp((reveal - 0.68) / 0.32)) ** 3
    if (!reach) return
    const a = d.a + ((position - index) / 365) * tau
    if (replayFrom != null || comparing) {
      // A fine trace runs just inside the ticks. During a comparison,
      // bracket the two fortnights on the same angular scale as the data.
      c.save()
      c.lineCap = 'round'
      const arc = (from, to, radius, color, weight) => {
        c.beginPath()
        c.arc(center, center, radius, from - Math.PI / 2, to - Math.PI / 2)
        c.lineWidth = weight
        c.strokeStyle = color
        c.stroke()
      }
      if (replayFrom != null) arc(geo.rows[replayFrom].a, a, 254, rust + 'aa', 2.5)
      if (comparing) {
        const step = tau / 365
        arc(a - (2 * comparing - 0.5) * step, a - comparing * step, 254, theme[4], 6)
        arc(a - (comparing - 1) * step, a, 254, rust, 6)
      }
      c.restore()
    }
    const tip = 54 + 210 * reach
    if (miniature) {
      line(polar(a, 0), polar(a, tip), paper, 18)
      line(polar(a, 0), polar(a, tip), rust, 11)
      circle([center, center], 19, rust, paper, 5)
    } else line(polar(a, 54), polar(a, tip + 6 * reach), rust, 2.6)
    const radius = geo.radius(d.t)
    if (tip >= radius) circle(polar(a, radius), 6.8, rust, paper, 2.3)
    const handle = polar(a, tip)
    circle(handle, (small ? 13 : 10) * reach, rust, paper, 3)
    circle(handle, 3 * reach, paper)
  }
  return { setup, draw }
}
