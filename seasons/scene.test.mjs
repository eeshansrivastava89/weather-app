import test from 'node:test'
import assert from 'node:assert/strict'
import { storyContext, storyText } from './story.mjs'
import { frameAt, sunlight } from './scene.mjs'
import { composeYear } from './year.mjs'
import { colors } from './studio.mjs'
import { skyPosition } from './print.mjs'
import { shiftDate } from '../clock/feed.mjs'

function record() {
  const place = { place: 'Test place', latitude: 40, longitude: -105, zip: '12345' }
  const samples = Array.from({ length: 395 }, (_, i) => ({
    date: shiftDate('2023-12-02', i),
    t: -4,
    low: -8,
    high: 1,
    rain: i === 200 ? 18 : 0,
    wind: null,
    cloud: 0.2,
    source: 'Fixture',
  }))
  return {
    place,
    frame: { point: place, bearing: 90 },
    seed: 33,
    city: 'auto',
    terrain: [[0.1]],
    rises: [[1000]],
    distances: [[10000]],
    samples,
    days: samples.slice(-365),
    weather: { timezone: 'America/Denver' },
  }
}

test('one map supports a year and a single day survives a JSON round trip without replay', () => {
  const year = composeYear(record())
  assert.equal(year.days.length, 365)
  const date = year.days[180].date
  const first = frameAt(year, date)
  assert.equal(first.mountainSnow.cover, 0)
  assert.equal(first.rain30, 18)
  assert.equal(first.terrain, frameAt(year, year.days[30].date).terrain)
  assert.ok(year.days.every((day) => !('terrain' in day)))
  const text = JSON.stringify(year)
  assert.ok(!text.includes('"zip":'))
  const saved = JSON.parse(text)
  saved.days = [saved.days[180]]
  assert.deepEqual(frameAt(saved, date), JSON.parse(JSON.stringify(first)))
  assert.throws(() => frameAt(saved, '2020-01-01'), /No scene/)
  assert.throws(() => frameAt({ ...saved, version: 0 }, date), /version/)
  assert.deepEqual(frameAt(year, date), first)
})

test('missing fields stay missing on the saved frame', () => {
  const year = composeYear(record())
  const frame = frameAt(year, year.days[0].date)
  assert.equal(frame.air, null)
  assert.equal(frame.reading.wind, null)
  assert.equal(frame.reading.rain, 0)
  for (const gap of ['visibility', 'map', 'wind', 'satellite greenness']) assert.ok(frame.gaps.includes(gap))
  assert.ok(!frame.gaps.includes('cloud cover'))
  assert.deepEqual(frame.credits, ['Fixture', 'Mapzen'])
})

test('late visibility fills a frame and its credits without mutating the saved weather', () => {
  const scene = composeYear(record())
  const day = scene.days[0]
  const air = { visibility: 8000, time: day.date + 'T12:00', source: 'model' }
  const updated = frameAt(scene, day.date, { air })
  assert.equal(updated.air, air)
  assert.ok(updated.credits.includes(scene.airSources.model))
  assert.ok(!updated.gaps.includes('visibility'))
  assert.ok(updated.gaps.includes('some aerosol data'))
  assert.equal(updated.reading, day.reading)
  assert.equal(day.air, null)
  assert.ok(frameAt(scene, day.date).gaps.includes('visibility'))
  day.air = air
  assert.equal(frameAt(scene, day.date, { air: { ...air, visibility: 10 } }).air, air)
})

test('local noon respects historical DST, leap dates and fractional offsets', () => {
  const data = record()
  const year = composeYear(data)
  assert.equal(frameAt(year, '2024-02-29').sun.offset, -25200)
  assert.equal(frameAt(year, '2024-07-01').sun.offset, -21600)
  data.weather.timezone = 'Asia/Kathmandu'
  assert.equal(composeYear(data).days[0].sun.offset, 20700)
  data.weather.timezone = 'Pacific/Kiritimati'
  assert.equal(composeYear(data).days[0].sun.offset, 50400)
})

test('solar direction follows the camera, hemisphere and time, with shorter shadows under high sun', () => {
  const sun = (lat, time, bearing = 0) => sunlight(lat, 0, bearing, '2024-06-21T' + time, 0)
  const am = sun(45, '08:00'),
    pm = sun(45, '16:00')
  assert.ok(am.right > 0 && pm.right < 0)
  assert.ok(Math.abs(am.right + sun(45, '08:00', 180).right) < 1e-10)
  assert.ok(Math.abs(sun(45, '12:00').elevation - 68.45) < 0.4)
  assert.ok(Math.abs(sun(-45, '12:00').elevation - 21.55) < 0.4)
  const style = (solar) => colors({ ...frameAt(composeYear(record()), '2024-06-21'), sun: solar }, false)
  assert.ok(style(am).shadow.x < 0 && style(pm).shadow.x > 0)
  assert.ok(Math.abs(style(am).shadow.x) > Math.abs(style(sun(45, '12:00')).shadow.x))
  assert.equal(style(sun(45, '00:00')).direct, 0)
  assert.equal(sunlight(45, 0, undefined, '2026-01-01T12:00', 0), null)
})

test('polar night and a current local sample are distinct from a daily noon illustration', () => {
  const data = record()
  data.place.latitude = 86
  assert.equal(composeYear(data).days[0].night, true)
  data.weather.current = {
    time: data.days.at(-1).date + 'T06:15',
    is_day: 1,
    temperature_2m: 3,
    weather_code: 0,
    wind_speed_10m: 5,
    interval: 900,
    precipitation: 0,
  }
  data.weather.offset = -25200
  const live = composeYear(data).days.at(-1)
  assert.equal(live.current.t, 3)
  assert.equal(live.sun.time, data.weather.current.time)
  assert.equal(live.night, false)
})

test('the clock keeps sun and moon clear of its rim at noon, sunset and across changes of direction', () => {
  for (const [w, h, phone, x, y, radius, textBottom, textRight] of [
    [320, 640, true, 160, 309, 102, 199, 300],
    [390, 720, true, 195, 345, 156, 181, 369],
    [430, 834, true, 215, 358, 172, 178, 408],
    [844, 339, false, 599, 137, 132, 228, 367],
    [968, 823, false, 688, 274, 254, 330, 418],
    [1440, 828, false, 1004, 340, 315, 328, 600],
  ]) {
    const bounds = { dial: { x, y, radius }, textBottom, textRight }
    const sky = (elevation, right, night = false) =>
      skyPosition(w, h, phone, bounds, h * 0.84, { sun: { elevation, right }, night })
    const noon = sky(90, -0.001)
    const low = sky(0, 1)
    assert.ok(noon.y < low.y)
    for (const point of [noon, sky(30, 0.001), low, sky(-12, -1, true)]) {
      assert.equal(point.x, noon.x)
      assert.ok(point.x - point.radius >= 0 && point.x + point.radius <= w)
      assert.ok(point.y - point.radius >= 0 && point.y + point.radius <= h)
      assert.ok(point.y - point.radius > textBottom || point.x - point.radius > textRight)
      assert.ok(Math.hypot(point.x - x, point.y - y) > point.radius + radius)
    }
  }
})

test('a standalone frame includes evidence only for its own requested marker', () => {
  const data = record()
  for (const [i, row] of data.samples.entries()) {
    row.t = i < 210 ? -4 : 8
    row.high = row.t + 5
    row.low = row.t - 4
  }
  const year = JSON.parse(JSON.stringify(composeYear(data)))
  const event = year.events.find((e) => e.kind === 'temperature')
  assert.ok(event)
  assert.equal(frameAt(year, event.date).story, undefined)
  const frame = JSON.parse(JSON.stringify(frameAt(year, event.date, { story: true })))
  assert.deepEqual(frame.story, event)
  assert.equal(frame.storyContext.highs.length, event.dates.length)
  assert.deepEqual(
    storyText(frame.story, true, frame.storyContext),
    storyText(event, true, storyContext(event, year)),
  )
  assert.equal(frameAt(year, year.days.at(-1).date, { story: true }).story, undefined)
  delete year.events
  assert.equal(frameAt(year, event.date, { story: true }).story, undefined)
})

test('a delayed temperature archive leaves the initial clock usable in either hemisphere', () => {
  for (const latitude of [-46, 0, 41, 68]) {
    const data = record()
    data.place.latitude = latitude
    for (const [i, row] of data.samples.entries()) {
      row.source = 'NASA POWER'
      row.rain = i < 130 ? 0 : 5
      row.t = i < 230 ? -4 : 10
      row.high = row.t + 2
    }
    const initial = composeYear({ ...data, pending: true })
    assert.equal(initial.storiesPending, true)
    assert.equal(initial.days.length, 365)
    assert.ok(frameAt(initial, initial.days[100].date).reading)
    assert.deepEqual(initial.events, [])
    const fallback = composeYear(data)
    const waiting = composeYear({ ...data, checkingHistory: true })
    assert.deepEqual(waiting.events, fallback.events)
    assert.ok(fallback.events.some((e) => e.kind === 'precip'))
    assert.ok(!fallback.events.some((e) => ['temperature', 'snow', 'ridge'].includes(e.kind)))
    const hours = Object.fromEntries(
      data.days.map((row, i) => [
        row.date + 'T12:00',
        { temperature: { low: 3, high: 19, t: i < 215 ? 8 : 17 } },
      ]),
    )
    const air = { point: data.place, timezone: data.weather.timezone, through: data.days.at(-1).date, hours }
    const refined = composeYear({ ...data, air })
    assert.ok(refined.events.some((e) => e.kind === 'temperature'))
    assert.ok(!refined.events.some((e) => e.kind === 'snow'))
    assert.deepEqual(composeYear({ ...data, air: { ...air, through: '2020-01-01' } }).events, fallback.events)
  }
})

test('clouds diffuse light, change water and shade buildings independently of city, season and hemisphere', () => {
  for (const latitude of [-35, 0, 48]) {
    const input = record()
    input.place.latitude = latitude
    const year = composeYear(input)
    for (const date of ['2024-01-12', '2024-07-12']) {
      const frame = frameAt(year, date)
      const clear = colors({ ...frame, cloud: 0 }, false)
      const gray = colors({ ...frame, cloud: 1 }, false)
      assert.equal(clear.deck, 0)
      assert.ok(clear.direct > 0)
      assert.equal(gray.deck, 1)
      assert.equal(gray.direct, 0)
      assert.equal(colors({ ...frame, cloud: 1 }, true).direct, 0)
      for (const key of ['sky', 'mid', 'sea', 'stone']) assert.notEqual(gray[key], clear[key])
      assert.equal(frame.reading.cloud, 0.2)
    }
  }
})
