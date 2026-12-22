// Local only. Miniflare runs the actual Worker with isolated R2 and SQLite
// Durable Objects. No account, credentials, remote bindings or uploads.
const { Miniflare, convertV4MiniflareOptions, Response: LocalResponse } = require('miniflare')
const esbuild = require('esbuild')
const { readFileSync, existsSync } = require('node:fs')
const { resolve, extname } = require('node:path')
const root = resolve(__dirname, '..')
const config = JSON.parse(readFileSync(resolve(root, 'wrangler.jsonc')))
const site = 'https://weather.eeshans.com'
const types = {
  '.mjs': 'text/javascript',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json',
  '.css': 'text/css',
  '.bin': 'application/octet-stream',
  '.svg': 'image/svg+xml',
}

function asset(path) {
  if (path === '/') path = '/index.html'
  if (!/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.[a-z]+$/i.test(path) || !types[extname(path)])
    return new LocalResponse(null, { status: 404 })
  const file = resolve(root, 'dist', path.slice(1))
  if (!existsSync(file)) return new LocalResponse(null, { status: 404 })
  let body = readFileSync(file)
  if (path === '/index.html')
    body = body
      .toString()
      .replace(/<meta name="(?:power|recent|current|landscape|air)-api"[^>]*>/g, '')
      .replace(
        '</head>',
        '<meta name="air-api" content="/v1/air"><meta name="landscape-api" content="/v1/landscape"><meta name="power-api" content="/v1/power"><meta name="recent-api" content="/v1/recent"><meta name="current-api" content="/v1/current"></head>',
      )
  return new LocalResponse(body, { headers: { 'Content-Type': types[extname(path)] } })
}

async function provider(url, range, parent) {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.any([
      parent,
      AbortSignal.timeout(url.startsWith('https://historical-forecast-api.open-meteo.com/') ? 38000 : 12000),
    ]),
    headers: range ? { Range: range } : {},
  })
  if (range) {
    const size = Number(response.headers.get('content-length'))
    if (response.status !== 206 || !(size > 0 && size <= 1200000)) {
      await response.body?.cancel()
      return new LocalResponse(null, { status: 502 })
    }
    return new LocalResponse(await response.arrayBuffer(), {
      status: 206,
      headers: { etag: response.headers.get('etag'), 'content-length': String(size) },
    })
  }
  // Preserve the failure signals the Worker uses to distinguish an HTML
  // gateway error from a map service exception or a provider cooldown.
  const headers = {}
  for (const name of ['content-type', 'retry-after']) {
    if (response.headers.has(name)) headers[name] = response.headers.get(name)
  }
  return new LocalResponse(await response.arrayBuffer(), { status: response.status, headers })
}

function preview({
  port = 8787,
  storage = resolve(root, '.wrangler/landscape-local'),
  source = provider,
} = {}) {
  const { outputFiles } = esbuild.buildSync({
    stdin: {
      contents: `
    import worker from './worker/index.mjs'
    export {Dataset,WriteBudget} from './worker/index.mjs'
    export default {fetch(request,env){
      const url=new URL(request.url)
      if(url.hostname!=='127.0.0.1')return new Response(null,{status:403})
      if(!['/v1/air','/v1/landscape','/v1/power','/v1/recent','/v1/current'].includes(url.pathname))return env.PREVIEW.fetch(request)
      if(request.method!=='GET'||request.headers.get('Sec-Fetch-Site')==='cross-site')return new Response(null,{status:403})
      return worker.fetch(new Request(url,{headers:{Origin:'${site}'}}),env)
    }}`,
      resolveDir: root,
    },
    bundle: true,
    format: 'esm',
    write: false,
    platform: 'browser',
  })
  const options = convertV4MiniflareOptions({
    host: '127.0.0.1',
    port,
    cf: false,
    compatibilityDate: config.compatibility_date,
    modules: true,
    script: outputFiles[0].text,
    bindings: { ...config.vars, AIR_HISTORY: '1' },
    r2Buckets: config.r2_buckets.map((b) => b.binding),
    durableObjects: Object.fromEntries(
      config.durable_objects.bindings.map((b) => [b.name, { className: b.class_name, useSQLite: true }]),
    ),
    serviceBindings: { PREVIEW: (req) => asset(new URL(req.url).pathname) },
    outboundService: async (req) => {
      const url = new URL(req.url)
      if (url.origin === 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com') {
        const { archiveURL } = await import('../seasons/overture.mjs')
        const range = req.headers.get('range')
        if (url.href === archiveURL && /^bytes=\d+-\d+$/.test(range)) return source(url.href, range, req.signal)
        return new LocalResponse(null, { status: 403 })
      }
      if (url.origin === 'https://jrc-ghsl.s3.amazonaws.com') {
        const { heightURL } = await import('../seasons/height-grid.mjs')
        const range = req.headers.get('range')
        if (url.href === heightURL && /^bytes=\d+-\d+$/.test(range)) return source(url.href, range, req.signal)
        return new LocalResponse(null, { status: 403 })
      }
      if (
        [
          'https://historical-forecast-api.open-meteo.com/v1/forecast',
          'https://air-quality-api.open-meteo.com/v1/air-quality',
          'https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py',
        ].includes(url.origin + url.pathname)
      )
        return source(url.href, undefined, req.signal)
      // Synthetic provider fixtures have their own TIFF offsets.
      if (source !== provider && url.pathname === '/seasons/height-index.bin')
        return new LocalResponse(null, { status: 404 })
      if (url.origin === site && url.pathname.startsWith('/seasons/')) return asset(url.pathname)
      if (
        url.origin === 'https://api.open-meteo.com' &&
        url.pathname === '/v1/forecast' &&
        ((url.searchParams.get('forecast_days') === '0' && url.searchParams.get('past_days') === '90') ||
          (url.searchParams.get('forecast_days') === '1' && url.searchParams.get('past_days') === '0'))
      )
        return source(url.href, undefined, req.signal)
      if (url.origin === 'https://power.larc.nasa.gov' && url.pathname === '/api/temporal/daily/point')
        return source(url.href, undefined, req.signal)
      if (
        ![
          'https://mapproxy.terrascope.be',
          'https://tiles.openfreemap.org',
          'https://s3.amazonaws.com',
        ].includes(url.origin)
      )
        return new LocalResponse(null, { status: 403 })
      return source(url.href, undefined, req.signal)
    },
  })
  return new Miniflare({ ...options, resourcePersistencePath: storage })
}
module.exports = preview
if (require.main === module) {
  const mf = preview()
  mf.ready
    .then((url) => console.log('Local Weather Clock preview', url.origin))
    .catch(async (e) => {
      console.error(e)
      await mf.dispose()
      process.exitCode = 1
    })
}
