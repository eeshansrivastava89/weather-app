import { coordinates } from './point.mjs'
import { forecastURL, intervalStart, parseCurrent } from '../clock/feed.mjs'

export function currentQuery(url) {
  const point = coordinates(url)
  // Replace one object per point. Slot-specific keys would retain 96 files a day.
  return { kind: 'current', point, key: ['current-v1', point.latitude, point.longitude].join('/') }
}

export async function readCurrent({ point }, stored) {
  if (!stored) return null
  try {
    const fetched = stored.customMetadata.fetched
    const body = await stored.text()
    const data = JSON.parse(body)
    const now = Date.now()
    if (
      data.point.latitude !== point.latitude ||
      data.point.longitude !== point.longitude ||
      !(Date.parse(fetched) >= intervalStart(now) && Date.parse(fetched) <= now)
    )
      return null
    parseCurrent(data.doc, now)
    return { body, fetched, mode: 'HIT' }
  } catch {
    // Storage failure or an invalid snapshot must never prevent a live lookup.
    return null
  }
}

export async function fetchCurrent({ point }, upstream) {
  const { timezone, utc_offset_seconds, current, current_units, daily, daily_units } = await upstream(
    forecastURL(point, true),
    {
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    },
  )
  const doc = { timezone, utc_offset_seconds, current, current_units, daily, daily_units }
  const now = Date.now()
  parseCurrent(doc, now)
  return { fetched: new Date(now).toISOString(), body: JSON.stringify({ point, doc }) }
}
