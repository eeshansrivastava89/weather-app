import { mean } from '../analysis.mjs'
const tau = 2 * Math.PI
const month = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')
const mono = 'ui-monospace,Menlo,monospace'
const mix = (x, y, t) => x + (y - x) * t
const clamp = (t) => Math.max(0, Math.min(1, t))
const ramp = (value, start, end) => {
  const t = clamp((value - start) / (end - start))
  return t * t * (3 - 2 * t)
}
const between = ([a, b], [x, y], t) => [mix(a, x, t), mix(b, y, t)]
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
      middle: at(radius(d.t)),
      line: at(radius(mean(days.slice(Math.max(0, i - 6), i + 1).map((d) => d.t)))),
      rainFrom: at(92),
      rainTo: at(92 - 32 * Math.sqrt(d.rain / peak)),
    }
  })
  return { rows, origin, min, max, radius }
}
export function hit(x, y, geo) {
  const angle = Math.atan2(x, -y) / tau
  const index = (Math.floor(((angle + 1) % 1) * 365) + geo.origin + 365) % 365
  const last = geo.rows.length - 1
  if (index <= last) return index
  return index - last < 365 - index ? last : 0
}
export function dial(canvas) {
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
  function setup(geo, metric, dark) {
    theme = dark
      ? ['#f1e5ce', '#201d18', '#c7bdaf', '#ed9676', '#80bfd2', '#f7ebd92f']
      : ['#2b241e', '#f9f3e6', '#615448', '#a63c22', '#316578', '#3e403631']
    const [ink, paper, soft, rust, blue, rule] = theme
    const w = canvas.clientWidth
    small = w < 450
    const res = Math.ceil(w * Math.min(3, Math.max(2, devicePixelRatio)))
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
      if (d.rain) line(d.rainFrom, d.rainTo, blue, 1.3)
      line(d.from, d.to, tint(d.t), 2.12)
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
    ctx = c
    c.setTransform(res / 620, 0, 0, res / 620, 0, 0)
  }
  function draw({
    geo,
    index,
    p,
    q,
    week,
    results,
    guess,
    revealed,
    convert,
    model,
    focusDay,
    modelName,
    reference,
  }) {
    if (!theme) return
    const [ink, paper, soft, rust, blue, rule] = theme
    c.clearRect(0, 0, 620, 620)
    const d = geo.rows[index]
    if (p < 1) {
      c.globalAlpha = 1 - ramp(p, 0.02, 0.45)
      c.drawImage(base, 0, 0, 620, 620)
      line(polar(d.a, 54), polar(d.a, 270), rust, 2.6)
      circle(d.middle, 6.8, rust, paper, 2.3)
      const handle = polar(d.a, 264)
      circle(handle, small ? 13 : 10, rust, paper, 3)
      circle(handle, 3, paper)
      c.globalAlpha = 1
    }
    if (p <= 0) return
    const n = results.tests.length
    const values = week.slice(0, -1).map((d) => d.t)
    if (revealed) values.push(week.at(-1).t)
    values.push(guess)
    const all = results.tests.flatMap((d) => [d.t, ...Object.values(d.pred)])
    const low = mix(Math.min(...values) - 1.6, Math.min(...all) - 1.5, q)
    const high = mix(Math.max(...values) + 1.6, Math.max(...all) + 1.5, q)
    const y = (t) => 440 - ((t - low) / (high - low)) * 249
    const x = (i) => 56 + i * 72
    const point = (d, i) => [60 + (515 * i) / (n - 1), y(d)]
    const font = small ? 21 : 16
    const degree = (t) => Math.round(convert(t)) + '°'
    const title =
      q < 0.5
        ? 'Daily mean temperature'
        : modelName + ' · ' + results.h + ' day' + (results.h === 1 ? '' : 's') + ' ahead'
    // Unwind the year into a strip, then pull the seven source days forward.
    // Every point is a pure function of scroll position, so reversing remains exact.
    const unfold = ramp(p, 0.04, 0.66)
    const focus = ramp(p, 0.47, 0.94)
    const project = (r, i) => [
      46 + (i * 528) / (geo.rows.length - 1),
      435 - (235 * (r - geo.min)) / (geo.max - geo.min || 1),
    ]
    if (p < 0.95) {
      const centers = []
      const lastDay = week.at(-1).date
      for (let i = 0; i < geo.rows.length; i++) {
        const r = geo.rows[i]
        const isFuture = r.date >= lastDay
        const t = ramp(p, 0.02 + (0.18 * i) / geo.rows.length, 0.67)
        c.globalAlpha = ramp(p, 0.02, 0.34) * (1 - ramp(p, isFuture ? 0.16 : 0.6, isFuture ? 0.52 : 0.92))
        const high = between(r.to, project(r.high, i), t)
        const low = between(r.from, project(r.low, i), t)
        line(low, high, tint(r.t), 1.75)
        if (!isFuture) centers.push(between(r.middle, project(r.t, i), t))
      }
      c.globalAlpha = ramp(p, 0.14, 0.46) * (1 - ramp(p, 0.61, 0.95))
      path(centers, ink, 1.7)
    }
    const showWeek = ramp(p, 0.76, 0.97) * (1 - ramp(q, 0.02, 0.44))
    const showModel = ramp(q, 0.36, 0.94)
    c.globalAlpha = ramp(p, 0.68, 0.95)
    text(title, [310, q > 0.5 ? 150 : 137], font, soft)
    for (let j = 0; j <= 4; j++) {
      const yy = 191 + (249 * j) / 4
      line([42, yy], [581, yy], rule, 1, [3, 4])
      if (q > 0.5) {
        c.globalAlpha = showModel
        text(degree(mix(high, low, j / 4)), [48, yy], font - 2, soft, 'right')
      }
    }
    c.globalAlpha = ramp(p, 0.24, 0.56) * (1 - ramp(q, 0, 0.52))
    const strip = week.slice(0, -1).map((day, i) => {
      const j = geo.rows.findIndex((r) => r.date === day.date)
      const origin = geo.rows[j]?.middle ?? polar(d.a, 107)
      const start = between(origin, project(day.t, Math.max(0, j)), unfold)
      const v = between(start, [x(i), y(day.t)], focus)
      line(v, [v[0], mix(v[1], 440, focus)], rule, 1.5)
      return v
    })
    path(strip, ink, 2.5)
    strip.forEach((v, i) => {
      c.globalAlpha = ramp(p, 0.24, 0.56) * (1 - ramp(q, 0, 0.52))
      circle(v, 7, ink, paper, 2)
      c.globalAlpha = showWeek
      text(degree(week[i].t), [v[0], v[1] - 24], font, ink)
      text(week[i].date.slice(-2), [x(i), 470], font, soft)
    })
    const last = week.at(-1),
      actual = [x(7), y(last.t)]
    text(last.date.slice(-2), [x(7), 470], font, rust)
    if (revealed) {
      const pred = [x(7), y(guess)]
      line(strip.at(-1), actual, ink, 2.5)
      line(pred, actual, rust, 2, [4, 4])
      circle(pred, 9, paper, rust, 3)
      circle(actual, 6, ink)
      text(degree(last.t), [x(7), actual[1] + (guess > last.t ? 25 : -25)], font, ink)
      text(degree(guess), [x(7), pred[1] + (guess > last.t ? -26 : 26)], font, rust)
    } else {
      const tip = [x(7), Math.max(193, Math.min(440, y(guess)))]
      line(strip.at(-1), tip, rust, 2, [6, 5])
      circle(tip, 9, paper, rust, 3)
      text(degree(guess), [x(7), tip[1] - 24], font, rust)
    }
    text('●  Daily mean', [217, 519], font, ink)
    text('○  Your guess', [412, 519], font, rust)
    if (q > 0) {
      c.save()
      c.globalAlpha = ramp(q, 0.32, 0.65)
      c.beginPath()
      c.rect(620 * (1 - ramp(q, 0.3, 0.97)), 0, 620, 620)
      c.clip()
      const actual = results.tests.map((r, i) => point(r.t, i))
      const predicted = results.tests.map((r, i) => point(r.pred[model], i))
      actual.forEach((pt, i) => line(pt, predicted[i], rule, 3))
      path(actual, ink, small ? 3 : 2)
      path(predicted, rust, small ? 3.5 : 2.5)
      const mark = predicted[focusDay]
      line([mark[0], 188], [mark[0], 442], soft, 1.4, [4, 4])
      circle(actual[focusDay], 7, ink, paper, 2)
      circle(mark, 9, paper, rust, 3)
      circle(mark, 4, rust)
      c.restore()
      c.globalAlpha = showModel
      for (const i of [0, Math.floor(n / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i))
        text(
          fmtDate(results.tests[i].date, { month: 'short', day: 'numeric' }),
          [actual[i][0], 470],
          font,
          soft,
          i === 0 ? 'left' : i === n - 1 ? 'right' : 'center',
        )
      text(
        '—  ' + reference + ' ' + convert(results.tests[focusDay].t).toFixed(1) + '°',
        [154, 519],
        font,
        ink,
      )
      text(
        '—  Forecast ' + convert(results.tests[focusDay].pred[model]).toFixed(1) + '°',
        [440, 519],
        font,
        rust,
      )
    }
    c.globalAlpha = 1
  }
  return { setup, draw }
}
