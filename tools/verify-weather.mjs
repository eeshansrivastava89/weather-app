// Offline paired evaluation. No station values are used to fit or select the daily readings.
import fs from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { nearby, modelRows } from '../worker/air.mjs'
const dir = process.argv[2]
if (!dir) throw Error('Usage: node tools/verify-weather.mjs SNAPSHOT_DIRECTORY')
const sites = {
  interlaken: 'LSMM',
  seattle: 'BFI',
  bellevue: 'RNT',
  nyc: 'NYC',
  albuquerque: 'ABQ',
  mumbai: 'VABB',
  rio: 'SBRJ',
  honolulu: 'PHNL',
  cairo: 'HECA',
  salt: 'SLC',
  delhi: 'VIDP',
}
const read = (name) => fs.readFileSync(join(dir, name), 'utf8')
function saved(key) {
  if (['salt', 'delhi'].includes(key)) {
    const { point, rows } = JSON.parse(read(key + '-power.json'))
    return { ...point, older: rows }
  }
  return JSON.parse(
    gunzipSync(fs.readFileSync(new URL('../seasons/starter/' + key + '.bin', import.meta.url))),
  )
}
const points = Object.keys(sites).map(saved)
const records = []
for (const month of ['01', '07']) {
  const station = read(month + '-station.csv')
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','))
  const fine = JSON.parse(read(month + '-combined.json')),
    grid = JSON.parse(read(month + '-grid.json'))
  for (const [i, [key, id]] of Object.entries(sites).entries()) {
    const a = fine[i],
      b = grid[i],
      point = points[i],
      power = point.older
    if (
      !nearby(point, a.elevation).some((s) => s.id === id) ||
      a.timezone !== b.timezone ||
      ![a, b].every(
        (m) =>
          Math.abs(m.latitude - point.latitude) < 0.4 &&
          Math.abs(m.longitude - point.longitude) < 0.4 &&
          m.daily_units.temperature_2m_mean === '°C' &&
          m.daily.time[0] === '2026-' + month + '-01',
      )
    )
      throw Error('Check station and model pairing for ' + key)
    const archive = modelRows(a, null, '2026-' + month + '-29')
    const fmt = new Intl.DateTimeFormat('sv-SE', {
      timeZone: a.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    const hours = {},
      skies = {}
    for (const [site, valid, lon, lat, z, tmpf, ...layers] of station) {
      if (site !== id || !Number.isFinite(+z) || Math.abs(+z - a.elevation) > 150) continue
      const [date, t] = fmt.format(new Date(valid.replace(' ', 'T') + 'Z')).split(' ')
      const h = +t.slice(0, 2),
        m = +t.slice(-2)
      if (Number.isFinite(+tmpf) && tmpf !== '') ((hours[date] ??= {})[h] ??= []).push((+tmpf - 32) / 1.8)
      const minutes = Math.abs(h * 60 + m - 720)
      if (minutes <= 30 && minutes < (skies[date]?.minutes ?? 31)) {
        const cover = Math.max(
          ...layers.map((k) => ({ CLR: 0, SKC: 0, FEW: 0.1875, SCT: 0.4375, BKN: 0.75, OVC: 1 })[k] ?? -1),
        )
        if (cover >= 0) skies[date] = { minutes, cover }
      }
    }
    records.push({ name: key, station: id, hours, skies, model: a, grid: b, power, archive })
  }
}
const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
const results = {}
function add(key, obs, ...values) {
  if (![obs, ...values].every(Number.isFinite)) return
  const r = (results[key] ??= values.map(() => []))
  values.forEach((v, i) => r[i].push(Math.abs(v - obs)))
}
for (const { name, station, hours, skies, model, grid, power, archive } of records) {
  const d = model.daily
  for (const [i, date] of d.time.entries()) {
    const index = power.findIndex((day) => day.date === date)
    if (index < 0 || grid.daily.time[i] !== date) continue
    const old = power[index]
    const hour = archive[date + 'T12:00']
    const samples = Object.values(hours[date] ?? {}).map(avg)
    if (samples.length >= 20 && hour?.temperature) {
      const values = [avg(samples), old.t, grid.daily.temperature_2m_mean[i], hour.temperature.t]
      add(name + ' ' + station, ...values)
      add('mean', ...values)
      add('low', Math.min(...samples), old.low, grid.daily.temperature_2m_min[i], hour.temperature.low)
      add('high', Math.max(...samples), old.high, grid.daily.temperature_2m_max[i], hour.temperature.high)
    }
    if (skies[date] && Number.isFinite(hour?.cloud) && Number.isFinite(old.cloud)) {
      const cloud = avg(
        power
          .slice(Math.max(0, index - 4), index + 1)
          .map((d) => d.cloud)
          .filter(Number.isFinite),
      )
      add('noon cloud fraction', skies[date].cover, 0.76 * cloud + 0.24 * old.cloud, hour?.cloud / 100)
    }
  }
}
console.log(
  'Mean absolute error · pairs, NASA, grid, elevation-adjusted (°C). Cloud compares base and noon fractions.',
)
for (const [key, samples] of Object.entries(results))
  console.log(key, samples[0].length, ...samples.map((xs) => avg(xs).toFixed(3)))
