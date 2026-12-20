// Copy only browser assets into dist/. Never publish the repository root.
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, 'dist')
const files = [
  'index.html',
  'favicon.svg',
  'style.css',
  'script.js',
  'analysis.mjs',
  'charts.mjs',
  'live.mjs',
  'notebook.mjs',
  'verification.mjs',
  'clock/index.html',
  'clock/clock.css',
  'clock/app.mjs',
  'clock/weather.mjs',
  'clock/forecast.mjs',
  'clock/dial.mjs',
  'clock/landscape.mjs',
]

for (const name of files) {
  const source = lstatSync(join(root, name))
  if (!source.isFile() || !source.size) throw Error('Expected a non-empty file: ' + name)
}
for (const dir of ['', 'clock']) {
  const path = join(output, dir)
  mkdirSync(path, { recursive: true })
  if (!lstatSync(path).isDirectory()) throw Error('Expected a real directory: ' + path)
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const name = join(dir, entry.name)
    if (name === 'clock' && entry.isDirectory()) continue
    if (!entry.isFile() || !files.includes(name)) {
      throw Error('Unexpected entry in dist/. Review it before continuing: ' + name)
    }
  }
}
const marker = '<!-- analytics -->'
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
  if (name.endsWith('.html')) {
    const html = readFileSync(join(root, name), 'utf8')
    if (!html.includes(marker)) throw Error('Missing analytics placeholder in ' + name)
    writeFileSync(join(output, name), html.replace(marker, () => analytics))
  } else copyFileSync(join(root, name), join(output, name))
}
console.log('Prepared ' + files.length + ' static files in dist/. Nothing was published.')
