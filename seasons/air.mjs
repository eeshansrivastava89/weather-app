// Portable atmospheric state. Distances and visibility in metres, wind in
// km/h, humidity in percent and particle concentrations in micrograms/m³.
import { clamp } from '../clock/math.mjs'

// Art direction only. These weights never enter the observations or stories.
export const atmosphereSettings = Object.freeze({
  foreground: 0.75,
  neighborhood: 0.45,
  landmark: 0.35,
  remoteWeight: 0.25,
  reliefMetres: 1000,
  overcastStart: 0.55,
  overcastFull: 0.96,
})

export function cloudDeck(cloud) {
  const { overcastStart, overcastFull } = atmosphereSettings
  const t = clamp((cloud - overcastStart) / (overcastFull - overcastStart))
  return t * t * (3 - 2 * t)
}

export function airAt(series, date, current, timezone, now = Date.now(), relief = 0) {
  if (!series || series.timezone !== timezone) return null
  const time = current ? current.time.slice(0, 13) + ':00' : date + 'T12:00'
  if (!time.startsWith(date + 'T') || (current && date !== series.through)) return null
  const row = series.hours?.[time]
  if (!row) return null
  const obs = current ? series.latest : row.report
  const age = now - obs?.at
  const skew = obs && (current ? age : Math.abs(Date.parse(obs.time + 'Z') - Date.parse(time + 'Z')))
  const tolerance = current ? 75 * 60000 : 30 * 60000
  const far = obs?.distance / 20000
  const elevation = Math.abs(obs?.elevation - series.elevation) / 150
  const report =
    obs && far >= 0 && far <= 1 && elevation <= 1 &&
    obs.time?.slice(0, 10) === date && skew >= 0 && skew <= tolerance
      ? obs
      : null
  const air = atmosphere(row, report, time)
  if (air?.source !== 'station') return air

  // A distant airport can be in another valley. Visible relief is a
  // caution flag, not a claim that a ridge lies between the two points.
  const rugged = clamp(relief / atmosphereSettings.reliefMetres)
  const local = (1 - far * (1 - atmosphereSettings.remoteWeight)) *
    (1 - 0.55 * rugged * far) * (1 - 0.35 * elevation) * (1 - 0.25 * skew / tolerance)
  const modeled = Number.isFinite(row.visibility) && row.visibility >= 0 ? row.visibility : null
  // Blend light, never kilometres. Agreement yields the same extinction
  // regardless of the station weight. Missing model data leaves base ink.
  const modelStrength = modeled == null ? 0 : extinction(modeled)
  const disagreement = Math.abs(modelStrength - air.strength)
  const weight = local * (1 - 0.5 * far * disagreement)
  air.stationWeight = weight
  air.modelVisibility = modeled
  air.strength = modelStrength + weight * (air.strength - modelStrength)
  const moisture = moistureOf(row.humidity, [45, 48].includes(row.code) || row.code >= 51)
  air.moisture = moisture + weight * (air.moisture - moisture)
  air.warm = warmth(row, air.moisture, /DU|SA|DS|SS/.test(report.codes) ? weight : 0)
  return air
}

const moistureOf = (humidity, wet) => wet ? 1 : clamp(((humidity ?? 65) - 65) / 35)
const extinction = (visibility) => 1 - Math.exp(-3000 / Math.max(visibility, 50))
const warmth = (row, moisture, dust) =>
  Math.max(dust, clamp((row.dust ?? 0) / 180 + (row.pm ?? 0) / 120)) * (1 - moisture)

export function atmosphere(row, report = null, time = null) {
  // At common reporting limits a reading may be a lower bound. Keep
  // longer model ranges where available, rather than inventing a fog bank.
  const station = report && Number.isFinite(report.visibility) && report.visibility >= 0
  const modeled = Number.isFinite(row.visibility) && row.visibility >= 0
  if (!station && !modeled) return null
  const use = station && (!report.limit || !modeled || row.visibility <= report.visibility)
  const visibility = use ? report.visibility : row.visibility
  const codes = station ? report.codes || '' : ''
  const fog = station ? /FG/.test(codes) : [45, 48].includes(row.code)
  const wet = station ? /RA|SN|DZ|GR|PL/.test(codes) : row.code >= 51
  const dust = /(DU|SA|DS|SS)/.test(codes)
  const kind = fog
    ? 'Fog'
    : wet
      ? 'Precipitation'
      : dust
        ? 'Dust or sand'
        : codes.includes('FU')
          ? 'Smoke'
          : codes.includes('BR')
            ? 'Mist'
            : codes.includes('HZ')
              ? 'Haze'
              : null
  const humidity = report?.humidity ?? row.humidity
  const wind = report?.wind ?? row.wind
  const strength = extinction(visibility)
  const moisture = moistureOf(humidity, fog || wet)
  // Color cues only. PM and optical depth do not supply visibility, or
  // identify a pollution source. A clear view cannot turn opaque from PM.
  const warm = warmth(row, moisture, dust ? 1 : 0)
  return {
    time,
    visibility,
    report,
    source: use ? 'station' : 'model',
    kind,
    humidity,
    wind,
    layer: row.layer,
    pm: row.pm,
    dust: row.dust,
    aod: row.aod,
    strength,
    moisture,
    warm,
  }
}

// Approximate optical range at 5% transmission. Beyond the modeled mixing
// height retain a thin background layer. This is an artistic vertical profile,
// not evidence of a temperature inversion.
export function transmission(air, distance, rise = 0) {
  if (!air || !(distance > 0)) return 1
  const fraction = air.layer > 0 && rise > air.layer ? 0.2 + (0.8 * air.layer) / rise : 1
  const path = -Math.log(20) * distance * fraction
  const light = Math.exp(path / Math.max(50, air.visibility))
  if (air.stationWeight == null || air.stationWeight === 1 || air.visibility === air.modelVisibility) return light
  const model = air.modelVisibility == null ? 1 : Math.exp(path / Math.max(50, air.modelVisibility))
  return model + air.stationWeight * (light - model)
}

// Compress contrast loss across the mapped neighborhood. These floors
// apply before the usual perspective, materials and window textures.
export function streetContrast(air, map, y) {
  if (!air) return 1
  const { foreground, neighborhood } = atmosphereSettings
  const depth = clamp((72 - y) / 120)
  const floor = depth <= 0.5
    ? foreground + (neighborhood - foreground) * 2 * depth
    : neighborhood * (1 - 1.45 * (depth - 0.5))
  const light = transmission(air, streetDepth(map, y)) ** 0.27
  return floor + (1 - floor) * light
}

export function streetDepth(map, y) {
  return Math.max(0, ((72 - y) * map.range) / 48)
}

// Keep the base feed immutable. The cached NASA series is also the fallback
// for a missing day or a partial archive. Never replace current conditions.
export function refineHistory(data) {
  const { air, place, weather } = data
  if (
    !air?.hours ||
    air.timezone !== weather?.timezone ||
    air.point?.latitude !== place.latitude ||
    air.point?.longitude !== place.longitude ||
    air.through !== data.days.at(-1).date
  )
    return air ? { ...data, air: null } : data
  const samples = data.samples.map((row) => {
    if (row.date >= air.through) return row
    const hour = air.hours[row.date + 'T12:00']
    if (!hour) return row
    const { temperature, cloud, precip, code } = hour
    const result = { ...row }
    if (
      row.source === 'NASA POWER' &&
      temperature &&
      [temperature.low, temperature.t, temperature.high].every(Number.isFinite) &&
      temperature.low <= temperature.t &&
      temperature.t <= temperature.high
    ) {
      result.t = temperature.t
      result.high = temperature.high
      result.low = temperature.low
      result.temperatureSource = 'Open-Meteo archive'
    }
    if (Number.isFinite(cloud) && cloud >= 0 && cloud <= 100) result.noonCloud = cloud / 100
    if (Number.isFinite(precip) && precip >= 0 && Number.isFinite(code))
      result.noonPrecip = { mm: precip, code }
    return result
  })
  return { ...data, samples, days: samples.slice(-data.days.length) }
}
