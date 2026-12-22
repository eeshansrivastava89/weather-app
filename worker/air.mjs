import stations from './stations.json' with { type: 'json' }
import { coordinates } from './point.mjs'
import { shiftDate } from '../clock/feed.mjs'

const weather = 'https://historical-forecast-api.open-meteo.com/v1/forecast'
const particles = 'https://air-quality-api.open-meteo.com/v1/air-quality'
const airport = 'https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py'
const hour = 3600000
export function airQuery(url) {
  const point = coordinates(url)
  return { kind: 'air', point, key: ['air-v3', point.latitude, point.longitude].join('/') }
}

export function nearby(point, elevation, sites = stations) {
  if (!Number.isFinite(elevation)) return []
  const rad = Math.PI / 180
  const candidates = []
  for (const [id, lat, lon, z] of sites) {
    if (Math.abs(lat - point.latitude) > 0.181 || Math.abs(z - elevation) > 150) continue
    const a =
      Math.sin(((lat - point.latitude) * rad) / 2) ** 2 +
      Math.cos(lat * rad) *
        Math.cos(point.latitude * rad) *
        Math.sin(((lon - point.longitude) * rad) / 2) ** 2
    const distance = 12742000 * Math.asin(Math.sqrt(a))
    if (distance <= 20000) candidates.push({ id, distance: Math.round(distance), elevation: z })
  }
  return candidates.sort((a, b) => a.distance - b.distance).slice(0, 2)
}

function clock(zone) {
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  return (ms) => format.format(ms).replace(' ', 'T')
}

const valid = (n, max) => (Number.isFinite(n) && n >= 0 && n <= max ? n : null)

// Parse just the fixed numeric columns and METAR weather groups requested below.
// Never treat missing visibility as clear. Keep observation and model provenance apart.
export function reports(csv, station, zone, now) {
  const local = clock(zone)
  const rows = {}
  let latest
  for (const line of csv.split(/\r?\n/)) {
    const [id, stamp, mi, wx, rh, knots] = line.split(',')
    if (
      id !== station.id ||
      !/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(stamp) ||
      !/^\d+(\.\d+)?$/.test(mi) ||
      valid(+mi, 100) == null
    )
      continue
    const at = Date.parse(stamp.replace(' ', 'T') + ':00Z')
    if (!Number.isFinite(at) || at > now) continue
    const time = local(at)
    const report = {
      id,
      at,
      time,
      distance: station.distance,
      elevation: station.elevation,
      visibility: Math.round(+mi * 1609.344),
      limit: +mi === 10 || +mi === 6.21,
      codes: /^[A-Z +\-]{1,32}$/.test(wx) && wx !== 'M' ? wx : '',
      humidity: rh ? valid(+rh, 100) : null,
      wind: knots ? valid(+knots * 1.852, 400) : null,
    }
    if (now - at <= 75 * 60000 && (!latest || at > latest.at)) latest = report
    const diff = Math.abs(+time.slice(11, 13) * 60 + +time.slice(14) - 720)
    const key = time.slice(0, 10) + 'T12:00'
    if (diff <= 30 && (!rows[key] || rows[key].diff > diff)) rows[key] = { diff, report }
  }
  return { rows, latest }
}

// Treat all three temperatures as one record. Never combine a regional
// minimum with a different model's maximum or synthesize missing values.
function temperatures(doc) {
  const { daily: d, daily_units: u } = doc
  const result = new Map()
  const fields = ['temperature_2m_min', 'temperature_2m_mean', 'temperature_2m_max']
  if (
    !Array.isArray(d?.time) ||
    u?.time !== 'iso8601' ||
    !fields.every((k) => u[k] === '°C' && Array.isArray(d[k]) && d[k].length === d.time.length)
  )
    return result
  for (const [i, date] of d.time.entries()) {
    const [low, t, high] = fields.map((k) => d[k][i])
    if ([low, t, high].every(Number.isFinite) && low >= -100 && high <= 65 && low <= t && t <= high)
      result.set(date, { low, t, high })
  }
  return result
}

export function modelRows(doc, aerosol, through) {
  const hours = weatherRows(doc, through)
  addParticles(hours, aerosol, doc.timezone)
  return hours
}

function weatherRows(doc, through) {
  const hours = {}
  const w = doc.hourly,
    u = doc.hourly_units
  if (
    !Array.isArray(w?.time) ||
    u?.time !== 'iso8601' ||
    u.visibility !== 'm' ||
    w.time.length !== w.visibility?.length
  )
    throw Error('Invalid visibility feed')
  const daily = temperatures(doc)
  for (const [i, time] of w.time.entries()) {
    if (!/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):00$/.test(time)) continue
    const day = time.slice(0, 10)
    if (day > through || (day !== through && !time.endsWith('T12:00'))) continue
    hours[time] = {
      ...(day < through && daily.has(day) ? { temperature: daily.get(day) } : {}),
      cloud: u.cloud_cover === '%' ? valid(w.cloud_cover?.[i], 100) : null,
      precip: u.precipitation === 'mm' ? valid(w.precipitation?.[i], 500) : null,
      visibility: valid(w.visibility[i], 300000),
      humidity: u.relative_humidity_2m === '%' ? valid(w.relative_humidity_2m?.[i], 100) : null,
      wind: u.wind_speed_10m === 'km/h' ? valid(w.wind_speed_10m?.[i], 500) : null,
      layer: u.boundary_layer_height === 'm' ? valid(w.boundary_layer_height?.[i], 15000) : null,
      code: u.weather_code === 'wmo code' ? valid(w.weather_code?.[i], 99) : null,
    }
  }
  return hours
}

function addParticles(hours, aerosol, timezone) {
  const a = aerosol && aerosol.timezone === timezone ? aerosol.hourly : null
  const units = aerosol?.hourly_units
  const index = new Map()
  if (units?.time === 'iso8601' && Array.isArray(a?.time)) a.time.forEach((t, i) => index.set(t, i))
  for (const [time, row] of Object.entries(hours)) {
    const j = index.get(time)
    const particle = (key, unit, max) => (j != null && units[key] === unit ? valid(a[key]?.[j], max) : null)
    row.pm = particle('pm2_5', 'μg/m³', 10000)
    row.dust = particle('dust', 'μg/m³', 50000)
    row.aod = particle('aerosol_optical_depth', '', 20)
  }
}

// Reuse completed noons. Refresh yesterday and today and fill any intervening days.
// The separate air cache can be missing without blocking the dial or live weather.
export async function fetchAir({ point }, previous, upstream, observe, now = Date.now()) {
  const prior =
    previous && previous.point.latitude === point.latitude && previous.point.longitude === point.longitude
      ? previous
      : null
  const elapsed = prior
    ? Date.parse(clock(prior.timezone)(now).slice(0, 10)) - Date.parse(prior.through)
    : Infinity
  const past = elapsed >= 0 ? Math.min(364, 1 + Math.floor(elapsed / 86400000)) : 364
  const query = new URLSearchParams({ ...point, timezone: 'auto', past_days: past, forecast_days: 1 })
  // A cold year can take longer than a daily refresh. Give that one
  // background transfer room to finish without repeating a full year query.
  const options = {
    redirect: 'manual',
    headers: { 'Accept-Encoding': 'gzip' },
    signal: AbortSignal.timeout(past === 364 ? 38000 : 25000),
  }
  const weatherRequest = upstream(
    weather +
      '?hourly=visibility,relative_humidity_2m,wind_speed_10m,weather_code,boundary_layer_height,cloud_cover,precipitation&daily=temperature_2m_min,temperature_2m_mean,temperature_2m_max&' +
      query,
    options,
  )
  const aerosolRequest = upstream(
    particles + '?hourly=pm2_5,dust,aerosol_optical_depth&domains=cams_global&' + query,
    {
      ...options,
      signal: AbortSignal.timeout(12000),
    },
  ).catch(() => null)
  const doc = await weatherRequest.catch((error) => {
    // Preserve a provider's explicit Retry-After. The Dataset stores
    // this pause for the affected air key only, including transport resets.
    if (error?.retry) throw error
    throw { status: 502, retry: 120, reason: 'Weather archive unavailable.' }
  })
  const timezone = doc.timezone
  if (!timezone) throw Error('Missing local time zone')
  const through = clock(timezone)(now).slice(0, 10)
  const hours = weatherRows(doc, through)
  if (!hours[through + 'T12:00'] || Object.keys(hours).length < past + 1) throw Error('Missing air history')
  const sites = nearby(point, doc.elevation)
  const first = shiftDate(through, -364)
  let latest
  let stationRetry = false
  // Only validated weather supplies the station elevation. Once we have it,
  // stations and aerosols are independent. Keep both original rate gates.
  let stationRequest
  if (sites.length) {
    const date = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z'
    const url =
      airport +
      '?' +
      new URLSearchParams({
        station: sites.map((s) => s.id).join(','),
        sts: date(now - (prior?.stationRetry ? 366 : past + 2) * 24 * hour),
        ets: date(now),
        data: 'vsby,wxcodes,relh,sknt',
        tz: 'Etc/UTC',
        format: 'onlycomma',
        latlon: 'no',
        elev: 'no',
        missing: 'M',
        report_type: 3,
      })
    stationRequest = observe(url).catch(() => null)
  }
  const [aerosol, csv] = await Promise.all([aerosolRequest, stationRequest])
  addParticles(hours, aerosol, timezone)
  if (sites.length) {
    stationRetry = !csv
    if (csv)
      for (const site of sites) {
        const obs = reports(csv, site, timezone, now)
        latest ??= obs.latest
        for (const [key, row] of Object.entries(obs.rows)) {
          if (
            key >= first &&
            key < through &&
            !hours[key] &&
            prior?.stationRetry &&
            prior.timezone === timezone &&
            prior.hours[key]
          )
            hours[key] = { ...prior.hours[key] }
          if (hours[key]) hours[key].report ??= row.report
        }
      }
  }
  if (prior?.timezone === timezone)
    for (const [key, row] of Object.entries(prior.hours)) {
      if (key < first || key >= through || !key.endsWith('T12:00')) continue
      if (!hours[key]) hours[key] = row
      else if (!hours[key].report && row.report) hours[key].report = row.report
    }
  return {
    point,
    through,
    timezone,
    hours,
    latest,
    sites,
    stationRetry,
    elevation: doc.elevation,
    fetched: new Date(now).toISOString(),
  }
}

export function airHit(meta, now = Date.now()) {
  const age = now - Date.parse(meta?.fetched)
  return age >= 0 && age < hour && meta.through === clock(meta.timezone)(now).slice(0, 10)
}
