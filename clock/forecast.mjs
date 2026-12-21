import { fit, mean } from '../analysis.mjs'

// Keep the choices in a stable order so changing the horizon never moves a control.
export const methods = {
  persistence: {
    name: 'Persistence',
    rule: 'Repeat the last day',
    explain:
      'Use the last daily mean for every forecast. This baseline works well during steady weather and misses sudden changes.',
    code: 'return past[-1]',
  },
  average: {
    name: 'Moving average',
    rule: 'Weight each day equally',
    explain:
      'Average the most recent days. A longer window smooths out fluctuations, but it can lag behind a sudden cold front.',
    code: 'return mean(past[-window:])',
  },
  smooth: {
    name: 'Exponential smoothing',
    rule: 'Favor recent days',
    explain:
      'Give the latest day 35% of the weight and the previous estimate 65%. Each older day matters a little less. A sharp change takes time to register.',
    code: `estimate = past[0]
for t in past[1:]:
    estimate = .35*t + .65*estimate
return estimate`,
  },
  linear: {
    name: 'Linear regression',
    rule: 'Fit a straight line',
    explain:
      'Pair each day with the day 1, 3 or 7 days later. Fit a line through the pairs to estimate what follows the latest temperature. The line can miss extremes.',
    code: `x, y = past[:-lead], past[lead:]
mx, my = mean(x), mean(y)
dx = [t - mx for t in x]
spread = sum(d*d for d in dx)
if not spread:
    return mean(y)
cross = sum(d*(t - my)
            for d, t in zip(dx, y))
slope = cross / spread
return my + slope*(past[-1] - mx)`,
  },
  analog: {
    name: 'Nearest neighbors',
    rule: 'Match three-day patterns',
    explain:
      'Find five stretches that resemble the last three days. Average the temperatures that followed. Rare conditions may have few good matches.',
    code: `matches = []
for i in range(2, len(past)-3-lead):
    distance = sum(
        (past[i-j] - past[-1-j])**2
        for j in range(3)
    )
    matches.append((distance, i))
nearest = sorted(matches)[:5]
return mean(past[i+lead]
            for _, i in nearest)`,
  },
}

export function predictions(history, h, window) {
  if (history.length < 30 || window < 1 || window > 30 || ![1, 3, 7].includes(h))
    throw Error('Insufficient history or invalid settings')
  return { ...fit(history, h), average: mean(history.slice(-window)) }
}

// Refit at every cutoff. The last available day is i - h, even for the baseline.
export function evaluate(rows, count, h, window) {
  const temps = rows.map((r) => r.t)
  if (count < 2 || temps.some((t) => !Number.isFinite(t))) throw Error('Invalid test series')
  const tests = rows.slice(-count).map((day, j) => {
    const end = rows.length - count + j - h + 1
    if (end < 30) throw Error('Insufficient history')
    return {
      ...day,
      cutoff: rows[end - 1].date,
      pred: predictions(temps.slice(Math.max(0, end - 180), end), h, window),
    }
  })
  const scores = {}
  for (const key of Object.keys(methods)) {
    scores[key] = mean(tests.map((row) => Math.abs(row.pred[key] - row.t)))
  }
  return { tests, scores, h, window }
}

// Changing only the mean window leaves the four other fits and all cutoffs intact.
export function adjustWindow(rows, results, window) {
  const { tests, h } = results
  tests.forEach((row, j) => {
    const end = rows.length - tests.length + j - h + 1
    row.pred.average = mean(rows.slice(end - window, end).map((r) => r.t))
  })
  results.scores.average = mean(tests.map((row) => Math.abs(row.pred.average - row.t)))
  results.window = window
}

// Fit on Celsius even for °F display so ties in nearest-neighbor distance are consistent.
export function notebook(rows, results, key, focus, metric) {
  const { tests, h, window } = results
  const count = tests.length
  const input = rows.slice(-(count + h - 1 + 180))
  const data =
    '# Daily means in Celsius, ' +
    input[0].date +
    ' to ' +
    input.at(-1).date +
    '\ntemps = ' +
    JSON.stringify(input.map((d) => d.t))
  const model = `from statistics import mean

lead = ${h}
${key === 'average' ? 'window = ' + window + '\n' : ''}
def predict(past):
    ${methods[key].code.replaceAll('\n', '\n    ')}`
  const score = `errors = []
start = len(temps) - ${count}
for i in range(start, len(temps)):
    end = i - lead + 1
    past = temps[max(0, end-180):end]
    guess = predict(past)
    errors.append(abs(temps[i] - guess))
    if i == start + ${focus}:
        forecast = guess

${metric ? '' : 'forecast = forecast * 1.8 + 32\n'}mae = mean(errors)${metric ? '' : ' * 1.8'}
print(round(forecast, 1), round(mae, 2))`
  return { model, score, source: [data, model, score].join('\n\n') }
}

export function lesson(samples, selected) {
  // When the dial reaches recent model days, replay the last available archive target.
  const next = samples.findIndex((row) => row.date > selected)
  const end = next < 0 ? samples.length - 1 : Math.max(37, next)
  const count = Math.min(90, end - 35)
  return { rows: samples.slice(0, end + 1), count }
}
