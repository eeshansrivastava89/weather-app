import { defaults } from './event-settings.mjs'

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
      delta: (b > a ? '+' : b < a ? '−' : '±') + amount + (unit === ' days' && change === 1 ? ' day' : unit),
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
      return describe('Seasonal NDVI', (n) => n, '', 2)
    case 'ridge':
      return describe('Ridge snow model', (n) => n, ' days')
    case 'snow':
      return describe('Town snow model', (n) => n, '', 2)
  }
}

// Keep the detector record portable. A frame needs only the matching daily
// extremes, never a second copy of the year. Older frames work without them.
export function storyContext(event, scene) {
  if (event.kind !== 'temperature') return
  const rules = scene.eventSettings?.narrative ?? defaults.narrative
  const days = scene.days.slice(event.index + 1 - event.values.length, event.index + 1)
  const valid =
    days.length === event.values.length &&
    days.every((d, i) => {
      const { t, high, low } = d.reading ?? {}
      return (
        d.date === event.dates[i] &&
        !d.current &&
        d.source === days[0].source &&
        (d.temperatureSource ?? d.source) === event.source &&
        event.source !== 'NASA POWER' &&
        t === event.values[i] &&
        Number.isFinite(high) &&
        Number.isFinite(low) &&
        low <= t &&
        high >= t
      )
    })
  if (!valid) return { rules }
  return { rules, highs: days.map((d) => d.reading.high), lows: days.map((d) => d.reading.low) }
}

// Choose a concrete change in daily life only when it agrees with the mean.
// Count against the printed threshold, never against rounded readings.
function temperatureDetail(event, metric, { highs, lows, rules = defaults.narrative } = {}) {
  if (!highs || !lows) return
  const half = event.values.length / 2
  const sign = Math.sign(event.after - event.before)
  const convert = (v) => (metric ? v : v * 1.8 + 32)
  const units = metric ? '°C' : '°F'
  function counts(series, test, direction) {
    const count = (a) => a.filter(test).length
    const a = count(series.slice(0, half)),
      b = count(series.slice(half))
    if (direction * (b - a) >= Math.max(1, half * rules.minChangeFraction))
      return b + (b === 1 ? ' day' : ' days') + (b > a ? ', up from ' : ', down from ') + a + '.'
  }
  const freezes = counts(lows, (v) => v < 0, -sign)
  if (freezes) return 'Lows below ' + convert(0) + units + ' · ' + freezes
  for (const degrees of [rules.hotHighC, rules.warmHighC]) {
    const level = Math.round(convert(degrees))
    const change = counts(highs, (v) => convert(v) >= level, sign)
    if (change) return 'Highs hit ' + level + units + ' on ' + change
  }
}

// Describe these dates only. A single year cannot establish a season.
function headline(
  { kind, before, after, method, evidence, windows, values },
  { rules = defaults.narrative, highs } = {},
) {
  const up = after > before
  switch (kind) {
    case 'temperature': {
      const [start, end] = windows[1]
      const month =
        start.slice(0, 7) === end.slice(0, 7) &&
        new Date(end + 'T12:00Z').toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })
      if (after <= 0) {
        if (before > 0) return after === 0 ? 'At freezing' : 'Below freezing'
        return up ? 'Cold eases' : 'A deeper freeze'
      }
      if (before <= 0) return 'Above freezing'
      if (method === 'rate') return up ? 'A sudden warm-up' : 'A quick cool-down'
      const warmDays = highs?.slice(values.length / 2).filter((v) => v >= rules.warmHighC).length ?? 0
      if (up && (after >= rules.warmMeanC || warmDays >= values.length / 4))
        return month ? month + ' heats up' : 'Hotter days'
      if (!up && before >= rules.warmMeanC) return month ? month + ' cools off' : 'The heat eases'
      return up ? 'Warmer days' : 'A cooler spell'
    }
    case 'precip':
      if (method === 'concentration') return 'One very wet day'
      if (method === 'burst') return 'A wet stretch'
      if (method === 'run') return evidence.wet ? 'Wet day after day' : 'A run of dry days'
      if (evidence.wetB === values.length / 2) return 'Wet every day'
      if (evidence.wetB === 0) return 'A dry stretch'
      if (evidence.wetA > values.length / 4 && evidence.wetB < values.length / 4) return 'Dry days return'
      return up ? 'More wet days' : 'Fewer wet days'
    case 'ridge':
      return up ? 'Snow on the peaks' : 'Snow retreats'
    case 'snow':
      if (method === 'lag') return 'A thaw in town'
      return up ? 'Snow spreads' : 'Snow retreats'
    case 'green':
      return up ? 'The land greens' : 'The green fades'
    case 'visibility':
      return up ? 'A clearer view' : 'The view fades'
    case 'daylight': {
      const days = values.slice(values.length / 2)
      if (up && before === 0) return 'Daylight returns'
      if (up && days.every((v) => v === 24)) return 'Midnight sun'
      if (!up && after === 0) return 'Polar night'
      if (before < 12 && after > 12) return 'Day overtakes night'
      if (before > 12 && after < 12) return 'Night overtakes day'
      return up ? 'Longer days' : 'Longer nights'
    }
  }
}

export function detail(event, dateAt, metric, context) {
  const { kind, values, after, before, method, evidence } = event
  const rising = after > before
  const half = values.length / 2
  const recent = values.slice(half)
  const peak = rising ? Math.max(...recent) : Math.min(...recent)
  const date = dateAt(half + recent.indexOf(peak))
  switch (kind) {
    case 'ridge': {
      const height = Math.round(evidence.rise * (metric ? 1 : 1 / 0.3048)).toLocaleString('en-US')
      return (
        height +
        (metric ? ' m' : ' ft') +
        ' above town · ' +
        before +
        ' → ' +
        after +
        (after === 1 ? ' day' : ' days') +
        ' of cover'
      )
    }
    case 'precip': {
      if (method === 'run')
        return (
          evidence.run +
          ' straight days ' +
          (evidence.wet ? 'at or above' : 'under') +
          ' ' +
          evidence.threshold +
          ' mm.'
        )
      if (method === 'comparison' || method === 'shift')
        return (
          'Wet days ' +
          (rising ? 'rose' : 'fell') +
          ' from ' +
          evidence.wetA +
          ' to ' +
          evidence.wetB +
          ' (≥' +
          evidence.threshold +
          ' mm).'
        )
      const share = evidence.peak === before + after ? 100 : Math.min(99, Math.round(evidence.share * 100))
      if (method === 'burst')
        return (
          'The last ' +
          (evidence.duration === 1 ? 'day' : evidence.duration + ' days') +
          ' brought ' +
          share +
          '% of the total.'
        )
      return dateAt(evidence.offset) + ' brought ' + share + '% of the ' + values.length + '-day total.'
    }
    case 'snow':
      if (method === 'lag')
        return 'The daily mean passed ' + (metric ? '0°C' : '32°F') + ' on ' + dateAt(evidence.from) + '.'
      return 'The snow model reached ' + peak.toFixed(2) + ' on ' + date + '.'
    case 'green':
      return '2025 satellite profile · ' + peak.toFixed(2) + ' on ' + date
    case 'temperature': {
      const unit = metric ? '°C' : '°F'
      if (method === 'rate')
        return (
          dateAt(evidence.from) +
          ' to ' +
          dateAt(evidence.to) +
          ' · ' +
          (Math.abs(evidence.change) * (metric ? 1 : 1.8)).toFixed(1) +
          unit +
          (rising ? ' warmer' : ' colder')
        )
      const milestone = temperatureDetail(event, metric, context)
      if (milestone) return milestone
      const average = (metric ? peak : peak * 1.8 + 32).toFixed(1)
      return date + ' averaged ' + average + unit + '.'
    }
    case 'daylight': {
      const minutes = Math.round(peak * 60)
      return date + ' had ' + Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm of daylight.'
    }
    case 'visibility': {
      const distance = (peak / (metric ? 1000 : 1609.344)).toFixed(1)
      const source = event.source?.startsWith('Open-Meteo') ? 'modeled' : 'reported'
      return date + ' at noon · ' + distance + (metric ? ' km ' : ' mi ') + source + ' visibility'
    }
  }
}

export function heading({ tier, kind, method, evidence, source }) {
  if (tier === 'comparison') return kind === 'snow' ? 'Comparison · 0–1' : 'Local comparison'
  switch (kind) {
    case 'precip':
      if (method === 'concentration') return 'Peak day'
      if (method === 'burst') return evidence.duration + '-day burst'
      if (method === 'run') return evidence.run + ' days in a row'
      return 'Wet-day count'
    case 'green':
      return 'Satellite · 2025'
    case 'daylight':
      return 'Day length'
    case 'visibility':
      return source?.startsWith('Open-Meteo') ? 'Model estimate' : 'Station report'
    case 'temperature':
      if (method === 'anomaly') return evidence.run + '-day spell'
      if (method === 'rate') return 'Rapid change'
      return 'Sustained shift'
    case 'snow':
      return 'Avg. index · 0–1'
    case 'ridge':
      return 'Days with cover'
  }
}

const shortDate = (date) =>
  new Date(date + 'T12:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
export function storyText(event, metric, context) {
  const { title, delta, before, after } = comparison(event, metric)
  const periods = event.windows.map(
    ([a, b]) => shortDate(a) + '–' + (a.slice(0, 7) === b.slice(0, 7) ? Number(b.slice(-2)) : shortDate(b)),
  )
  const caption = detail(event, (i) => shortDate(event.dates[i]), metric, context)
  const short = {
    temperature: 'Avg. temp',
    precip: 'Precipitation',
    daylight: 'Avg. daylight',
    visibility: 'Avg. visibility',
  }
  const measure = (short[event.kind] ?? title) + ' · ' + delta
  return {
    title,
    tag: heading(event),
    headline: headline(event, context),
    measure,
    delta,
    before,
    after,
    periods,
    caption,
  }
}
