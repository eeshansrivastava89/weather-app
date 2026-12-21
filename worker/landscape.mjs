import { mapVersion } from '../seasons/sites.mjs'
import { coordinates } from './point.mjs'
import { landscapeFor } from '../seasons/year.mjs'
import { pngPixels } from './png.mjs'

import { mapLifetime } from '../seasons/ground.mjs'

export function landscapeQuery(url) {
  const point = coordinates(url, 85)
  return {
    kind: 'landscape',
    point,
    key: ['landscape-' + mapVersion(point), point.latitude, point.longitude].join('/'),
  }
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
  const { body, heights } = await buildLandscape(point, counts)
  const fetched = new Date().toISOString()
  const cached = await write(key, body, { fetched, heights })
  return { body, mode: cached ? 'MISS' : 'BYPASS', fetched }
}
