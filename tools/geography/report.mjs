import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { panel, challenge } from './places.mjs'
import { execFileSync } from 'node:child_process'
import { distance, measure, percentile, spearman, assessLandmark } from './metrics.mjs'

const dir = resolve(process.argv[2]),
  out = resolve(process.argv[3])
mkdirSync(out, { recursive: true })
const browsers = ['chromium', 'webkit'].map((name) => JSON.parse(readFileSync(join(dir, name + '.json'))))
const prior = process.argv[4]
const baseline = prior && JSON.parse(readFileSync(join(prior, 'report.json'))).rows
const rows = panel.map((place, i) => {
  const path = join(dir, place.key + '.gz'),
    bytes = readFileSync(path)
  const pack = JSON.parse(gunzipSync(bytes))
  if (pack.version !== 1 || JSON.stringify(pack.place) !== JSON.stringify(place))
    throw Error('Stale ' + place.key)
  const row = measure(pack)
  const test = challenge[place.key]
  if (test) row.challenge = assessLandmark(pack.view.map, test)
  row.hash = createHash('sha256').update(bytes).digest('hex')
  row.camera = pack.view.frame.point
  row.mapped = pack.view.mapped
  row.edition = pack.view.map.landmarkEdition
  row.architecture = pack.view.map.ground.architecture ?? null
  row.selected = pack.view.map.landmarks.map((t) => t.name)
  row.bytes = bytes.length
  row.performance = browsers.map(({ results }) => {
    const { first, times, intervals, pixels, sites } = results[place.key]
    if (times.length < 10 || intervals.length !== times.length || sites.join() !== row.sites.join())
      throw Error('Check run ' + place.key)
    return {
      first,
      paint: percentile(times),
      frame: percentile(intervals),
      p95: percentile(intervals, 0.95),
      pixels,
    }
  })
  for (const suffix of ['', '-phone'])
    copyFileSync(join(dir, 'chromium-' + place.key + suffix + '.jpg'), join(out, i + suffix + '.jpg'))
  if (baseline) {
    const old = baseline[i]
    if (old.key !== place.key || Math.abs(old.camera.latitude - row.camera.latitude) > 1e-9 ||
        Math.abs(old.camera.longitude - row.camera.longitude) > 1e-9) throw Error('Camera changed for ' + place.key)
    row.previous = { drawn: old.drawn, coverage: old.coverage, selected: old.selected, hash: old.hash }
    for (const suffix of ['', '-phone'])
      copyFileSync(join(prior, i + suffix + '.jpg'), join(out, 'previous-' + i + suffix + '.jpg'))
  }
  return row
})
// Stream 8-bit grayscale samples from the existing local review captures.
const samples = rows.map((_, i) =>
  execFileSync('magick', [
    join(out, i + '.jpg'),
    '-crop',
    '960x300+0+240',
    '+repage',
    '-resize',
    '48x15!',
    '-colorspace',
    'Gray',
    '-depth',
    '8',
    'gray:-',
  ]),
)
for (const [i, row] of rows.entries()) {
  if (samples[i].length !== 48 * 15) throw Error('Unexpected comparison dimensions')
  const matches = samples.map((b, j) => ({ j, gap: distance(samples[i], b) })).filter((x) => x.j !== i)
  row.closest = matches.sort((a, b) => a.gap - b.gap)[0]
}
const valid = (key) => rows.filter((r) => r[key] != null)
const summary = {
  places: rows.length,
  countries: new Set(rows.map((r) => r.country)).size,
  outlines: rows.reduce((sum, r) => sum + r.drawn, 0),
  inferred: rows.reduce((sum, r) => sum + r.inferred, 0),
  supplemented: rows.filter((r) => r.inferred > 0).length,
  maxPlacement: Math.max(...rows.map((r) => r.maxShift)),
  densityMedianAbsPP: percentile(valid('difference').map((r) => Math.abs(r.difference))),
  densitySpearman: spearman(rows.map((r) => [r.density, r.coverage])),
  heightMedianAbsMetres: percentile(rows.map((r) => r.heightGap)),
  heightPlaces: valid('heightGap').length,
  skylineMedian: percentile(rows.map((r) => r.skyline)),
  skylinePlaces: valid('skyline').length,
  strongPeaks: rows.filter((r) => r.peak?.ratio >= 1.5).length,
  watch: valid('watch').length,
  visible: valid('watch').filter((r) => r.performance.every((p) => p.pixels > 0)).length,
  challenge: valid('challenge').length,
  inFrame: rows.filter((r) => r.challenge?.inside).length,
  hits: rows.filter((r) => r.challenge?.hit).length,
  engines: browsers.map(({ version, results }, i) => ({
    version,
    paintMedian: percentile(rows.map((r) => r.performance[i].paint)),
    frameMedian: percentile(rows.map((r) => r.performance[i].frame)),
    frameP95: percentile(
      Object.values(results).flatMap((r) => r.intervals),
      0.95,
    ),
    firstMedian: percentile(rows.map((r) => r.performance[i].first)),
  })),
}
console.log(summary)
writeFileSync(join(out, 'report.json'), JSON.stringify({ summary, rows }, null, 2))
for (const filename of ['index.html', 'study.html']) {
  const html = readFileSync(new URL('./' + filename, import.meta.url), 'utf8')
  const data = filename === 'index.html' ? { summary, rows } : rows.map((r) => [r.name, r.country])
  writeFileSync(
    join(out, filename),
    html.replace('/*DATA*/', () => JSON.stringify(data).replaceAll('<', '\\u003c')),
  )
}
