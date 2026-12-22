import test from 'node:test'
import assert from 'node:assert/strict'
import { airAt, atmosphere, streetDepth, transmission } from './air.mjs'
import { airFor, airReading, airNote, freshAir } from '../clock/air.mjs'
import { gzipSync } from 'node:zlib'
import { skyline } from './terrain.mjs'
import { airQuery, airHit, fetchAir, modelRows, nearby, reports } from '../worker/air.mjs'
import { shiftDate } from '../clock/feed.mjs'
import { weatherSource, usage } from '../worker/usage.mjs'

const day = '2026-01-14',
  noon = day + 'T12:00'
const now = Date.parse(noon + 'Z')
const point = { latitude: 40.76078, longitude: -111.89105 }
const site = { id: 'SLC', distance: 6984, elevation: 1288 }
const model = { visibility: 20000, humidity: 62, wind: 15, layer: 400, code: 0, pm: 100, dust: 50, aod: 0.45 }
const report = {
  ...site,
  at: now - 60000,
  time: day + 'T11:59',
  codes: 'HZ',
  visibility: 5000,
  wind: 0,
  humidity: 71,
}
const series = {
  timezone: 'UTC',
  through: day,
  latest: report,
  elevation: 1302,
  hours: { [noon]: { ...model, report } },
}

test('the optical model keeps a clear foreground and lifts peaks above a shallow layer', () => {
  const air = atmosphere(model, report)
  assert.equal(air.kind, 'Haze')
  assert.equal(air.wind, 0)
  assert.equal(transmission(air, 0), 1)
  assert.ok(Math.abs(transmission(air, 5000) - 0.05) < 1e-12)
  assert.ok(transmission(air, 1000) > transmission(air, 3000))
  assert.ok(transmission(air, 7000, 1800) > transmission(air, 7000, 200))
  assert.equal(transmission(null, 3000), 1)
  assert.equal(streetDepth({ range: 1800 }, 24), 1800)
  assert.equal(streetDepth({ range: 1800 }, 72), 0)
  const { distances } = skyline((x) => (x > 11000 ? 1400 : 0), 90)
  assert.ok(distances[1][72] >= 11000 && distances[1][72] < 11200)
  assert.equal(distances[0][72], 0)
})

test('particles and a calendar do not create pollution, fog, or a visibility reading', () => {
  assert.equal(atmosphere({ ...model, visibility: null }), null)
  assert.equal(atmosphere({ ...model, pm: 999, aod: 8 }).kind, null)
  assert.equal(atmosphere({ ...model, visibility: 0 }).visibility, 0)
  assert.equal(atmosphere(model, { ...report, codes: 'MIFG' }).kind, 'Fog')
  assert.equal(atmosphere(model, { ...report, codes: 'DU' }).kind, 'Dust or sand')
  assert.equal(atmosphere(model, { ...report, codes: 'FU' }).kind, 'Smoke')
  assert.equal(atmosphere(model, { ...report, codes: '-RA BR' }).kind, 'Precipitation')
  assert.equal(atmosphere({ ...model, code: 45 }).kind, 'Fog')
  assert.equal(atmosphere({ ...model, code: 45 }, { ...report, codes: '' }).kind, null)
})

test('date, time zone, station distance, elevation and age constrain evidence', () => {
  const get = (s, current = null) => airAt(s, day, current, 'UTC', now)
  assert.deepEqual(get(JSON.parse(JSON.stringify(series))), get(series))
  assert.equal(get(series).source, 'station')
  assert.equal(airAt(series, day, null, 'Europe/Paris'), null)
  assert.equal(airAt(series, '2025-01-14', null, 'UTC'), null)
  assert.equal(get({ ...series, hours: {} }), null)
  assert.equal(get({ ...series, elevation: 1712 }).source, 'model')
  const current = { time: day + 'T12:15' }
  for (const invalid of [{ distance: 20001 }, { at: now + 1 }, { at: now - 76 * 60000 }]) {
    assert.equal(get({ ...series, latest: { ...report, ...invalid } }, current).source, 'model')
  }
  assert.equal(get(series, current).source, 'station')
  assert.equal(get({ ...series, through: '2026-01-13' }, current), null)
  assert.match(airReading(get(series), true), /5 km/)
  assert.match(airReading(get(series), false), /3.1 mi/)
  assert.match(airNote(get(series), true), /SLC/)
  assert.match(airNote(null, true), /No matching/)
})

test('common METAR reporting limits are lower bounds, never a manufactured visibility ceiling', () => {
  const capped = { ...report, limit: true, visibility: 16093, codes: '' }
  assert.equal(atmosphere(model, capped).visibility, 20000)
  assert.equal(atmosphere({ ...model, visibility: 5000 }, capped).visibility, 16093)
})

test('station selection wraps longitude, filters high terrain, and works outside both pilots', () => {
  assert.equal(nearby(point, 1302)[0].id, 'SLC')
  assert.deepEqual(
    nearby({ latitude: 28.65195, longitude: 77.23149 }, 231).map((s) => s.id),
    ['VIDD', 'VIDP'],
  )
  assert.equal(nearby({ latitude: -33.94, longitude: 151.17 }, 5)[0].id, 'YSSY')
  assert.deepEqual(nearby(point, null), [])
  const sites = [
    ['ONE', 0, -179.99, 2],
    ['TWO', 0, 179.99, 500],
    ['FAR', 0, 170, 0],
  ]
  assert.equal(nearby({ latitude: 0, longitude: 179.99 }, 0, sites)[0].id, 'ONE')
  assert.deepEqual(nearby({ latitude: 0, longitude: 0 }, 0, sites), [])
})

test('routine reports align to fractional hours and daylight time, rejecting bad and missing rows', () => {
  const csv = [
    'SLC,2026-01-14 06:00,1.24,HZ,68,0',
    'SLC,2026-01-14 06:30,M,FG,M,M',
    'SLC,2026-01-14 05:30,0.02,HZ,90,8',
    'BAD,2026-01-14 06:30,0.1,DU,40,10',
    'SLC,2026-01-14 07:00,-1,M,30,4',
    'SLC,2026-01-14 12:30,10,M,20,10',
  ].join('\n')
  const data = reports(csv, site, 'Asia/Kolkata', now)
  assert.equal(data.rows[noon].report.visibility, 1996)
  assert.equal(data.rows[noon].report.time, day + 'T11:30')
  assert.equal(data.latest, undefined)
  const summer = reports('SLC,2026-06-11 17:54,10,M,M,M', site, 'America/Denver', now + 200 * 86400000)
  assert.equal(summer.rows['2026-06-11T12:00'].report.time, '2026-06-11T11:54')
})

function sample(days, through = day) {
  const time = Array.from({ length: days + 1 }, (_, i) => shiftDate(through, i - days) + 'T12:00')
  return {
    timezone: 'UTC',
    elevation: 1302,
    hourly: { time, visibility: time.map(() => 19000) },
    hourly_units: { time: 'iso8601', visibility: 'm' },
  }
}
test('particle samples pair by timestamp and units, with no shift or zero fill', () => {
  const doc = sample(1)
  const aerosol = {
    timezone: 'UTC',
    hourly: { time: [noon], pm2_5: [0], dust: [50] },
    hourly_units: { time: 'iso8601', pm2_5: 'μg/m³', dust: 'mg/m³' },
  }
  const rows = modelRows(doc, aerosol, day)
  assert.equal(rows[noon].pm, 0)
  assert.equal(rows['2026-01-13T12:00'].pm, null)
  assert.equal(rows[noon].dust, null)
  assert.equal(modelRows(doc, { ...aerosol, timezone: 'Asia/Kolkata' }, day)[noon].pm, null)
  assert.throws(() => modelRows({ ...doc, hourly_units: { visibility: 'km' } }, aerosol, day))
})

test('the tab obeys the same expiry as the Worker, including local midnight and future timestamps', () => {
  const record = { ...series, point, fetched: new Date(now).toISOString() }
  for (const age of [-1, 0, 3599999, 3600000])
    assert.equal(freshAir(record, point, now + age), airHit(record, now + age))
  const late = { ...record, timezone: 'Asia/Kathmandu', fetched: day + 'T18:14:00Z' }
  assert.ok(freshAir(late, point, Date.parse(late.fetched)))
  assert.ok(!freshAir(late, point, Date.parse(late.fetched) + 60000))
  assert.ok(!freshAir(record, { ...point, longitude: point.longitude + 0.00001 }, now))
  assert.ok(!freshAir({ ...record, timezone: 'invalid' }, point, now))
})

test('reload reuses only the matching fresh archive and falls back cleanly without storage', async (t) => {
  let saved,
    calls = 0,
    api = 'https://weather.test/v1/air'
  globalThis.document = { querySelector: () => ({ content: api }) }
  globalThis.location = { href: 'https://weather.test/' }
  globalThis.sessionStorage = {
    getItem: () => saved ?? null,
    setItem: (_, data) => {
      saved = data
    },
    removeItem: () => {
      saved = undefined
    },
  }
  t.after(() => {
    delete globalThis.document
    delete globalThis.sessionStorage
    delete globalThis.location
  })
  const place = { ...point, place: 'Private place', zip: '00000' }
  const record = { ...series, point, fetched: new Date(now).toISOString() }
  const { signal } = new AbortController()
  let time = now
  t.mock.method(Date, 'now', () => time)
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return new Response(gzipSync(JSON.stringify(record)))
  })
  assert.deepEqual(await airFor(place, signal), record)
  assert.doesNotMatch(saved, /Private place|zip/)
  time += 3599999
  assert.deepEqual(await airFor(place, signal), record)
  assert.equal(calls, 1)
  time++
  assert.equal(await airFor(place, signal), null)
  assert.equal(calls, 2)
  time = now
  saved = 'bad JSON'
  assert.deepEqual(await airFor(place, signal), record)
  api += '-different'
  assert.deepEqual(await airFor(place, signal), record)
  assert.equal(await airFor({ ...place, latitude: 0 }, signal), null)
  delete globalThis.sessionStorage
  assert.deepEqual(await airFor(place, signal), record)
  assert.equal(await airFor(place, AbortSignal.abort()), null)
  assert.equal(calls, 6)
})

test('station request starts before aerosols resolve, after weather validation, with one call per source', async () => {
  const calls = []
  const particles = Promise.withResolvers()
  const source = async (url) => {
    if (url.includes('air-quality')) {
      calls.push('particles')
      return particles.promise
    }
    calls.push('weather')
    return sample(364)
  }
  const observe = async () => {
    calls.push('station')
    return 'SLC,2026-01-14 12:00,1,HZ,64,0'
  }
  const result = fetchAir({ point }, null, source, observe, now)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(calls, ['weather', 'particles', 'station'])
  particles.resolve({
    timezone: 'UTC',
    hourly: { time: [noon], dust: [7] },
    hourly_units: { time: 'iso8601', dust: 'μg/m³' },
  })
  const data = await result
  assert.equal(data.hours[noon].dust, 7)
  assert.equal(data.hours[noon].report.id, 'SLC')
  await assert.rejects(
    fetchAir({ point }, null, async () => sample(1), observe, now),
    /Missing air history/,
  )
  assert.equal(calls.length, 3)
})

test('rolling cache refreshes the overlap, drops old days and handles a station outage', async () => {
  const q = airQuery('https://test/v1/air?latitude=40.76078&longitude=-111.89105')
  assert.throws(() => airQuery('https://test/v1/air?latitude=0&longitude=0&station=ABC'))
  const counts = usage()
  const source = (t) =>
    weatherSource('air', counts, async (url) => {
      if (url.includes('air-quality')) throw Error('no aerosol')
      return sample(+new URL(url).searchParams.get('past_days'), t)
    })
  const initial = await fetchAir(q, null, source(day), async () => 'SLC,2026-01-14 12:00,1,HZ,64,0', now)
  assert.equal(Object.keys(initial.hours).length, 365)
  assert.equal(counts.openUnits, 730 / 14)
  assert.ok(airHit(initial, now + 300000))
  assert.ok(!airHit(initial, now + 3600000))
  assert.ok(!airHit({ ...initial, fetched: '2026-01-14T23:55Z' }, Date.parse('2026-01-15T00:00Z')))
  const next = await fetchAir(
    q,
    initial,
    source('2026-01-16'),
    async () => {
      throw Error('offline')
    },
    now + 2 * 86400000,
  )
  assert.equal(counts.openUnits, 730 / 14 + 2)
  assert.equal(Object.keys(next.hours).length, 365)
  assert.equal(next.hours[noon].report.id, 'SLC')
  assert.ok(next.stationRetry)
  assert.equal(next.latest, undefined)
  assert.equal(next.hours[noon].pm, null)
})

test('archive rejects inconsistent daily triplets and invalid hourly units without losing visibility', () => {
  const times = ['2026-01-12', '2026-01-13', day]
  const doc = {
    hourly: {
      time: times.map((d) => d + 'T12:00'),
      visibility: [1, 2, 3],
      precipitation: [0, 0, 0],
      cloud_cover: [0, 101, 0],
    },
    hourly_units: { time: 'iso8601', visibility: 'm', precipitation: 'in', cloud_cover: '%' },
    daily: {
      time: times,
      temperature_2m_min: [-1, 10, 0],
      temperature_2m_mean: [4, 8, 1],
      temperature_2m_max: [5, 12, 2],
    },
    daily_units: {
      time: 'iso8601',
      temperature_2m_min: '°C',
      temperature_2m_mean: '°C',
      temperature_2m_max: '°C',
    },
  }
  const [a, b, c] = Object.values(modelRows(doc, null, day))
  assert.deepEqual(a.temperature, { low: -1, t: 4, high: 5 })
  assert.equal(a.cloud, 0)
  assert.equal(a.precip, null)
  assert.equal(b.temperature, undefined)
  assert.equal(b.cloud, null)
  assert.equal(c.temperature, undefined)
  assert.equal(c.visibility, 3)
  doc.daily_units.temperature_2m_min = '°F'
  assert.equal(Object.values(modelRows(doc, null, day))[0].temperature, undefined)
})

test('one dated scene keeps daily totals, a dry noon, and an untouched current interval', async () => {
  const { composeYear } = await import('./year.mjs')
  const dates = ['2026-01-11', '2026-01-12', '2026-01-13', day]
  const days = dates.map((date, i) => ({
    date,
    source: i < 2 ? 'NASA POWER' : 'Open-Meteo',
    low: 1,
    t: 4,
    high: 9,
    rain: 22,
    cloud: 0.99,
  }))
  const hour = { ...model, temperature: { low: 8, t: 12, high: 16 }, cloud: 0, code: 0, precip: 0 }
  const air = { ...series, point, hours: Object.fromEntries(dates.slice(1).map((d) => [d + 'T12:00', hour])) }
  const data = {
    days,
    samples: days,
    air,
    place: point,
    frame: { point, bearing: 0 },
    weather: {
      timezone: 'UTC',
      offset: 0,
      current: {
        time: noon,
        temperature_2m: 10,
        cloud_cover: 95,
        precipitation: 2,
        interval: 900,
        weather_code: 65,
      },
    },
  }
  const scene = composeYear(data)
  const [missing, older, recent, now] = scene.days
  assert.equal(missing.reading.t, 4)
  assert.ok(missing.dayRain > 0)
  assert.equal(older.temperatureSource, 'Open-Meteo archive')
  assert.equal(older.source, 'NASA POWER')
  assert.equal(older.reading.t, 12)
  assert.equal(older.reading.rain, 22)
  assert.equal(older.cloud, 0)
  assert.equal(older.dayRain, 0)
  assert.equal(recent.reading.t, 4)
  assert.equal(recent.cloud, 0)
  assert.equal(now.cloud, 0.95)
  assert.ok(now.dayRain > 0)
  assert.equal(now.current.t, 10)
  assert.equal(now.reading.t, 4)
  assert.equal(days[1].t, 4)
  for (const mismatch of [
    { timezone: 'Asia/Kolkata' },
    { point: { ...point, longitude: 0 } },
    { through: dates[2] },
  ]) {
    const day = composeYear({ ...data, air: { ...air, ...mismatch } }).days[1]
    assert.equal(day.reading.t, 4)
    assert.equal(day.noonCloud, undefined)
    assert.equal(day.air, null)
  }
})
