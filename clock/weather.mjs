import { forecast, historyFor, shiftDate } from '../live.mjs'

export const places = [
  ['Bellevue, Washington, USA', 47.6155, -122.2072, '98004'],
  ['New York, New York, USA', 40.7484, -73.9967, '10001'],
  ['London, England, UK', 51.50853, -0.12574],
  ['Cambridge, Massachusetts, USA', 42.3647, -71.1042, '02139'],
].map(([place, latitude, longitude, zip]) => ({ place, latitude, longitude, zip }))

const valid = (row) => ['high', 'low', 't', 'rain'].every((k) => Number.isFinite(row[k]))
async function saved(name) {
  const r = await fetch(new URL('./data/' + name + '.json', import.meta.url))
  if (!r.ok) throw Error('No local record')
  return r.json()
}

export async function climate(place, signal) {
  // Only the local source preview has saved records. Published pages use historyFor.
  const local =
    ['127.0.0.1', 'localhost'].includes(globalThis.location?.hostname) && globalThis.location.port === '8765'
  const known = local && places.find((p) => p.latitude === place.latitude && p.longitude === place.longitude)
  const snapshot = known ? saved(known.latitude).catch(() => null) : null
  let weather = await forecast(place, AbortSignal.any([signal, AbortSignal.timeout(8000)])).catch(() => null)
  let stale = false
  if (!weather && known === places[0] && !signal.aborted) {
    const x = await saved('live')
    const rows = x.daily.time.map((date, i) => ({
      date,
      t: x.daily.temperature_2m_mean[i],
      low: x.daily.temperature_2m_min[i],
      high: x.daily.temperature_2m_max[i],
      rain: x.daily.precipitation_sum[i],
    }))
    const date = x.current.time.slice(0, 10)
    weather = {
      ...place,
      timezone: x.timezone,
      history: rows.filter((d) => d.date < date),
      outlook: rows.filter((d) => d.date === date),
      current: x.current,
    }
    stale = true
  }
  const cache = await snapshot
  signal.throwIfAborted()
  let history = []
  if (cache) {
    const d = cache.daily
    history = d.time.map((date, i) => ({
      date,
      t: d.temperature_2m_mean[i],
      low: d.temperature_2m_min[i],
      high: d.temperature_2m_max[i],
      rain: d.precipitation_sum[i],
      era: true,
    }))
  }
  if (weather && (!history.length || history.at(-1).date < shiftDate(weather.outlook[0].date, -90))) {
    try {
      history = (await historyFor(weather, AbortSignal.any([signal, AbortSignal.timeout(8500)]))).map(
        (d) => ({ ...d, era: true }),
      )
    } catch {
      /* A partial clock honestly shows available forecast days. */
    }
  }
  signal.throwIfAborted()
  const extra = weather
    ? [...weather.history, weather.outlook[0]].filter((d) => !history.length || d.date > history.at(-1).date)
    : []
  const rows = [...history, ...extra]
  if (!rows.length || !valid(rows.at(-1))) throw Error('Weather unavailable')
  let first = rows.length - 1
  while (first > 0 && valid(rows[first - 1]) && rows[first - 1].date === shiftDate(rows[first].date, -1))
    first--
  const continuous = rows.slice(first)
  if (continuous.length < 40) throw Error('Insufficient continuous weather data')
  const days = continuous.slice(-365)
  const samples = history.length && days.some((d) => d.era) ? history : continuous.slice(0, -1)
  return { place, weather, stale, days, samples, full: days.length === 365, era: !!samples[0].era }
}

export function daylight(latitude, date) {
  const radians = Math.PI / 180
  const day = (Date.parse(date) - Date.parse(date.slice(0, 4) + '-01-01')) / 86400000 + 1
  const tilt = 23.44 * Math.sin(((day - 81) * 2 * Math.PI) / 365.2425)
  return (
    (24 / Math.PI) *
    Math.acos(Math.max(-1, Math.min(1, -Math.tan(latitude * radians) * Math.tan(tilt * radians))))
  )
}

export function lesson(samples, selected) {
  // When the dial reaches recent model days, replay the last available archive target.
  const next = samples.findIndex((row) => row.date > selected)
  const end = next < 0 ? samples.length - 1 : Math.max(37, next)
  const count = Math.min(90, end - 35)
  return { rows: samples.slice(0, end + 1), count }
}
