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
]

for (const name of files) {
  const source = lstatSync(join(root, name))
  if (!source.isFile() || !source.size) throw Error('Expected a non-empty file: ' + name)
}
mkdirSync(output, { recursive: true })
if (!lstatSync(output).isDirectory()) throw Error('Expected dist/ to be a real directory')
for (const entry of readdirSync(output, { withFileTypes: true })) {
  if (!entry.isFile() || !files.includes(entry.name)) {
    throw Error('Unexpected entry in dist/. Review it before continuing: ' + entry.name)
  }
}
const html = readFileSync(join(root, 'index.html'), 'utf8')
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
  if (!html.includes(marker)) throw Error('Missing analytics placeholder')
  const loader = readFileSync(join(root, 'tools/analytics.js'), 'utf8')
  analytics = `<script data-ph-key="${key}" data-ph-host="${host}" data-ph-ui-host="${ui}" data-ph-allowed-hosts="${allowed}">\n${loader}</script>`
}
for (const name of files) {
  if (name === 'index.html') writeFileSync(join(output, name), html.replace(marker, () => analytics))
  else copyFileSync(join(root, name), join(output, name))
}
console.log('Prepared ' + files.length + ' static files in dist/. Nothing was published.')
