const conditions = {
  0: 'Clear',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Rime fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Heavy drizzle',
  56: 'Freezing drizzle',
  57: 'Freezing drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  66: 'Freezing rain',
  67: 'Freezing rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Light showers',
  81: 'Showers',
  82: 'Heavy showers',
  85: 'Snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Storm with hail',
  99: 'Storm with hail',
}
export const condition = (code) => conditions[code] ?? '—'
export async function json(url, signal, cache = 'default') {
  const response = await fetch(url, { signal, cache })
  if (response.status === 429) {
    const detail = await response.json().catch(() => null)
    const error = Error('Weather request limit reached.')
    error.limit = /daily/i.test(detail?.reason ?? '') ? 'daily' : 'temporary'
    throw error
  }
  if (!response.ok)
    throw Error(
      response.status === 404 ? 'ZIP code not found.' : 'Weather service returned ' + response.status + '.',
    )
  return response.json()
}

export async function locations(query, signal) {
  const text = query.trim()
  if (/^\d{5}$/.test(text)) {
    const result = await json('https://api.zippopotam.us/us/' + text, signal)
    const matches = (result.places ?? []).map((p) => ({
      place: p['place name'] + ', ' + p['state abbreviation'],
      zip: text,
      latitude: Number(p.latitude),
      longitude: Number(p.longitude),
    }))
    return matches.filter(validPoint)
  }
  const [name, ...regions] = text.split(',').map((s) => s.trim())
  if (name.length < 2) throw Error('Enter at least two letters or a five-digit US ZIP.')
  const result = await json(
    'https://geocoding-api.open-meteo.com/v1/search?' +
      new URLSearchParams({ name, count: 40, language: 'en' }),
    signal,
  )
  const normalize = (s) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
  return (result.results ?? [])
    .filter(validPoint)
    .filter((r) =>
      regions.every((part) =>
        [r.admin1, r.country, r.country_code]
          .filter(Boolean)
          .some((value) => normalize(value).includes(normalize(part))),
      ),
    )
    .slice(0, 12)
    .map((r) => ({
      place: [...new Set([r.name, r.admin1, r.country].filter(Boolean))].join(', '),
      latitude: r.latitude,
      longitude: r.longitude,
    }))
}
const validPoint = (p) =>
  Number.isFinite(p.latitude) &&
  Number.isFinite(p.longitude) &&
  Math.abs(p.latitude) <= 90 &&
  Math.abs(p.longitude) <= 180

const todayFields = 'temperature_2m_mean,temperature_2m_min,temperature_2m_max,precipitation_sum'
const historyFields = todayFields + ',weather_code,wind_speed_10m_mean,cloud_cover_mean'
const api = 'https://api.open-meteo.com/v1/forecast?'
// Omitting current fields changed historical rain and temperature in parity
// tests. Match the original selection and discard current before storage.
const currentFields = 'temperature_2m,weather_code,precipitation,wind_speed_10m,cloud_cover,is_day'

export function recentURL({ latitude, longitude }) {
  return (
    api +
    new URLSearchParams({
      latitude,
      longitude,
      timezone: 'auto',
      past_days: 90,
      forecast_days: 0,
      current: currentFields,
      daily: historyFields,
    })
  )
}

export function forecastURL(p, todayOnly = false) {
  const params = new URLSearchParams({
    latitude: p.latitude,
    longitude: p.longitude,
    timezone: 'auto',
    past_days: todayOnly ? 0 : 90,
    forecast_days: 1,
    current: currentFields,
    daily: todayOnly ? todayFields : historyFields,
  })
  return api + params
}

export async function forecast(p, signal, todayOnly = false) {
  const data = await json(forecastURL(p, todayOnly), signal, 'no-store')
  return {
    ...parseForecast(data, p.place, p.zip),
    latitude: p.latitude,
    longitude: p.longitude,
  }
}

export function dailyRows(daily) {
  return daily.time.map((date, i) => ({
    date,
    t: daily.temperature_2m_mean?.[i],
    low: daily.temperature_2m_min?.[i],
    high: daily.temperature_2m_max?.[i],
    rain: daily.precipitation_sum?.[i],
    wind: daily.wind_speed_10m_mean?.[i],
    code: daily.weather_code?.[i],
    cloud: Number.isFinite(daily.cloud_cover_mean?.[i]) ? daily.cloud_cover_mean[i] / 100 : null,
  }))
}

export function parseForecast(
  { current, daily, timezone, utc_offset_seconds: offset },
  place,
  zip,
  now = new Date(),
) {
  if (!daily?.time || !current?.time || !timezone) throw Error('Incomplete forecast response.')
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(now)
  if (date !== current.time.slice(0, 10)) throw Error('The service returned an out-of-date forecast.')
  const rows = dailyRows(daily)
  const history = rows.filter((r) => r.date < date),
    outlook = rows.filter((r) => r.date >= date)
  if (outlook[0]?.date !== date || !Number.isFinite(current.temperature_2m))
    throw Error('Current conditions unavailable.')
  return { place, zip, current, timezone, offset, history, outlook }
}

export const shiftDate = (date, n) => new Date(Date.parse(date) + 86400000 * n).toISOString().slice(0, 10)

export function validRecent(rows, today) {
  return (
    Array.isArray(rows) &&
    rows.length === 90 &&
    rows.every(
      (d, i) =>
        d?.date === shiftDate(today, i - 90) &&
        [d.t, d.low, d.high, d.rain, d.wind, d.cloud].every(Number.isFinite) &&
        d.low <= d.high &&
        d.rain >= 0 &&
        d.wind >= 0 &&
        d.cloud >= 0 &&
        d.cloud <= 1 &&
        Number.isInteger(d.code) &&
        d.code >= 0 &&
        d.code <= 99,
    )
  )
}

const units = {
  time: 'iso8601',
  temperature_2m_mean: '°C',
  temperature_2m_min: '°C',
  temperature_2m_max: '°C',
  precipitation_sum: 'mm',
  weather_code: 'wmo code',
  wind_speed_10m_mean: 'km/h',
  cloud_cover_mean: '%',
}

export function parseRecent(doc) {
  const { timezone, daily, daily_units } = doc
  if (
    !timezone ||
    !Object.entries(units).every(
      ([field, unit]) => daily_units?.[field] === unit && daily?.[field]?.length === 90,
    )
  )
    throw Error('Unexpected recent weather metadata')
  const rows = dailyRows(daily)
  if (!validRecent(rows, new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(new Date())))
    throw Error('Invalid recent weather')
  return rows
}

export const intervalMs = 15 * 60 * 1000
export const intervalStart = (now = Date.now()) => Math.floor(now / intervalMs) * intervalMs

// The local clock repeats an hour in autumn. Use the source offset for the
// absolute instant, and check the named zone independently for that instant.
export function currentInterval({ time, interval }, timezone, offset, now = Date.now()) {
  if (typeof time !== 'string' || interval !== 900 || !timezone || !Number.isInteger(offset)) return false
  const start = intervalStart(now)
  if (Date.parse(time + ':00Z') - offset * 1000 !== start) return false
  const wall = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(start)
  const local = Object.fromEntries(wall.map((p) => [p.type, p.value]))
  return time === local.year + '-' + local.month + '-' + local.day + 'T' + local.hour + ':' + local.minute
}

const currentUnits = {
  time: 'iso8601',
  interval: 'seconds',
  temperature_2m: '°C',
  weather_code: 'wmo code',
  precipitation: 'mm',
  wind_speed_10m: 'km/h',
  cloud_cover: '%',
  is_day: '',
}

// Shared and direct recovery paths apply the same checks. Only accept the
// current interval and today's estimates from the original six + four fields.
export function parseCurrent(doc, now = Date.now()) {
  const { current: c, timezone, utc_offset_seconds: offset, daily } = doc
  if (!c || !timezone || !Number.isInteger(offset) || c.interval !== 900 || !c.time)
    throw Error('Incomplete current conditions.')
  if (!currentInterval(c, timezone, offset, now)) {
    // Allow quick recovery at rollover without sustained rapid polling when
    // a provider remains behind for several minutes.
    const seconds = (now - intervalStart(now)) / 1000
    const delay = seconds < 60 ? 20 : seconds < 300 ? 60 : 180
    throw Object.assign(Error('Waiting for current conditions.'), {
      status: 503,
      retry: Math.min(delay, Math.ceil(900 - seconds)),
      reason: 'Waiting for current conditions.',
    })
  }
  if (
    !Object.entries(currentUnits).every(([field, unit]) => doc.current_units?.[field] === unit) ||
    !['time', ...todayFields.split(',')].every(
      (field) => doc.daily_units?.[field] === units[field] && daily?.[field]?.length === 1,
    ) ||
    ![c.temperature_2m, c.precipitation, c.wind_speed_10m, c.cloud_cover].every(Number.isFinite) ||
    c.precipitation < 0 ||
    c.wind_speed_10m < 0 ||
    c.cloud_cover < 0 ||
    c.cloud_cover > 100 ||
    !Number.isInteger(c.weather_code) ||
    !Object.hasOwn(conditions, c.weather_code) ||
    ![0, 1].includes(c.is_day)
  )
    throw Error('Invalid current conditions.')
  const [today] = dailyRows(daily)
  if (
    today.date !== c.time.slice(0, 10) ||
    ![today.t, today.low, today.high, today.rain].every(Number.isFinite) ||
    today.low > today.high ||
    today.rain < 0
  )
    throw Error('Invalid daily estimates.')
  return { current: c, timezone, offset, history: [], outlook: [today] }
}
