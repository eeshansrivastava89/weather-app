// Deterministic synthetic POWER responses for offline tests only.
import { shiftDate } from '../clock/feed.mjs'

export function samplePower(url) {
  const q = new URL(url).searchParams
  const day = (s) => s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6)
  const start = day(q.get('start')),
    end = day(q.get('end'))
  const parameter = {},
    parameters = {}
  for (const [key, value, units] of [
    ['T2M', 10, 'C'],
    ['T2M_MIN', 2, 'C'],
    ['T2M_MAX', 17, 'C'],
    ['PRECTOTCORR', 0, 'mm/day'],
    ['CLOUD_AMT', 37, '%'],
    ['WS10M', 3.3, 'm/s'],
  ]) {
    parameters[key] = { units }
    parameter[key] = {}
    for (let date = start; date <= end; date = shiftDate(date, 1))
      parameter[key][date.replaceAll('-', '')] = value
  }
  return {
    header: { time_standard: 'LST', fill_value: -999 },
    parameters,
    geometry: { coordinates: ['longitude', 'latitude'].map((k) => Number(q.get(k))) },
    properties: { parameter },
  }
}
