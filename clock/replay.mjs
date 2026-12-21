// Two adjacent fortnights smooth individual storms without imposing a
// northern-hemisphere calendar. Thresholds are editorial pacing choices.
export const hold = 2500
const span = 14
const metrics = [
  ['snow', (d) => d.snow, 0.42],
  ['precip', (d) => d.reading.rain, 42 / span],
  ['temperature', (d) => d.reading.t, 6],
  ['daylight', (d) => d.length, 0.85],
  ['green', (d) => (d.greenWeight >= 0.9 ? d.green : null), 0.085],
  [
    'visibility',
    (d) => (d.air?.source === 'station' && d.air.report?.limit ? null : d.air?.visibility),
    5000,
  ],
]

export function changes(days) {
  const candidates = []
  // Exclude the current interval and leave room to arrive at today.
  for (let i = 2 * span - 1; i < days.length - 7; i++) {
    const window = days.slice(i - 2 * span + 1, i + 1)
    const sameFeed = window.every((d) => d.source === days[i].source)
    const sameTemperature = window.every((d) => d.temperatureSource === days[i].temperatureSource)
    for (const [kind, read, threshold] of metrics) {
      if (!sameTemperature && (kind === 'snow' || kind === 'temperature')) continue
      if (!sameFeed && ['temperature', 'precip', 'snow'].includes(kind)) continue
      if (kind === 'visibility' && !window.every((d) => d.air?.source === days[i].air?.source)) continue
      const values = window.map(read)
      if (!values.every(Number.isFinite)) continue
      const average = (a) => a.reduce((v, n) => v + n, 0) / span
      const before = average(values.slice(0, span))
      const after = average(values.slice(span))
      const score = Math.abs(after - before) / threshold
      if (score < 1) continue
      if (kind === 'visibility' && Math.min(before, after) > 10000) continue
      candidates.push({ index: i, kind, before, after, score })
    }
  }
  const stops = []
  for (const event of candidates.sort((a, b) => b.score - a.score)) {
    if (stops.some((s) => s.kind === event.kind || Math.abs(s.index - event.index) < 50)) continue
    stops.push(event)
    if (stops.length === 3) break
  }
  return stops.sort((a, b) => a.index - b.index)
}

// Round the two displayed readings first so their difference always adds up.
export function comparison({ kind, before, after }, metric) {
  const hours = (minutes) => Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm'
  function describe(title, convert, unit, precision = 0, format) {
    const scale = 10 ** precision
    const [a, b] = [before, after].map((n) => Math.round(convert(n) * scale))
    const display = format || ((n) => (n / scale).toFixed(precision))
    const change = Math.abs(b - a)
    const amount = kind === 'daylight' && change < 60 ? change + ' min' : display(change)
    return {
      title,
      delta: (b > a ? '+' : '−') + amount + unit,
      before: display(a),
      after: display(b),
    }
  }
  switch (kind) {
    case 'temperature':
      return describe('Average temperature', (n) => (metric ? n : n * 1.8 + 32), metric ? '°C' : '°F', 1)
    case 'daylight':
      return describe('Average daylight', (n) => n * 60, '', 0, hours)
    case 'precip':
      return describe(
        'Total precipitation',
        (n) => (n * span) / (metric ? 1 : 25.4),
        metric ? ' mm' : ' in',
        metric ? 0 : 1,
      )
    case 'visibility':
      return describe(
        'Avg. noon visibility',
        (n) => n / (metric ? 1000 : 1609.344),
        metric ? ' km' : ' mi',
        1,
      )
    case 'green':
      return {
        ...describe('Seasonal NDVI', (n) => n, '', 2),
        story: after > before ? 'Greener' : 'Less green',
      }
    case 'snow':
      return {
        ...describe('Snow model · 0–1', (n) => n, '', 2),
        story: after > before ? 'Snow builds' : 'Snow recedes',
      }
  }
}

// Motion interpolates the angle only. Each stop is an actual day in the
// scene. Continuing never revisits an earlier stop or wraps a partial arc.
export function replay(days, start, rewind) {
  const end = days.length - 1
  const stops = changes(days).filter((s) => s.index > start + 5)
  const legs = []
  let from = start
  let time = rewind ? 550 : 0
  const msPerDay = Math.min(400, Math.max(32 - 2 * stops.length, 5000 / end))
  for (const stop of [...stops, null]) {
    const to = stop?.index ?? end
    const duration = Math.max(400, (to - from) * msPerDay)
    const arrival = time + duration
    const leave = arrival + (stop ? hold : 0)
    legs.push({ from, to, time, duration, arrival, leave, stop })
    from = to
    time = leave
  }
  function at(ms, reduced = false) {
    for (const leg of legs) {
      if (ms >= leg.leave) continue
      if (ms >= leg.arrival) return { position: leg.to, stop: leg.stop }
      const age = Math.max(0, ms - leg.time)
      const f = (reduced ? Math.floor(age / 550) * 550 : age) / leg.duration
      const position = leg.from + ((leg.to - leg.from) * (1 - Math.cos(Math.PI * f))) / 2
      return { position: reduced ? Math.round(position) : position }
    }
    return { position: end, done: true }
  }
  return { at, duration: time, stops }
}
