import test from 'node:test'
import assert from 'node:assert/strict'
import { discover, analyze, discoverScene } from './events.mjs'
import { daylight } from './scene.mjs'

function history(make, length = 365) {
  return Array.from({ length }, (_, i) => {
    const date = new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10)
    return { date, source: 'fixture', ...make(i, date) }
  })
}

test('highlights carry complete, reproducible evidence through a leap day and JSON round trip', () => {
  const days = history((i) => ({
    reading: { t: i < 145 ? 10 : 25, rain: i < 220 ? 0 : 8 },
    air: { source: 'model', visibility: i < 300 ? 19000 : 1000 },
    snow: i < 55 ? 1 : 0,
  }))
  const snapshot = JSON.stringify(days)
  const events = discover(days)
  assert.deepEqual(
    events.map((e) => e.kind),
    ['snow', 'temperature', 'precip', 'visibility'],
  )
  assert.ok(events[0].dates.includes('2024-02-29'))
  assert.deepEqual(JSON.parse(JSON.stringify(events)), discover(JSON.parse(snapshot)))
  assert.equal(JSON.stringify(days), snapshot)
  for (const [i, e] of events.entries()) {
    assert.equal(e.date, days[e.index].date)
    assert.deepEqual(
      e.dates,
      days.slice(e.index - 27, e.index + 1).map((d) => d.date),
    )
    assert.deepEqual(e.windows, [
      [e.dates[0], e.dates[13]],
      [e.dates[14], e.date],
    ])
    assert.equal(e.values.length, 28)
    assert.ok(e.source && e.unit && e.reference.unit && e.method)
    const { rarity, magnitude, quality, clarity, diversity } = e.components
    assert.equal(e.score, 0.3 * rarity + 0.25 * magnitude + 0.2 * quality + 0.15 * clarity + 0.1 * diversity)
    assert.equal(rarity, (e.reference.below + e.reference.tied / 2) / e.reference.windows)
    assert.ok(rarity >= 0.85 && e.score <= 1)
    if (i) assert.ok(e.index - events[i - 1].index >= 45)
  }
})

test('no story spans a missing date, duplicate, bad reading, unfinished day or upstream switch', () => {
  for (const breakAt of [
    (row) => (row.date = '2024-02-30'),
    (row) => (row.date = '2024-04-11'),
    (row) => (row.reading.t = null),
    (row) => (row.reading.t = NaN),
    (row) => (row.current = {}),
    (row) => (row.temperatureSource = 'other'),
    (row) => (row.source = 'other'),
  ]) {
    const days = history((i) => ({ reading: { t: i < 100 ? 10 : 24 } }))
    breakAt(days[100])
    assert.deepEqual(discover(days), [])
  }
  assert.deepEqual(discover(history((i) => ({ reading: { t: i < 22 ? 0 : 24 } }), 43)), [])
  assert.deepEqual(
    discover(history((i) => ({ reading: { t: i === 100 ? 50 : 10, rain: i === 180 ? 0.5 : 0 } }))),
    [],
  )
})

test('only uncensored visibility from one station can describe a station shift', () => {
  const days = history((i) => ({
    air: { source: 'station', visibility: i < 100 ? 1600 : 13000, report: { id: 'A', limit: false } },
  }))
  const [event] = discover(days)
  assert.equal(event.source, 'IEM A')
  for (const day of days.slice(100)) day.air.report.id = 'B'
  assert.deepEqual(discover(days), [])
  for (const day of days.slice(100)) day.air.report = { id: 'A', limit: true }
  assert.deepEqual(discover(days), [])
})

test('a single downpour has to dominate both the window and the local record', () => {
  const days = history((i) => ({ reading: { rain: i === 112 ? 42 : 0 } }))
  const [event] = discover(days)
  assert.equal(event.index, 112)
  assert.equal(event.method, 'concentration')
  assert.equal(event.evidence.share, 1)
  assert.equal(event.after, 42)
  for (const d of days.slice(0, 80)) d.reading.rain = 5
  assert.ok(discover(days).every((e) => e.method !== 'concentration'))
})

test('lag uses dated temperature inputs and never fills missing temperatures', () => {
  const days = history((i) => ({
    snow: i < 70 ? 1 : i < 77 ? 1 - (i - 70) / 7 : 0,
    reading: { t: i < 70 ? -0.2 : 0.2 },
  }))
  const [event] = discover(days)
  assert.equal(event.method, 'lag')
  const { from, to, temperatures, decline } = event.evidence
  assert.ok(temperatures[from - 1] <= 0 && temperatures[from] > 0)
  assert.equal(event.values[from] - event.values[to], decline)
  days[70].reading.t = null
  assert.ok(discover(days).every((e) => e.method !== 'lag'))
})

test('solar rates adapt to both hemispheres, including polar nights and steady tropical light', () => {
  const light = (lat) => discover(history((_, date) => ({ length: daylight(lat, date) })))
  for (const lat of [-78, -58, 58, 78]) {
    const [event] = light(lat)
    assert.equal(event.kind, 'daylight')
    assert.equal(event.evidence.perDay, (event.after - event.before) / 14)
    assert.ok(event.values.every((x) => x >= 0 && x <= 24))
  }
  assert.deepEqual(light(0), [])
})

test('doubling back within a month cannot produce a second marker for the same episode', () => {
  const events = discover(
    history((i) => ({ snow: i < 100 ? 1 : 0, reading: { t: i < 103 ? -5 : 10, rain: i < 108 ? 0 : 10 } })),
  )
  assert.equal(events.length, 1)
})

test('a transient excursion cannot stand in for a sustained shift, including at a source boundary', () => {
  const days = history((i) => ({
    reading: { t: i < 130 ? 0 : i < 144 ? 12 : 0, rain: i >= 130 && i < 144 ? 6 : 0 },
  }))
  assert.deepEqual(discover(days, { selection: { target: 0 } }), [])
  const [comparison] = discover(days)
  assert.equal(comparison.tier, 'comparison')
  assert.equal(comparison.evidence.context, undefined)
  for (const day of days.slice(144)) day.reading = { t: 9, rain: 6 }
  const [event] = discover(days)
  assert.ok(event.evidence.context)
  for (const day of days.slice(145)) day.source = 'other'
  assert.ok(discover(days).every((e) => e.tier === 'comparison' && e.index < 145))
  assert.deepEqual(discover(days, { selection: { target: 0 } }), [])
})
test('anomalies, multi-day downpours and sustained runs retain different evidence', () => {
  const anomaly = discover(
    history((i) => ({ reading: { t: i < 130 ? 0 : i < 141 ? 3 : i < 144 ? 10 : 6 } }), 185),
  )[0]
  assert.equal(anomaly.method, 'anomaly')
  assert.equal(anomaly.evidence.mad, 0)
  assert.equal(anomaly.evidence.scale, 1)
  assert.ok(Number.isFinite(anomaly.reference.statistic))
  const burst = discover(history((i) => ({ reading: { rain: i >= 130 && i <= 132 ? 36 : 0 } })))[0]
  assert.equal(burst.method, 'burst')
  assert.equal(burst.evidence.duration, 3)
  assert.equal(burst.evidence.peak, 108)
  assert.equal(burst.evidence.share, 1)
  const wet = discover(history((i) => ({ reading: { rain: i < 130 ? (i % 3 === 2 ? 3 : 0) : 10 } })))[0]
  assert.equal(wet.method, 'run')
  assert.ok(wet.evidence.run >= 10)
  assert.deepEqual(
    wet.evidence.context.ranges.map((r) => r.values.length),
    [28, 28],
  )
})

test('weather comparisons take priority over seasonal proxies without inventing snow in town', () => {
  const days = history((i) => ({
    reading: { t: i < 210 ? 11 : 12.5, rain: i >= 110 && i < 124 ? 5 : 0 },
    snow: 0,
    mountainSnow: { cover: i < 40 ? 670 : null },
    greenWeight: 1,
    green: i < 300 ? 0.75 : 0.6,
  }))
  const scene = { days, geometry: { terrain: [[0.3], [0.1]], rises: [[772], [1800]] } }
  const { report, events, settings } = discoverScene(scene)
  assert.deepEqual(
    events.map((e) => e.kind),
    ['ridge', 'precip', 'temperature', 'green'],
  )
  assert.equal(report.snow.reason, 'below thresholds')
  assert.equal(report.snow.largest.delta, 0)
  assert.ok(report.precip.rejected['surrounding weeks missing or insufficient'])
  assert.equal(events[0].evidence.rise, 772)
  assert.deepEqual(
    events.slice(0, 3).map((e) => e.tier),
    ['comparison', 'comparison', 'comparison'],
  )
  assert.equal(events[3].tier, 'event')
  assert.deepEqual([events[0].before, events[0].after], [14, 0])
  const saved = JSON.parse(JSON.stringify({ ...scene, eventSettings: settings }))
  assert.deepEqual(discoverScene(saved).events, events)
  assert.deepEqual(
    discoverScene(scene, { selection: { target: 0 } }).events.map((e) => e.kind),
    ['green'],
  )
  assert.deepEqual(discoverScene(scene, { selection: { maximum: 3 } }).events, events.slice(0, 3))
  assert.equal(
    discoverScene(scene, { selection: { maximum: 3, weatherFirst: false } }).events.at(-1).kind,
    'green',
  )
  assert.equal(discoverScene(scene, { enabled: { ridge: false } }).report.ridge.reason, 'disabled')
  assert.equal(
    discoverScene(scene, { comparison: { minRidgeRise: 800 } }).report.ridge.reason,
    'insufficient visible relief',
  )
  assert.equal(
    discoverScene(scene, { comparison: { temperature: 2 } }).report.temperature.reason,
    'below thresholds',
  )
  delete days[40].mountainSnow
  assert.equal(discoverScene(scene).report.ridge.comparisons, 0)
})

test('comparison history is local to a continuous segment and respects the dial seam', () => {
  const days = history((i) => ({ reading: { t: i < 45 ? 10 : 11.6 }, length: i < 330 ? 12 : 12.5 }))
  assert.equal(discover(days).length, 2)
  assert.equal(discover(days, { selection: { gapDays: 110 } }).length, 1)
  for (const d of days.slice(85)) d.source = 'another'
  const { report } = analyze(days)
  assert.ok(report.temperature.missed['short segment'])
  assert.equal(report.temperature.comparisons, 0)
  assert.equal(report.snow.reason, 'no complete same-source periods')
  assert.deepEqual(discover(history(() => ({ reading: { t: 21, rain: 0 }, greenWeight: 1, green: 0.4 }))), [])
})

test('reversals require opposite signs and separation, with a tunable target', () => {
  const days = history((i) => ({ reading: { t: i < 80 || i >= 225 ? 25 : 26.4 } }))
  const markers = discover(days)
  assert.equal(markers.length, 2)
  assert.ok(markers[0].after > markers[0].before && markers[1].after < markers[1].before)
  for (const selection of [{ target: 1 }, { allowOpposite: false }, { oppositeGapDays: 200 }]) {
    assert.equal(discover(days, { selection }).length, 1)
  }
  for (const d of days.slice(225)) d.reading.t = 28
  assert.equal(discover(days).length, 1)
})

test('period, evidence and threshold overrides apply to both selection and export', () => {
  const days = history((i) => ({ reading: { t: i < 100 ? 15 : 17, rain: i >= 210 && i < 217 ? 4 : 0 } }))
  const overrides = { selection: { periodDays: 7 }, precip: { wetDayMm: 3 } }
  const { events, settings } = analyze(days, overrides)
  assert.equal(events.length, 2)
  assert.equal(events[1].evidence.threshold, 3)
  assert.equal(events[1].evidence.wetB, 7)
  assert.equal(events[1].after, 28)
  assert.equal(events[0].values.length, 14)
  assert.deepEqual(events[0].windows[1], [days[100].date, days[106].date])
  assert.deepEqual(discover(days, JSON.parse(JSON.stringify(settings))), events)
  assert.equal(discover(days, { ...overrides, precip: { wetDayMm: 5 } }).length, 1)
  assert.equal(analyze(days).settings.selection.periodDays, 14)
})

test('invalid configurations fail before ranking', () => {
  for (const config of [
    { targets: {} },
    { selection: { targte: 2 } },
    { selection: { target: 5 } },
    { selection: { periodDays: 14.2 } },
    { selection: { gapDays: 8 } },
    { comparison: { minRank: 1.5 } },
    { enabled: { ridge: 1 } },
    { weights: { clarity: 0.25 } },
    { precip: { burstDays: 20 } },
    { contrast: { snow: 0 } },
    { comparison: { minWetDayChange: 2.1 } },
    { ranking: { minWindows: NaN } },
  ]) {
    assert.throws(() => discover([], config))
  }
})

test('provisional history cannot make a marker in the dial, a saved scene or replay', () => {
  const days = history((i) => ({ reading: { rain: i < 150 ? 0 : 12 } }))
  const scene = { days, storiesPending: true }
  const pending = discoverScene(scene)
  assert.deepEqual(pending.events, [])
  assert.deepEqual(discoverScene(JSON.parse(JSON.stringify(scene))).events, [])
  assert.deepEqual(discoverScene({ days }).events.map((e) => e.kind), ['precip'])
})

test('coarse temperatures cannot create a thaw, a ridge melt or a heat story', () => {
  const days = history((i) => ({
    source: 'NASA POWER',
    temperatureSource: 'NASA POWER',
    snow: i < 65 ? 1 : 0,
    mountainSnow: { cover: i < 140 ? 350 : null, trace: i < 140 ? 200 : null },
    reading: { t: i < 210 ? -3 : 15, rain: i < 285 ? 0 : 6 },
  }))
  const kinds = () => discover(days, {}, 950).map((e) => e.kind)
  assert.deepEqual(kinds(), ['precip'])
  for (const row of days) row.temperatureSource = 'Open-Meteo archive'
  // Independent controls let us check both models without relying on their relative rank.
  assert.ok(kinds().includes('snow'))
  assert.ok(kinds().includes('temperature'))
  const ridge = { enabled: { snow: false, temperature: false } }
  assert.ok(discover(days, ridge, 950).some((e) => e.kind === 'ridge'))
  // A single unsupported day before the comparison still feeds both accumulated packs.
  delete days[2].temperatureSource
  assert.deepEqual(kinds(), ['temperature', 'precip'])
  assert.ok(!discover(days, ridge, 950).some((e) => e.kind === 'ridge'))
  // A later fresh pack remains eligible after a bare interval.
  for (const d of days.slice(255)) d.snow = 1
  assert.ok(discover(days, { enabled: { precip: false, temperature: false } }, 950)
    .some((e) => e.kind === 'snow' && e.after > e.before))
})

test('a partial archive preserves independent comparisons and verified recent temperatures', () => {
  const days = history((i) => ({
    source: i < 230 ? 'NASA POWER' : 'Open-Meteo',
    reading: { t: i < 80 ? -5 : i < 295 ? 10 : 21, rain: i < 165 ? 0 : 10 },
  }))
  const events = discover(days)
  assert.deepEqual(events.map((e) => e.kind), ['precip', 'temperature'])
  assert.equal(events.at(-1).source, 'Open-Meteo')
})
