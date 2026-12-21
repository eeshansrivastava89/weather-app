// Synthetic weather for deterministic time, storage and concurrency tests.
export function sampleCurrent(now = Date.now(), timezone = 'UTC', offset = 0) {
  const time = new Date(Math.floor(now / 900000) * 900000 + offset * 1000).toISOString().slice(0, 16)
  return {
    timezone,
    utc_offset_seconds: offset,
    current_units: {
      time: 'iso8601',
      interval: 'seconds',
      temperature_2m: '°C',
      weather_code: 'wmo code',
      precipitation: 'mm',
      wind_speed_10m: 'km/h',
      cloud_cover: '%',
      is_day: '',
    },
    current: {
      time,
      interval: 900,
      temperature_2m: 12.7,
      weather_code: 1,
      precipitation: 0,
      wind_speed_10m: 4.2,
      cloud_cover: 23,
      is_day: 1,
    },
    daily_units: {
      time: 'iso8601',
      temperature_2m_mean: '°C',
      temperature_2m_min: '°C',
      temperature_2m_max: '°C',
      precipitation_sum: 'mm',
    },
    daily: {
      time: [time.slice(0, 10)],
      temperature_2m_mean: [13],
      temperature_2m_min: [8],
      temperature_2m_max: [18],
      precipitation_sum: [0.6],
    },
  }
}
