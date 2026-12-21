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
    const keys = await page.evaluate(async () => {
      const { places, examples } = await import('/seasons/year.mjs')
      return [...examples, ...places].map((p) => p.key)
    })
    fs.mkdirSync(output, { recursive: true })
    for (const key of keys) {
      if (only.length && !only.includes(key)) continue
      const result = await page.evaluate(async (key) => {
        const { places, examples, landscapeFor } = await import('/seasons/year.mjs')
        const { archive } = await import('/clock/weather.mjs')
        const { shiftDate } = await import('/clock/feed.mjs')
        const place = [...examples, ...places].find((p) => p.key === key)
        const now = new Date().toISOString().slice(0, 10)
        const signal = AbortSignal.timeout(30000)
        const [view, older] = await Promise.all([
          landscapeFor(place, signal),
          archive(place, shiftDate(now, -395), shiftDate(now, -58), signal),
        ])
        if (!view.complete || !view.map?.ground?.heightSource || older.length !== 338)
          return { error: [view.map?.count, view.map?.cover, !!view.terrain, !!view.profile, !!view.map?.ground?.heightSource, older.length] }
        return { latitude: place.latitude, longitude: place.longitude, view, older, saved: Date.now() }
      }, key)
      if (result.error) {
        console.error('Incomplete', key, result.error)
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
