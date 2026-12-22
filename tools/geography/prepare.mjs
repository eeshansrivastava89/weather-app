// Build immutable local study packs. No production APIs or weather.
import { mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import { landscapeFor } from '../../seasons/year.mjs'
import { prepareBuildings } from '../../seasons/architecture.mjs'
import { enrichView } from '../../seasons/discovery.mjs'
import { archiveTag } from '../../seasons/overture.mjs'
import { pngPixels } from '../../worker/png.mjs'
import { panel } from './places.mjs'
import { grids, grid } from './grids.mjs'
const dir = resolve(process.argv[2])
const online = process.argv.includes('--fetch')
const raw = join(dir, 'raw')
mkdirSync(raw, { recursive: true })
const root = new URL('../../seasons/', import.meta.url)
const digest = (b) => createHash('sha256').update(b).digest('hex')
let spent = 0
async function bytes(url, tag, start, size) {
  const range = 'bytes=' + start + '-' + (start + size - 1)
  const file = join(raw, digest(url + tag + range))
  if (!existsSync(file)) {
    if (!online || size <= 0 || size > 4300000 || (spent += size) > 90000000)
      throw Error('Range unavailable ' + range)
    const res = await fetch(url, {
      headers: { Range: range },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    if (
      res.status !== 206 ||
      res.headers.get('etag') !== tag ||
      Number(res.headers.get('content-length')) !== size ||
      !res.headers.get('content-range')?.startsWith('bytes ' + range.slice(6) + '/')
    ) {
      await res.body?.cancel()
      throw Error('Archive mismatch ' + res.status + ' ' + range)
    }
    const body = Buffer.from(await res.arrayBuffer())
    if (body.length !== size) throw Error('Short read')
    writeFileSync(file, body)
  }
  const body = readFileSync(file)
  if (body.length !== size) throw Error('Invalid cache')
  return body
}
const source = async (url, options) => {
  if (String(url).startsWith(root.href)) return new Response(readFileSync(new URL(url)))
  if (!online) throw Error('Missing local basemap')
  return fetch(url, options)
}
// Keep the full ground survey available until the optional tiles finish.
// Missing cached ranges must fail the study instead of looking like empty towns.
function buildings(point, signal) {
  let failure
  const finish = prepareBuildings(point, signal, async (url, opt) => {
    const [start, end] = opt.headers.Range.slice(6).split('-').map(Number)
    try {
      const body = await bytes(url, archiveTag, start, end - start + 1)
      return new Response(body, {
        status: 206,
        headers: { etag: archiveTag, 'content-length': body.length },
      })
    } catch (e) {
      failure = e
      throw e
    }
  })
  return async (map, raw) => {
    const result = await finish(map, raw)
    if (failure) throw failure
    return result
  }
}
let surface, volume
for (const place of panel) {
  const { key, latitude, longitude } = place
  const path = join(dir, key + '.gz')
  if (existsSync(path)) {
    const pack = JSON.parse(gunzipSync(readFileSync(path)))
    if (
      pack.version !== 1 ||
      JSON.stringify(pack.place) !== JSON.stringify(place) ||
      JSON.stringify(pack.grids) !== JSON.stringify(grids)
    )
      throw Error('Use a new directory for changed inputs')
    continue
  }
  surface ??= await grid('S', bytes)
  volume ??= await grid('V', bytes)
  const point = { latitude, longitude }
  const base = join(dir, 'maps', key + '-infill.gz')
  mkdirSync(join(dir, 'maps'), { recursive: true })
  if (!existsSync(base)) {
    if (!online) throw Error('Missing ' + key)
    const view = await landscapeFor(point, AbortSignal.timeout(25000), null, {
      assets: root.href,
      decode: pngPixels,
      get: source,
      prepareBuildings: buildings,
    })
    if (!view.complete) throw Error('Incomplete basemap ' + key)
    writeFileSync(base, gzipSync(JSON.stringify({ point, view })))
  }
  const saved = readFileSync(base)
  const { point: p, view } = JSON.parse(gunzipSync(saved))
  if (p.latitude !== latitude || p.longitude !== longitude || !view.complete || !view.map?.ground)
    throw Error('Check ' + key)
  const signal = AbortSignal.timeout(60000)
  const scene = await enrichView(view, signal, async (path) => JSON.parse(gunzipSync(readFileSync(path))))
  const [s, v] = await Promise.all([surface(view.frame.point), volume(view.frame.point)])
  const { cells, ...geo } = s
  const pack = {
    version: 1,
    place,
    source: digest(saved),
    grids,
    view: scene,
    reference: { ...geo, s: cells, v: v.cells },
  }
  writeFileSync(path, gzipSync(JSON.stringify(pack)))
  console.log(key, scene.map.ground.architecture?.count ?? 0, spent)
}
