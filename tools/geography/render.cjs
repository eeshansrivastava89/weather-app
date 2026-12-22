// Run against local source modules in isolated browser contexts. Never use a
// real weather reading from one place as evidence about another.
const { chromium, webkit } = require('playwright-core')
const { join, resolve } = require('node:path')
const fs = require('node:fs'),
  assert = require('node:assert/strict')
const { gunzipSync } = require('node:zlib')
const dir = resolve(process.argv[2])
const root = resolve(__dirname, '../..')
const site = 'https://study.invalid'
async function run(engine, panel, challenge) {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
    })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.route('**/*', (r) => {
      const u = new URL(r.request().url())
      if (u.origin !== site) return r.abort()
      if (u.pathname === '/')
        return r.fulfill({
          contentType: 'text/html',
          body: '<style>body{margin:0}canvas{position:absolute;inset:0;width:100%;height:100%}</style><canvas id="land"></canvas><canvas id="air"></canvas>',
        })
      if (!/^\/(clock|seasons)\/[\w-]+\.mjs$/.test(u.pathname)) return r.abort()
      let body = fs.readFileSync(join(root, u.pathname), 'utf8')
      if (u.pathname === '/seasons/landmarks.mjs') {
        const entry = 'export function landmark(g, p, site, aspect, headroom, assembly) {'
        assert.ok(body.includes(entry))
        body = body.replace(entry, entry + '\n if (window.omit && site.id===window.omit) return')
      }
      return r.fulfill({ contentType: 'text/javascript', body })
    })
    await p.goto(site)
    await p.evaluate(async () => {
      const { landscape } = await import('/seasons/print.mjs')
      const { composeYear } = await import('/seasons/year.mjs')
      const { identity } = await import('/seasons/identity.mjs')
      const { frameAt } = await import('/seasons/scene.mjs')

      const days = Array.from({ length: 60 }, (_, i) => ({
        date: new Date(Date.UTC(2025, 5, i + 1)).toISOString().slice(0, 10),
        t: 18,
        low: 14,
        high: 22,
        rain: 0,
        wind: 5,
        cloud: 0,
        source: 'simulation',
      }))
      const tick = () => new Promise(requestAnimationFrame)
      const phone = {
        width: 390,
        height: 844,
        ratio: 2,
        mobile: true,
        safeArea: {
          top: 550,
          bottom: 750,
          dial: { x: 195, y: 385, radius: 155 },
          textBottom: 190,
          textRight: 345,
        },
      }
      window.paintStudy = async ({ place, view }) => {
        // A pixel read can switch Chromium to software painting. Never reuse
        // the measured canvas after a pixel difference or JPEG export.
        for (const id of ['land', 'air']) {
          const old = document.getElementById(id)
          old.replaceWith(old.cloneNode())
        }
        const art = landscape(land, air)
        const location = { ...place, place: place.name }
        const scene = composeYear({
          ...view,
          place: location,
          weather: { timezone: 'UTC' },
          samples: days,
          days,
        })
        const frames = days.map((day) => ({
          ...frameAt(scene, day.date),
          night: false,
          cloud: 0,
          dayRain: 0,
          sun: { right: -0.45, elevation: 35 },
        }))
        art.size(phone)
        const frame = frames[44]
        await tick()
        const start = performance.now()
        art.paint(frame, false, 2)
        const first = performance.now() - start
        await tick()
        const times = [],
          intervals = []
        let last = performance.now()
        for (let i = 0; i < 16; i++) {
          const now = performance.now()
          art.paint(frames[i * 3], false, 2)
          const cost = performance.now() - now
          await tick()
          if (i >= 2) {
            times.push(cost)
            intervals.push(performance.now() - last)
          }
          last = performance.now()
        }
        const sites = identity(frame).sites
        const target = sites.find(
          (t) => place.target != null && (t.qid === place.target || t.id === place.target),
        )
        let pixels = null
        if (target) {
          const read = () => land.getContext('2d').getImageData(0, 0, land.width, land.height).data
          window.omit = target.id
          art.paint(frame, false, 2)
          const a = read()
          window.omit = null
          art.paint(frame, false, 2)
          const b = read()
          pixels = 0
          for (let i = 0; i < a.length; i += 4)
            if (
              Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) >
              20
            )
              pixels += 0.25
        }
        window.studyImage = (mobile) => {
          art.size(mobile ? phone : { width: 960, height: 540 })
          art.paint(frame, false, 2)
          const image = document.createElement('canvas')
          image.width = land.width
          image.height = land.height
          const ctx = image.getContext('2d')
          ctx.drawImage(land, 0, 0)
          ctx.drawImage(air, 0, 0)
          return image.toDataURL('image/jpeg', 0.94).split(',')[1]
        }
        if (place.key === 'dubai') {
          const photo = window.studyImage(true)
          const clone = structuredClone(frame)
          for (const plan of clone.map.ground.buildings) if (plan.detail?.floors) delete plan.detail.floors
          art.paint(clone, false, 2)
          const backup = land.toDataURL()
          art.paint(frame, false, 2)
          if (land.toDataURL() === backup || photo !== window.studyImage(true))
            throw Error('Floor detail or repeatability regression')
        }
        return { first, times, intervals, pixels, sites: sites.map((t) => t.name) }
      }
    })
    const results = {}
    for (const { key } of panel) {
      const { view, place } = JSON.parse(gunzipSync(fs.readFileSync(join(dir, key + '.gz'))))
      // Measure challenge visibility separately without changing the fixed watch list.
      place.target ??= challenge[key]?.[0]
      results[key] = await p.evaluate((s) => paintStudy(s), { place, view })
      for (const phone of [true, false]) {
        const image = await p.evaluate((flag) => studyImage(flag), phone)
        fs.writeFileSync(
          join(dir, engine.name() + '-' + key + (phone ? '-phone' : '') + '.jpg'),
          Buffer.from(image, 'base64'),
        )
      }
      assert.deepEqual(errors, [])
      console.log(engine.name(), key, results[key].pixels)
    }
    fs.writeFileSync(
      join(dir, engine.name() + '.json'),
      JSON.stringify({ version: browser.version(), results }),
    )
  } finally {
    await browser.close()
  }
}
;(async () => {
  const { panel, challenge } = await import('./places.mjs')
  for (const engine of [chromium, webkit]) await run(engine, panel, challenge)
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
