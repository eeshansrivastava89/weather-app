import { bins, mean } from './analysis.mjs'

const fmt = (n) => +n.toFixed(2)
const line = (x, y, X, Y, cls = 'grid') =>
  `<line x1="${fmt(x)}" y1="${fmt(y)}" x2="${fmt(X)}" y2="${fmt(Y)}" class="${cls}"/>`
const label = (x, y, t, anchor = 'middle', cls = '') =>
  `<text x="${fmt(x)}" y="${fmt(y)}" text-anchor="${anchor}" class="${cls}">${t}</text>`
const dot = (x, y, r, cls) => `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${r}" class="${cls}"/>`
const svg = (w, h, title, body, cls = 'plot') =>
  `<svg class="${cls}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${title}">${body}</svg>`
const path = (points, cls, close = '') =>
  `<path class="${cls}" d="M${points.map((p) => p.map(fmt).join(',')).join('L')}${close}"/>`

export const monthNames =
  'January February March April May June July August September October November December'.split(' ')
const angle = (i) => (2 * Math.PI * (i + 0.5)) / 365
const point = (i, r) => [300 + Math.sin(angle(i)) * r, 300 - Math.cos(angle(i)) * r]
function radialScale(days) {
  const min = Math.min(...days.map((d) => d.low)),
    max = Math.max(...days.map((d) => d.high))
  const lower = Math.floor((min - 1) / 5) * 5,
    upper = Math.ceil((max + 1) / 5) * 5
  return (t) => 91 + (156 * (t - lower)) / (upper - lower)
}
export function wheelOffset(days) {
  const january = days.findIndex((d) => d.date.endsWith('01-01'))
  return january < 0 ? 0 : january
}
export function marker(days, i) {
  const p = point(i, radialScale(days)(days[i].t))
  return line(...point(i, 78), ...point(i, 271), 'pointer') + dot(...p, 5, 'mark')
}

export function wheel(days, index, metric) {
  const radius = radialScale(days)
  let body = ''
  for (const r of [79, 116, 255, 264]) body += dot(300, 300, r, 'ring')
  const increment = metric ? 10 : 20
  const ticks = Array.from({ length: 30 }, (_, i) => (i - 15) * increment).filter((t) => {
    const r = radius(metric ? t : (t - 32) / 1.8)
    return r >= 89 && r <= 251
  })
  for (const t of ticks) body += dot(300, 300, radius(metric ? t : (t - 32) / 1.8), 'ring dashed')
  const months = days.flatMap((d, i) => (d.date.endsWith('-01') ? [i] : []))
  months.forEach((i, m) => {
    body += line(...point(i - 0.5, 79), ...point(i - 0.5, 270), 'spoke')
    const mid = i + 14
    const [x, y] = point(mid, 284)
    const rot = (((mid + 0.5) * 360) / 365) % 360
    const rotation = (rot + 360 - (360 * wheelOffset(days)) / 365) % 360
    body += `<g transform="translate(${x} ${y}) rotate(${rot + (rotation > 90 && rotation < 270 ? 180 : 0)})">${label(0, 5, monthNames[+days[i].date.slice(5, 7) - 1].slice(0, 3).toUpperCase(), 'middle', 'month')}</g>`
  })
  const peak = Math.max(...days.map((d) => d.rain))
  const curve = []
  days.forEach((d, i) => {
    const color =
      d.t < 0
        ? '#476785'
        : d.t < 5
          ? '#668ba0'
          : d.t < 10
            ? '#77a4aa'
            : d.t < 15
              ? '#b59967'
              : d.t < 20
                ? '#d1904c'
                : d.t < 25
                  ? '#ce643a'
                  : '#af3922'
    body += line(...point(i, 258), ...point(i, 263), 'tick')
    body += `<g stroke="${color}">${line(...point(i, radius(d.low)), ...point(i, radius(d.high)), 'range')}</g>`
    if (d.rain > 0) body += line(...point(i, 78), ...point(i, 78 - 31 * Math.sqrt(d.rain / peak)), 'wet')
    curve.push(point(i, radius(mean(days.slice(Math.max(0, i - 6), i + 1).map((row) => row.t)))))
  })
  body += path(curve, 'rolling')
  const turn = (360 * wheelOffset(days)) / 365
  body = '<g transform="rotate(' + -turn + ' 300 300)">' + body + '</g>'
  for (const t of ticks) {
    const [x, y] = point(21, radius(metric ? t : (t - 32) / 1.8))
    body += label(x, y + 4, t + '°', 'middle', 'scale')
  }
  body += label(300, 304, '365', 'middle', 'year') + label(300, 323, 'days', 'middle', 'days')
  return svg(
    600,
    600,
    'Daily low to high, trailing mean and precipitation over the last 365 days, clockwise through today',
    body + `<g id="marker" transform="rotate(${-turn} 300 300)">${marker(days, index)}</g>`,
    'wheel',
  )
}

export function histogram(xs, value, w, unit, n = 22, extent = []) {
  const { counts, lo, hi, width } = bins(xs, n, extent)
  const h = 225,
    bottom = h - 32,
    step = (w - 59) / n,
    peak = Math.max(...counts)
  const y = (v) => bottom - ((bottom - 39) * v) / peak
  const x = (i) => 37 + step * i
  let body = ''
  for (const i of [0, Math.floor(peak / 2), peak]) {
    body += line(x(0), y(i), x(n), y(i)) + label(30, y(i) + 4, i, 'end')
  }
  counts.forEach((c, i) => {
    const start = lo + width * i,
      end = start + width
    const highlighted = value !== null && Math.min(n - 1, Math.floor((value - lo) / width)) === i
    body += `<rect x="${x(i) + 1}" y="${y(c)}" width="${step - 2}" height="${bottom - y(c)}" class="${highlighted ? 'selected' : 'bin'}"><title>${start.toFixed(1)}–${end.toFixed(1)}${unit} · ${c}</title></rect>`
  })
  const divisions = w < 450 ? 3 : 5
  for (let i = 0; i <= divisions; i++)
    body += label(x((n * i) / divisions), h - 10, Math.round(lo + ((hi - lo) * i) / divisions) + unit)
  if (value !== null) {
    const pos = x((value - lo) / width)
    body +=
      line(pos, 25, pos, bottom, 'guide') +
      label(Math.max(28, Math.min(w - 28, pos)), 16, value.toFixed(1) + unit, 'middle', 'focus')
  }
  return svg(
    w,
    h,
    `Histogram of ${xs.length} values from ${lo.toFixed(1)} to ${hi.toFixed(1)}${unit}. Tallest bin contains ${peak}.`,
    body,
  )
}

export function series(rows, w, unit, caption) {
  const h = w < 500 && rows.length <= 15 ? 190 : 260,
    top = 18,
    bottom = h - 34
  const values = rows.flatMap((d) =>
    d.pred == null ? [d.actual] : [d.actual, d.pred - d.radius, d.pred + d.radius],
  )
  const lo = Math.floor(Math.min(...values)),
    hi = Math.max(lo + 1, Math.ceil(Math.max(...values)))
  const left = unit.length > 1 ? 72 : 48
  const x = (i) => left + ((w - left - 24) * i) / (rows.length - 1),
    y = (v) => bottom - ((v - lo) * (bottom - top)) / (hi - lo || 1)
  let body = ''
  for (let i = 0; i <= 4; i++) {
    const v = lo + ((hi - lo) * i) / 4
    body += line(x(0), y(v), w - 21, y(v)) + label(left - 7, y(v) + 4, fmt(v) + unit, 'end')
  }
  const ticks = w < 500 ? 3 : 6
  for (let i = 0; i <= ticks; i++) {
    const j = Math.round(((rows.length - 1) * i) / ticks)
    const [, m, d] = rows[j].date.split('-')
    body += label(x(j), h - 9, monthNames[+m - 1].slice(0, 3) + ' ' + Number(d))
  }
  const points = (f) => rows.map((r, i) => [x(i), y(f(r))])
  if (rows[0].pred != null) {
    body += path(
      points((d) => d.pred + d.radius).concat(points((d) => d.pred - d.radius).reverse()),
      'band',
      'Z',
    )
    body += path(
      points((d) => d.pred),
      'estimate',
    )
  }
  body += path(
    points((d) => d.actual),
    'observed',
  )
  rows.forEach((d, i) => {
    body += `<circle cx="${x(i)}" cy="${y(d.actual)}" r="5" class="hit"><title>${d.date} · ${d.actual.toFixed(1)}${unit}${d.pred == null ? '' : ' · estimate ' + d.pred.toFixed(1) + unit}</title></circle>`
  })
  return svg(w, h, caption, body)
}

export function scatter(xs, ys, fit, w, unit) {
  const lo = Math.floor(Math.min(...xs, ...ys)),
    hi = Math.max(lo + 1, Math.ceil(Math.max(...xs, ...ys)))
  const x = (t) => 38 + ((w - 60) * (t - lo)) / (hi - lo),
    y = (t) => 268 - (249 * (t - lo)) / (hi - lo)
  let body = ''
  for (let i = 0; i <= 4; i++) {
    const v = Math.round(lo + ((hi - lo) * i) / 4)
    body += line(38, y(v), w - 22, y(v)) + line(x(v), 19, x(v), 268)
    body += label(x(v), 289, v + unit) + label(32, y(v) + 4, v + unit, 'end')
  }
  xs.forEach((v, i) => (body += dot(x(v), y(ys[i]), 3.2, 'point')))
  const a = Math.min(...xs),
    b = Math.max(...xs)
  body += line(x(a), y(fit.predict(a)), x(b), y(fit.predict(b)), 'estimate')
  return svg(w, 300, 'Temperature pairs with least-squares regression line', body)
}

export function fan(rows, w, convert) {
  const vals = rows.flatMap((row) => row.values.map(convert))
  const lo = Math.floor(Math.min(...vals)),
    hi = Math.ceil(Math.max(...vals))
  const x = (i) => 43 + ((w - 66) * i) / 7,
    y = (t) => 236 - ((convert(t) - lo) * 210) / (hi - lo || 1)
  let body = ''
  for (let i = 0; i <= 4; i++) {
    const v = lo + ((hi - lo) * i) / 4,
      pos = 236 - (i * 210) / 4
    body += line(43, pos, w - 23, pos) + label(37, pos + 4, Number(v.toFixed(1)) + '°', 'end')
  }
  const points = (key) => rows.map((r, i) => [x(i), y(r[key])])
  rows[0].values.forEach(
    (_, j) =>
      (body += path(
        rows.map((r, i) => [x(i), y(r.values[j])]),
        'member',
      )),
  )
  for (const [a, b, cls] of [
    ['lo', 'hi', 'outer'],
    ['q1', 'q3', 'inner'],
  ]) {
    body += path(points(a).concat(points(b).reverse()), cls, 'Z')
  }
  body += path(points('median'), 'observed')
  rows.forEach((row, i) => {
    body += dot(x(i), y(row.median), 3.5, 'mark')
    const [, m, d] = row.date.split('-')
    const text = w < 490 ? +d : monthNames[+m - 1].slice(0, 3) + ' ' + Number(d)
    body += label(x(i), 260, text)
  })
  return svg(w, 270, 'GFS ensemble daily high temperatures across eight days, with median', body)
}
