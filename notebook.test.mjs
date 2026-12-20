import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { archive, backtest, mean, regression, sd, sampleMeans } from './analysis.mjs'
import { lessonErrors, predictionCode, comparisonCode, samplingCode, correlationCode } from './notebook.mjs'

const days = archive(readFileSync(new URL('./weather_by_zip_final.csv', import.meta.url), 'utf8'))['10001']
const rows = days.slice(-365)

test('lesson and model lab score the same 90 one-day forecasts without seeing target temperatures', () => {
  const models = backtest(days, 1, 90)
  for (const [window, key] of [
    [1, 'persistence'],
    [7, 'average'],
  ]) {
    const errors = lessonErrors(rows, window)
    const reference = models.find((m) => m.key === key)
    assert.equal(errors.length, 90)
    assert.equal(mean(errors), reference.mae)
    const changed = structuredClone(rows)
    changed.at(-1).t += 100
    assert.deepEqual(lessonErrors(changed, window).slice(0, -1), errors.slice(0, -1))
  }
})

// Run the exact teaching examples outside the app. Supply the arrays named
// in the captions and check every printed value against the chart math.
for (const metric of [true, false]) {
  test('all displayed Python examples match the lesson in ' + (metric ? '°C' : '°F'), () => {
    const temps = rows.map(({ t }) => (metric ? t : t * 1.8 + 32))
    const monthly = rows.map(({ date }) =>
      mean(temps.filter((_, j) => rows[j].date.slice(5, 7) === date.slice(5, 7))),
    )
    const examples = []
    const expected = []
    function check(source, inputs, ...answers) {
      const setup = Object.entries(inputs).map(([name, x]) => name + ' = ' + JSON.stringify(x))
      examples.push([...setup, source].join('\n'))
      expected.push(...answers)
    }
    for (const guess of [-12.5, 0, 31.2])
      check(predictionCode(guess, temps.at(-1)), {}, Math.abs(guess - temps.at(-1)))
    let seed = 123
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (const window of [1, 7]) {
      const errors = lessonErrors(rows, window).map((e) => (metric ? e : e * 1.8))
      check(comparisonCode(window), { temps }, mean(errors))
      for (const n of [1, 7, 30, 90]) {
        const averages = sampleMeans(errors, n, 1000, random)
        check(samplingCode(n), { errors, averages }, sd(errors) / Math.sqrt(n), sd(averages))
      }
    }
    for (const adjust of [false, true]) {
      const values = temps.map((t, i) => (adjust ? t - monthly[i] : t))
      for (const gap of [1, 3, 7, 14, 30, 90]) {
        check(
          correlationCode(gap, adjust),
          { temps, monthly },
          regression(values.slice(0, -gap), values.slice(gap)).r,
        )
      }
    }
    const result = spawnSync('python3', ['-I', '-'], {
      input: examples.map((source) => 'exec(' + JSON.stringify(source) + ', {})').join('\n'),
      encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
    const printed = result.stdout.trim().split(/\s+/).map(Number)
    assert.equal(printed.length, expected.length)
    expected.forEach((x, i) =>
      assert.ok(Math.abs(printed[i] - x) < 1e-9, 'value ' + i + ' got ' + printed[i] + ' expected ' + x),
    )
  })
}
