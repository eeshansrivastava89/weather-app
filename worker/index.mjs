import { airQuery, airHit, fetchAir } from './air.mjs'
import { unpack } from '../clock/shared.mjs'
import { usage, recordUsage, weatherSource } from './usage.mjs'
import { currentQuery, readCurrent, fetchCurrent } from './current.mjs'
import { intervalStart } from '../clock/feed.mjs'
import { recentQuery, recentHit, fetchRecent } from './recent.mjs'
import { powerQuery, powerHit, fetchPower, PowerQueue } from './power.mjs'
import { landscapeQuery, landscape } from './landscape.mjs'
const site = 'https://weather.eeshans.com'
const cors = {
  'Access-Control-Allow-Origin': site,
  'Access-Control-Expose-Headers': 'X-Weather-Cache, X-Weather-Fetched, Retry-After',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
}
const problem = (status, reason, extra) =>
  Response.json({ reason }, { status, headers: { ...cors, ...extra } })

export default {
  async fetch(request, env) {
    if (request.method !== 'GET') return problem(405, 'Use GET.')
    if (request.headers.get('Origin') !== site) return problem(403, 'Unsupported origin.')
    let query
    try {
      const { pathname } = new URL(request.url)
      if (env.LANDSCAPES === '1' && pathname === '/v1/landscape') query = landscapeQuery(request.url)
      else if (env.AIR_HISTORY === '1' && pathname === '/v1/air') query = airQuery(request.url)
      else if (env.POWER_HISTORY === '1' && pathname === '/v1/power') query = powerQuery(request.url)
      else if (env.RECENT_HISTORY === '1' && pathname === '/v1/recent') query = recentQuery(request.url)
      else if (env.CURRENT_WEATHER === '1' && pathname === '/v1/current') query = currentQuery(request.url)
      else return problem(400, 'Invalid weather request.')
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
    if (new URL(request.url).pathname === '/station') {
      // Respect IEM's one-second per-IP throttle across all requested locations.
      const now = Date.now()
      const delay = await this.ctx.storage.transaction(async (tx) => {
        const start = Math.max((await tx.get('next')) ?? 0, now)
        if (start - now > 4800) return -1
        await tx.put('next', start + 2200)
        return start - now
      })
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
      return new Response(null, { status: delay < 0 ? 429 : 204 })
    }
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
    // A previous POWER date window can still be in flight at UTC midnight.
    if (this.work && this.end !== query.end) await this.work.catch(() => {})
    const joined = !!this.work
    let response
    try {
      response = await this.serve(query, counts, joined)
      return response
    } finally {
      recordUsage(this.env, query, counts, started, joined, response)
    }
  }

  async serve(query, counts, joined) {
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
        status: result.status ?? 200,
        headers: {
          ...cors,
          'Content-Type': result.body instanceof ArrayBuffer ? 'application/gzip' : 'application/json',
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
    const { key, kind } = query
    const bucket = this.env.CACHE
    counts.r2Reads++
    const write = (...args) => this.write(counts, ...args)
    if (kind === 'landscape') return landscape(query, bucket, write, counts)
    const stored = await bucket.get(key).catch(() => null)
    const meta = stored?.customMetadata
    if (kind === 'current') {
      const hit = await readCurrent(query, stored)
      if (hit) return hit
    } else if (kind === 'air' ? airHit(meta) : kind === 'power' ? powerHit(query, meta) : recentHit(meta)) {
      return { body: await stored.arrayBuffer(), mode: 'HIT', fetched: meta.fetched }
    }
    const cooldown = await this.ctx.storage.get('retry')
    if (cooldown?.until > Date.now())
      throw { ...cooldown, retry: Math.ceil((cooldown.until - Date.now()) / 1000) }

    try {
      const {
        body,
        fetched = new Date().toISOString(),
        ...metadata
      } = kind === 'air'
        ? await this.air(query, stored, counts)
        : kind === 'current'
          ? await fetchCurrent(query, weatherSource(kind, counts, upstream))
          : kind === 'power'
            ? await this.power(query, counts)
            : await fetchRecent(query, weatherSource(kind, counts, upstream))
      const cached = await write(key, body, { fetched, ...metadata })
      return { body, mode: cached ? 'MISS' : 'BYPASS', fetched }
    } catch (e) {
      if (e.retry) await this.ctx.storage.put('retry', { ...e, until: Date.now() + e.retry * 1000 })
      throw e
    }
  }

  async air(query, stored, counts) {
    let prior
    if (stored) {
      try {
        prior = await (await unpack(new Response(stored.body))).json()
      } catch {}
    }
    const air = await fetchAir(query, prior, weatherSource('air', counts, upstream), async (url) => {
      counts.stationGate++
      const gate = this.env.DATASETS.getByName('station-rate-v1')
      const permit = await gate.fetch('https://internal/station', { method: 'POST', body: '{}' })
      if (!permit.ok) return null
      counts.stationCalls++
      const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8500) })
      if (res.status === 429) counts.upstream429++
      if (!res.ok) return null
      return res.text()
    })
    const encoded = Response.json(air).body.pipeThrough(new CompressionStream('gzip'))
    const body = await new Response(encoded).arrayBuffer()
    return { body, through: air.through, timezone: air.timezone, fetched: air.fetched }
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
