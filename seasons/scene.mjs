// Portable scene v1. The map uses a fixed 400-unit projection independent
// of the display. The ground plan underneath it remains in local metres.
import { storyContext } from './story.mjs'
import { landscapeVersion } from './ground.mjs'

const rad = Math.PI / 180

// Same declination for the clock and sky. At sunrise the top of the
// disk is visible with its center about 0.833° below a level horizon.
export function daylight(latitude, date) {
  const { tilt } = solarTerms(date + 'T12:00')
  const lat = latitude * rad
  const cosine = (Math.sin(-0.833 * rad) - Math.sin(lat) * Math.sin(tilt)) / (Math.cos(lat) * Math.cos(tilt))
  return (24 / Math.PI) * Math.acos(Math.max(-1, Math.min(1, cosine)))
}
function solarTerms(time) {
  const year = Number(time.slice(0, 4))
  const start = Date.UTC(year, 0, 1)
  const days = (Date.UTC(year + 1, 0, 1) - start) / 86400000
  const local = Date.parse(time + ':00Z')
  const phase = (2 * Math.PI * ((local - start) / 86400000 - 0.5)) / days
  const cos = (k) => Math.cos(k * phase)
  const sin = (k) => Math.sin(k * phase)
  const eq =
    229.18 * (0.000075 + 0.001868 * cos(1) - 0.032077 * sin(1) - 0.014615 * cos(2) - 0.040849 * sin(2))
  const tilt =
    0.006918 -
    0.399912 * cos(1) +
    0.070257 * sin(1) -
    0.006758 * cos(2) +
    0.000907 * sin(2) -
    0.002697 * cos(3) +
    0.00148 * sin(3)
  return { local, tilt, eq }
}

// NOAA fractional-year approximation, geometric elevation without refraction.
// https://gml.noaa.gov/grad/solcalc/solareqns.PDF
export function sunlight(latitude, longitude, bearing, time, offset) {
  if (![latitude, longitude, bearing, offset].every(Number.isFinite)) return null
  const { tilt, eq, local } = solarTerms(time)
  if (!Number.isFinite(local)) return null
  const minutes = (local % 86400000) / 60000 + eq + 4 * longitude - offset / 60
  const angle = (minutes / 4 - 180) * rad
  const lat = latitude * rad
  const east = -Math.sin(angle) * Math.cos(tilt)
  const north = Math.cos(lat) * Math.sin(tilt) - Math.sin(lat) * Math.cos(tilt) * Math.cos(angle)
  const up = Math.sin(lat) * Math.sin(tilt) + Math.cos(lat) * Math.cos(tilt) * Math.cos(angle)
  const azimuth = (Math.atan2(east, north) / rad + 360) % 360
  const elevation = Math.atan2(up, Math.hypot(east, north)) / rad
  const right = east * Math.cos(bearing * rad) - north * Math.sin(bearing * rad)
  const forward = north * Math.cos(bearing * rad) + east * Math.sin(bearing * rad)
  return { time, offset, azimuth, elevation, right, forward }
}

// Resolve the historical local noon offset, including half-hour zones and DST.
// Never reuse today's UTC offset across the year.
function noonOffset(zone) {
  if (!zone) return () => null
  const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
  function offset(ms) {
    const name = format.formatToParts(ms).find((v) => v.type === 'timeZoneName').value
    if (name === 'GMT') return 0
    const m = /^GMT([+-])(\d\d):(\d\d)$/.exec(name)
    return m ? (m[1] === '-' ? -1 : 1) * (m[2] * 3600 + m[3] * 60) : null
  }
  return (date) => {
    const noon = Date.parse(date + 'T12:00Z')
    const guess = offset(noon)
    return guess == null ? null : offset(noon - guess * 1000)
  }
}

export function sceneOf(data, states) {
  const { place, weather, frame, seed, city, terrain, rises, distances, map, profile } = data
  const { latitude, longitude } = place
  const offset = noonOffset(weather?.timezone)
  const days = data.days.map((row, i) => {
    const { date, t, low, high, rain, wind, cloud, source } = row
    const now = i === data.days.length - 1 ? weather?.current : null
    const sun = sunlight(
      latitude,
      longitude,
      frame.bearing,
      now?.time ?? date + 'T12:00',
      now ? weather.offset : offset(date),
    )
    return {
      date,
      source,
      temperatureSource: row.temperatureSource ?? source,
      ...(row.noonCloud != null ? { noonCloud: row.noonCloud } : {}),
      ...(row.noonPrecip ? { noonPrecip: row.noonPrecip } : {}),
      reading: { t, low, high, rain, wind: wind ?? null, cloud: cloud ?? null },
      current: now
        ? {
            time: now.time,
            t: now.temperature_2m,
            rain: now.precipitation,
            interval: now.interval,
            wind: now.wind_speed_10m,
            cloud: now.cloud_cover,
            code: now.weather_code,
          }
        : null,
      ...states[i],
      sun,
      night: now ? states[i].night : sun ? sun.elevation < -0.83 : false,
    }
  })
  const credits = [
    ...new Set(days.map((day) => day.source).filter(Boolean)),
    days.some((d) => d.temperatureSource !== d.source || d.noonCloud != null || d.noonPrecip) &&
      'Open-Meteo historical forecasts',
    map && 'OpenFreeMap © OpenMapTiles © OpenStreetMap contributors',
    map?.landmarks?.some(item=>item.qid) && 'Wikimedia linked data / Wikidata and QRank (CC0) · ' + (map.landmarkEdition || 'partial coverage'),
    map?.cover && 'ESA WorldCover 2021 / modified Copernicus Sentinel data',
    map?.ground?.architecture && 'Overture Maps Foundation buildings ' +
      map.ground.architecture.release + ' / © OpenStreetMap contributors (ODbL 1.0)',
    map?.ground?.infill && 'Overture Maps Foundation buildings ' + map.ground.infill.release +
      ' / Google Open Buildings and Microsoft ML Buildings (ODbL 1.0) · estimated outlines',
    map?.ground?.heightSource && 'EC JRC GHS-BUILT-H 2018 (CC BY 4.0)',
    terrain && 'Mapzen',
    profile && 'NASA MODIS 2025',
    (frame.target || frame.district?.source === 'Natural Earth') && 'GeoNames / Natural Earth',
    !frame.target && frame.district && frame.district.source !== 'Natural Earth' && 'GeoNames',
  ].filter(Boolean)
  return {
    version: 1,
    models: { geography: landscapeVersion, growth: 1, snow: 1, visibility: 3, solar: 2 },
    place: { name: place.place, latitude, longitude, timezone: weather?.timezone ?? null },
    geometry: {
      frame: {
        point: { latitude: frame.point.latitude, longitude: frame.point.longitude },
        target: frame.target,
        ...(frame.district ? { district: frame.district } : {}),
        bearing: frame.bearing,
        range: frame.range,
      },
      seed,
      city,
      terrain,
      rises,
      distances,
      map,
    },
    ...(days.some((d) => d.temperatureSource !== d.source) && Number.isFinite(data.air?.elevation)
      ? { modelElevation: data.air.elevation }
      : {}),
    historyStart: data.samples[0].date,
    assumptions: {
      light:
        'Local noon for daily records, local sample time for current readings. Compressed angles and shadows.',
      snow: 'Town cover index (0–1) and separate modeled ridge cover in 100 m bands. Neither measures depth. Current readings use the last completed day.',
      vegetation: 'Seasonal estimate from recent weather and available 2025 MODIS data.',
      visibility: 'Station or hourly model for readings. Drawing blends their light by separation, time, relief and agreement. Nearby forms retain contrast.',
    },
    units: {
      t: '°C',
      noonCloud: 'fraction',
      noonPrecip: 'mm in the hour ending at local noon, WMO code',
      modelElevation: 'm above sea level',
      rain: 'mm',
      wind: 'm/s daily, km/h current and air',
      cloud: 'fraction daily, % current',
      visibility: 'm',
      relief: 'm above location',
      angles: 'degrees',
      offset: 'seconds east of UTC',
    },
    credits,
    airSources: { station: 'Iowa Environmental Mesonet', model: 'Open-Meteo', aerosols: 'CAMS ENSEMBLE' },
    gaps: [
      !map && 'map',
      map && map.count < 4 && 'some map tiles',
      !terrain && 'terrain',
      !map?.cover && 'land cover',
      profile?.low == null && 'satellite greenness',
    ].filter(Boolean),
    days,
  }
}

// A frame contains everything needed to paint one day, even if its
// neighboring days are removed. No fetch, clock, DOM or playback state.
export function frameAt(scene, date, { story = false, air } = {}) {
  if (scene?.version !== 1 || scene.models?.geography !== landscapeVersion)
    throw Error('Unsupported landscape version')
  const saved = scene.days.find((d) => d.date === date)
  if (!saved) throw RangeError('No scene for ' + date)
  const day = air && !saved.air ? { ...saved, air } : saved
  const event = story && scene.events?.find((e) => e.date === date)
  const credits = [...scene.credits]
  if (day.air?.report) credits.push(scene.airSources.station)
  if (day.air && !credits.includes(scene.airSources.model)) credits.push(scene.airSources.model)
  if ([day.air?.pm, day.air?.dust, day.air?.aod].some(Number.isFinite))
    credits.push(scene.airSources.aerosols)
  return {
    ...scene.geometry,
    ...day,
    ...(event ? { story: event, storyContext: storyContext(event, scene) } : {}),
    place: scene.place,
    credits,
    gaps: [
      ...scene.gaps,
      !day.air && 'visibility',
      day.air && [day.air.pm, day.air.dust, day.air.aod].some((v) => v == null) && 'some aerosol data',
      !day.sun && 'solar angle',
      day.noonCloud == null && (day.current ?? day.reading).cloud == null && 'cloud cover',
      (day.current ?? day.reading).wind == null && 'wind',
    ].filter(Boolean),
  }
}
