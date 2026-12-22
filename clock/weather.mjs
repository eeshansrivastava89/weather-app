import { endpoint, sharedRequest, unpack } from './shared.mjs'
import {
  forecast,
  forecastURL,
  parseCurrent,
  currentInterval,
  intervalStart,
  intervalMs,
  shiftDate,
  validRecent,
  recentURL,
  parseRecent,
  json,
} from './feed.mjs'

const valid = (row) => ['high', 'low', 't', 'rain'].every((k) => Number.isFinite(row[k])) && row.rain >= 0

// POWER gives regional estimates in local solar time. Keep the newest 90 days
// in local civil time from Open-Meteo.
export function rowsOf(doc) {
  const d = doc.properties.parameter
  function read(key, id) {
    const value = d[key]?.[id]
    return Number.isFinite(value) && value !== doc.header.fill_value ? value : null
  }
  return Object.keys(d.T2M)
    .sort()
    .map((id) => {
      const cloud = read('CLOUD_AMT', id)
      return {
        date: id.slice(0, 4) + '-' + id.slice(4, 6) + '-' + id.slice(6),
        t: read('T2M', id),
        low: read('T2M_MIN', id),
        high: read('T2M_MAX', id),
        rain: read('PRECTOTCORR', id),
        wind: read('WS10M', id),
        cloud: cloud === null ? null : cloud / 100,
        source: 'NASA POWER',
      }
    })
}

export function powerWindow(today) {
  // Cover every civil date from UTC−12 through UTC+14. The live feed
  // determines the precise join after both independent requests start.
  return { start: shiftDate(today, -395), end: shiftDate(today, -89) }
}

export function powerURL(place, start, end) {
  const query = new URLSearchParams({
    parameters: 'T2M,T2M_MAX,T2M_MIN,PRECTOTCORR,WS10M,CLOUD_AMT',
    community: 'RE',
    longitude: place.longitude,
    latitude: place.latitude,
    start: start.replaceAll('-', ''),
    end: end.replaceAll('-', ''),
    format: 'JSON',
  })
  return 'https://power.larc.nasa.gov/api/temporal/daily/point?' + query
}

export async function archive(place, start, end, signal) {
  const response = await fetch(powerURL(place, start, end), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10500)]),
  })
  if (!response.ok) throw Error('History unavailable')
  return rowsOf(await response.json()).filter((d) => d.date >= start && d.date <= end)
}

// The shared copy is held to a stricter standard than the direct path.
// Missing wind and cloud can still be rendered locally, but never cached as zero.
export function powerDay(row, date) {
  return (
    row?.date === date &&
    row.source === 'NASA POWER' &&
    valid(row) &&
    row.low <= row.high &&
    Number.isFinite(row.wind) &&
    row.wind >= 0 &&
    Number.isFinite(row.cloud) &&
    row.cloud >= 0 &&
    row.cloud <= 1
  )
}

// One more attempt through the shared queue only. Long cooldowns and
// unqualified rate limits wait for the next ordinary refresh.
function retryDelay(response) {
  if (response && ![429, 502, 503, 504].includes(response.status)) return null
  const header = response?.headers.get('Retry-After')
  if (!header) return response?.status === 429 ? null : 1000
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now()
  return Number.isFinite(ms) && ms <= 5000 ? Math.max(1000, ms) : null
}

async function powerResponse(api, place, signal) {
  const request = () => sharedRequest(api, place, signal, 14500)
  let response
  try {
    response = await request()
  } catch {
    signal.throwIfAborted()
  }
  signal.throwIfAborted()
  const delay = retryDelay(response)
  if (delay == null || globalThis.navigator?.onLine === false) return response
  await new Promise((resolve) => {
    const timer = setTimeout(done, delay)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
  signal.throwIfAborted()
  return request()
}

async function historyFor(place, range, signal, api) {
  const { start, end } = range
  if (api) {
    try {
      const res = await powerResponse(api, place, signal)
      if (!res?.ok) return []
      const { point, rows } = await (await unpack(res)).json()
      if (point.latitude === place.latitude && point.longitude === place.longitude && Array.isArray(rows)) {
        // Retain the validated overlap so UTC midnight alone does not force a refetch.
        const through = shiftDate(end, 6)
        const selected = rows.filter((row) => row.date >= start && row.date <= through)
        if (selected.at(-1)?.date >= end && selected.every((row, i) => powerDay(row, shiftDate(start, i))))
          return selected
      }
    } catch {
      signal.throwIfAborted()
    }
    // Never bypass the shared NASA queue during errors or overload.
    return []
  }
  return archive(place, start, end, signal)
}

async function recentFor(api, place, signal, previous) {
  const saved = previous?.weather
  if (
    saved?.timezone &&
    validRecent(
      saved.history,
      new Intl.DateTimeFormat('sv-SE', { timeZone: saved.timezone }).format(new Date()),
    )
  )
    return saved
  let res
  try {
    res = await sharedRequest(api, place, signal, 9500)
  } catch {
    signal.throwIfAborted()
    // Only a transport failure permits a direct request for completed days.
    const doc = await json(recentURL(place), AbortSignal.any([signal, AbortSignal.timeout(8000)]), 'no-store')
    return { history: parseRecent(doc), timezone: doc.timezone }
  }
  if (!res.ok) return null
  const { point, timezone, rows } = await (await unpack(res)).json()
  if (point.latitude !== place.latitude || point.longitude !== place.longitude) return null
  return { history: rows, timezone }
}

async function currentFor(api, place, signal) {
  let res
  try {
    res = await sharedRequest(api, place, signal, 7500)
  } catch {
    signal.throwIfAborted()
  }
  let doc
  if (!res || (res.status === 503 && !res.headers.has('Retry-After'))) {
    // A transport outage can use the same live input. Never bypass a provider cooldown.
    doc = await json(
      forecastURL(place, true),
      AbortSignal.any([signal, AbortSignal.timeout(6500)]),
      'no-store',
    )
  } else {
    if (!res.ok) {
      const error = Error('Current weather unavailable.')
      if (res.status === 429) error.limit = 'temporary'
      const retry = Number(res.headers.get('Retry-After'))
      if (Number.isFinite(retry) && retry > 0) error.retry = retry
      throw error
    }
    const data = await res.json()
    if (data.point?.latitude !== place.latitude || data.point?.longitude !== place.longitude)
      throw Error('Wrong location.')
    doc = data.doc
  }
  return { ...place, ...parseCurrent(doc) }
}

export function fresh(record) {
  const now = Date.now()
  const age = now - record?.loaded
  if (!record?.weather?.current?.time || !(age >= 0 && age < intervalMs)) return false
  // A visit late in a quarter-hour must not pin that reading through the next one.
  if (intervalStart(now) !== intervalStart(record.loaded)) return false
  if (endpoint('current')) {
    const { current, timezone, offset } = record.weather
    return currentInterval(current, timezone, offset, now)
  }
  const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: record.weather.timezone }).format(new Date())
  return localDate === record.weather.current.time.slice(0, 10)
}

function join(place, weather, recent, older, loaded) {
  const end = shiftDate(recent[0].date, -1)
  const start = shiftDate(end, -303)
  const rows = [...older.filter((d) => d.date >= start && d.date <= end), ...recent]
  if (!valid(rows.at(-1))) throw Error('Incomplete weather')
  let first = rows.length - 1
  while (first > 0 && valid(rows[first - 1]) && rows[first - 1].date === shiftDate(rows[first].date, -1))
    first--
  const samples = rows.slice(first),
    days = samples.slice(-365)
  if (recent.length !== 1 && days.length < 40) throw Error('Insufficient weather history')
  return { place, days, samples, older, weather, full: days.length === 365, loaded }
}

export async function climate(place, signal, previous, progress, pack) {
  // Start independent requests together. Allow for both sides of the date
  // line, then cut the archive at the actual local midnight returned above.
  const requested = Date.now()
  const now = new Date(requested).toISOString().slice(0, 10)
  const cached = fresh(previous)
  const api = endpoint('recent')
  const power = endpoint('power')
  const current = api && endpoint('current')
  let pending = !!api
  const completed =
    api &&
    recentFor(api, place, signal, previous)
      .catch(() => null)
      .finally(() => {
        pending = false
      })
  const live = cached
    ? previous.weather
    : current
      ? currentFor(current, place, signal)
      : forecast(place, AbortSignal.any([signal, AbortSignal.timeout(8500)]), !!api)
  let ready = false
  async function history() {
    const old = previous?.older ?? (await pack)?.older ?? []
    if (signal.aborted) return []
    const range = powerWindow(now)
    const reuse =
      (previous?.full ?? true) &&
      old.length >= 304 &&
      old.at(-1).date >= (power ? range.end : shiftDate(now, -92))
    const result = reuse ? old : await historyFor(place, range, signal, power).catch(() => [])
    ready = true
    return result
  }
  const prior = history()
  let weather = await live
  signal.throwIfAborted()
  const loaded = cached ? previous.loaded : current ? Date.now() : requested
  if (api) {
    if (pending && progress)
      progress(join(place, weather, [{ ...weather.outlook[0], source: 'Open-Meteo' }], [], loaded))
    const result = await completed
    signal.throwIfAborted()
    const matches =
      result?.timezone === weather.timezone && validRecent(result.history, weather.outlook[0].date)
    weather = { ...weather, history: matches ? result.history : [] }
  }
  const recent = [...weather.history, weather.outlook[0]].map((d) => ({
    ...d,
    source: 'Open-Meteo',
    wind: Number.isFinite(d.wind) ? d.wind / 3.6 : null,
  }))
  if (recent.length === 1) return join(place, weather, recent, [], loaded)
  const partial = !ready && progress ? join(place, weather, recent, [], loaded) : null
  if (partial) progress(partial)
  let older = await prior
  const end = shiftDate(recent[0].date, -1)
  if (!power && older.length && older.at(-1).date < end) {
    const tail = await archive(place, shiftDate(older.at(-1).date, 1), end, signal).catch(() => [])
    older = [...older, ...tail].slice(-306)
  }
  signal.throwIfAborted()
  if (!older.length && partial) return partial
  return join(place, weather, recent, older, loaded)
}
