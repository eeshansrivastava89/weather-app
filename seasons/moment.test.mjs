import test from 'node:test'
import assert from 'node:assert/strict'
import { moment, paintMoment } from './moment.mjs'
import { screenplay } from '../clock/film.mjs'
import { series } from './vignette.mjs'
import { shiftDate } from '../clock/feed.mjs'

// Only detector-shaped inputs. No geographic or network assumptions.
function sample(kind, a, b, half = 14) {
  const dates = Array.from({ length: half * 2 }, (_, i) => shiftDate('2025-12-27', i))
  const values = dates.map((_, i) => (i < half ? a : b))
  const total = kind === 'ridge' || kind === 'precip'
  return {
    dates,
    kind,
    values,
    source: kind === 'visibility' ? 'Open-Meteo noon visibility' : 'fixture',
    method: 'comparison',
    tier: 'comparison',
    index: dates.length - 1,
    date: dates.at(-1),
    windows: [
      [dates[0], dates[half - 1]],
      [dates[half], dates.at(-1)],
    ],
    before: total ? half * a : a,
    after: total ? half * b : b,
    evidence: { rise: 1200, wetA: 0, wetB: half, threshold: 1 },
  }
}

// Record text separately from the pixels checked by the browser tests.
function lettering(shot, layout, detail, width = () => 0) {
  const lines = []
  const context = new Proxy({
    createLinearGradient: () => ({ addColorStop() {} }),
    measureText: value => ({ width: width(value) }),
    fillText(value, x, y, maxWidth) {
      assert.equal(maxWidth, undefined, 'never compress the glyphs to fit a line')
      lines.push({ value, x, y, font: this.font, ink: this.fillStyle })
    },
  }, { get: (target, key) => target[key] ?? (() => {}) })
  paintMoment(context, shot, 0, layout, detail)
  return lines
}

test('a long daylight headline scales proportionally inside the dial', () => {
  const shot = moment(sample('daylight', 12.35, 11.65), true)
  assert.equal(shot.words.headline, 'Night overtakes day')
  const lines = lettering(shot, 'dial', false, value => value === shot.words.headline ? 310 : 100)
  assert.equal(lines[1].font, '600 25px system-ui, sans-serif')
  assert.equal(lines[4].font, '600 31px system-ui, sans-serif')
})

for (const [kind, a, b] of [
  ['temperature', -8, 15],
  ['ridge', 1, 0],
  ['snow', 0.75, 0.12],
  ['green', 0.1, 0.6],
  ['daylight', 0, 4],
  ['visibility', 1270, 20200],
  ['precip', 0, 7],
]) {
  test(kind + ' keeps one type hierarchy and a stationary chart in every format', () => {
    for (const metric of [true, false]) {
      const shot = moment(sample(kind, a, b), metric)
      const { words, date, subtitle } = shot
      assert.equal(date, kind === 'green' ? 'Satellite · 2025' : 'Dec 2025–Jan 2026')
      assert.ok(words.fact && !/undefined|NaN|Infinity/.test(words.fact))
      assert.ok(shot.label.includes(words.delta))
      const replay = lettering(shot, 'dial', false)
      const held = lettering(shot, 'dial', true)
      assert.deepEqual(held.slice(0, -1), replay)
      const expected = [date, words.headline, subtitle, words.periods[0], words.readings[0],
        words.periods[1], words.readings[1]]
      for (const layout of ['dial', 'film', 'wide', 'compact']) {
        const lines = lettering(shot, layout, true)
        assert.deepEqual(lines.map(l => l.value), layout === 'film' ? expected : [...expected, words.fact])
        assert.equal(new Set(lines.map(l => l.font)).size, 2)
        for (const i of [4, 6]) {
          assert.equal(lines[i].font, lines[1].font)
          assert.equal(lines[i].x, lines[i - 1].x)
          assert.equal(lines[i].ink, shot.points.at(i === 4 ? 0 : -1).ink)
        }
      }
    }
  })

  test(kind + ' uses one continuous daily scale, two dated readings and the same film and print evidence', () => {
    for (const half of [7, 14, 21]) {
      const event = sample(kind, a, b, half)
      for (const metric of [true, false]) {
        const shot = moment(event, metric)
        assert.deepEqual(screenplay({ events: [event], days: [] }, metric), shot)
        assert.doesNotMatch(shot.label, /undefined|NaN|Infinity/)
        assert.ok(shot.label.includes(shot.words.caption))
        if (kind === 'green') {
          assert.match(shot.label, /Satellite · 2025/)
          assert.doesNotMatch(shot.label, /2026/)
        } else assert.match(shot.stamp, /2025–2026/)
        for (const i of [0, 1]) {
          assert.ok(shot.label.includes(shot.words.periods[i] + ' · ' + shot.words.readings[i]))
        }
        assert.deepEqual(shot.points, series(event))
        assert.equal(shot.points.length, half * 2)
        for (const [i, point] of shot.points.entries()) {
          assert.ok(point.x > 44 && point.x < 356)
          assert.equal(point.x < 200, i < half)
          if (i) assert.ok(point.x > shot.points[i - 1].x)
          assert.equal(point.ink, shot.points[i < half ? 0 : half].ink)
        }
        assert.notEqual(shot.points[half - 1].ink, shot.points[half].ink)
        if (kind === 'ridge') assert.deepEqual(shot.words.readings, [half + ' days', '0 days'])
      }
    }
  })
}

test('a station and a model keep distinct labels, and rounding cannot manufacture a visible shift', () => {
  const event = sample('visibility', 1231, 1232)
  assert.match(moment(event, true).stamp, /Modeled/)
  event.source = 'IEM TEST'
  const shot = moment(event, true)
  assert.match(shot.stamp, /Reported/)
  assert.equal(shot.words.delta, '±0.0 km')
})

test('precipitation compares totals from both periods', () => {
  const dry = moment(sample('precip', 5, 2, 7), true)
  assert.deepEqual(dry.words.readings, ['35 mm', '14 mm'])
  assert.equal(dry.words.delta, '−21 mm')
  assert.equal(moment(sample('precip', 0.002, 0, 7), true).words.delta, '±0 mm')
})

test('a change in modeled snow is local to the selected elevation and period', () => {
  const town = moment(sample('snow', 0.94, 0.02), false)
  assert.match(town.label, /Index 0–1.*Town snow model/)
  assert.deepEqual(town.words.readings, ['0.94', '0.02'])
  assert.doesNotMatch(town.label, /winter|gone/)
  assert.match(moment(sample('ridge', 0, 1), true).label, /Ridge snow model.*0 days.*14 days/)
})

test('the daylight story uses the rounded difference, including a single minute', () => {
  assert.equal(moment(sample('daylight', 12, 12 - 1 / 60), true).words.delta, '−1 min')
  assert.equal(moment(sample('daylight', 12, 12.001), true).words.delta, '±0 min')
})
