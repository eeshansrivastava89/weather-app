import { prepareBuildings } from '../seasons/architecture.mjs'
import { mapVersion } from '../seasons/sites.mjs'
import { coordinates } from './point.mjs'
import { landscapeFor } from '../seasons/year.mjs'
import { pngPixels } from './png.mjs'
import { tileStore, recoveryBody } from './map-layers.mjs'
import { heightURL } from '../seasons/height-grid.mjs'
import { heightDirectory } from './height-directory.mjs'
import { mapLifetime } from '../seasons/ground.mjs'

export function landscapeQuery(url) {
  const point = coordinates(url, 85)
  return {
    kind: 'landscape',
    point,
    key: ['landscape-' + mapVersion(point), point.latitude, point.longitude].join('/'),
  }
}

// One retry per build, shared by every origin and camera. Reserve time
// for a stalled last raster. Never race two copies on a congested link.
export function mapReader(counts, read = fetch, stallMs = 6000, cooldowns = new Set()) {
  let used = false
  const blocked = new Set()
  let rasters = 0

  return async (url, options, decode) => {
    const source = String(url)
    const cover = source.startsWith('https://mapproxy.terrascope.be/mapproxy/')
    const terrain = source.startsWith('https://s3.amazonaws.com/elevation-tiles-prod/')
    const vector = source.startsWith('https://tiles.openfreemap.org/planet')
    // Retry the exact pinned range on transport or gateway failure only.
    // The height sampler still rejects wrong versions and invalid ranges.
    const height = source === heightURL && !!options.headers?.Range
    const eligible = cover || terrain || vector || height
    const host = eligible && new URL(source).hostname
    const { signal } = options
    if (cooldowns.has(host)) throw Error('Map provider cooling down')

    async function attempt(opts) {
      opts.signal.throwIfAborted()
      if (counts) counts.mapCalls++
      const response = await read(url, opts)
      if (counts && response.status === 429) counts.upstream429++
      if (!response.ok && eligible) {
        if (response.status === 429 || response.headers.has('retry-after')) cooldowns.add(host)
        // A WMS exception (XML) is permanent. A gateway HTML error may clear.
        const gateway =
          cover && response.status === 400 && response.headers.get('content-type')?.startsWith('text/html')
        if (response.headers.has('retry-after') || (!gateway && ![500, 502, 503, 504].includes(response.status)))
          blocked.add(host)
        if (!decode && (blocked.has(host) || used)) return response
        await response.body?.cancel()
        throw Error('Map unavailable')
      }
      return decode ? decode(response) : response
    }

    if (!eligible || used || blocked.has(host)) return attempt(options)
    let timer
    const stop = new AbortController()
    if (decode) {
      rasters++
      timer = setTimeout(() => {
        if (rasters === 1 && !used && !blocked.has(host) && !signal.aborted) {
          used = true
          stop.abort()
        }
      }, stallMs)
    }
    try {
      return await attempt(decode ? { ...options, signal: AbortSignal.any([signal, stop.signal]) } : options)
    } catch (error) {
      if ((used && !stop.signal.aborted) || blocked.has(host) || signal.aborted) throw error
      used = true
      return attempt(options)
    } finally {
      if (decode) rasters--
      clearTimeout(timer)
    }
  }
}

const freshLayers = tileStore()

async function buildLandscape(point, counts) {
  const layers = freshLayers()
  const get = mapReader(counts, fetch, 6000, layers.cooldowns)
  const signal = AbortSignal.timeout(13000)
  const assets = 'https://weather.eeshans.com/seasons/'
  layers.blocks.directory = (signal) => heightDirectory(get, assets, signal)
  const view = await landscapeFor(point, signal, null, {
    layers,
    pixels: (url, side, signal) =>
      get(url, { signal, redirect: 'manual', referrerPolicy: 'no-referrer' }, (res) => pngPixels(res, side)),
    prepareBuildings,
    get,
    assets,
  }).catch((error) => {
    if (!signal.aborted) throw error
    return null
  })
  if (!view?.complete) {
    const body = await recoveryBody(point, layers, mapVersion(point))
    if (!body) throw Error('Incomplete landscape')
    return { body, repair: true }
  }
  const payload = new Response(JSON.stringify({ point, view }))
  const body = await new Response(payload.body.pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
  return { body, heights: view.map.ground.heightSource ? 'grid' : 'fallback' }
}

export async function landscape({ key, point }, bucket, write, counts) {
  const stored = await bucket.get(key).catch(() => null)
  const stamp = stored?.customMetadata?.fetched
  const age = Date.now() - Date.parse(stamp)
  const grid = stored?.customMetadata?.heights
  if (grid && age >= 0 && age < mapLifetime(grid === 'grid')) {
    return { body: await stored.arrayBuffer(), mode: 'HIT', fetched: stamp }
  }
  const { body, heights, repair } = await buildLandscape(point, counts)
  if (repair) return { body, status: 502, mode: 'ERROR', fetched: new Date().toISOString() }
  const fetched = new Date().toISOString()
  const cached = await write(key, body, { fetched, heights })
  return { body, mode: cached ? 'MISS' : 'BYPASS', fetched }
}
