import { coordinates } from './point.mjs'
import { recentURL, parseRecent, shiftDate } from '../clock/feed.mjs'

export function recentQuery(url) {
  const point = coordinates(url)
  return { kind: 'recent', point, key: ['recent-v2', point.latitude, point.longitude].join('/') }
}

function localDay(timezone, now) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(now)
}

// A 24-hour timer is wrong on DST transition days. Re-evaluate the
// location's calendar date for every lookup instead of trusting the client.
export function recentHit(meta, now = new Date()) {
  if (!meta?.timezone || !(Date.parse(meta.fetched) <= now.getTime())) return false
  try {
    return meta.end === shiftDate(localDay(meta.timezone, now), -1)
  } catch {
    return false
  }
}

export async function fetchRecent({ point }, upstream) {
  const doc = await upstream(recentURL(point), { redirect: 'manual', signal: AbortSignal.timeout(8000) })
  const { timezone } = doc
  const rows = parseRecent(doc)
  const data = new Response(JSON.stringify({ point, timezone, rows }))
  const body = await new Response(data.body.pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
  return { body, timezone, end: rows.at(-1).date }
}
