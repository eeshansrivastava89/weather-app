// A story is a dated comparison with its evidence. No clock, locale, network,
// geography lookup or random seed. All thresholds are in the source units.
import { clamp, mean } from '../clock/math.mjs'
import { settings } from './event-settings.mjs'
import { visibleRise } from './snow.mjs'

function signals(config, rise) {
  const { coverage } = config
  return [
    ['temperature', '°C', (d) => d.reading?.t],
    ['precip', 'mm', (d) => d.reading?.rain],
    ['snow', 'index', (d) => d.snow],
    [
      'ridge',
      'days',
      (d) => {
        if (!Number.isFinite(d.reading?.t) || !Number.isFinite(d.reading?.rain) || d.reading.rain < 0)
          return null
        const cover = d.mountainSnow?.cover
        // null is an explicit model result (no band reached the cover
        // threshold). A missing snow model must never count as a bare ridge.
        if (cover === null) return 0
        return Number.isFinite(cover) && cover >= 0 ? Number(cover < rise) : null
      },
    ],
    ['visibility', 'm', (d) => d.air?.visibility],
    ['green', 'NDVI', (d) => (d.greenWeight >= coverage.minGreenWeight ? d.green : null)],
    ['daylight', 'h', (d) => d.length],
  ]
}

function source(d, kind) {
  switch (kind) {
    case 'visibility':
      if (d.air?.source === 'model') return 'Open-Meteo noon visibility'
      if (d.air?.source === 'station' && d.air.report?.id && d.air.report.limit === false)
        return 'IEM ' + d.air.report.id
      return null
    case 'green':
      return 'MODIS 2025 seasonal profile'
    case 'daylight':
      return 'Solar geometry'
    case 'precip':
      return d.source
    case 'temperature':
      return d.source && (d.temperatureSource ?? d.source)
    case 'ridge':
    case 'snow':
      return (
        d.source &&
        'Snow model · ' + [...new Set([d.source, d.temperatureSource].filter(Boolean))].join(' + ')
      )
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// Only compare complete, same-feed windows. A change of base feed also
// breaks refined temperature and snow even when the label looks similar.
function windows(days, dates, [kind, unit, read], config) {
  const half = config.selection.periodDays,
    width = 2 * half
  const floor = config.contrast[kind]
  const rows = []
  const snow = kind === 'snow' || kind === 'ridge'
  let inherited = false
  const values = days.map((d) => {
    if (!d) return null
    // POWER's regional temperature can turn valley rain into snow. The
    // precipitation total is still usable. Keep independent signals intact.
    if (
      (snow || kind === 'temperature') &&
      d.source === 'NASA POWER' &&
      d.temperatureSource !== 'Open-Meteo archive'
    ) {
      inherited = snow
      return null
    }
    // A pack carries earlier estimates forward. Wait for the model to
    // clear before using subsequent cover, even across a feed boundary.
    if (inherited) {
      const clear = kind === 'snow' ? d.snow === 0 : d.mountainSnow?.trace === null
      if (!clear) return null
      inherited = false
    }
    return read(d)
  })
  const totals = new Map()
  let streak = 0,
    previous
  for (let i = 0; i < days.length - config.selection.skipLatestDays; i++) {
    const day = days[i],
      value = values[i],
      feed = day && source(day, kind)
    if (
      !feed ||
      day.current ||
      !Number.isFinite(dates[i]) ||
      !Number.isFinite(value) ||
      ((kind === 'precip' || kind === 'visibility') && value < 0) ||
      (kind === 'snow' && (value < 0 || value > 1)) ||
      (kind === 'green' && Math.abs(value) > 1) ||
      (kind === 'daylight' && (value < 0 || value > 24))
    ) {
      streak = 0
      continue
    }
    if (kind === 'precip') {
      const history = totals.get(feed) ?? { days: 0, mm: 0 }
      history.days++
      history.mm += value
      totals.set(feed, history)
    }
    const baseChanged = kind === 'temperature' && day.source !== days[i - 1]?.source
    streak = !baseChanged && feed === previous && dates[i] - dates[i - 1] === 86400000 ? streak + 1 : 1
    previous = feed
    if (streak < width) continue
    const v = values.slice(i - width + 1, i + 1)
    const a = v.slice(0, half),
      b = v.slice(half)
    const aggregate = kind === 'precip' || kind === 'ridge' ? sum : mean
    const before = aggregate(a),
      after = aggregate(b)
    rows.push({
      kind,
      unit,
      floor,
      source: feed,
      segment: i - streak + 1,
      index: i,
      values: v,
      before,
      after,
      delta: after - before,
    })
  }
  return { rows, totals }
}

function sum(values) {
  return values.reduce((total, v) => total + v, 0)
}

// The share of cross-period pairs pointing in the same direction as the
// difference of means. A tie counts half.
function directionalShare(a, b, sign) {
  let wins = 0
  for (const x of a)
    for (const y of b) {
      if (x === y) wins += 0.5
      else if (sign * (y - x) > 0) wins++
    }
  return wins / (a.length * b.length)
}

// Include quiet windows in the reference even when ineligible for selection.
function measure(w, days, record, config) {
  const { precip: p, temperature: t, snow, persistence: limits } = config
  const half = config.selection.periodDays,
    width = 2 * half
  const { kind, values: v, delta, floor, before, after } = w
  const size = Math.abs(delta),
    sign = Math.sign(delta)
  const a = v.slice(0, half),
    b = v.slice(half)
  if (kind === 'precip') {
    const wetA = a.filter((x) => x >= p.wetDayMm).length,
      wetB = b.filter((x) => x >= p.wetDayMm).length
    const count = sign * (wetB - wetA)
    const peak = v.at(-1),
      share = peak / (before + after || 1)
    const burst = sum(v.slice(-p.burstDays)),
      fraction = burst / (before + after || 1)
    record(
      'burst',
      burst,
      fraction >= p.burstShare &&
        delta >= floor &&
        burst >= p.burstMm &&
        peak > 0 &&
        Math.max(...v.slice(-p.burstDays)) < p.dayShare * (before + after),
      fraction,
      { peak: burst, share: fraction, offset: width - p.burstDays, duration: p.burstDays },
    )
    record('concentration', peak, share >= p.dayShare && delta >= floor && peak >= p.dayMm, share, {
      peak,
      share,
      offset: width - 1,
      duration: 1,
    })
    const wet = sign > 0
    let run = 0
    for (let j = width - 1; j >= half; j--) {
      const wetDay = v[j] >= p.wetDayMm
      if (wetDay !== wet) break
      run++
    }
    record(
      'run',
      run,
      run >= half * p.runFraction && count >= half * p.runWetFraction && size >= floor,
      (run + count) / width,
      {
        run,
        wet,
        threshold: p.wetDayMm,
        wetA,
        wetB,
      },
    )
    record(
      'shift',
      size,
      size >= floor && count >= half * p.shiftWetFraction && Math.max(...v) < p.peakToChange * size,
      count / half,
      {
        wetA,
        wetB,
        threshold: p.wetDayMm,
      },
    )
    return
  }

  const center = median(a),
    next = median(b)
  const support = b.filter((x) => sign * (x - center) >= floor * limits.supportMargin).length
  const contrast = sign * (next - center)
  // A directionless or tiny difference still belongs in the reference.
  const separation = size >= floor ? directionalShare(a, b, sign) : 0
  const visible = kind !== 'visibility' || Math.min(before, after) <= config.coverage.maxLowVisibility
  const durable =
    visible &&
    size >= floor &&
    contrast >= Math.max(limits.medianFloor * floor, limits.medianShare * size) &&
    support >= half * limits.supportFraction &&
    separation >= limits.separation
  // Look for a thaw close to the boundary between periods. Snow
  // already depends on temperature. Never infer independent causation.
  let lag = false
  if (kind === 'snow') {
    const temperatures = days.slice(w.index - width + 1, w.index + 1).map((d) => d.reading?.t)
    if (temperatures.every(Number.isFinite)) {
      let decline = 0,
        from = 0
      for (
        let i = half - snow.lookBackDays;
        i <= Math.min(half + snow.lookAheadDays, width - 1 - snow.lagDays);
        i++
      ) {
        const change = v[i] - v[i + snow.lagDays]
        if (temperatures[i - 1] <= 0 && temperatures[i] > 0 && change > decline) {
          decline = change
          from = i
        }
      }
      lag = durable && delta < 0 && decline >= snow.minDecline
      record('lag', decline, lag, separation, {
        temperatures,
        from,
        to: from + snow.lagDays,
        decline,
        unit: '°C',
      })
    }
  }
  const evidence = { support, center, next, separation }
  if (kind === 'green' || kind === 'daylight') {
    // The centers of the two windows are one period apart.
    record('rate', size / half, durable, separation, { ...evidence, perDay: delta / half })
  } else record('shift', size, durable && !lag, separation, evidence)

  if (kind === 'temperature') {
    // A departure from the preceding period’s robust center.
    // A scale floor prevents a nearly constant series from exploding.
    const mad = median(a.map((x) => Math.abs(x - center)))
    const scale = Math.max(t.minScale, 1.4826 * mad)
    const departure = Math.min(...b.slice(-t.anomalyDays).map((x) => sign * (x - center)))
    const robust = Math.max(0, departure) / scale
    record(
      'anomaly',
      robust,
      robust >= t.minRobustScore &&
        departure >= t.minDeviation &&
        size >= floor &&
        separation >= t.anomalySeparation,
      clamp(robust / t.fullRobustScore),
      { center, mad, scale, departure, run: t.anomalyDays },
    )
    const from = half - 1,
      to = from + t.rateDays
    const change = v[to] - v[from]
    record(
      'rate',
      Math.abs(change),
      durable && sign * change >= t.rateDegrees && sign * change >= size * t.rateMultiple,
      support / half,
      { change, from, to },
    )
  }
}

// The center window was chosen for its contrast. Test the direction again
// on disjoint observations on each side, with no borrowing across feeds.
function surrounding(w, byEnd, days, config) {
  const { precip: p, persistence: limits } = config
  const width = w.values.length
  const left = byEnd.get(w.index - width),
    right = byEnd.get(w.index + width)
  if (
    !left ||
    !right ||
    left.source !== w.source ||
    right.source !== w.source ||
    left.segment !== w.segment ||
    right.segment !== w.segment
  )
    return null
  const summarize = (v) => (w.kind === 'precip' ? v.filter((x) => x >= p.wetDayMm).length : mean(v))
  const before = summarize(left.values),
    after = summarize(right.values)
  const contrast = Math.sign(w.delta) * (after - before)
  if (
    contrast <
    (w.kind === 'precip' ? width * limits.outerWetFraction : Math.abs(w.delta) * limits.outerTemperatureShare)
  )
    return null
  const ranges = [left, right].map((row) => ({
    start: days[row.index - width + 1].date,
    end: days[row.index].date,
    values: row.values,
  }))
  return { before, after, unit: w.kind === 'precip' ? 'wet days' : w.unit, ranges }
}

function rank(reference, value) {
  const n = reference.length
  // Midrank counts ties at half weight. Windows overlap, so this is
  // descriptive rank within the available series, never a p-value.
  let below = 0,
    tied = 0
  const tolerance = 1e-9
  for (const sample of reference) {
    if (sample < value - tolerance) below++
    else if (Math.abs(sample - value) <= tolerance) tied++
  }
  const rarity = (below + tied / 2) / n
  return { rarity, below, tied }
}

function scoreWindow(w, size, rarity, support, n, config, evidence) {
  const { ranking: r, weights } = config
  const magnitude =
    w.kind === 'precip'
      ? clamp(Math.log1p(size) / Math.log1p(r.fullPrecipMultiple))
      : clamp(size / r.fullMagnitude)
  const modeled = w.kind === 'snow' || w.kind === 'ridge' || w.kind === 'green'
  const quality =
    (r.supportBase + (1 - r.supportBase) * support) *
    (r.coverageBase + (1 - r.coverageBase) * clamp(n / r.fullCoverageWindows)) *
    (modeled ? r.modelWeight : 1)
  const range = Math.max(...w.values) - Math.min(...w.values)
  const clarity =
    w.kind === 'precip'
      ? evidence.share != null
        ? evidence.share
        : Math.abs(evidence.wetA - evidence.wetB) / config.selection.periodDays
      : clamp(Math.abs(w.delta) / (range || 1))
  const base =
    weights.rarity * rarity +
    weights.magnitude * magnitude +
    weights.quality * quality +
    weights.clarity * clarity
  return { base, components: { rarity, magnitude, quality, clarity } }
}

function counter(counts) {
  return (reason) => {
    counts[reason] = (counts[reason] ?? 0) + 1
  }
}

function candidates({ rows, totals }, days, config, report) {
  const { ranking: r, precip: p } = config
  const reject = counter(report.rejected)
  const groups = new Map(),
    possible = []
  const byEnd = new Map(rows.map((w) => [w.index, w]))
  for (const w of rows) {
    measure(
      w,
      days,
      (method, value, eligible, support, evidence) => {
        const key = method + '|' + w.source
        if (!groups.has(key)) groups.set(key, [])
        const reference = groups.get(key)
        reference.push(value)
        if (eligible) possible.push({ w, method, value, support, evidence, reference })
        else reject(method + ' thresholds')
      },
      config,
    )
  }
  const result = []
  for (const { w, method, value, support, evidence, reference } of possible) {
    const n = reference.length
    if (n < r.minWindows) {
      reject('insufficient reference windows')
      continue
    }
    const concentrated = method === 'concentration' || method === 'burst'
    if (concentrated) {
      evidence.history = totals.get(w.source)
      if (
        method === 'burst'
          ? n < p.burstWindows || value < p.burstHistoryShare * evidence.history.mm
          : n < p.dayWindows || value < p.dayHistoryShare * evidence.history.mm
      ) {
        reject('concentration vs history')
        continue
      }
    }
    if ((w.kind === 'temperature' || w.kind === 'precip') && !concentrated) {
      const context = surrounding(w, byEnd, days, config)
      if (!context) {
        reject('surrounding weeks missing or insufficient')
        continue
      }
      evidence.context = context
    }
    const { rarity, below, tied } = rank(reference, value)
    const size = Math.abs(w.delta) / w.floor
    if (rarity < (concentrated ? r.concentratedRank : r.minRank)) {
      reject('rank')
      continue
    }
    const { base, components } = scoreWindow(w, size, rarity, support, n, config, evidence)
    if (base < r.minBaseScore) {
      reject('score')
      continue
    }
    result.push({
      w,
      method,
      evidence,
      base,
      components,
      reference: {
        windows: n,
        below,
        tied,
        statistic: value,
        unit:
          method === 'run'
            ? 'days'
            : method === 'anomaly'
              ? 'scaled MAD'
              : evidence.perDay != null
                ? w.unit + '/day'
                : w.unit,
      },
    })
  }
  return result
}

// These comparisons describe the two displayed periods only. A high rank
// within a continuous local record does not establish a lasting shift.
function comparisons(rows, config, rise, report) {
  const {
    comparison: c,
    selection: { periodDays: half },
    precip: { wetDayMm },
  } = config
  const groups = new Map()
  for (const w of rows) {
    if (!groups.has(w.segment)) groups.set(w.segment, [])
    groups.get(w.segment).push(Math.abs(w.delta))
  }
  const result = []
  const reject = counter(report.missed)
  for (const w of rows) {
    const { kind, values, delta } = w
    const reference = groups.get(w.segment),
      n = reference.length
    if (n + values.length - 1 < c.minDays || n < config.ranking.minWindows) {
      reject('short segment')
      continue
    }
    const floor = kind === 'ridge' ? c.minRidgeDays : c[kind]
    const size = Math.abs(delta)
    if (size < floor) {
      reject('small change')
      continue
    }
    const { rarity, below, tied } = rank(reference, size)
    if (rarity < c.minRank) {
      reject('local rank')
      continue
    }
    const a = values.slice(0, half),
      b = values.slice(half),
      sign = Math.sign(delta)
    let support, evidence
    if (kind === 'precip') {
      const wetA = a.filter((x) => x >= wetDayMm).length,
        wetB = b.filter((x) => x >= wetDayMm).length
      const count = sign * (wetB - wetA)
      if (count < c.minWetDayChange) {
        reject('wet day count')
        continue
      }
      if (Math.max(...values) > c.maxPeakShare * Math.max(w.before, w.after)) {
        reject('one dominant day')
        continue
      }
      support = count / half
      evidence = { wetA, wetB, threshold: wetDayMm }
    } else if (kind === 'ridge') {
      evidence = { rise }
      support = size / half
    } else {
      if (kind === 'visibility' && Math.min(w.before, w.after) > config.coverage.maxLowVisibility) {
        reject('clear visibility')
        continue
      }
      const center = median(a),
        next = median(b)
      support = directionalShare(a, b, sign)
      if (sign * (next - center) <= 0 || support < c.minSeparation) {
        reject('weak separation')
        continue
      }
      evidence = { center, next, separation: support }
    }
    result.push({
      w,
      method: 'comparison',
      evidence,
      ...scoreWindow(w, size / floor, rarity, support, n, config, evidence),
      reference: { windows: n, below, tied, statistic: size, unit: w.unit },
    })
  }
  return result
}

function eventOf({ w, method, evidence, reference, score, components, diversity, weighted }, days) {
  const { index, kind, unit, source, values, before, after } = w
  const half = values.length / 2
  const dates = days.slice(index - values.length + 1, index + 1).map((d) => d.date)
  return {
    version: 2,
    index,
    date: dates.at(-1),
    kind,
    method,
    tier: method === 'comparison' ? 'comparison' : 'event',
    unit,
    source,
    values,
    dates,
    windows: [
      [dates[0], dates[half - 1]],
      [dates[half], dates.at(-1)],
    ],
    aggregation: kind === 'precip' || kind === 'ridge' ? 'sum' : 'mean',
    before,
    after,
    evidence,
    reference,
    score,
    selectionScore: weighted,
    components: { ...components, diversity },
  }
}

export function analyze(days, overrides = {}, rise = 0) {
  const config = settings(overrides)
  const { selection: s, priority } = config
  const timestamps = days.map((d) => {
    const t = Date.parse(d?.date)
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d.date ? t : NaN
  })
  const report = {},
    strict = [],
    local = []
  for (const signal of signals(config, rise)) {
    const kind = signal[0]
    const item = (report[kind] = { rejected: {}, missed: {}, selected: [] })
    if (!config.enabled[kind]) {
      item.reason = 'disabled'
      continue
    }
    if (kind === 'ridge' && (!Number.isFinite(rise) || rise < config.comparison.minRidgeRise)) {
      item.reason = 'insufficient visible relief'
      continue
    }
    const set = windows(days, timestamps, signal, config)
    item.windows = set.rows.length
    if (!item.windows) {
      item.reason = 'no complete same-source periods'
      continue
    }
    const peak = set.rows.reduce((a, b) => (Math.abs(a.delta) >= Math.abs(b.delta) ? a : b))
    item.largest = { date: days[peak.index].date, delta: peak.delta, unit: peak.unit }
    const strong = kind === 'ridge' ? [] : candidates(set, days, config, item)
    const extra = s.target ? comparisons(set.rows, config, rise, item) : []
    item.events = strong.length
    item.comparisons = extra.length
    strict.push(...strong)
    local.push(...extra)
    if (!strong.length && !extra.length)
      item.reason = !s.target && kind === 'ridge' ? 'comparisons disabled' : 'below thresholds'
  }

  const events = []
  function exclusion({ kind, index, delta }, opposite) {
    const same = events.filter((e) => e.kind === kind)
    if (same.length) {
      if (
        !opposite ||
        !['temperature', 'precip'].includes(kind) ||
        same.length > 1 ||
        Math.sign(same[0].after - same[0].before) === Math.sign(delta)
      )
        return 'repeated signal'
      if (Math.abs(same[0].index - index) < s.oppositeGapDays) return 'nearby reversal'
    }
    const gap = Math.min(
      ...events.map((e) => {
        const daysApart = Math.abs(e.index - index)
        // The first and last dates are neighbours on a full annual dial.
        return days.length <= 365 ? Math.min(daysApart, 365 - daysApart) : daysApart
      }),
    )
    return gap < s.gapDays ? 'nearby marker' : gap
  }
  function choose(pool, limit, opposite = false) {
    while (events.length < limit) {
      let best
      for (const candidate of pool) {
        const gap = exclusion(candidate.w, opposite)
        if (typeof gap !== 'number') continue
        const diversity = clamp(gap / s.fullSpacingDays)
        const score = candidate.base + config.weights.diversity * diversity
        const weighted = score * priority[candidate.w.kind]
        if (!best || weighted > best.weighted) best = { ...candidate, score, diversity, weighted }
      }
      if (!best) break
      const event = eventOf(best, days)
      events.push(event)
      report[event.kind].selected.push(event.date + ' ' + event.method)
    }
  }
  // Within weather, keep the stronger evidence first. Give distinct weather variables the
  // first chance to fill the target before resorting to seasonal proxies.
  const weather = ({ w }) => w.kind !== 'green' && w.kind !== 'daylight'
  if (s.weatherFirst) {
    choose(strict.filter(weather), s.maximum)
    choose(local.filter(weather), s.target)
  }
  choose(strict, s.maximum)
  choose(local, s.target)
  if (s.allowOpposite) choose(local, s.target, true)
  for (const { w } of [...strict, ...local]) {
    const item = report[w.kind]
    if (item.selected.length) continue
    const reason = exclusion(w, s.allowOpposite)
    if (typeof reason === 'number') item.reason = 'marker budget'
    else item.reason ??= reason
  }
  return { events: events.sort((a, b) => a.index - b.index), settings: config, report }
}

export function discover(days, overrides = {}, rise = 0) {
  return analyze(days, overrides, rise).events
}

export function discoverScene(scene, overrides = scene.eventSettings ?? {}) {
  if (scene.storiesPending) return { events: [], settings: settings(overrides), report: {} }
  const { terrain, rises } = scene.geometry ?? {}
  return analyze(scene.days, overrides, terrain?.length && rises?.length ? visibleRise(terrain, rises) : 0)
}
