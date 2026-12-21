import { usage, recordUsage, weatherSource } from './usage.mjs'
import { currentQuery, readCurrent, fetchCurrent } from './current.mjs'
import { intervalStart } from '../clock/feed.mjs'
import { recentQuery, recentHit, fetchRecent } from './recent.mjs'
import { powerQuery, powerHit, fetchPower, PowerQueue } from './power.mjs'
import { landscapeQuery, landscape } from './landscape.mjs'
import { historyFields, previousFields, sourceUrl, shiftDate } from '../live.mjs?v=3'
import { evaluationWindow, gefsRequest, readRuns, readReference } from '../verification.mjs'

const site = 'https://weather.eeshans.com'
const day = 86400000
const cors = {
  'Access-Control-Allow-Origin': site,
  'Access-Control-Expose-Headers': 'X-Weather-Cache, X-Weather-Fetched, Retry-After',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
}
const problem = (status, reason, extra) =>
  Response.json({ reason }, { status, headers: { ...cors, ...extra } })

// Accept only the five fixed public datasets and the app's actual date windows.
// Never forward arbitrary URLs, headers, query parameters or visitor cookies.
export function dataset(url, now = new Date()) {
  const { pathname, searchParams: q } = new URL(url)
  const kind = pathname.match(/^\/v1\/(climate|history|reference|previous|gefs)$/)?.[1]
  if (!kind) throw Error('Unknown dataset')
  const local = ['climate', 'history', 'previous'].includes(kind)
  const keys = ['latitude', 'longitude']
  if (local) keys.push('timezone')
  if (kind !== 'climate') keys.push('end')
  if (kind === 'gefs') keys.push('start')
  if (q.size !== keys.length || !keys.every((k) => q.get(k))) throw Error('Invalid parameters')
  const point = {}
  for (const k of ['latitude', 'longitude']) {
    const raw = q.get(k)
    const n = Number(raw)
    if (!Number.isFinite(n) || String(n) !== raw || Math.abs(n) > (k === 'latitude' ? 90 : 180))
      throw Error('Invalid coordinate')
    point[k] = n
  }
  const end = q.get('end')
  const today = now.toISOString().slice(0, 10)
  let batch
  if (kind === 'gefs') {
    batch = evaluationWindow(today).batches.find(
      (b) => b.initTimesAfter.slice(0, 10) === q.get('start') && b.initTimesBefore.slice(0, 10) === end,
    )
    if (!batch) throw Error('Invalid NOAA dates')
  } else {
    let date = today
    if (local) {
      point.timezone = q.get('timezone')
      if (!/^[A-Za-z0-9_+\-/]{1,64}$/.test(point.timezone)) throw Error('Invalid timezone')
      date = new Intl.DateTimeFormat('sv-SE', { timeZone: point.timezone }).format(now)
    }
    if (kind !== 'climate' && end !== shiftDate(date, -8)) throw Error('Invalid date')
  }
  const key = [
    'v1',
    kind,
    point.latitude,
    point.longitude,
    point.timezone ?? 'UTC',
    ...(batch ? [q.get('start'), end] : []),
  ].join('/')
  return { kind, point, batch, end, key }
}

export default {
  async fetch(request, env) {
    if (request.method !== 'GET') return problem(405, 'Use GET.')
    if (request.headers.get('Origin') !== site) return problem(403, 'Unsupported origin.')
    let query
    try {
      const { pathname } = new URL(request.url)
      if (env.LANDSCAPES === '1' && pathname === '/v1/landscape') query = landscapeQuery(request.url)
      else if (env.POWER_HISTORY === '1' && pathname === '/v1/power') query = powerQuery(request.url)
      else if (env.RECENT_HISTORY === '1' && pathname === '/v1/recent') query = recentQuery(request.url)
      else if (env.CURRENT_WEATHER === '1' && pathname === '/v1/current') query = currentQuery(request.url)
      else query = dataset(request.url)
    } catch {
      return problem(400, 'Invalid weather request.')
    }
    try {
      return await env.DATASETS.getByName(query.key).fetch('https://internal/', {
        method: 'POST',
        body: JSON.stringify(query),
      })
    } catch {
      return problem(503, 'The archive is unavailable.')
    }
  },
}

// One SQLite-backed coordinator per dataset. Concurrent requests share plain
// bytes, never a response stream owned by a different request.
export class Dataset {
  constructor(ctx, env) {
    this.ctx = ctx
    this.env = env
  }

  async fetch(request) {
    const query = await request.json()
    // Only an internal stub can reach this branch. All coordinate-specific
    // POWER objects use one named coordinator for actual NASA network I/O.
    if (new URL(request.url).pathname === '/nasa') {
      this.nasa ??= new PowerQueue(this.ctx.storage)
      let attempted = false
      const work = this.nasa.run(() => {
        attempted = true
        return fetchPower(query, upstream)
      })
      this.ctx.waitUntil(work)
      const response = await work
      if (attempted) response.headers.set('X-Nasa-Attempt', '1')
      return response
    }
    const started = Date.now()
    const counts = usage()
    const joined = !!this.work
    let response
    try {
      response = await this.serve(query, counts)
      return response
    } finally {
      if (['current', 'recent', 'power', 'landscape'].includes(query.kind))
        recordUsage(this.env, query, counts, started, joined, response)
    }
  }

  async serve(query, counts) {
    // A prior day can still be in flight during local midnight.
    if (this.work && this.end !== query.end) await this.work.catch(() => {})
    const joined = !!this.work
    if (!this.work) {
      this.end = query.end
      this.work = this.load(query, counts).finally(() => {
        this.work = null
      })
      this.ctx.waitUntil(this.work.catch(() => {}))
    }
    try {
      const result = await this.work
      // A write or JOIN can span the boundary. Never send the prior slot.
      if (query.kind === 'current' && intervalStart(Date.parse(result.fetched)) !== intervalStart())
        return problem(503, 'Waiting for current conditions.', { 'Retry-After': '1' })
      return new Response(result.body, {
        headers: {
          ...cors,
          'Content-Type': result.body instanceof ArrayBuffer ? 'application/gzip' : 'application/json',
          'Cache-Control': result.cached
            ? 'private, max-age=' + (query.kind === 'climate' ? 86400 : 3600)
            : 'no-store',
          'X-Weather-Cache': joined ? 'JOIN' : result.mode,
          'X-Weather-Fetched': result.fetched,
        },
      })
    } catch (e) {
      return problem(
        e.status || 502,
        e.reason ||
          (query.kind === 'landscape' ? 'Landscape unavailable.' : 'Invalid or missing weather response.'),
        e.retry ? { 'Retry-After': String(e.retry) } : {},
      )
    }
  }

  async load(query, counts = usage()) {
    const { key, end, kind } = query
    const bucket = this.env.CACHE
    counts.r2Reads++
    const write = (...args) => this.write(counts, ...args)
    if (kind === 'landscape') return landscape(query, bucket, write, counts)
    const history = kind === 'power' || kind === 'recent'
    const snapshot = history || kind === 'current'
    const stored = snapshot ? await bucket.get(key).catch(() => null) : await bucket.get(key)
    const meta = stored?.customMetadata
    if (kind === 'current') {
      const hit = await readCurrent(query, stored)
      if (hit) return hit
    } else if (history) {
      if (kind === 'power' ? powerHit(query, meta) : recentHit(meta))
        return { body: await stored.arrayBuffer(), mode: 'HIT', fetched: meta.fetched }
    } else if (meta && meta.end === (end ?? '') && Date.now() - Date.parse(meta.fetched) < 30 * day) {
      return { body: await stored.text(), mode: 'HIT', fetched: meta.fetched, cached: true }
    }
    const cooldown = await this.ctx.storage.get('retry')
    if (cooldown?.until > Date.now())
      throw { ...cooldown, retry: Math.ceil((cooldown.until - Date.now()) / 1000) }

    let result
    try {
      if (snapshot) {
        const {
          body,
          fetched = new Date().toISOString(),
          ...metadata
        } = kind === 'current'
          ? await fetchCurrent(query, weatherSource(kind, counts, upstream))
          : kind === 'power'
            ? await this.power(query, counts)
            : await fetchRecent(query, weatherSource(kind, counts, upstream))
        const cached = await write(key, body, { fetched, ...metadata })
        return { body, mode: cached ? 'MISS' : 'BYPASS', fetched }
      }
      result = await retrieve(query, stored)
    } catch (e) {
      if (e.retry) await this.ctx.storage.put('retry', { ...e, until: Date.now() + e.retry * 1000 })
      throw e
    }
    const fetched = new Date().toISOString()
    const body = JSON.stringify(result.data)
    // Partial observations remain visible with their matched count, never a cached success.
    const cached =
      result.complete && (await write(key, body, { fetched, end: end ?? '', base: result.base ?? fetched }))
    return { body, fetched, cached, mode: cached ? (result.mode ?? 'MISS') : 'BYPASS' }
  }

  async power(query, counts) {
    counts.nasaGate++
    const gate = this.env.DATASETS.getByName('nasa-power-queue-v1')
    const res = await gate.fetch('https://internal/nasa', { method: 'POST', body: JSON.stringify(query) })
    if (res.headers.has('X-Nasa-Attempt')) counts.nasaCalls++
    if (res.status === 429) counts.upstream429++
    if (!res.ok) throw { status: res.status, retry: Number(res.headers.get('Retry-After')) }
    return { body: await res.arrayBuffer(), start: query.start, end: res.headers.get('X-Last-Day') }
  }

  async write(counts, key, body, customMetadata) {
    try {
      const bytes = typeof body === 'string' ? new TextEncoder().encode(body).length : body.byteLength
      const budget = this.env.BUDGET.getByName('weather-writes')
      counts.budgetCalls++
      const permit = await budget.fetch('https://internal/' + bytes)
      if (!permit.ok) return false
      counts.r2Puts++
      await this.env.CACHE.put(key, body, { customMetadata })
      counts.r2Bytes += bytes
      return true
    } catch {
      // Valid fresh data still reaches the visitor if storage is unavailable.
      return false
    }
  }
}

// Account already has R2. Bound this bucket's contribution even with many unique places.
// 30-day expiry, <= 200 MB and 20k writes/day. A denied write never blocks the response.
export class WriteBudget {
  constructor(ctx) {
    this.storage = ctx.storage
  }
  async fetch(request) {
    const bytes = Number(new URL(request.url).pathname.slice(1))
    const date = new Date().toISOString().slice(0, 10)
    const ok = await this.storage.transaction(async (tx) => {
      const prior = await tx.get('usage')
      const usage = prior?.date === date ? prior : { date, count: 0, bytes: 0 }
      if (
        !Number.isSafeInteger(bytes) ||
        bytes < 1 ||
        usage.bytes + bytes > 200000000 ||
        usage.count >= 20000
      )
        return false
      await tx.put('usage', { date, count: usage.count + 1, bytes: usage.bytes + bytes })
      return true
    })
    return new Response(null, { status: ok ? 204 : 429 })
  }
}

async function upstream(url, options) {
  const response = await fetch(url, { signal: AbortSignal.timeout(25000), ...options })
  if (response.status === 429 || response.status === 503) {
    const detail = await response.json().catch(() => null)
    const daily = /daily/i.test(detail?.reason || '')
    const retry = response.headers.get('Retry-After')
    const seconds = Number(retry) || Math.ceil((Date.parse(retry) - Date.now()) / 1000)
    throw {
      status: response.status,
      reason: daily ? 'Daily archive limit reached.' : 'Archive busy.',
      retry: seconds > 0 ? seconds : daily ? 3600 : 60,
    }
  }
  if (!response.ok) throw Error('Source unavailable')
  return response.json()
}

export async function retrieve({ kind, batch, point, end }, stored) {
  if (kind === 'gefs') {
    const data = await upstream(...gefsRequest(point, batch))
    const result = data.results[0]
    const { runs } = readRuns(result, point, batch)
    const size = (Date.parse(batch.initTimesBefore) - Date.parse(batch.initTimesAfter)) / day - 1
    const complete = runs.size === size && [...runs.values()].every((v) => Object.keys(v).length === 3)
    // Retain original values and member IDs, drop only hours the app never scores.
    for (const run of result.forecasts) {
      const indices = run.leadTimeHours
        .map((h, i) => [h, i])
        .filter(([h]) => [24, 72, 168].includes(h))
        .map(([, i]) => i)
      const select = (values) => indices.map((i) => values[i])
      run.validTimes = select(run.validTimes)
      run.leadTimeHours = select(run.leadTimeHours)
      for (const member of run.ensembleMembers ?? []) {
        if (member.data?.temperature_2m) member.data.temperature_2m = select(member.data.temperature_2m)
      }
    }
    return { data: { results: [result] }, complete }
  }

  const meta = stored?.customMetadata
  // Revisit the provisional tail, including delayed ERA5 revisions. Rebuild monthly.
  const incremental =
    kind === 'history' &&
    meta?.end < end &&
    meta.end >= shiftDate(end, -30) &&
    Date.now() - Date.parse(meta.base) < 30 * day
  const start = incremental ? shiftDate(meta.end, -59) : undefined
  const data = await upstream(sourceUrl(kind, point, end, start))
  if (kind === 'reference') {
    const readings = readReference(data, point)
    const complete =
      readings.size === 90 &&
      Array.from({ length: 90 }, (_, i) => shiftDate(end, -i)).every((d) => readings.has(d))
    return { data, complete }
  }
  if (kind === 'previous') {
    const { hourly } = data
    const hours = new Map()
    for (const time of hourly.time) {
      const date = time.slice(0, 10)
      hours.set(date, (hours.get(date) ?? 0) + 1)
    }
    const complete =
      hours.size === 90 &&
      Array.from({ length: 90 }, (_, i) => hours.get(shiftDate(end, -i))).every(
        (count) => count >= 23 && count <= 25,
      ) &&
      previousFields
        .split(',')
        .every(
          (k) =>
            data.hourly_units[k] === '°C' &&
            hourly[k].length === hourly.time.length &&
            hourly[k].every(Number.isFinite),
        )
    return { data, complete }
  }
  const climate = kind === 'climate'
  const fields = climate ? ['temperature_2m_max'] : historyFields.split(',')
  const { daily } = data
  const first = climate ? '1991-01-01' : shiftDate(end, -734)
  const last = climate ? '2020-12-31' : end
  if (
    data.daily_units.temperature_2m_max !== '°C' ||
    daily.time[0] !== (start ?? first) ||
    daily.time.at(-1) !== last ||
    !fields.every((k) => daily[k].length === daily.time.length)
  )
    throw Error('Unexpected daily data')
  if (incremental) {
    const old = await stored.json()
    const from = old.daily.time.indexOf(first)
    const until = old.daily.time.indexOf(start)
    if (
      from < 0 ||
      until <= from ||
      ['latitude', 'longitude', 'elevation', 'utc_offset_seconds', 'timezone'].some(
        (k) => old[k] !== data[k],
      ) ||
      fields.some((k) => old.daily_units[k] !== data.daily_units[k])
    )
      return retrieve({ kind, point, end })
    for (const k of ['time', ...fields]) daily[k] = old.daily[k].slice(from, until).concat(daily[k])
  }
  const length = climate ? 10958 : 735
  const complete =
    daily.time.length === length &&
    daily.time.every((date, i) => i === 0 || date > daily.time[i - 1]) &&
    fields.every((k) => daily[k].every(Number.isFinite))
  return { data, complete, mode: incremental ? 'UPDATE' : 'MISS', base: incremental ? meta.base : undefined }
}
