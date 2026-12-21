import { coordinates } from './point.mjs'
import { landscapeFor } from '../seasons/year.mjs'
import { pngPixels } from './png.mjs'

// Change this version whenever projection rules or the satellite reference change.
const version = 'landscape-v1'
const lifetime = 30 * 86400000

export function landscapeQuery(url) {
  const point = coordinates(url, 85)
  return { kind: 'landscape', point, key: [version, point.latitude, point.longitude].join('/') }
}

async function buildLandscape(point, counts) {
  const view = await landscapeFor(point, AbortSignal.timeout(13000), null, {
    decode: pngPixels,
    async get(url, options) {
      if (counts) counts.mapCalls++
      const res = await fetch(url, options)
      if (counts && res.status === 429) counts.upstream429++
      return res
    },
    assets: 'https://weather.eeshans.com/seasons/',
  })
  if (!view.complete) throw Error('Incomplete landscape')
  const payload = new Response(JSON.stringify({ point, view }))
  return new Response(payload.body.pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
}

export async function landscape({ key, point }, bucket, write, counts) {
  const stored = await bucket.get(key).catch(() => null)
  const stamp = stored?.customMetadata?.fetched
  const age = Date.now() - Date.parse(stamp)
  if (age >= 0 && age < lifetime) {
    return { body: await stored.arrayBuffer(), mode: 'HIT', fetched: stamp }
  }
  const body = await buildLandscape(point, counts)
  const fetched = new Date().toISOString()
  const cached = await write(key, body, { fetched })
  return { body, mode: cached ? 'MISS' : 'BYPASS', fetched }
}
