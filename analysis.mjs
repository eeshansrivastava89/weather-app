// Internal units are °C, mm and km/h. Calendar arithmetic always uses UTC dates.
export const cities = {
  10001: 'New York, NY',
  60601: 'Chicago, IL',
  77002: 'Houston, TX',
  90210: 'Beverly Hills, CA',
  94105: 'San Francisco, CA',
}

export function archive(text) {
  const records = Object.fromEntries(Object.keys(cities).map((zip) => [zip, []]))
  const [header, ...lines] = text.trim().split(/\r?\n/)
  if (header !== 'zip_code,time,tavg,tmin,tmax,prcp,snow,wspd') throw Error('Unexpected CSV columns')
  for (const line of lines) {
    const [zip, date, t, low, high, rain, , wind] = line.split(',')
    const values = [t, low, high, rain, wind]
    if (!records[zip] || values.some((v) => !v?.trim() || !Number.isFinite(+v)))
      throw Error('Incomplete record')
    const last = records[zip].at(-1)
    if (last && Date.parse(date) - Date.parse(last.date) !== 86400000) throw Error('Date gap')
    records[zip].push({ date, t: +t, low: +low, high: +high, rain: +rain, wind: +wind })
  }
  for (const days of Object.values(records)) {
    if (days.length !== 735 || days[0].date !== '2023-05-22' || days.at(-1).date !== '2025-05-25')
      throw Error('Expected the full 2023–25 snapshot')
  }
  return records
}

export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
export const sd = (xs) => {
  const m = mean(xs)
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)))
}
export function describe(xs, x) {
  const m = mean(xs),
    s = sd(xs)
  const below = xs.filter((v) => v < x).length,
    equal = xs.filter((v) => v === x).length
  return { m, s, below, equal, rank: (100 * (below + equal / 2)) / xs.length, z: s ? (x - m) / s : null }
}
export function regression(x, y) {
  const mx = mean(x),
    my = mean(y),
    sx = sd(x),
    sy = sd(y)
  const cov = mean(x.map((v, i) => (v - mx) * (y[i] - my)))
  const slope = sx ? cov / (sx * sx) : 0
  return { r: sx && sy ? cov / (sx * sy) : null, slope, predict: (v) => my + slope * (v - mx) }
}
export function bins(xs, n, extra = []) {
  const all = xs.concat(extra)
  let lo = Math.min(...all),
    hi = Math.max(...all)
  if (lo === hi) {
    lo -= 1
    hi += 1
  }
  const width = (hi - lo) / n
  const index = (x) => Math.min(n - 1, Math.floor((x - lo) / width))
  const counts = Array(n).fill(0)
  for (const x of xs) counts[index(x)]++
  return { counts, lo, hi, width, index }
}

export const models = {
  persistence: ['Persistence', 'Repeat the last daily mean.'],
  average: ['7-day mean', 'Average the last seven daily means.'],
  smooth: [
    'Exponential smoothing',
    'Start at the oldest value. Give each new day 35% weight and the running estimate 65%.',
  ],
  linear: [
    'Linear regression',
    'Fit a line from temperature to temperature at the chosen horizon. Apply it to the last day.',
  ],
  analog: [
    'Nearest neighbours',
    'Find five earlier three-day patterns with the smallest sum of squared temperature differences. Average what followed.',
  ],
}

// history ends at the forecast origin. No targets after that date enter a fit.
export function fit(history, h) {
  const a = history.slice(-180)
  const x = a.slice(0, -h),
    y = a.slice(h)
  const matches = []
  for (let i = 2; i + h < a.length - 3; i++) {
    const distance = [0, 1, 2].reduce((s, k) => s + (a[i - k] - a.at(-1 - k)) ** 2, 0)
    matches.push({ distance, value: a[i + h] })
  }
  matches.sort((a, b) => a.distance - b.distance)
  return {
    persistence: a.at(-1),
    average: mean(a.slice(-7)),
    smooth: a.reduce((s, v) => 0.65 * s + 0.35 * v),
    linear: regression(x, y).predict(a.at(-1)),
    analog: mean(matches.slice(0, 5).map((m) => m.value)),
  }
}

export function score(rows) {
  const errors = rows.map((row) => row.pred - row.actual)
  return {
    mae: mean(errors.map(Math.abs)),
    rmse: Math.sqrt(mean(errors.map((e) => e * e))),
    bias: mean(errors),
    coverage: mean(rows.map((r) => +(Math.abs(r.actual - r.pred) <= r.radius))),
  }
}

export function backtest(days, h, count, target = 80) {
  const temps = days.map((d) => d.t)
  const start = days.length - count
  const results = Object.fromEntries(Object.keys(models).map((k) => [k, []]))
  const calibration = 60
  if (start - 2 * h - calibration + 2 < 180) throw Error('Insufficient training history')
  for (let i = start - h - calibration + 1; i < days.length; i++) {
    const predictions = fit(temps.slice(i - h - 179, i - h + 1), h)
    for (const [key, pred] of Object.entries(predictions)) {
      const rows = results[key]
      // Only errors whose actuals have arrived by the origin are available.
      const end = rows.length - h + 1
      let radius = null
      if (i >= start) {
        const errors = rows.slice(end - calibration, end).map((r) => Math.abs(r.pred - r.actual))
        radius = errors.sort((a, b) => a - b)[Math.ceil((target * calibration) / 100) - 1]
      }
      rows.push({ date: days[i].date, actual: temps[i], pred, radius })
    }
  }
  return Object.entries(results)
    .map(([key, series]) => {
      const rows = series.slice(-count)
      return { key, rows, ...score(rows) }
    })
    .sort((a, b) => a.mae - b.mae)
}

export function sampleMeans(population, size, repetitions, random = Math.random) {
  return Array.from({ length: repetitions }, () => {
    let sum = 0
    for (let i = 0; i < size; i++) sum += population[Math.floor(random() * population.length)]
    return sum / size
  })
}
