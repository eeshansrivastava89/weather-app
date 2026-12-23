import { endpoint, sharedRequest, unpack } from './shared.mjs'

// The Worker refreshes hourly and at midnight at the selected point.
// Reuse the original fetch timestamp. Reading a stored copy never extends it.
export function freshAir(series, place, now = Date.now()) {
  const age = now - Date.parse(series?.fetched)
  if (
    !(age >= 0 && age < 3600000) ||
    series.historyOnly ||
    series.point?.latitude !== place.latitude ||
    series.point.longitude !== place.longitude ||
    !series.timezone ||
    !series.hours
  )
    return false
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: series.timezone }).format(now) === series.through
  } catch {
    return false
  }
}

// A single tab-local copy survives reloads without another persistent
// location history. The in-memory year cache handles ordinary city switches.
const slot = 'weather.air-v3'
function rememberAir(api, data) {
  try {
    if (data.hours[data.through + 'T12:00']) sessionStorage.setItem(slot, JSON.stringify({ api, data }))
  } catch {} // Storage can be blocked or full.
}

// An old archive still holds valid completed days. Never carry a current
// report or a forecast noon into another hour or across local midnight.
export function completedAir(series, place, now = Date.now()) {
  const age = now - Date.parse(series?.fetched)
  if (
    !(age >= 0 && age < 7 * 86400000) ||
    !series.timezone ||
    !series.hours ||
    series.point?.latitude !== place.latitude ||
    series.point.longitude !== place.longitude
  )
    return null
  try {
    const through = new Intl.DateTimeFormat('sv-SE', { timeZone: series.timezone }).format(now)
    if (!series.through || series.through > through) return null
    const hours = Object.fromEntries(
      Object.entries(series.hours).filter(([date]) => date.endsWith('T12:00') && date.slice(0, 10) < series.through),
    )
    const { point, timezone, fetched, elevation } = series
    if (Object.keys(hours).length) return { point, timezone, fetched, elevation, hours, through, historyOnly: true }
  } catch {} // Invalid local data cannot supply history.
  return null
}

export async function airFor(place, signal, prior) {
  const api = endpoint('air')
  if (!api || signal.aborted) return null
  if (freshAir(prior, place)) {
    rememberAir(api, prior)
    return prior
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem(slot))
    if (saved?.api === api && freshAir(saved.data, place)) return saved.data
    if (saved?.api === api && completedAir(saved.data, place)) prior ??= saved.data
    else if (saved) sessionStorage.removeItem(slot)
  } catch {} // Continue with the shared endpoint.
  try {
    const response = await sharedRequest(api, place, signal, 54000)
    const data = await (await unpack(response)).json()
    if (signal.aborted) return null
    if (!freshAir(data, place)) return completedAir(prior, place)
    rememberAir(api, data)
    return data
  } catch {
    return signal.aborted ? null : completedAir(prior, place)
  }
}

function length(m, metric) {
  const v = m / (metric ? 1000 : 1609.344)
  return (v < 0.1 ? '<0.1' : Number(v.toFixed(1))) + (metric ? ' km' : ' mi')
}

export function airReading(air, metric) {
  if (!air) return ''
  const { report, visibility, kind, source } = air
  const value = (source === 'station' && report.limit ? '≥' : '') + length(visibility, metric)
  const title = kind && kind !== 'Precipitation' ? kind : 'Visibility'
  if (source === 'model') return 'Modeled visibility · ' + value
  return title === 'Visibility'
    ? 'Nearby visibility · ' + value
    : title + ' reported nearby · ' + value + ' visibility'
}

export function airNote(air, metric) {
  if (!air) return 'No matching visibility data. The landscape uses its base colors.'
  const { report, pm, dust, aod, humidity, wind } = air
  const details = [
    report &&
      'Station ' +
        report.id +
        ' (' +
        length(report.distance, metric) +
        ' away) at ' +
        report.time.slice(11) +
        ' local reported ' +
        (report.limit ? 'at least ' : '') +
        length(report.visibility, metric) +
        ' visibility.',
    air.stationWeight != null &&
      (air.modelVisibility == null
        ? 'The drawing softens the station effect with distance.'
        : 'The drawing also uses local modeled visibility of ' + length(air.modelVisibility, metric) + '.'),
    air.source === 'model' &&
      'The scene uses modeled visibility of ' +
        length(air.visibility, metric) +
        ' at ' +
        air.time.slice(11) +
        ' local.',
    humidity != null && 'Humidity ' + Math.round(humidity) + '%.',
    wind != null && 'Wind ' + Math.round(wind / (metric ? 1 : 1.609344)) + (metric ? ' km/h.' : ' mph.'),
  ]
  const aerosol = [
    pm != null && 'PM₂.₅ ' + pm + ' µg/m³',
    dust != null && 'dust ' + dust + ' µg/m³',
    aod != null && 'aerosol optical depth ' + aod,
  ].filter(Boolean)
  if (aerosol.length)
    details.push('Regional model at ' + air.time.slice(11) + ' local · ' + aerosol.join(', ') + '.')
  return details.filter(Boolean).join(' ')
}
