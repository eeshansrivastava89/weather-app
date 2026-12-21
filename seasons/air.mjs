// Portable atmospheric state. Distances and visibility in metres, wind in
// km/h, humidity in percent and particle concentrations in micrograms/m³.
// Accept a matching time only. Never carry a nearby day across a gap.
export function airAt(series, date, current, timezone, now = Date.now()) {
  if (!series || series.timezone !== timezone) return null
  const time = current ? current.time.slice(0, 13) + ':00' : date + 'T12:00'
  if (!time.startsWith(date + 'T') || (current && date !== series.through)) return null
  const row = series.hours?.[time]
  if (!row) return null
  const obs = current ? series.latest : row.report
  const age = now - obs?.at
  const report =
    obs &&
    obs.distance <= 20000 &&
    Math.abs(obs.elevation - series.elevation) <= 150 &&
    (current
      ? obs.time.slice(0, 10) === date && age >= 0 && age <= 75 * 60000
      : obs.time.slice(0, 10) === date &&
        Math.abs(Date.parse(obs.time + 'Z') - Date.parse(time + 'Z')) <= 1800000)
      ? obs
      : null
  return atmosphere(row, report, time)
}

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
  const strength = 1 - Math.exp(-3000 / Math.max(visibility, 50))
  const moisture = fog || wet ? 1 : humidity == null ? 0 : Math.max(0, Math.min(1, (humidity - 65) / 35))
  // Color cues only. PM and optical depth do not supply visibility, or
  // identify a pollution source. A clear view cannot turn opaque from PM.
  const warm = (dust ? 1 : Math.min(1, (row.dust ?? 0) / 180 + (row.pm ?? 0) / 120)) * (1 - moisture)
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
  return Math.exp((-Math.log(20) * distance * fraction) / Math.max(50, air.visibility))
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
