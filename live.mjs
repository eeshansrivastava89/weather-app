// Archive Worker and deferred analysis code. Excluded from the clock bundle.
import { json, shiftDate } from './clock/feed.mjs'
export { shiftDate }

// Use a common cohort so a missing member cannot change the width between days.
export function ensembleRows(daily, dates) {
  if (
    !Array.isArray(daily?.time) ||
    dates.length !== 8 ||
    daily.time.length !== dates.length ||
    dates.some((d, i) => d !== daily.time[i])
  )
    throw Error('Ensemble dates differ')
  const columns = Object.keys(daily)
    .filter((k) => /^temperature_2m_max(_member\d+)?$/.test(k))
    .map((k) => daily[k])
    .filter(
      (values) => Array.isArray(values) && values.length === dates.length && values.every(Number.isFinite),
    )
  if (columns.length < 10) throw Error('Too few complete members')
  return dates.map((date, i) => {
    const values = columns.map((column) => column[i])
    const sorted = [...values].sort((a, b) => a - b)
    const q = (p) => {
      const j = (values.length - 1) * p,
        a = Math.floor(j)
      return sorted[a] + (sorted[Math.ceil(j)] - sorted[a]) * (j - a)
    }
    return { date, values, lo: q(0.1), q1: q(0.25), median: q(0.5), q3: q(0.75), hi: q(0.9) }
  })
}

export async function ensemble({ latitude, longitude, timezone, outlook }, signal) {
  const params = new URLSearchParams({
    latitude,
    longitude,
    timezone,
    daily: 'temperature_2m_max',
    forecast_days: 8,
    models: 'gfs025',
  })
  const data = await json('https://ensemble-api.open-meteo.com/v1/ensemble?' + params, signal)
  return ensembleRows(
    data.daily,
    outlook.map((r) => r.date),
  )
}

// Production shares historical data. Local static previews keep the same upstream queries.
export const sharedArchive = globalThis.location?.hostname === 'weather.eeshans.com'
export function archiveUrl(kind, { latitude, longitude, timezone }, end, start) {
  const params = new URLSearchParams({ latitude, longitude })
  if (timezone) params.set('timezone', timezone)
  if (end) params.set('end', end)
  if (start) params.set('start', start)
  return 'https://weather-api.eeshans.com/v1/' + kind + '?' + params
}

export const historyFields =
  'temperature_2m_mean,temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_mean'
export const previousFields = [1, 3, 7].map((h) => 'temperature_2m_previous_day' + h).join(',')
export function sourceUrl(kind, { latitude, longitude, timezone }, end, start) {
  const previous = kind === 'previous'
  const climate = kind === 'climate'
  const params = new URLSearchParams({
    latitude,
    longitude,
    timezone: kind === 'reference' ? 'UTC' : timezone,
    models: previous ? 'gfs_global' : 'era5',
    start_date: climate ? '1991-01-01' : (start ?? shiftDate(end, kind === 'history' ? -734 : -89)),
    end_date: climate ? '2020-12-31' : end,
  })
  if (kind === 'reference') {
    params.set('elevation', 'nan')
    params.set('cell_selection', 'nearest')
    params.set('hourly', 'temperature_2m')
  } else if (previous) params.set('hourly', previousFields)
  else params.set('daily', climate ? 'temperature_2m_max' : historyFields)
  return (
    (previous
      ? 'https://previous-runs-api.open-meteo.com/v1/forecast?'
      : 'https://archive-api.open-meteo.com/v1/archive?') + params
  )
}
export const dataUrl = sharedArchive ? archiveUrl : sourceUrl

export async function historyFor(point, signal, recent) {
  const today = point.outlook[0].date
  if (
    recent?.archive &&
    recent.location.latitude === point.latitude &&
    recent.location.longitude === point.longitude &&
    recent.timezone === point.timezone &&
    recent.archive.at(-1)?.date === shiftDate(today, -8)
  )
    return recent.archive
  const { daily } = await json(dataUrl('history', point, shiftDate(today, -8)), signal)
  const rows = daily.time.map((date, i) => ({
    date,
    t: daily.temperature_2m_mean[i],
    high: daily.temperature_2m_max[i],
    low: daily.temperature_2m_min[i],
    wind: daily.wind_speed_10m_mean[i],
    rain: daily.precipitation_sum[i],
  }))
  if (
    rows.length !== 735 ||
    rows.some((d, i) => d.date !== shiftDate(today, i - 742) || !Number.isFinite(d.t))
  )
    throw Error('Incomplete daily means')
  return rows
}

export async function climateFor(point, signal) {
  const { daily } = await json(dataUrl('climate', point), signal)
  return daily.time
    .map((date, i) => ({ date, high: daily.temperature_2m_max[i] }))
    .filter((d) => Number.isFinite(d.high))
}

// Compare against the same 15 calendar dates each year. Leap days enter only when present.
export function nearDate(reference, date) {
  const center = '2000' + date.slice(4)
  const dates = new Set(Array.from({ length: 15 }, (_, i) => shiftDate(center, i - 7).slice(5)))
  return reference.filter((d) => dates.has(d.date.slice(5))).map((d) => d.high)
}

export async function previousRuns({ latitude, longitude, timezone }, history, signal) {
  const reference = history.slice(-90)
  const url = dataUrl('previous', { latitude, longitude, timezone }, reference.at(-1).date)
  const { hourly } = await json(url, signal)
  return pairedHighs(reference, hourly)
}

export function pairedHighs(reference, hourly) {
  const byDay = new Map()
  hourly.time.forEach((t, i) => {
    const date = t.slice(0, 10)
    if (!byDay.has(date)) byDay.set(date, [])
    byDay.get(date).push(i)
  })
  const results = []
  for (const { date, high } of reference) {
    const hours = byDay.get(date) ?? []
    if (!Number.isFinite(high) || hours.length < 23 || hours.length > 25) continue
    const predictions = [1, 3, 7].map((h) => {
      const values = hours.map((i) => hourly['temperature_2m_previous_day' + h]?.[i])
      return values.every(Number.isFinite) ? Math.max(...values) : null
    })
    if (predictions.every(Number.isFinite)) results.push({ date, actual: high, predictions })
  }
  if (!results.length) throw Error('No matched days')
  return results
}
