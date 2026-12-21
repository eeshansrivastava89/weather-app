import { shiftDate } from '../clock/feed.mjs'

export function sampleRecent(timezone = 'UTC', now = new Date()) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(now)
  const time = Array.from({ length: 90 }, (_, i) => shiftDate(today, i - 90))
  const values = {
    temperature_2m_mean: 12,
    temperature_2m_max: 18,
    temperature_2m_min: 7,
    precipitation_sum: 1,
    weather_code: 61,
    cloud_cover_mean: 72,
    wind_speed_10m_mean: 18,
  }
  const daily = { time }
  for (const [name, value] of Object.entries(values)) daily[name] = time.map(() => value)
  return {
    timezone,
    current: { temperature_2m: 45 },
    daily,
    daily_units: {
      time: 'iso8601',
      temperature_2m_mean: '°C',
      temperature_2m_min: '°C',
      temperature_2m_max: '°C',
      precipitation_sum: 'mm',
      weather_code: 'wmo code',
      wind_speed_10m_mean: 'km/h',
      cloud_cover_mean: '%',
    },
  }
}
