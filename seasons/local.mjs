import { mapVersion } from './sites.mjs'
import { groundVersion } from './ground.mjs'
// Keep a bounded, disposable cache of derived views. Keys use coordinates,
// never the query, city name or ZIP. Browsers without storage still work.
import { endpoint, sharedRequest, unpack } from '../clock/shared.mjs'

const day = 86400000
const slot = ({ latitude, longitude }) =>
  new URL(
    './cached/' + mapVersion({ latitude, longitude }) + '/' + latitude + ',' + longitude,
    import.meta.url,
  ).href
const cacheName = 'weather-views-v1'
export async function readView(place) {
  if (!globalThis.document) return null
  try {
    const cache = await caches.open(cacheName)
    const item = await cache.match(slot(place))
    if (item) {
      const cached = await item.json()
      if (Date.now() - cached.saved < 7 * day && Date.now() - cached.view.mapped < 30 * day) return cached
      await cache.delete(slot(place))
    }
  } catch {}
  return null
}

function hasGeometry(view) {
  if (
    view?.map?.ground?.version !== groundVersion ||
    !view.map.ground.paths ||
    !Array.isArray(view.map.ground.buildings)
  )
    return false
  return [view.terrain, view.rises, view.distances].every(
    (bands) =>
      Array.isArray(bands) &&
      bands.length === 3 &&
      bands.every(
        (band) =>
          Array.isArray(band) &&
          band.length === 145 &&
          band.every((value) => Number.isFinite(value) && value >= 0),
      ),
  )
}

export async function starter(place, signal) {
  if (!globalThis.document || !place.key || signal.aborted) return null
  try {
    const res = await fetch(new URL('./starter/' + place.key + '.bin', import.meta.url), {
      signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
    })
    const saved = await (await unpack(res)).json()
    if (
      saved.latitude === place.latitude &&
      saved.longitude === place.longitude &&
      Date.now() - saved.saved < 30 * day
    )
      return hasGeometry(saved.view) ? saved : { older: saved.older }
  } catch {}
  return null
}

export async function saveView({ place, weather, older, view, loaded }) {
  if (!globalThis.caches || !view.complete) return
  try {
    const cache = await caches.open(cacheName)
    const { current, history, outlook, timezone, offset } = weather
    const { latitude, longitude } = view.frame.point
    const frame = { ...view.frame, point: { latitude, longitude } }
    await cache.put(
      slot(place),
      Response.json({
        saved: Date.now(),
        view: { ...view, frame },
        older,
        loaded,
        weather: { current, history, outlook, timezone, offset },
      }),
    )
    const keys = await cache.keys()
    for (const key of keys.slice(0, -8)) await cache.delete(key)
  } catch {} // Storage can be unavailable or full.
}

// Unconfigured local files use the direct path.
export async function sharedView(place, signal) {
  signal.throwIfAborted()
  const api = endpoint('landscape')
  if (!api || Math.abs(place.latitude) > 85) return null
  try {
    const response = await sharedRequest(api, place, signal, 14000)
    const { point, view } = await (await unpack(response)).json()
    signal.throwIfAborted()
    const age = Date.now() - view.mapped
    if (
      point.latitude === place.latitude &&
      point.longitude === place.longitude &&
      view.complete &&
      view.map?.count === 4 &&
      view.map.cover &&
      hasGeometry(view) &&
      view.profile &&
      age >= -60000 &&
      age < 30 * day
    )
      return view
  } catch {
    signal.throwIfAborted()
  }
  return null
}
