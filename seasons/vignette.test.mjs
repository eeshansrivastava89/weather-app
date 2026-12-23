import test from 'node:test'
import assert from 'node:assert/strict'
import { palette, series } from './vignette.mjs'
import { heading, storyText } from './story.mjs'
import { discover } from './events.mjs'

test('daily plot preserves the zero baseline, actual peaks and exact detector span', () => {
  const days = Array.from({ length: 365 }, (_, i) => ({
    source: 'fixture',
    date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10),
    reading: { rain: i >= 130 && i <= 132 ? 36 : 0 },
  }))
  const [e] = discover(days)
  assert.equal(heading(e), '3-day burst')
  const points = series(e)
  assert.equal(points.length, e.dates.length)
  assert.deepEqual(
    points.filter((p) => p.focus).map((p) => p.height),
    [52, 52, 52],
  )
  assert.ok(points.slice(0, -3).every((p) => p.height === 0))
  assert.equal(points[0].ink, points[13].ink)
  assert.notEqual(points[14].ink, points[13].ink)
  const text = storyText(e, true)
  assert.equal(text.delta, '+108 mm')
  assert.equal(text.caption, 'The last 3 days brought 100% of the total.')
  assert.equal(storyText(e, false).delta, '+4.3 in')
})

test('every visual has a palette, two series colors and bounded points at the shortest and longest periods', () => {
  const kinds = ['snow', 'ridge', 'temperature', 'green', 'visibility', 'daylight', 'precip']
  for (const kind of kinds)
    for (const n of [7, 21]) {
      const event = { kind, values: Array.from({ length: 2 * n }, (_, i) => Number(i >= n)), evidence: {} }
      const points = series(event)
      assert.equal(palette(event).length, 4)
      assert.equal(new Set(points.map((p) => p.ink)).size, 2)
      assert.ok(points.every((p) => p.height >= 0 && p.height <= 52 && p.x > 0 && p.x < 400 && !p.focus))
      assert.equal(points[0].bars, kind === 'precip' || kind === 'ridge')
    }
})

test('method accents use only the detector evidence and keep comparison labels distinct', () => {
  const values = Array.from({ length: 28 }, (_, i) => i)
  for (const [evidence, start, end] of [
    [{ run: 3 }, 25, 27],
    [{ from: 12, to: 18 }, 12, 18],
    [{ offset: 27, duration: 1 }, 27, 27],
  ]) {
    const points = series({ values, kind: 'temperature', evidence })
    assert.equal(
      points.findIndex((p) => p.focus),
      start,
    )
    assert.equal(
      points.findLastIndex((p) => p.focus),
      end,
    )
  }
  assert.equal(heading({ tier: 'comparison', kind: 'snow' }), 'Comparison · 0–1')
  assert.equal(heading({ method: 'lag', kind: 'snow' }), 'Avg. index · 0–1')
  assert.notDeepEqual(
    palette({ kind: 'temperature', before: 4, after: 17 }),
    palette({ kind: 'temperature', before: 17, after: 4 }),
  )
})

test('small differences keep their proportion without stretching to fill the plot', () => {
  const heights = (kind, ...values) => series({ values, kind, evidence: {} }).map(p => +p.height.toFixed(2))
  assert.deepEqual(heights('temperature', -1, -1), [26, 26])
  assert.deepEqual(heights('temperature', -1, -.9), [25.48, 26.52])
  assert.deepEqual(heights('precip', 0, 1), [0, 10.4])
  assert.deepEqual(heights('visibility', 0, 100), [0, 1.04])
  assert.deepEqual(heights('green', -0.99, -0.94), [3.47, 20.8])
  assert.deepEqual(heights('daylight', 23.75, 24), [39, 52])
  assert.deepEqual(heights('daylight', 0, 0), [0, 0])
  assert.deepEqual(heights('snow', .1, .2), [5.2, 10.4])
  assert.deepEqual(heights('ridge', 0, 1), [0, 52])
})
