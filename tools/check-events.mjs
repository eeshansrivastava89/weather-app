// Offline diagnostic. Synthetics exercise selection, never the displayed weather.
// Run with node tools/check-events.mjs. Pass exported scene paths to audit those too.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { composeYear, places, examples } from '../seasons/year.mjs'
import { discover, discoverScene } from '../seasons/events.mjs'

const args = process.argv.slice(2)
const explain = args.includes('--explain')
const paths = args.filter((arg) => arg !== '--explain')

function check(scene) {
  const { place, days, events } = scene
  const { events: found, settings, report } = discoverScene(scene, explain ? {} : scene.eventSettings)
  if (!explain && events && scene.eventSettings) assert.deepEqual(found, events)
  const { selection: s } = settings
  assert.ok(found.length <= s.maximum)
  const signals = new Map()
  const labels = []
  for (const event of found) {
    const { index, date, kind, method, values, dates, before, after } = event
    const window = days.slice(index - values.length + 1, index + 1)
    assert.equal(days[index].date, date)
    assert.deepEqual(
      dates,
      window.map((d) => d.date),
    )
    assert.deepEqual(
      values,
      window.map(
        (d) =>
          ({
            temperature: d.reading.t,
            precip: d.reading.rain,
            visibility: d.air?.visibility,
            snow: d.snow,
            ridge: Number(d.mountainSnow?.cover != null && d.mountainSnow.cover < event.evidence.rise),
            green: d.green,
            daylight: d.length,
          })[kind],
      ),
    )
    const aggregate = (data) =>
      data.reduce((sum, v) => sum + v, 0) / (event.aggregation === 'sum' ? 1 : s.periodDays)
    assert.equal(before, aggregate(values.slice(0, s.periodDays)))
    assert.equal(after, aggregate(values.slice(s.periodDays)))
    const previous = signals.get(kind)
    if (previous) {
      assert.ok(s.allowOpposite && ['temperature', 'precip'].includes(kind))
      assert.ok(index - previous.index >= s.oppositeGapDays)
      assert.ok((previous.after - previous.before) * (after - before) < 0)
    }
    signals.set(kind, event)
    if (labels.length) assert.ok(index - found[labels.length - 1].index >= s.gapDays)
    labels.push(
      date +
        ' ' +
        kind +
        '/' +
        method +
        ' ' +
        before.toFixed(2) +
        ' → ' +
        after.toFixed(2) +
        ' ' +
        event.unit,
    )
  }
  console.log(
    place.name || place.place,
    days.length,
    'days',
    found.length + (found.length === 1 ? ' marker' : ' markers'),
    labels.join(' | ') || 'no highlights',
  )
  if (!explain) return
  for (const [kind, row] of Object.entries(report)) {
    const { largest, selected, reason, rejected, missed } = row
    console.log(' ', kind, '→', selected.join(', ') || reason)
    for (const e of found.filter((e) => e.kind === kind)) {
      const { evidence: v } = e
      const context = v.context
        ? ' · outer periods ' +
          v.context.before.toFixed(1) +
          ' → ' +
          v.context.after.toFixed(1) +
          ' ' +
          v.context.unit
        : ''
      const support =
        v.separation != null
          ? ' · pair agreement ' + (100 * v.separation).toFixed(1) + '%'
          : v.wetA != null
            ? ' · days ≥ ' + v.threshold + ' mm ' + v.wetA + ' → ' + v.wetB
            : v.rise != null
              ? ' · modeled at +' + v.rise + ' m'
              : v.share != null
                ? ' · period share ' + (100 * v.share).toFixed(1) + '%'
                : ''
      console.log(
        '   ',
        e.date,
        e.source,
        '· rank ' +
          (100 * e.components.rarity).toFixed(1) +
          '% of ' +
          e.reference.windows +
          ' windows' +
          support +
          context +
          ' · score ' +
          e.selectionScore.toFixed(3),
      )
    }
    if (!largest) continue
    const floor = kind === 'ridge' ? settings.comparison.minRidgeDays : settings.comparison[kind]
    console.log(
      '   ',
      row.windows,
      'windows, largest change',
      largest.date,
      largest.delta.toFixed(3),
      largest.unit,
      '· comparison floor',
      floor,
      '· qualified',
      row.events,
      'events,',
      row.comparisons,
      'comparisons',
    )
    for (const [tier, counts] of [
      ['Event', rejected],
      ['Comparison', missed],
    ]) {
      const reasons = Object.entries(counts).map(([name, count]) => name + ' ' + count)
      if (reasons.length) console.log('    ' + tier + ' misses · ' + reasons.join(', '))
    }
  }
}

if (!explain || !paths.length)
  for (const place of [...places, ...examples]) {
    const file = new URL('../seasons/starter/' + place.key + '.bin', import.meta.url)
    const { older, view } = JSON.parse(gunzipSync(readFileSync(file)))
    check(composeYear({ ...view, place, days: older, samples: older }))
  }
for (const path of paths) check(JSON.parse(readFileSync(path, 'utf8')))
if (!explain) stressTest()

function stressTest() {
  const strict = (days) => discover(days, { selection: { target: 0 } })

  // Fixed seed, independent of the hand-tuning fixtures. Compare unmodified
  // records with the same random draws plus a known transition on day 181.
  let state = 5743091
  const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296
  const dates = Array.from({ length: 365 }, (_, i) =>
    new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10),
  )
  for (const persistence of [0, 0.65]) {
    let yearsWithComparisons = 0
    const selected = { temperature: 0, precip: 0, concentrated: 0 }
    const detected = { temperature: 0, precip: 0 }
    for (let trial = 0; trial < 500; trial++) {
      let t = 0,
        wet = random() < 0.35
      const days = dates.map((date) => {
        const innovation = 4 * (random() + random() + random() - 1.5)
        t = t * persistence + Math.sqrt(1 - persistence ** 2) * innovation
        wet = random() < (wet ? 0.35 + 0.65 * persistence : 0.35 * (1 - persistence))
        return {
          date,
          source: 'synthetic',
          reading: { t: 20 + t, rain: wet ? -7 * Math.log(1 - random()) : 0 },
        }
      })
      const markers = discover(days)
      if (markers.some((e) => e.tier === 'comparison')) yearsWithComparisons++
      for (const e of markers)
        if (e.tier === 'event') selected[e.evidence.share != null ? 'concentrated' : e.kind]++
      for (const kind of ['temperature', 'precip']) {
        const planted = days.map(({ date, source, reading }, i) => ({
          date,
          source,
          reading:
            kind === 'temperature'
              ? { t: reading.t + (i >= 180 ? 9 : 0) }
              : { rain: i < 180 ? 0 : 5 + reading.rain },
        }))
        if (
          strict(planted).some((e) => e.kind === kind && e.evidence.context && Math.abs(e.index - 193) <= 7)
        )
          detected[kind]++
      }
    }
    console.log({ syntheticYears: 500, persistence, selected, detected, yearsWithComparisons })
  }
}
