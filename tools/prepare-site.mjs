// Copy only browser assets into dist/. Never publish the repository root.
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { sectors } from '../seasons/landmark-index.mjs'
import { enrichView } from '../seasons/discovery.mjs'
import { settings } from '../seasons/event-settings.mjs'

// Reject invalid event defaults before touching the working preview.
settings()
const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, 'dist')
const files = [
  'index.html',
  'favicon.svg',
  'clock/air.mjs',
  'clock/feed.mjs',
  'clock/math.mjs',
  'clock/metrics.mjs',
  'clock/index.html',
  'clock/clock.css',
  'clock/app.mjs',
  'clock/welcome.mjs',
  'clock/film.mjs',
  'clock/weather.mjs',
  'clock/shared.mjs',
  'clock/dial.mjs',
  'clock/replay.mjs',
  'clock/stories.mjs',
  'clock/picker.mjs',
  'clock/search.mjs',
  'clock/places.bin',
  'clock/journey.mjs',
  'clock/globe.mjs',
  'clock/land.bin',
  'seasons/air.mjs',
  'seasons/atlas.mjs',
  'seasons/roofs.mjs',
  'seasons/profiles.mjs',
  'seasons/identity.mjs',
  'seasons/sites.mjs',
  'seasons/centers.json',
  'seasons/height-index.bin',
  'seasons/satellite.mjs',
  'seasons/local.mjs',
  ...Array.from({ length: 72 }, (_, i) => 'seasons/atlas/' + i + '.bin'),
  ...[
    'bellevue',
    'nyc',
    'interlaken',
    'honolulu',
    'kochi',
    'cairo',
    'rio',
    'mumbai',
    'seattle',
    'albuquerque',
  ].map((key) => 'seasons/starter/' + key + '.bin'),
  'seasons/geography.mjs',
  'seasons/ground.mjs',
  'seasons/buildings.mjs',
  'seasons/height-grid.mjs',
  'seasons/landmarks.mjs',
  'seasons/print.mjs',
  'seasons/scene.mjs',
  'seasons/artwork.mjs',
  'clock/gallery.mjs',
  'seasons/projection.mjs',
  'seasons/rain.mjs',
  'seasons/snow.mjs',
  'seasons/studio.mjs',
  'seasons/terrain.mjs',
  'seasons/vector.mjs',
  'seasons/vegetation.mjs',
  'seasons/view.mjs',
  'seasons/district.mjs',
  'seasons/points.mjs',
  'seasons/discovery.mjs',
  'seasons/landmark-index.mjs',
  ...Array.from(sectors, key=>'seasons/landmark-data/'+key+'.bin'),
  'seasons/year.mjs',
  'seasons/events.mjs',
  'seasons/story.mjs',
  'seasons/vignette.mjs',
  'seasons/moment.mjs',
  'seasons/event-settings.mjs',
]

for (const name of files) {
  const source = lstatSync(join(root, name))
  if (!source.isFile() || !source.size) throw Error('Expected a non-empty file: ' + name)
}
const directories = ['', 'clock', 'seasons', 'seasons/atlas', 'seasons/starter', 'seasons/landmark-data']
for (const dir of directories) {
  const path = join(output, dir)
  mkdirSync(path, { recursive: true })
  if (!lstatSync(path).isDirectory()) throw Error('Expected a real directory: ' + path)
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const name = join(dir, entry.name)
    if (directories.includes(name) && entry.isDirectory()) continue
    if (!entry.isFile() || !files.includes(name)) {
      throw Error('Unexpected entry in dist/. Review it before continuing: ' + name)
    }
  }
}
const marker = '<!-- analytics -->'
// Every shipped module is a static dependency of app.mjs. Discover them in
// the first HTML response instead of waiting on each level of imports.
const preloads = files
  .filter((name) => name.endsWith('.mjs'))
  .map((name) => `<link rel="modulepreload" href="${name}" />`)
  .join('\n    ')
// Only the production workflow points clients at the live Worker.
const services =
  process.env.WEATHER_SHARED_API === 'true'
    ? '<link rel="preconnect" href="https://weather-api.eeshans.com" crossorigin />\n    ' +
      ['current', 'recent', 'power', 'landscape', 'air']
        .map((kind) => `<meta name="${kind}-api" content="https://weather-api.eeshans.com/v1/${kind}">`)
        .join('\n    ')
    : ''
let analytics = ''
if (process.env.PUBLIC_ENABLE_ANALYTICS === 'true') {
  const key = process.env.PUBLIC_POSTHOG_KEY
  const host = process.env.PUBLIC_POSTHOG_HOST
  const ui = process.env.PUBLIC_POSTHOG_UI_HOST || 'https://us.posthog.com'
  const allowed = process.env.PUBLIC_ANALYTICS_ALLOWED_HOSTS
  // Only the public project key belongs in HTML. Refuse private keys and other script origins.
  if (!/^phc_[a-zA-Z0-9_-]{20,100}$/.test(key)) throw Error('Invalid public PostHog project key')
  if (host !== 'https://api-v2.eeshans.com' || ui !== 'https://us.posthog.com')
    throw Error('Unexpected PostHog proxy or UI host')
  if (allowed !== 'weather.eeshans.com') throw Error('Expected the weather production hostname')
  const loader = readFileSync(join(root, 'tools/analytics.js'), 'utf8')
  analytics = `<script data-ph-key="${key}" data-ph-host="${host}" data-ph-ui-host="${ui}" data-ph-allowed-hosts="${allowed}">\n${loader}</script>`
}
for (const name of files) {
  if (name === 'index.html') {
    const html = readFileSync(join(root, name), 'utf8')
    if (!html.includes(marker)) throw Error('Missing analytics placeholder in ' + name)
    writeFileSync(
      join(output, name),
      html.replace('<!-- clock modules -->', preloads).replace(marker, () => services + '\n    ' + analytics),
    )
  } else if (name.startsWith('seasons/starter/')) {
    // Bake in matches so the first view needs no extra network round trip.
    const pack = JSON.parse(gunzipSync(readFileSync(join(root, name))))
    pack.view = await enrichView(pack.view, new AbortController().signal, url =>
      JSON.parse(gunzipSync(readFileSync(url))))
    writeFileSync(join(output, name), gzipSync(JSON.stringify(pack)))
  } else copyFileSync(join(root, name), join(output, name))
}
console.log('Prepared ' + files.length + ' static files in dist/. Nothing was published.')
