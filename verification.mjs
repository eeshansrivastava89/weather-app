import { shiftDate, dataUrl, archiveUrl, sharedArchive } from './live.mjs?v=3'
import { mean } from './analysis.mjs'

export const leads = [1, 3, 7]
const product = 'noaa-gefs-forecast-35-day'
// Up to ten runs per query. Keep requests separate so each can render or retry independently.
const maxConcurrent = 5
const midnight = (date) => date + 'T00:00:00Z'
const utcDay = () => new Date().toISOString().slice(0, 10)

export function evaluationWindow(today = utcDay()) {
  const end = shiftDate(today, -8)
  const dates = Array.from({ length: 90 }, (_, i) => shiftDate(end, i - 89))
  // Ninety targets share 96 initialization dates. The API allows ten per query.
  const batches = []
  // Fixed UTC blocks allow reuse across days. Only the two edges move.
  for (let offset = 0; offset < 96;) {
    const before = shiftDate(end, -offset)
    const size = Math.min(96 - offset, (Date.parse(before) / 86400000) % 10 || 10)
    batches.push({
      initTimesAfter: midnight(shiftDate(before, -size - 1)),
      initTimesBefore: midnight(before),
    })
    offset += size
  }
  // Start the full blocks first so a short final request doesn't delay the first results.
  batches.sort(
    (a, b) =>
      Date.parse(b.initTimesBefore) -
      Date.parse(b.initTimesAfter) -
      (Date.parse(a.initTimesBefore) - Date.parse(a.initTimesAfter)),
  )
  return { dates, batches }
}

function nearGrid(a, b, tolerance) {
  const d = Math.abs(a?.longitude - b.longitude)
  return (
    Number.isFinite(a?.latitude) &&
    Number.isFinite(a?.longitude) &&
    Math.abs(a.latitude - b.latitude) <= tolerance &&
    Math.min(d, Math.abs(360 - d)) <= tolerance
  )
}

// Keep just the three requested forecast steps. Never substitute a neighbouring time or a smaller cohort.
export function readRuns(result, point, batch) {
  const grid = result?.point?.selected
  if (
    result?.dataProduct?.id !== product ||
    result.variables?.temperature_2m?.unit !== 'degree_Celsius' ||
    !nearGrid(grid, point, 0.125001)
  )
    throw Error('Unexpected GEFS grid or units')
  const runs = new Map()
  for (const run of result.forecasts) {
    const date = run.initTime.slice(0, 10)
    const init = midnight(date)
    if (
      Date.parse(run.initTime) !== Date.parse(init) ||
      init <= batch.initTimesAfter ||
      init >= batch.initTimesBefore ||
      runs.has(date)
    )
      throw Error('Unexpected initialization')
    const members = run.ensembleMembers
    if (
      members?.length !== 31 ||
      new Set(members.map((m) => m.member)).size !== 31 ||
      !members.every((m) => Number.isInteger(m.member) && m.member >= 0 && m.member <= 30)
    )
      continue
    const steps = {}
    for (const lead of leads) {
      const i = run.leadTimeHours.indexOf(lead * 24)
      if (i < 0 || Date.parse(run.validTimes[i]) !== Date.parse(midnight(shiftDate(date, lead)))) continue
      const values = members.map((m) => m.data?.temperature_2m?.[i])
      if (values.every(Number.isFinite)) steps[lead] = values.sort((a, b) => a - b)
    }
    runs.set(date, steps)
  }
  return { grid, runs }
}

export function readReference(data, grid) {
  if (
    !nearGrid(data, grid, 0.001) ||
    data.utc_offset_seconds !== 0 ||
    data.hourly_units?.temperature_2m !== '°C'
  )
    throw Error('Unexpected ERA5 grid, time or units')
  const values = new Map()
  data.hourly.time.forEach((time, i) => {
    const t = data.hourly.temperature_2m[i]
    if (time.endsWith('T00:00') && Number.isFinite(t)) values.set(time.slice(0, 10), t)
  })
  if (!values.size) throw Error('No matching ERA5 readings')
  return values
}

export function matchedDays({ dates, runs, reference }) {
  return dates.map((date) => {
    const actual = reference?.get(date)
    const forecasts = leads.map((h) => runs.get(shiftDate(date, -h))?.[h])
    return Number.isFinite(actual) && forecasts.every(Boolean) ? { date, actual, forecasts } : null
  })
}

export function score(days, lead, percent) {
  const index = leads.indexOf(lead)
  const rank = (30 * (100 - percent)) / 200
  function quantile(xs, i) {
    const lo = Math.floor(i)
    return xs[lo] + (xs[Math.ceil(i)] - xs[lo]) * (i - lo)
  }
  const rows = days.map((day) => {
    if (!day) return null
    const { date, actual, forecasts } = day
    const xs = forecasts[index]
    const low = quantile(xs, rank),
      high = quantile(xs, 30 - rank)
    return {
      date,
      actual,
      low,
      high,
      median: xs[15],
      values: xs,
      outcome: actual < low ? 'below' : actual > high ? 'above' : 'inside',
    }
  })
  const paired = rows.filter(Boolean)
  const hits = paired.filter((r) => r.outcome === 'inside').length
  const n = paired.length
  return {
    lead,
    rows,
    n,
    hits,
    coverage: n ? (100 * hits) / n : null,
    width: n ? mean(paired.map((r) => r.high - r.low)) : null,
    mae: n ? mean(paired.map((r) => Math.abs(r.median - r.actual))) : null,
    bias: n ? mean(paired.map((r) => r.median - r.actual)) : null,
  }
}

async function fetchJson(url, signal, options) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  })
  if (!response.ok) throw Error(String(response.status))
  return response.json()
}

async function getReference({ grid, dates }, signal) {
  const point = { latitude: grid.latitude, longitude: grid.longitude }
  return readReference(await fetchJson(dataUrl('reference', point, dates.at(-1)), signal), grid)
}

export function gefsRequest(location, batch) {
  return [
    'https://api.dynamical.org/v1/forecasts',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        queries: [
          {
            dataProductId: product,
            location,
            ...batch,
            variables: ['temperature_2m'],
            maxLeadTimeHours: 168,
          },
        ],
      }),
    },
  ]
}

export function evaluation({ latitude, longitude }, today = utcDay()) {
  return {
    ...evaluationWindow(today),
    today,
    location: { latitude, longitude },
    runs: new Map(),
    completed: new Set(),
  }
}

// Bounded concurrent requests. Preserve successful batches for resuming and retrying in this tab.
export async function evaluate(job, signal, update) {
  const queue = job.batches.filter((batch) => !job.completed.has(batch))
  let referenceTask
  job.problem = ''
  function reference() {
    if (!job.grid || job.reference || referenceTask) return
    referenceTask = getReference(job, signal).then(
      (values) => {
        if (signal.aborted) return
        job.reference = values
        update()
      },
      () => {
        if (!signal.aborted) job.problem = 'ERA5 estimates unavailable.'
      },
    )
  }
  reference()
  async function worker() {
    while (queue.length && !signal.aborted) {
      const batch = queue.shift()
      try {
        const [url, options] = sharedArchive
          ? [
              archiveUrl(
                'gefs',
                job.location,
                batch.initTimesBefore.slice(0, 10),
                batch.initTimesAfter.slice(0, 10),
              ),
            ]
          : gefsRequest(job.location, batch)
        const data = await fetchJson(url, signal, options)
        if (signal.aborted) return
        const { grid, runs } = readRuns(data.results[0], job.location, batch)
        if (job.grid && !nearGrid(grid, job.grid, 0.001)) throw Error('Grid changed')
        job.grid = grid
        reference()
        for (const [date, steps] of runs) job.runs.set(date, steps)
        job.completed.add(batch)
      } catch (error) {
        if (signal.aborted) return
        if (error.message === '429' || error.message === '503') {
          queue.length = 0
          job.problem = 'The archive is busy. Wait a minute before retrying.'
        } else if (!job.problem) job.problem = 'Some NOAA forecasts could not load.'
      }
      update()
    }
  }
  await Promise.all(Array.from({ length: Math.min(maxConcurrent, queue.length) }, worker))
  await referenceTask
}
