// Edit here, rebuild with node tools/prepare-site.mjs and reload.
// All distances are metres, precipitation mm and temperatures °C.
// discover(days, { selection: { target: 2 } }) overrides only that field.
// Display only. Minimum daily chart spans in °C, mm, hours, metres and NDVI.
// These do not affect detection, the saved evidence or the selected units.
export const chartMinSpan = { temperature: 5, precip: 5, daylight: 1, visibility: 5000, green: 0.15 }

export const defaults = {
  selection: {
    target: 3, // Fill missing stories with local comparisons. Zero disables them.
    maximum: 4, // The dial and replay budget support up to four.
    periodDays: 14, // Each marker compares two adjacent periods.
    skipLatestDays: 7,
    gapDays: 45,
    fullSpacingDays: 90,
    oppositeGapDays: 90, // A second temperature or wet/dry story must reverse direction.
    allowOpposite: true,
    weatherFirst: true, // Fill with weather before daylight and greenness.
  },
  // Editorial choices only. They never change which markers qualify.
  narrative: {
    warmMeanC: 20, // A warm mean or half the highs at warmHighC supports "heats up".
    warmHighC: (80 - 32) / 1.8, // Round to whole degrees in the selected units before counting.
    hotHighC: 35,
    minChangeFraction: 0.25, // Minimum change in share of days crossing a threshold.
  },
  enabled: {
    temperature: true,
    precip: true,
    snow: true,
    ridge: true,
    visibility: true,
    green: true,
    daylight: true,
  },
  weights: { rarity: 0.3, magnitude: 0.25, quality: 0.2, clarity: 0.15, diversity: 0.1 },
  ranking: {
    minWindows: 10,
    minRank: 0.85,
    concentratedRank: 0.98,
    minBaseScore: 0.58,
    fullCoverageWindows: 90,
    modelWeight: 0.85,
    supportBase: 0.5,
    coverageBase: 0.65,
    fullMagnitude: 3,
    fullPrecipMultiple: 15,
  },
  // Minimum differences for the strict detectors. Precipitation uses totals.
  contrast: { temperature: 2.5, precip: 14, snow: 0.28, visibility: 3000, green: 0.065, daylight: 0.82 },
  // These are descriptive comparisons only. Require a local high rank,
  // a meaningful absolute change and a long enough continuous segment.
  comparison: {
    minDays: 90,
    minRank: 0.9,
    minSeparation: 0.9,
    minWetDayChange: 5,
    maxPeakShare: 0.5,
    minRidgeRise: 500,
    minRidgeDays: 6,
    temperature: 1,
    precip: 20,
    snow: 0.2,
    visibility: 2500,
    daylight: 0.25,
    green: 0.05,
  },
  // Multipliers within each selection pass. Use enabled to turn a signal off.
  priority: { temperature: 1, precip: 1, snow: 1, ridge: 1, visibility: 1, daylight: 0.8, green: 0.6 },
  persistence: {
    supportFraction: 11 / 14,
    supportMargin: 0.4,
    medianFloor: 0.7,
    medianShare: 0.6,
    separation: 0.94,
    // The outer blocks each have twice the period length.
    outerTemperatureShare: 0.8,
    outerWetFraction: 15 / 28,
  },
  precip: {
    wetDayMm: 1,
    runFraction: 10 / 14,
    runWetFraction: 9 / 14,
    shiftWetFraction: 10 / 14,
    peakToChange: 0.6,
    dayMm: 20,
    dayShare: 0.55,
    dayHistoryShare: 0.12,
    dayWindows: 56,
    burstDays: 3,
    burstMm: 75,
    burstShare: 0.5,
    burstHistoryShare: 0.085,
    burstWindows: 150,
  },
  temperature: {
    anomalyDays: 3,
    minScale: 1,
    minDeviation: 4,
    minRobustScore: 3,
    fullRobustScore: 4,
    anomalySeparation: 0.88,
    rateDays: 3,
    rateDegrees: 7,
    rateMultiple: 1.25,
  },
  snow: { lagDays: 6, lookBackDays: 5, lookAheadDays: 2, minDecline: 0.35 },
  coverage: { minGreenWeight: 0.9, maxLowVisibility: 10000 },
}

// Fail loudly on misspellings, invalid units or impossible dial settings.
export function settings(overrides = {}) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides))
    throw Error('Expected an event settings object')
  const config = {}
  for (const section of Object.keys(overrides)) {
    if (!Object.hasOwn(defaults, section)) throw Error('Unknown event setting: ' + section)
  }
  for (const [section, base] of Object.entries(defaults)) {
    const patch = Object.hasOwn(overrides, section) ? overrides[section] : {}
    if (!patch || typeof patch !== 'object' || Array.isArray(patch))
      throw Error('Invalid event settings: ' + section)
    const values = (config[section] = { ...base, ...patch })
    for (const [key, v] of Object.entries(values)) {
      const name = section + '.' + key
      if (!Object.hasOwn(base, key)) throw Error('Unknown event setting: ' + name)
      const flag = typeof base[key] === 'boolean'
      if (flag ? typeof v !== 'boolean' : !Number.isFinite(v) || v < 0)
        throw Error('Invalid event setting: ' + name)
      if (/Days$|Windows$|^minWetDayChange$|^(target|maximum)$/.test(key) && !Number.isInteger(v))
        throw Error('Expected whole number: ' + name)
      if (
        (['weights', 'priority'].includes(section) ||
          /Fraction$|Share$|Rank$|^minBaseScore$|[sS]eparation$|Base$|Weight$/.test(key)) &&
        v > 1
      )
        throw Error('Expected fraction: ' + name)
    }
  }
  if (config.narrative.hotHighC <= config.narrative.warmHighC)
    throw Error('Expected hotHighC above warmHighC')
  const { selection: s, temperature: t, precip: p, snow, ranking: r } = config
  if (
    s.maximum > 4 ||
    s.target > s.maximum ||
    s.periodDays < 7 ||
    s.periodDays > 21 ||
    s.gapDays < 2 * s.periodDays ||
    s.fullSpacingDays < 1 ||
    s.skipLatestDays < 1
  )
    throw Error('Invalid marker count, period or spacing')
  if (
    [t.anomalyDays, t.rateDays, p.burstDays, snow.lagDays].some((n) => n < 1 || n > s.periodDays) ||
    snow.lookBackDays >= s.periodDays ||
    snow.lookAheadDays >= s.periodDays
  )
    throw Error('Detector interval exceeds periodDays')
  if (
    [
      r.fullCoverageWindows,
      r.minWindows,
      r.fullMagnitude,
      r.fullPrecipMultiple,
      t.minScale,
      t.fullRobustScore,
      p.wetDayMm,
      p.dayMm,
      p.burstMm,
      ...Object.values(config.contrast),
      ...Object.values(config.comparison),
    ].some((v) => v <= 0)
  )
    throw Error('Expected positive event thresholds')
  if (Math.abs(Object.values(config.weights).reduce((a, b) => a + b, 0) - 1) > 1e-9)
    throw Error('Event weights must sum to 1')
  return config
}
