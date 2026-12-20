import { mean } from './analysis.mjs'

export function lessonErrors(rows, lookback) {
  return rows.slice(-90).map((target, j) => {
    const end = rows.length - 90 + j
    const previous = rows.slice(end - lookback, end).map((d) => d.t)
    return Math.abs(mean(previous) - target.t)
  })
}

// Each example focuses on the statistic from this step. The page supplies the data.
export const chapters = [
  ['predict', 'Predict', 'Can you beat yesterday?'],
  ['compare', 'Test', 'Which rule wins over 90 days?'],
  ['sampling', 'Sample', 'How many days are enough?'],
  ['correlation', 'Explain', 'Do warm days follow warm days?'],
]

export function predictionCode(guess, target) {
  return `guess = ${+guess.toFixed(8)}
actual = ${+target.toFixed(8)}
miss = abs(guess - actual)
print(miss)`
}

export function comparisonCode(lookback) {
  return `from statistics import mean

window = ${lookback}
errors = []
for i in range(-90, 0):
    past = temps[i-window:i]
    miss = mean(past) - temps[i]
    errors.append(abs(miss))
print(mean(errors))`
}

export function samplingCode(size) {
  return `from math import sqrt
from statistics import pstdev

n = ${size}
expected = pstdev(errors) / sqrt(n)
print(expected, pstdev(averages))`
}

export function correlationCode(lag, adjust) {
  return `from statistics import correlation

gap = ${lag}
${
  adjust
    ? `values = [t - m for t, m in
          zip(temps, monthly)]`
    : 'values = temps'
}
early = values[:-gap]
late = values[gap:]
print(correlation(early, late))`
}
