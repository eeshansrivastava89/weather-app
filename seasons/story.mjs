// Round the two displayed readings first so their difference always adds up.
export function comparison({ kind, before, after }, metric) {
  const hours = (minutes) => Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm'
  function describe(title, convert, unit, precision = 0, format) {
    const scale = 10 ** precision
    const [a, b] = [before, after].map((n) => Math.round(convert(n) * scale))
    const display = format || ((n) => (n / scale).toFixed(precision))
    const change = Math.abs(b - a)
    const amount = kind === 'daylight' && change < 60 ? change + ' min' : display(change)
    return {
      title,
      delta: (b > a ? '+' : '−') + amount + unit,
      before: display(a),
      after: display(b),
    }
  }
  switch (kind) {
    case 'temperature':
      return describe('Average temperature', (n) => (metric ? n : n * 1.8 + 32), metric ? '°C' : '°F', 1)
    case 'daylight':
      return describe('Average daylight', (n) => n * 60, '', 0, hours)
    case 'precip':
      return describe(
        'Total precipitation',
        (n) => n / (metric ? 1 : 25.4),
        metric ? ' mm' : ' in',
        metric ? 0 : 1,
      )
    case 'visibility':
      return describe(
        'Avg. noon visibility',
        (n) => n / (metric ? 1000 : 1609.344),
        metric ? ' km' : ' mi',
        1,
      )
    case 'green':
      return {
        ...describe('Seasonal NDVI', (n) => n, '', 2),
        story: after > before ? 'Greener' : 'Less green',
      }
    case 'ridge':
      return describe('Ridge snow model', (n) => n, ' days')
    case 'snow':
      return {
        ...describe('Snow model · 0–1', (n) => n, '', 2),
        story: after > before ? 'Snow builds' : 'Snow recedes',
      }
  }
}

// One verifiable detail from the same series. Dates are local to the scene.
export function detail({ kind, values, after, before, method, evidence }, dateAt, metric) {
  const rising = after > before
  const high = Math.max(...values),
    low = Math.min(...values)
  const peak = rising ? high : low
  const date = dateAt(values.indexOf(peak))
  switch (kind) {
    case 'ridge': {
      const height = Math.round(evidence.rise * (metric ? 1 : 1 / 0.3048)).toLocaleString('en-US')
      return 'Modeled snow cover · ' + height + (metric ? ' m' : ' ft') + ' above town'
    }
    case 'precip': {
      if (method === 'run')
        return (
          evidence.run +
          ' days in a row ' +
          (evidence.wet ? 'at or above' : 'below') +
          ' ' +
          evidence.threshold +
          ' mm.'
        )
      if (method === 'comparison' || method === 'shift')
        return 'Wet days (≥' + evidence.threshold + ' mm) · ' + evidence.wetA + ' → ' + evidence.wetB
      const share = Math.round(evidence.share * 100)
      if (method === 'burst')
        return 'The last ' + evidence.duration + ' days brought ' + share + '% of the total.'
      return dateAt(evidence.offset) + ' brought ' + share + '% of the ' + values.length + '-day total.'
    }
    case 'snow': {
      if (method === 'lag')
        return (
          'Snow index fell ' +
          evidence.decline.toFixed(2) +
          ' from ' +
          dateAt(evidence.from) +
          ' to ' +
          dateAt(evidence.to) +
          '.'
        )
      const i = values.findIndex(
        (v, i) => i > 0 && (rising ? v > 0 && values[i - 1] === 0 : v === 0 && values[i - 1] > 0),
      )
      if (i >= 0)
        return rising
          ? 'Model shows new snow on ' + dateAt(i) + '.'
          : 'The snow index hit zero on ' + dateAt(i) + '.'
      return 'Snow index on ' + date + ' · ' + peak.toFixed(2)
    }
    case 'green':
      return '2025 greenness · ' + peak.toFixed(2) + ' on ' + date
    case 'temperature': {
      const unit = metric ? '°C' : '°F'
      const difference = (v) => (Math.abs(v) * (metric ? 1 : 1.8)).toFixed(1) + unit
      if (method === 'rate')
        return (
          dateAt(evidence.from) +
          ' to ' +
          dateAt(evidence.to) +
          ' · ' +
          difference(evidence.change) +
          (rising ? ' warmer' : ' colder')
        )
      if (method === 'anomaly')
        return (
          evidence.run +
          ' days ' +
          (rising ? 'above' : 'below') +
          ' the prior median by ≥' +
          Math.floor(evidence.departure * (metric ? 10 : 18)) / 10 +
          unit
        )
      const count = values
        .slice(values.length / 2)
        .filter((v) => (rising ? v > evidence.center : v < evidence.center)).length
      return (
        count + ' of ' + values.length / 2 + ' days ' + (rising ? 'above' : 'below') + ' the prior median.'
      )
    }
    case 'daylight': {
      const minutes = Math.round(peak * 60)
      return date + ' had ' + Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm of daylight.'
    }
    case 'visibility': {
      const distance = (peak / (metric ? 1000 : 1609.344)).toFixed(1)
      return 'Noon visibility on ' + date + ' · ' + distance + (metric ? ' km' : ' mi')
    }
  }
}

export function heading({ tier, kind, method, before, after, evidence }) {
  if (tier === 'comparison') return 'Local comparison'
  const up = after > before
  switch (kind) {
    case 'precip':
      if (method === 'concentration') return 'Peak day'
      if (method === 'burst') return evidence.duration + '-day burst'
      if (method === 'run') return evidence.wet ? 'Wet spell' : 'Dry spell'
      return up ? 'Wetter weeks' : 'Drier weeks'
    case 'green':
      return 'Satellite · 2025'
    case 'daylight':
      return up ? 'Days lengthen' : 'Days shorten'
    case 'visibility':
      return up ? 'Clearer views' : 'Lower visibility'
    case 'temperature':
      if (method === 'anomaly') return up ? 'Warm spell' : 'Cold spell'
      if (method === 'rate') return up ? 'Rapid warming' : 'Rapid cooling'
      return up ? 'Warmer weeks' : 'Cooler weeks'
    case 'snow':
      return method === 'lag' ? 'Above freezing' : 'Ground cover'
    case 'ridge':
      return 'Ridge cover'
  }
}

const shortDate = (date) =>
  new Date(date + 'T12:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
export function storyText(event, metric) {
  const { title, delta, before, after, story } = comparison(event, metric)
  const periods = event.windows.map(
    ([a, b]) => shortDate(a) + '–' + (a.slice(0, 7) === b.slice(0, 7) ? Number(b.slice(-2)) : shortDate(b)),
  )
  const caption = detail(event, (i) => shortDate(event.dates[i]), metric)
  return { tag: heading(event), title, delta, before, after, story, periods, caption }
}
