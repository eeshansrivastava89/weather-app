import { powerDay, powerURL, powerWindow, rowsOf } from '../clock/weather.mjs'
import { shiftDate } from '../clock/feed.mjs'
import { coordinates } from './point.mjs'

const units = { T2M: 'C', T2M_MIN: 'C', T2M_MAX: 'C', WS10M: 'm/s', PRECTOTCORR: 'mm/day', CLOUD_AMT: '%' }

export function powerQuery(url, now = new Date()) {
  const point = coordinates(url)
  const { start, end } = powerWindow(now.toISOString().slice(0, 10))
  return { kind: 'power', point, start, end, key: ['power-v1', point.latitude, point.longitude].join('/') }
}

export function powerHit({ start, end }, meta, now = Date.now()) {
  const age = now - Date.parse(meta?.fetched)
  return age >= 0 && age < 7 * 86400000 && meta.start <= start && meta.end >= end
}

export async function fetchPower({ point, start, end }, upstream) {
  // A six-day overlap avoids one new write every midnight. Never let an
  // incomplete optional day spoil the current window or enter the next one.
  const through = shiftDate(end, 6)
  const doc = await upstream(powerURL(point, start, through), {
    redirect: 'manual',
    signal: AbortSignal.timeout(9500),
  })
  const coords = doc.geometry?.coordinates
  // POWER reports the requested point rounded to three decimal places.
  if (
    doc.header?.time_standard !== 'LST' ||
    !Number.isFinite(doc.header.fill_value) ||
    ![point.longitude, point.latitude].every(
      (v, i) => Number.isFinite(coords?.[i]) && Math.abs(coords[i] - v) <= 0.00051,
    ) ||
    !Object.entries(units).every(([k, unit]) => doc.parameters?.[k]?.units === unit)
  )
    throw Error('Unexpected POWER metadata')
  const rows = []
  for (const row of rowsOf(doc)) {
    if (row.date > through || !powerDay(row, shiftDate(start, rows.length))) break
    rows.push(row)
  }
  if (!rows.length || rows.at(-1).date < end) throw Error('Incomplete POWER window')
  const data = new Response(JSON.stringify({ point, rows }))
  const body = await new Response(data.body.pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
  return { body, start, end: rows.at(-1).date }
}

// Lives inside one named Durable Object across all cities, never per isolate.
// A released slot transfers directly to the oldest waiter. Hold it until the
// response has been consumed, including any delayed body or upstream error.
export class PowerQueue {
  active = 0
  waiting = []
  until = 0

  constructor(storage) {
    this.storage = storage
    // Restore the provider cooldown when the coordinator wakes after eviction.
    if (storage)
      this.restored = Promise.resolve(storage.get('nasa-until')).then((value) => {
        this.until = value ?? 0
      })
  }

  async acquire() {
    if (this.active < 5) {
      this.active++
      return true
    }
    if (this.waiting.length >= 40) return false
    return new Promise((resolve) => {
      const admit = () => {
        clearTimeout(timer)
        resolve(true)
      }
      const timer = setTimeout(() => {
        const i = this.waiting.indexOf(admit)
        if (i < 0) return
        this.waiting.splice(i, 1)
        resolve(false)
      }, 3500)
      this.waiting.push(admit)
    })
  }

  async run(work) {
    if (this.restored) await this.restored
    const busy = () =>
      new Response(null, {
        status: 503,
        headers: { 'Retry-After': String(Math.max(2, Math.ceil((this.until - Date.now()) / 1000))) },
      })
    if (this.until > Date.now() || !(await this.acquire())) return busy()
    try {
      if (this.until > Date.now()) return busy()
      const { body, end } = await work()
      return new Response(body, { headers: { 'X-Last-Day': end } })
    } catch (e) {
      if (e.retry) {
        this.until = Math.max(this.until, Date.now() + e.retry * 1000)
        await this.storage?.put('nasa-until', this.until)
      }
      return new Response(null, {
        status: e.status || 502,
        headers: e.retry ? { 'Retry-After': String(e.retry) } : {},
      })
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.active--
    }
  }
}
