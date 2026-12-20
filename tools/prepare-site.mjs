// Copy only browser assets into dist/. Never publish the repository root.
import { copyFileSync, lstatSync, mkdirSync, readdirSync } from 'node:fs'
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
  'weather_by_zip_final.csv',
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
for (const name of files) copyFileSync(join(root, name), join(output, name))
console.log('Prepared ' + files.length + ' static files in dist/. Nothing was published.')
