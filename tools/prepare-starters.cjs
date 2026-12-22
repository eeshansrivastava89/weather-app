// Run against a loopback preview with an existing Playwright installation.
// PLAYWRIGHT_MODULE and CHROMIUM_EXECUTABLE can point to existing local binaries.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const { gzipSync } = require('node:zlib')
const fs = require('node:fs')
const path = require('node:path')
const output = path.join(__dirname, '../seasons/starter')

async function prepare(browser, only = []) {
  const page = await browser.newPage()
  try {
    await page.route('http://127.0.0.1:8787/prepare', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>Preparing geographic data</title>',
      }),
    )
    await page.goto('http://127.0.0.1:8787/prepare')
    const { places, examples, landscapeFor } = await import('../seasons/year.mjs')
    const { prepareBuildings } = await import('../seasons/architecture.mjs')
    const { pngPixels } = await import('../worker/png.mjs')
    const assets = require('node:url').pathToFileURL(path.resolve(__dirname, '../seasons') + '/').href
    fs.mkdirSync(output, { recursive: true })
    for (const place of [...examples, ...places]) {
      const { key, latitude, longitude } = place
      if (only.length && !only.includes(key)) continue
      const [view, older] = await Promise.all([
        landscapeFor(place, AbortSignal.timeout(30000), null, {
          prepareBuildings,
          decode: pngPixels,
          assets,
          get: (url, options) =>
            String(url).startsWith(assets)
              ? Promise.resolve(new Response(fs.readFileSync(new URL(url))))
              : fetch(url, options),
        }),
        page.evaluate(async (place) => {
          const { archive } = await import('/clock/weather.mjs')
          const { shiftDate } = await import('/clock/feed.mjs')
          const now = new Date().toISOString().slice(0, 10)
          return archive(place, shiftDate(now, -395), shiftDate(now, -58), AbortSignal.timeout(30000))
        }, place),
      ])
      const result = { latitude, longitude, view, older, saved: Date.now() }
      if (!view.complete || !view.map?.ground?.heightSource || older.length !== 338) {
        console.error(
          'Incomplete',
          key,
          view.map?.count,
          view.map?.cover,
          !!view.terrain,
          !!view.profile,
          !!view.map?.ground?.heightSource,
          older.length,
        )
        process.exitCode = 1
        continue
      }
      const bytes = gzipSync(JSON.stringify(result))
      fs.writeFileSync(path.join(output, key + '.bin'), bytes)
      console.log(
        key,
        bytes.length,
        result.view.frame.target?.name ?? '',
        result.view.map.distant?.blocks.length ?? 0,
      )
    }
  } finally {
    await page.close()
  }
}
module.exports = prepare
if (require.main === module)
  (async () => {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE })
    try {
      await prepare(browser, process.argv.slice(2))
    } finally {
      await browser.close()
    }
  })()
