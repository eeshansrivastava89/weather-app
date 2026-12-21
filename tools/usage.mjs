// Private, read-only. The CLI handles authentication. No token or report is shipped with the app.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

function cloudflare(...args) {
  return JSON.parse(execFileSync('cloudflare', args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }))
}

export function query(day, fields, grouped, now = Date.now()) {
  const from = Date.parse(day + 'T00:00:00Z')
  if (!Number.isFinite(from) || new Date(from).toISOString().slice(0, 10) !== day || from > now)
    throw Error('Use a valid UTC date in YYYY-MM-DD format.')
  const filters = [
    ['$workers.scriptName', 'weather-archive'],
    ['event', 'weather_v1'],
  ].map(([key, value]) => ({ key, value, type: 'string', operation: 'eq' }))
  const calculations = fields.map((key) =>
    key === 'requests'
      ? { operator: 'count', alias: key }
      : { operator: key === 'locationId' ? 'uniq' : 'sum', key, alias: key },
  )
  return {
    queryId: 'weather-clock-usage',
    view: 'calculations',
    chartType: 'aggregate',
    timeframe: { from, to: Math.min(now, from + 86400000 - 1) },
    parameters: {
      filters,
      calculations,
      limit: 20,
      groupBys: grouped ? [{ type: 'string', value: 'route' }] : [],
    },
  }
}

export function aggregates(data) {
  if (data.run?.status !== 'COMPLETED' || !data.calculations?.length)
    throw Error('Cloudflare query returned no calculations.')
  const rows = new Map()
  let sampled = (data.statistics?.abr_level ?? 1) > 1
  for (const { alias, aggregates } of data.calculations) {
    for (const { value, groups, sampleInterval } of aggregates) {
      const key = groups?.find((g) => g.key === 'route')?.value ?? 'total'
      if (!rows.has(key)) rows.set(key, {})
      rows.get(key)[alias] = value
      if (sampleInterval > 1) sampled = true
    }
  }
  return { rows, sampled }
}

export function cacheReport(rows) {
  return Object.fromEntries(
    ['current', 'recent', 'power', 'landscape', 'air']
      .filter((k) => rows.has(k))
      .map((k) => {
        const row = rows.get(k)
        return [
          k,
          {
            requests: row.requests,
            hitRate: row.requests ? ((100 * row.hits) / row.requests).toFixed(1) + '%' : '—',
            hits: row.hits,
            joins: row.joins,
            failed: row.failures,
          },
        ]
      }),
  )
}

export function consistentCounts(routes, upstream, cf) {
  const requests = [...routes.values()].reduce((sum, row) => sum + row.requests, 0)
  return requests === upstream.requests && requests === cf.workerCalls
}

function report(day) {
  const now = Date.now()
  let sampled = false
  function read(keys, grouped = false) {
    const params = query(day, keys, grouped, now)
    const data = cloudflare('observability', 'telemetry', 'query', '--body', JSON.stringify(params))
    const result = aggregates(data)
    sampled ||= result.sampled
    return result.rows
  }
  const routes = read(['requests', 'hits', 'joins', 'failures'], true)
  console.log('Weather Clock · ' + day + ' UTC · shared API only')
  if (!routes.size) {
    console.log('No events yet. Recent traffic can take a minute to appear.')
    return
  }
  const upstream = read([
    'requests',
    'locationId',
    'openCalls',
    'openUnits',
    'nasaCalls',
    'mapCalls',
    'upstream429',
  ]).get('total')
  const cf = read(['workerCalls', 'objectCalls', 'r2Reads', 'r2Puts', 'r2Bytes', 'budgetCalls']).get('total')
  if (!upstream || !cf) throw Error('Incomplete usage report. Retry after ingestion.')
  if (!consistentCounts(routes, upstream, cf)) {
    console.warn('Partial report. Cloudflare counts differ across queries. Retry in a minute.')
    process.exitCode = 1
    return
  }
  // Older events lack this field. Including it in the shared query can
  // silently remove pre-release requests from every upstream counter.
  const stations = routes.has('air') ? read(['stationCalls']).get('total')?.stationCalls : 0
  console.table(cacheReport(routes))
  console.log('Distinct locations (estimate)  ' + upstream.locationId)
  console.log(
    'Open-Meteo  ' +
      upstream.openCalls +
      ' attempts · ~' +
      upstream.openUnits.toFixed(2) +
      ' / 10,000 daily units (' +
      (upstream.openUnits / 100).toFixed(1) +
      '%)',
  )
  console.log(
    'NASA POWER  ' +
      upstream.nasaCalls +
      ' attempts · map and asset fetches  ' +
      upstream.mapCalls +
      ' · station calls  ' +
      (stations ?? 'unavailable') +
      ' · upstream 429s  ' +
      upstream.upstream429,
  )
  console.log('Worker requests  ' + cf.workerCalls + ' · Durable Object requests  ' + cf.objectCalls)
  console.log(
    'R2 GETs  ' +
      cf.r2Reads +
      ' · PUT attempts  ' +
      cf.r2Puts +
      ' · bytes written  ' +
      cf.r2Bytes +
      ' · budget checks  ' +
      cf.budgetCalls,
  )
  console.log('Browser-only traffic excluded. Check Cloudflare billing for charges.')
  if (sampled) console.warn('Cloudflare sampled results. Counts may be approximate.')
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  report(process.argv[2] ?? new Date().toISOString().slice(0, 10))
