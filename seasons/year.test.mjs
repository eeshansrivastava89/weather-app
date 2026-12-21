import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { rowsOf } from '../clock/weather.mjs'
import { shiftDate } from '../clock/feed.mjs'
import { places, cityFor, seasons, climate } from './year.mjs'
import { colors } from './studio.mjs'

test('landmarks follow coordinates, not the name typed into search', () => {
  assert.deepEqual(places.map(cityFor), ['seattle', 'rio', 'mumbai', 'auto'])
  assert.equal(cityFor({ place: 'Seattle', latitude: 47.61, longitude: -122.33 }), 'seattle')
  assert.equal(cityFor({ place: 'Seattle', latitude: 35, longitude: -122.33 }), 'auto')
})

function record() {
  // Constant, synthetic input for unit tests only.
  const fields = { T2M: 22, T2M_MIN: 18, T2M_MAX: 25, WS10M: 4.5, PRECTOTCORR: 0, CLOUD_AMT: 50 }
  const dates = Array.from({ length: 792 }, (_, i) =>
    new Date(Date.UTC(2023, 10, 1 + i)).toISOString().slice(0, 10).replaceAll('-', ''),
  )
  const parameter = Object.fromEntries(
    Object.entries(fields).map(([key, v]) => [key, Object.fromEntries(dates.map((d) => [d, v]))]),
  )
  return { header: { fill_value: -999 }, properties: { parameter } }
}
test('missing values and holes in daily coverage do not become dry weather', () => {
  const doc = record()
  const d = doc.properties.parameter
  d.PRECTOTCORR['20250120'] = -999
  assert.equal(rowsOf(doc).find((d) => d.date === '2025-01-20').rain, null)
  delete d.PRECTOTCORR['20250120']
  assert.equal(rowsOf(doc).find((d) => d.date === '2025-01-20').rain, null)
  delete d.T2M['20250120']
  assert.ok(!rowsOf(doc).some((d) => d.date === '2025-01-20'))
})
test('the rain window spans New Year, excludes future days and leaves a wet landscape after a storm', () => {
  const doc = record()
  doc.properties.parameter.PRECTOTCORR['20241231'] = 30
  doc.properties.parameter.PRECTOTCORR['20250131'] = 60
  const samples = rowsOf(doc),
    days = samples.slice(-365)
  const states = seasons(days, -23, { city: 'rio', samples })
  assert.equal(states[0].rain30, 30)
  assert.equal(states[0].dayRain, 0)
  assert.equal(states[29].rain30, 0)
  assert.equal(states[30].rain30, 60)
  assert.ok(states[31].water > states[29].water)
  assert.ok(states[0].length > states[180].length)
  assert.equal(states[0].cloud, 0.5)
  assert.ok(states.every((s) => !s.autumn && !s.bloom))
})
test('weather loads without browser map support and uses the selected coordinates', async (t) => {
  const doc = record()
  const today = new Date().toISOString().slice(0, 10)
  const dates = Array.from({ length: 395 }, (_, i) => shiftDate(today, i - 394))
  for (const key of Object.keys(doc.properties.parameter)) {
    const value = Object.values(doc.properties.parameter[key])[0]
    doc.properties.parameter[key] = Object.fromEntries(
      dates.slice(0, -91).map((d) => [d.replaceAll('-', ''), value]),
    )
  }
  const time = dates.slice(-91)
  const urls = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(String(url))
    if (String(url).includes('api.open-meteo.com'))
      return Response.json({
        current: { time: today + 'T12:00', temperature_2m: 23 },
        timezone: 'UTC',
        daily: {
          time,
          temperature_2m_mean: time.map(() => 23),
          temperature_2m_min: time.map(() => 21),
          temperature_2m_max: time.map(() => 26),
          precipitation_sum: time.map(() => 5),
        },
      })
    return Response.json(doc)
  })
  const location = { latitude: 33, longitude: 12, place: 'Example' }
  const result = await climate(location, new AbortController().signal)
  assert.equal(result.terrain, null)
  assert.equal(result.city, 'auto')
  assert.equal(result.days.length, 365)
  assert.equal(result.samples.length, 395)
  assert.equal(result.days[273].source, 'NASA POWER')
  assert.equal(result.days[274].source, 'Open-Meteo')
  assert.equal(result.days.at(-1).date, today)
  assert.equal(seasons(result.days, 33, result).at(-1).dayRain, 0)
  assert.ok(urls[0].includes('forecast_days=1&'))
  await climate(location, new AbortController().signal, result)
  assert.equal(urls.length, 2)
  await climate(location, new AbortController().signal, { ...result, loaded: 0 })
  assert.equal(urls.length, 3)
  assert.ok(urls.some((url) => url.includes('longitude=12&latitude=33')))
})
// Also exercise the real, ignored local snapshots when available. No network in tests.
for (const place of places) {
  const url = new URL('./data/' + place.key + '.json', import.meta.url)
  test(place.key + ' local replay has 365 drawable days', { skip: !existsSync(url) }, () => {
    const samples = rowsOf(JSON.parse(readFileSync(url)))
    const days = samples.slice(-365)
    const states = seasons(days, place.latitude, { samples, city: cityFor(place) })
    assert.equal(states.length, 365)
    assert.equal(days[0].date, '2025-01-01')
    assert.equal(days.at(-1).date, '2025-12-31')
    for (const [i, s] of states.entries()) {
      assert.equal(
        s.rain30,
        samples.slice(398 + i, 428 + i).reduce((sum, d) => sum + d.rain, 0),
      )
      for (const dark of [true, false])
        for (const col of Object.values(colors(s, dark)))
          if (typeof col === 'string') assert.match(col, /^#[a-f0-9]{6}$/)
    }
    if (place.key === 'mumbai') assert.ok(states[230].monsoon > 0.8 && states[50].monsoon < 0.2)
    if (place.key === 'seattle') assert.ok(states[105].bloom > 0.6 && states[288].autumn > 0.6)
    if (place.key === 'rio') assert.ok(states[0].length > states[180].length)
    if (place.key === 'albuquerque') assert.ok(states[200].dry)
  })
}

import { precipitationStyle } from './print.mjs'
import { currentRain, rainIndex, rank } from './rain.mjs'
import { framing, silhouette } from './view.mjs'

test('traces stay on the dial, a dry spell mutes moderate rain and heavy days saturate', () => {
  const dry = Array.from({ length: 29 }, () => ({ rain: 0 }))
  const wet = Array.from({ length: 29 }, () => ({ rain: 4 }))
  const intensity = (mm, days) => rainIndex(mm, [...days, { rain: mm }], 29)
  assert.equal(intensity(0.254, wet), 0)
  assert.equal(intensity(1, wet), 0)
  assert.equal(rank(4.115), 0.5)
  assert.equal(rank(28.59), 0.95)
  assert.ok(intensity(4, dry) < intensity(4, wet))
  assert.equal(intensity(34, dry), 1)
  assert.ok(intensity(10, dry) > intensity(4, wet))
})
test('the live scene requires both an active weather code and measurable intensity', () => {
  const rain = (precipitation, weather_code, interval = 900) =>
    currentRain({ precipitation, weather_code, interval })
  assert.equal(rain(0.254, 61), 0)
  assert.equal(rain(0.4, 0), 0)
  assert.equal(rain(0.4, undefined), 0)
  assert.ok(rain(0.3, 61) > 0)
  assert.ok(rain(0.3, 61) < rain(3, 61))
  assert.equal(rain(0.4, 61), rain(1.6, 61, 3600))
})
test('precipitation is sparse and faint for light events, retaining full storms', () => {
  const intensity = currentRain({ precipitation: 0.508, interval: 900, weather_code: 75 })
  for (const span of [400, 677]) {
    assert.equal(precipitationStyle(0, span).count, 0)
    const light = precipitationStyle(intensity, span)
    const heavy = precipitationStyle(1, span)
    assert.ok(light.count > 0 && light.count < 0.08 * heavy.count)
    assert.ok(light.size < heavy.size && light.opacity < heavy.opacity)
    assert.deepEqual(heavy, { count: Math.floor(span * 1.04), size: 1, opacity: 1 })
  }
})
test('Midtown recedes with ZIP distance and rotates as the camera turns', () => {
  const profile = [{ x: 300, y: 0, height: 225 }]
  const near = silhouette(profile, 4, 0)[0],
    far = silhouette(profile, 22, 0)[0]
  assert.ok(near.h > far.h && near.w > far.w && near.x > far.x)
  assert.equal(silhouette(profile, 4, 90)[0].x, 200)
  assert.ok(framing({ latitude: 40.75, longitude: -73.99 }).target.km <= 2.6)
  assert.ok(framing({ latitude: 40.75, longitude: -73.9 }).target.km > 2.6)
  assert.equal(framing(places[0]).target, undefined)
})

test('only the live day uses local night and ignores the predicted daily amount for particles', () => {
  const samples = rowsOf(record())
  const days = samples.slice(-365)
  days.at(-1).rain = 100
  const current = { is_day: 0, weather_code: 3, precipitation: 0, interval: 900, cloud_cover: 91 }
  const states = seasons(days, 47, { samples, weather: { current } })
  assert.equal(states.at(-2).night, false)
  assert.equal(states.at(-1).night, true)
  assert.equal(states.at(-1).dayRain, 0)
  assert.equal(states.at(-1).cloud, 0.91)
  assert.equal(states.at(-1).water, states.at(-2).water)
})
