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

// A failed build can still provide verified inputs. Keys are used only for
// exact lookups by the usual sampler, never as URLs to request.
async function repairLayers(response, place, signal) {
  const reader = response.body.pipeThrough(new DecompressionStream('gzip')).getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 8 * 1024 * 1024 + 16384 || signal.aborted) {
      await reader.cancel()
      return
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())
  const end = bytes.indexOf(10)
  if (end < 0 || end > 16384) return
  const { point, version, entries, cooldowns = [] } = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end)))
  if (point.latitude !== place.latitude || point.longitude !== place.longitude || version !== mapVersion(place)) return
  const layers = { masks: new Map(), terrain: new Map(), blocks: new Map(), tileBytes: new Map() }
  let pos = end + 1
  for (const [kind, id, n] of entries) {
    if (!Object.hasOwn(layers, kind) || !Number.isInteger(n) || n <= 0 || pos + n > bytes.length) return
    if (kind === 'blocks') {
      if (n !== 512 * 512 * 4 || !Number.isInteger(id)) return
      layers.blocks.set(id, new DataView(bytes.buffer, pos, n))
    } else {
      if (typeof id !== 'string' || (kind !== 'tileBytes' && n !== 512 * 512)) return
      layers[kind].set(id, bytes.subarray(pos, pos + n))
    }
    pos += n
  }
  if (pos !== bytes.length) return
  layers.cooldowns = new Set(cooldowns)
  return layers
}

// Unconfigured local files use the direct path.
export async function sharedView(place, signal, resume) {
  signal.throwIfAborted()
  const api = endpoint('landscape')
  if (!api || Math.abs(place.latitude) > 85) return null
  try {
    const response = await sharedRequest(api, place, signal, 14000)
    if (resume && response.status === 502 && response.headers.get('content-type') === 'application/gzip') {
      const layers = await repairLayers(response, place, signal)
      signal.throwIfAborted()
      if (layers) resume(layers)
      return null
    }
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
