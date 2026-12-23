// Headless local integration. Every browser request is intercepted. The SDK,
// current interval and recent weather are test doubles, the maps are real packs.
const { chromium, webkit } = require('playwright-core')
const assert = require('node:assert/strict')
const { readFileSync, mkdirSync } = require('node:fs')
const { resolve, extname } = require('node:path')
const { gzipSync, gunzipSync } = require('node:zlib')
const postcardLoop = require('../test/postcard-loop.cjs')
const root = resolve(__dirname, '..')
const site = 'https://weather.test'
const read = (name) => readFileSync(resolve(root, name))
const html = read('dist/index.html').toString()
assert.doesNotMatch(html, /phc_|posthog\.init|weather-api\.eeshans\.com/)
const local = html.replace(
  '</head>',
  ['recent', 'current', 'air', 'landscape'].map((k) => '<meta name="' + k + '-api" content="/v1/' + k + '">').join('') +
    '</head>',
)
const mock = local.replace(
  '</head>',
  () =>
    '<script data-ph-key="test" data-ph-host="https://proxy.invalid" data-ph-ui-host="https://ui.invalid" data-ph-allowed-hosts="weather.test">' +
    read('tools/analytics.js') +
    '</script></head>',
)

// Exercise both the queue and the configured final before_send hook. Include
// automatic properties that would disclose the location without filtering.
function mockSDK() {
  const session = window.testSession || 'test'
  const queue = window.posthog
  const config = queue._i[0][1]
  window.events = []
  const sdk = (window.posthog = {
    onSessionId(cb) {
      cb(session)
    },
    capture(name, props) {
      const event = config.before_send({
        event: name,
        properties: {
          ...props,
          $current_url: location.href,
          $referrer: location.href,
          $set_once: { initial: location.href },
          $session_id: session,
          distinct_id: session,
        },
      })
      if (event) window.events.push(event)
    },
  })
  sdk.capture('$pageview')
  for (const [method, ...args] of queue) sdk[method](...args)
}

// Compare the complete panorama and daily chart across host resolutions.
// Sample inside the edges to avoid rounding at the canvas boundary.
async function sampleChart(page, selector) {
  return page.locator(selector).evaluate((source) => {
    const c = document.createElement('canvas')
    c.width = 160
    c.height = 64
    const ctx = c.getContext('2d')
    // Dials use 2x backing pixels. Portrait prints place the inset at (42,693).
    const printed = source.width !== 800
    const x = printed ? 900 : 0
    const y = printed ? 1386 : source.id === 'lens' ? 242 : 220
    const scale = printed ? .8 : source.id === 'lens' ? 1 : 147 / 158
    ctx.drawImage(source, x + 4, y + 4, 792, 316 * scale - 8, 0, 0, c.width, c.height)
    return [...ctx.getImageData(0, 0, c.width, c.height).data].filter((_, i) => i % 4 !== 3)
  })
}

async function comparePrint(page, selector, original) {
  const print = await sampleChart(page, selector)
  const error = print.reduce((sum, v, k) => sum + Math.abs(original[k] - v), 0) / print.length
  console.log(selector, 'mean pixel difference', error.toFixed(2))
  assert.ok(Math.max(...original) - Math.min(...original) > 100 && error < 8)
}

async function run(engine, output) {
  const { sampleCurrent } = await import('../test/current-samples.mjs')
  const { sampleRecent } = await import('../test/recent-samples.mjs')
  const { dailyRows } = await import('../clock/feed.mjs')
  const now = new Date(JSON.parse(gunzipSync(read('dist/seasons/starter/mumbai.bin'))).saved)
  now.setUTCHours(12, 7, 0, 0)
  const recent = dailyRows(sampleRecent('UTC', now).daily).map((d) => ({ ...d, t: 12 }))
  const browser = await engine.launch({ headless: true })
  const name = engine.name()
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      colorScheme: 'light',
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(20000)
    await page.clock.setFixedTime(now)
    await page.addInitScript(() => {
      window.exportsRequested = []
      // Never open a system share sheet or touch the host clipboard.
      Object.defineProperty(navigator, 'canShare', { value: () => true })
      Object.defineProperty(navigator, 'share', {
        value: async ({ url }) => { window.sharedLink = url },
      })
      // The app clicks a detached link. Observe the request without writing to Downloads.
      const url = URL.createObjectURL
      let file
      URL.createObjectURL = (blob) => {
        file = blob
        return url.call(URL, blob)
      }
      const click = HTMLAnchorElement.prototype.click
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) {
          const format = this.download.split('.').at(-1)
          window.exportsRequested.push(format)
          if (format === 'json') window.savedYear = file.text().then(JSON.parse)
          if (format === 'png') window.savedPrint = createImageBitmap(file)
        } else click.call(this)
      }
    })
    const errors = [],
      unexpected = [],
      requests = []
    page.on('pageerror', (e) => {
      console.error(e.message)
      errors.push(e.message)
    })
    let deliverArchive
    const lateArchive = new Promise((resolve) => {
      deliverArchive = resolve
    })
    let instrumented = false,
      holdCurrent,
      failCurrent = false
    const intercept = async (route) => {
      const url = new URL(route.request().url())
      const path = url.pathname
      requests.push(path)
      if (instrumented && url.href === 'https://proxy.invalid/static/array.js')
        return route.fulfill({ contentType: 'text/javascript', body: '(' + mockSDK.toString() + ')()' })
      if (url.origin === site) {
        if (path === '/')
          return route.fulfill({ contentType: 'text/html', body: instrumented ? mock : local })
        const point = Object.fromEntries([...url.searchParams].map(([k, v]) => [k, Number(v)]))
        if (path === '/v1/air') {
          if (point.latitude !== 46.68387) return route.fulfill({ status: 503, body: '' })
          await lateArchive
          const through = now.toISOString().slice(0, 10)
          const start = new Date(+now - 364 * 86400000).toISOString().slice(0, 10)
          const hours = {
            [start + 'T12:00']: { temperature: { low: 8, t: 11, high: 12 }, cloud: 9, precip: 0, code: 0 },
            [through + 'T12:00']: { visibility: null },
          }
          return route.fulfill({
            body: gzipSync(
              JSON.stringify({ point, timezone: 'UTC', through, hours, fetched: now.toISOString() }),
            ),
          })
        }
        if (path === '/v1/current') {
          if (holdCurrent) await holdCurrent
          if (failCurrent) return route.fulfill({ status: 429, body: '' })
          const doc = sampleCurrent(+now)
          // Switch from a daytime archive to a dark sky in a light browser.
          if (point.latitude === 19.07283)
            Object.assign(doc.current, { is_day: 0, temperature_2m: -0.6, weather_code: 3 })
          return route.fulfill({ json: { point, doc } })
        }
        if (path === '/v1/recent')
          return route.fulfill({ body: gzipSync(JSON.stringify({ point, rows: recent, timezone: 'UTC' })) })
        if (/^\/(clock|seasons)\/[a-z0-9_./-]+$|^\/favicon.svg$/.test(path)) {
          const type = { '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[
            extname(path)
          ]
          return route.fulfill({ contentType: type || 'application/octet-stream', body: read('dist' + path) })
        }
      }
      if (url.hostname === 'geocoding-api.open-meteo.com') return route.fulfill({ json: { results: [] } })
      unexpected.push(url.hostname + path)
      return route.abort()
    }
    await page.route('**/*', intercept)
    const ready = () =>
      page.waitForFunction(
        () =>
          document.querySelector('#plot').getAttribute('aria-valuemax') === '365' &&
          !document.querySelector('#story').hasAttribute('aria-busy'),
      )
    const capture = async (label) => {
      if (output) await page.screenshot({ path: resolve(output, name + '-' + label + '.png') })
    }
    // Hold live weather back. The old archive must never flash on screen.
    instrumented = true
    if (process.argv.includes('--postcards')) {
      deliverArchive()
      await postcardLoop(browser, now, intercept, output)
      assert.deepEqual(unexpected, [])
      return
    }
    if (process.argv.includes('--journey')) {
      deliverArchive()
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.goto(site + '/?city=seattle')
      await ready()
      const choose = async city => {
        await page.locator('#matches button').filter({ hasText: city }).first().tap()
        await page.waitForSelector('#arrival.traveling .globe')
        assert.equal(await page.locator('#arrivalCity').innerText(), city)
      }
      // Interrupt a pending switch. The next route starts at the last
      // displayed city and the old trip must not tear down the new one.
      let release
      holdCurrent = new Promise(done => { release = done })
      await page.locator('#place').tap()
      await choose('Mumbai')
      await page.waitForTimeout(550)
      await page.locator('#changeCity').tap()
      await choose('Interlaken')
      assert.equal(await page.locator('#departure').innerText(), 'Seattle')
      assert.equal(await page.locator('.globe').count(), 1)
      await page.waitForSelector('#travelFace[data-landed]')
      for (const [width, height] of [[320,568],[844,390],[1280,800],[390,844]]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(300)
        await capture('route-' + width)
        assert.ok(await page.evaluate(() => {
          const cover = document.querySelector('#arrival')
          const globe = document.querySelector('.globe')
          const button = document.querySelector('#changeCity').getBoundingClientRect()
          return cover.scrollWidth <= innerWidth && cover.scrollHeight <= innerHeight &&
            globe.width > 0 && button.bottom <= innerHeight && !document.querySelector('#arrivalFace svg').clientWidth
        }), 'journey fits ' + width)
      }
      holdCurrent = null
      release()
      await ready()
      assert.equal(await page.locator('#city').innerText(), 'Interlaken')
      const initial = requests.filter(p => p === '/v1/current').length
      await page.locator('#place').tap()
      const start = Date.now()
      await choose('Seattle')
      await page.waitForTimeout(1500)
      assert.ok(await page.locator('#arrival.traveling').isVisible())
      assert.equal(await page.locator('#travelFace[data-landed]').count(), 0)
      await capture('cached')
      await page.waitForSelector('#travelFace[data-landed]')
      const ms = Date.now() - start
      assert.ok(ms >= 2500, 'finish the route on a cache hit')
      await ready()
      assert.equal(await page.locator('#city').innerText(), 'Seattle')
      assert.equal(requests.filter(p => p === '/v1/current').length, initial)
      assert.equal(await page.locator('.globe').count(), 0)
      assert.deepEqual(unexpected, [])
      assert.deepEqual(errors, [])
      console.log(name, 'journey passed, cached flight ms', ms)
      return
    }
    if (process.argv.includes('--demo')) {
      deliverArchive()
      page.setDefaultTimeout(40000)
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.goto(site + '/')
      await page.waitForSelector('#invitation')
      await page.waitForTimeout(2040)
      await capture('splash')
      async function finish(city) {
        await ready()
        assert.equal(await page.locator('#city').textContent(), city)
        await page.waitForSelector('#film[data-shot=city]')
        const began = Date.now()
        for (const shot of ['city', 'dial', 'story', 'print', 'question']) {
          await page.waitForSelector('#film[data-shot=' + shot + ']')
          await page.waitForTimeout(shot === 'city' ? 1100 : shot === 'dial' ? 1700 : 2900)
          const text = await page.locator('#filmTitle').innerText()
          console.log(name, city, shot, text.replaceAll('\n', ' '))
          assert.doesNotMatch(text, /undefined|NaN/)
          assert.ok(await page.evaluate(() => {
            const box = id => document.querySelector(id).getBoundingClientRect()
            const title = box('#filmTitle'), exit = box('#exitFilm')
            return title.top >= 0 && title.right <= innerWidth && exit.bottom <= innerHeight &&
              !!document.querySelector('main[inert]') && !document.querySelector('#voice')
          }), 'layout ' + shot)
          if (shot === 'story') {
            assert.ok(await page.locator('#filmTitle').evaluate(el => el.offsetWidth === 1))
            const box = await page.locator('#lens').boundingBox()
            assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= page.viewportSize().width)
          }
          if (shot === 'print') {
            const label = await page.locator('#proof canvas').getAttribute('aria-label')
            assert.ok(label.includes(city), label)
          }
          await capture(city + '-' + shot)
        }
        await page.waitForSelector('#film',{state:'hidden'})
        const duration = Date.now() - began
        console.log(name, city, 'playback ms', duration)
        assert.ok(duration >= 30000, 'at least 30 seconds excluding intro and loading')
        assert.equal(await page.locator('#plot').getAttribute('aria-valuenow'), '365')
        assert.equal(await page.locator('#gallery[open], #proof canvas, #panorama canvas, main[inert]').count(), 0)
        assert.equal(await page.evaluate(() => location.hash), '')
      }
      await finish('Interlaken')
      await page.reload()
      await ready()
      assert.ok(await page.locator('#film').isHidden())
      await page.locator('#demo').tap()
      await finish('Seattle')
      assert.equal(await page.evaluate(() => localStorage.getItem('weather.last-place')), null)
      assert.equal(await page.evaluate(() => window.events.some(e =>
        ['location_explored','story_opened','postcard_created','date_examined','replay_started'].includes(e.event))), false)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.locator('#demo').tap()
      await page.waitForSelector('#film[data-shot=story]')
      const chart = await sampleChart(page, '#lens')
      await page.waitForSelector('#film[data-shot=print]')
      await comparePrint(page, '#proof canvas', chart)
      for (const [width,height] of [[320,568],[360,640],[844,390],[1280,800]]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(180)
        await capture('small-' + width)
        assert.ok(await page.evaluate(() => {
          const box = id => document.querySelector(id).getBoundingClientRect()
          const paper = box('#proof'), exit = box('#exitFilm'), heading = box('#filmTitle')
          return box('#film').height === innerHeight && exit.bottom <= innerHeight &&
            paper.left >= 0 && paper.right <= innerWidth && paper.top >= 0 && paper.bottom < innerHeight &&
            (heading.bottom <= paper.top || heading.right <= paper.left) &&
            (exit.top >= paper.bottom || exit.right <= paper.left)
        }), 'postcard and controls fit ' + width)
      }
      assert.equal(await page.locator('#film').evaluate(el => el.getAnimations({subtree:true}).length), 0)
      await page.keyboard.press('Escape')
      assert.ok(await page.locator('#film').isHidden())
      await page.locator('#demo').tap()
      await page.locator('#skipIntro').tap()
      await ready()
      assert.ok(await page.locator('#film').isHidden())
      await page.waitForTimeout(3600)
      assert.equal(await page.locator('#comparison:not([hidden]), #proof canvas').count(), 0)
      // Exercise the complete sparse path with only one exported day.
      await page.locator('#sources').tap()
      await page.locator('#saveScene').click()
      await page.keyboard.press('Escape')
      await page.evaluate(async () => {
        const { film } = await import('/clock/film.mjs')
        const { geometry } = await import('/clock/dial.mjs')
        const full = await window.savedYear
        const day = full.days.at(-1)
        const year = { ...full, days: [day], events: [] }
        const geo = geometry([{ ...day.reading, date: day.date }])
        const started = performance.now()
        const release = film({ city: 'Seattle', year, geo, metric: true, dark: false },
          matchMedia('(prefers-reduced-motion: reduce)'), success => {
            window.sparseSuccess = success && performance.now() - started >= 30000
            release()
          })
      })
      await page.waitForSelector('#film[data-shot=story]')
      assert.match(await page.locator('#filmTitle').innerText(), /°C/)
      assert.match(await page.locator('#filmTitle').innerText(), /low/)
      assert.match(await page.locator('#filmTitle').innerText(), /high/)
      await page.waitForSelector('#film[data-shot=print] #proof canvas')
      await page.waitForSelector('#film', { state: 'hidden' })
      assert.equal(await page.evaluate(() => window.sparseSuccess), true)
      assert.deepEqual(errors, [])
      assert.deepEqual(unexpected, [])
      console.log(name, 'automatic film passed')
      return
    }
    await checkColdCards(browser, now, intercept, errors, output)
    await checkColdMap(browser, now, intercept, errors)
    requests.length = 0
    console.log(name, 'cold map passed')
    if (process.argv.includes('--cold')) {
      assert.deepEqual(unexpected, [])
      assert.deepEqual(errors, [])
      return
    }
    let resume
    const hold = () => {
      holdCurrent = new Promise((resolve) => {
        resume = () => {
          holdCurrent = null
          resolve()
        }
      })
    }
    hold()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto(site + '/')
    await page.waitForSelector('#invitation')
    await page.waitForTimeout(1750)
    await capture('intro')
    await page.waitForSelector('#progress')
    assert.equal(await page.locator('main[inert]').count(), 1)
    assert.equal(await page.locator('#story.ready').count(), 0)
    await page.waitForTimeout(850)
    await capture('loading')
    const modules = requests.filter((path) => path.endsWith('.mjs'))
    const hints = await page.locator('link[rel="modulepreload"]').evaluateAll((links) =>
      links.map((link) => new URL(link.href).pathname),
    )
    assert.deepEqual(modules.sort(), hints.sort(), 'load the static module graph exactly once')
    const cityName = () => page.locator('#city').textContent()
    const shownDate = () => page.locator('#hubDay').textContent()
    assert.equal(await cityName(), 'Interlaken')
    const localTime = () => page.locator('#localTime').textContent()
    resume()
    await ready()
    assert.equal(await page.locator('#arrival').isHidden(), true)
    assert.equal(await page.locator('#film').isVisible(), true)
    await page.locator('#exitFilm').tap()
    assert.equal(await page.locator('#story.opening').count(), 1)
    assert.equal(await page.locator('#play span').textContent(), 'Play year')
    assert.equal(await page.locator('#plot').getAttribute('aria-valuenow'), '365')
    assert.match(await localTime(), /^Now 12:07 (UTC|GMT)$/)
    assert.match(await page.locator('#condition').innerText(), /As of 12:00/)
    assert.deepEqual(await page.evaluate(() => window.events.map((e) => e.event).sort()), [
      '$pageview',
      'clock_ready',
      'history_loaded',
    ])
    const pick = async (city) => {
      await page.locator('#place').tap()
      await page.locator('#matches button').filter({ hasText: city }).first().tap()
    }
    // Only supported stories can appear before the archive settles.
    assert.ok(await page.locator('#stops button').count())
    assert.doesNotMatch(await page.locator('#insight').innerText(), /Checking past temperatures/)
    assert.match(await page.locator('#refinement').textContent(), /skip days/)
    await page.locator('#prev').tap()
    assert.equal(await page.locator('#story.opening').count(), 0)
    assert.equal(await page.locator('#plot').getAttribute('aria-valuenow'), '364')
    await page.locator('#reset').tap()
    await capture('waiting')
    // Run offline through the actual seasonal changes in the starter.
    const replayRequests = requests.length
    await page.context().setOffline(true)
    const play = page.locator('#play')
    const value = async () => Number(await page.locator('#plot').getAttribute('aria-valuenow'))
    const panel = page.locator('#comparison')
    const top = async () => (await page.locator('#plot').boundingBox()).y
    const initialY = await top()
    const controls = page.locator('header #transport')
    const toolbar = await controls.boundingBox()
    const header = await page.locator('header').boundingBox()
    const center = (box) => box.x + box.width / 2
    assert.ok(toolbar.y >= 0 && toolbar.y + toolbar.height <= header.height)
    assert.ok(Math.abs(center(await play.boundingBox()) - center(await page.locator('#plot').boundingBox())) < 1)
    assert.ok(await page.locator('footer #demo').isVisible())
    for (const button of await page.locator('header #transport button, header #reset').all()) {
      const target = await button.boundingBox()
      assert.ok(target.width >= 44 && target.height >= 44, 'phone tap target')
    }
    await play.tap()
    await page.waitForFunction(() => Number(document.querySelector('#plot').getAttribute('aria-valuenow')) > 3)
    const moving = await value()
    assert.ok(await page.locator('#stops button').count())
    deliverArchive()
    await page.waitForFunction(() => document.querySelector('#refinement').textContent.includes('1 older day'))
    assert.ok((await value()) >= moving)
    assert.match(await page.locator('#refinement').textContent(), /1 older day/)
    await panel.waitFor({ state: 'visible' })
    await page.waitForTimeout(425)
    assert.equal(await page.locator('#momentLead').count(), 0)
    const quiet = async () => {
      for (const field of ['#temp', '#facts', '#condition', '#when', '#localTime', '#insight']) {
        assert.ok(await page.locator(field).isHidden(), field + ' competes with the story')
      }
    }
    await quiet()
    const pins = page.locator('#stops button')
    const currentPin = page.locator('#stops button[aria-current="true"]')
    assert.ok((await pins.count()) > 0 && (await pins.count()) <= 4)
    assert.equal(await currentPin.count(), 1)
    assert.ok((await currentPin.getAttribute('title')).startsWith(await shownDate()))
    const explanation = await panel.innerText()
    const held = await value()
    assert.ok(held > 27 && held < 365)
    assert.ok(Math.abs((await top()) - initialY) < 1, 'dial shifted during comparison')
    assert.equal(await page.locator('#weekArt').getAttribute('data-view'), 'chart')
    assert.ok(explanation.includes('–') && explanation.match(/–/g).length >= 2)
    const timer = page.locator('.plate > .timer')
    assert.ok(await timer.isVisible())
    const rim = await timer.boundingBox()
    const face = await page.locator('#plot').boundingBox()
    for (const side of ['x', 'y', 'width', 'height'])
      assert.ok(Math.abs(rim[side] - face[side]) < 1, 'countdown aligned with dial ' + side)
    assert.ok(await timer.locator('circle').evaluate(circle => {
      const css = getComputedStyle(circle)
      return circle.r.baseVal.value > 295 && Number(css.strokeOpacity) <= .5 && css.pointerEvents === 'none'
    }))
    await capture('replay')
    const plotSlice = () => page.locator('#weekArt').evaluate(canvas =>
      canvas.getContext('2d').getImageData(80, 404, 640, 214).data.join(','))
    const original = await plotSlice()
    await page.waitForTimeout(4200)
    await quiet()
    assert.equal(await panel.innerText(), explanation, 'both periods remain visible throughout')
    assert.ok(await plotSlice() === original, 'daily plot and readings stayed in place')
    await capture('moment-chart')
    await play.tap()
    await page.waitForTimeout(350)
    assert.equal(await page.locator('#weekArt').getAttribute('data-view'), 'pair')
    assert.equal(await value(), held)
    assert.ok(await plotSlice() === original, 'showing the extra fact kept the comparison aligned')
    assert.match(await page.locator('#storyLabel').textContent(), / · [+−±]\d/)
    assert.match(await page.locator('#refinement').textContent(), /1 older day/)
    assert.equal(await page.locator('.timer').isVisible(), false)
    assert.equal(await play.getAttribute('aria-label'), 'Continue to today')
    await page.evaluate(() => {
      const canvas = document.querySelector('#weekArt')
      window.timedShots = []
      window.shotObserver = new MutationObserver(() => {
        if (canvas.closest('.timed')) window.timedShots.push(canvas.dataset.view)
      })
      window.shotObserver.observe(canvas, { attributes: true, attributeFilter: ['data-view'] })
    })
    await play.tap()
    await page.waitForFunction(
      (n) => Number(document.querySelector('#plot').getAttribute('aria-valuenow')) > n,
      held,
    )
    await page.waitForFunction(
      () => document.querySelector('#play span').textContent === 'Play year',
      null,
      { timeout: 50000 },
    )
    const shots = await page.evaluate(() => {
      window.shotObserver.disconnect()
      return window.timedShots
    })
    assert.deepEqual([...new Set(shots)], ['chart'], 'each automatic stop uses one chart')
    assert.equal(await value(), 365)
    assert.equal(await panel.isVisible(), false)
    assert.equal(await page.locator('#when').getAttribute('aria-live'), 'polite')
    assert.equal((await page.locator('.afterimage').count()) <= 1, true)
    assert.equal(await page.evaluate(() => window.events.some((e) => e.event === 'season_compared')), false)
    assert.equal(requests.length, replayRequests)
    await page.context().setOffline(false)
    await page.waitForFunction(() =>
      document.querySelector('#refinement').textContent.includes('1 older day'),
    )
    assert.equal(await currentPin.count(), 0)
    await pins.first().tap()
    assert.equal(await panel.isVisible(), true)
    assert.equal(await play.getAttribute('aria-label'), 'Continue to today')
    assert.ok((await currentPin.getAttribute('title')).startsWith(await shownDate()))
    const storyDay = await value()
    assert.equal(await page.locator('#weekArt').getAttribute('data-view'), 'pair')
    await quiet()
    await page.waitForTimeout(350)
    await capture('moment-pair')
    assert.equal(await value(), storyDay)
    const visited = () =>
      page.evaluate(() =>
        window.events.filter((e) => e.event === 'story_opened').map((e) => e.properties.input),
      )
    assert.deepEqual(await visited(), ['pause', 'marker'])
    for (const action of ['close', 'marker', 'Escape', 'outside']) {
      if (action !== 'close') await pins.first().tap()
      assert.equal(await panel.isVisible(), true)
      if (action === 'close') await page.locator('#dismissStory').tap()
      if (action === 'marker') await currentPin.tap()
      if (action === 'Escape') await page.keyboard.press('Escape')
      if (action === 'outside') {
        await panel.tap()
        assert.equal(await panel.isVisible(), true, 'the story itself is not a backdrop')
        await page.touchscreen.tap(30, page.viewportSize().height - 90)
      }
      assert.equal(await panel.isVisible(), false)
      assert.equal(await value(), storyDay)
      assert.equal(await play.getAttribute('aria-label'), 'Continue to today')
    }
    assert.deepEqual(await visited(), ['pause', 'marker', 'marker', 'marker', 'marker'])
    assert.deepEqual(
      await page.evaluate(() =>
        window.events.filter((e) => e.event === 'story_dismissed').map((e) => e.properties.input),
      ),
      ['close', 'marker', 'escape', 'outside'],
    )
    assert.equal(requests.includes('/clock/places.bin'), false)
    await page.locator('#reset').tap()
    assert.equal(await currentPin.count(), 0)
    await play.tap()
    await page.waitForTimeout(1150)
    await page.locator('#plot').press('Home')
    assert.equal(await value(), 1)
    assert.match(await page.locator('#airNote').textContent(), /Open-Meteo archive.*NASA POWER.*9%/)
    assert.equal(await play.getAttribute('aria-label'), 'Continue to today')
    const chosen = await shownDate()
    await pick('Mumbai')
    await page.waitForSelector('.globe')
    await page.waitForTimeout(1100)
    await capture('flight')
    await ready()
    assert.equal(await cityName(), 'Mumbai')
    await page.waitForSelector('#story.opening.unfold')
    await capture('arrival')
    await page.waitForSelector('#story.opening', { state: 'detached' })
    await page.waitForFunction(() => document.querySelector('#refinement').textContent.includes('skip days'))
    assert.ok((await pins.count()) > 0, 'a failed archive still allows independent comparisons')
    assert.doesNotMatch((await pins.evaluateAll((pins) => pins.map((p) => p.title))).join(' '), /snow|temperature/i)
    assert.ok(await page.locator('#arrival').isHidden())
    assert.equal(await shownDate(), chosen)
    await page.waitForSelector('.globe', { state: 'detached' })
    await page.waitForFunction(() => {
      const symbol = document.querySelector('#stops svg')
      const style = symbol && getComputedStyle(symbol)
      return style && style.visibility === 'visible' && Number(style.opacity) >= 0.9
    })
    assert.ok(await page.locator('#transport').isVisible(), 'show controls and markers together')
    await capture('early-markers')
    await page.waitForTimeout(500)
    await page.waitForTimeout(650)
    assert.equal(await shownDate(), chosen)
    assert.equal(await play.getAttribute('aria-label'), 'Continue to today')
    await page.reload()
    await ready()
    assert.equal(await cityName(), 'Mumbai')
    assert.ok(await page.locator('#arrival').isHidden())
    assert.equal(await play.getAttribute('aria-label'), 'Play year')
    assert.equal(await value(), 365)
    await pins.first().waitFor()
    assert.ok(await page.locator('#arrival').isHidden())
    await pins.first().tap()
    await panel.waitFor({ state: 'visible' })
    assert.equal(await page.locator('main[inert]').count(), 0)
    await page.locator('#reset').tap()
    await page.waitForTimeout(650)
    assert.equal(await value(), 365)
    await page.waitForSelector('#explore.night')
    const colors = await page.evaluate(() =>
      ['#temp', '#temp span', '#condition', '#condition small'].map(
        (selector) => getComputedStyle(document.querySelector(selector)).color,
      ),
    )
    assert.deepEqual(colors, ['rgb(255, 245, 223)', 'rgb(244, 153, 112)', 'rgb(255, 245, 223)', 'rgb(229, 218, 206)'])
    await capture('night-reading')
    assert.equal(await page.evaluate(() => window.events.some((e) => e.event === 'replay_started')), false)
    hold()
    await pick('Seattle')
    await page.waitForSelector('.globe')
    await page.waitForSelector('#travelFace[data-landed] .globe')
    await page.waitForTimeout(750)
    assert.equal(await page.locator('#departure').innerText(), 'Mumbai')
    assert.match(await page.locator('#distance').innerText(), /[0-9] mi$/)
    assert.ok(await page.locator('.globe').isVisible())
    assert.ok((await page.locator('.globe').boundingBox()).width >= 370)
    assert.ok(await page.locator('#arrivalFace svg').isHidden())
    await capture('holding')
    assert.equal(await cityName(), 'Mumbai')
    assert.equal(await page.locator('#arrivalCity').textContent(), 'Seattle')
    resume()
    await ready()
    assert.equal(await cityName(), 'Seattle')
    assert.ok(await page.locator('#arrival').isHidden())
    const departure = Date.now()
    await pick('Bellevue')
    await page.waitForSelector('.globe')
    assert.equal(await page.locator('main[inert]').count(), 1)
    await ready()
    assert.ok(Date.now() - departure >= 1550, 'short flights must finish before the clock appears')
    assert.equal(await cityName(), 'Bellevue')
    assert.equal(await page.locator('.globe').count(), 0)
    failCurrent = true
    await pick('Cairo')
    await page.waitForSelector('#retry')
    assert.equal(await cityName(), 'Bellevue')
    assert.equal(await page.locator('.globe').count(), 0)
    failCurrent = false
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('weather.recent')))
    assert.deepEqual(
      saved.map((p) => p.place.split(',')[0]),
      ['Bellevue', 'Seattle', 'Mumbai'],
    )
    await page.locator('#place').tap()
    const input = page.locator('#query')
    const options = page.locator('#matches button')
    assert.equal(await options.filter({ hasText: 'Seattle' }).count(), 1)
    assert.equal(await options.filter({ hasText: 'Bellevue' }).count(), 0)
    assert.equal(await page.locator('#matches .section').first().textContent(), 'Recent')
    await capture('recent')
    await page.locator('#clearPlaces').tap()
    assert.equal(await page.evaluate(() => localStorage.getItem('weather.recent')), null)
    assert.equal(await page.locator('#matches .section').first().textContent(), 'Coastal & Islands')
    await input.fill('Banglore')
    await options.filter({ hasText: 'Bengaluru' }).first().waitFor()
    await input.fill('Paris, TX')
    await options.filter({ hasText: 'Texas' }).first().waitFor()
    assert.equal(await options.count(), 1)
    await input.fill('Springfield')
    await input.press('ArrowDown')
    await input.press('ArrowDown')
    await page.waitForTimeout(400)
    assert.equal(await input.getAttribute('aria-activedescendant'), 'place-1')
    await capture('autocomplete')
    await page.locator('#search .close').tap()
    await page.evaluate(() => localStorage.clear())
    await page.goto(site + '/')
    await page.locator('#skipIntro').tap()
    await ready()
    assert.equal(await play.getAttribute('aria-label'), 'Play year')
    // Capture the rewind during the click. By the next frame the hand can
    // already be on day two.
    await page.evaluate(() => document.addEventListener('click', () => {
      window.replayStart = Number(document.querySelector('#plot').getAttribute('aria-valuenow'))
    }, { once: true }))
    await play.tap()
    assert.equal(await page.locator('main[inert]').count(), 0)
    assert.equal(await play.getAttribute('aria-label'), 'Pause')
    assert.equal(await page.evaluate(() => window.replayStart), 1)
    assert.equal(
      await page.evaluate(() => window.events.filter((e) => e.event === 'replay_started').length),
      1,
    )
    await page.locator('#reset').tap()
    assert.equal(await value(), 365)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    instrumented = false
    const localStart = requests.length
    await page.goto(site + '/?city=seattle')
    await ready()
    assert.equal(await page.evaluate(() => !!window.weatherCapture || !!window.posthog), false)
    assert.ok(!requests.slice(localStart).includes('/static/array.js'))
    instrumented = true
    await page.goto(site + '/')
    await ready()
    assert.equal(
      await page.evaluate(() => window.events.filter((e) => e.event === 'place_resumed').length),
      1,
    )
    await page.goto(site + '/?city=mumbai#01234')
    await ready()
    const choose = async (city) => {
      await page.locator('#place').tap()
      await page.locator('#matches button').filter({ hasText: city }).first().tap()
      await page.waitForFunction((city) => document.querySelector('#city').textContent === city, city)
      await ready()
    }
    const events = () => page.evaluate(() => window.events)
    const names = async () => (await events()).map((row) => row.event)
    assert.deepEqual((await names()).sort(), ['$pageview', 'clock_ready', 'history_loaded'])
    await page.locator('#place').tap()
    await input.fill('Interlkaen')
    await input.press('ArrowDown')
    await input.press('Enter')
    await page.waitForSelector('.globe')
    assert.equal(await page.locator('#arrival').evaluate(el => el.getAnimations({subtree:true}).length), 0)
    await page.waitForFunction(() => document.querySelector('#city').textContent === 'Interlaken')
    await ready()
    assert.equal(await page.locator('.globe,.opening').count(), 0)
    const plot = page.locator('#plot')
    await plot.press('Home')
    await page.waitForFunction(() => window.events.some((e) => e.event === 'date_examined'))
    const network = requests.length
    await page.context().setOffline(true)
    for (let i = 0; i < 3; i++) await plot.press('PageUp')
    await page.waitForFunction(() => window.events.some((e) => e.event === 'season_compared'))
    await capture('clock')
    await page.locator('#showArt').tap()
    assert.match(page.url(), /#postcard=\d{4}-\d{2}-\d{2}&city=interlaken$/)
    const cardURL = page.url()
    const postcardSize = () => page.locator('#sheet canvas').evaluate((c) => [c.width, c.height])
    assert.deepEqual(await postcardSize(), [1800, 2250])
    await page.locator('#shareCard').tap()
    assert.equal((await page.evaluate(() => window.sharedLink)).split('&share=')[0], cardURL)
    const label = await page.locator('#sheet canvas').getAttribute('aria-label')
    assert.match(label, /Interlaken/)
    assert.match(label, /Missing visibility/)
    await capture('print')
    await page.locator('#artAction').tap()
    await page.waitForFunction(() => window.exportsRequested.includes('png'))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('#gallery canvas'))
    assert.ok(!page.url().includes('postcard='))
    await page.locator('#play').tap()
    await panel.waitFor({ state: 'visible' })
    assert.deepEqual(await visited(), [])
    assert.equal((await names()).filter((n) => n === 'date_examined').length, 2)
    await page.locator('#play').tap()
    assert.deepEqual(await visited(), ['pause'])
    await page.locator('#sources').tap()
    await page.locator('#saveScene').click()
    assert.deepEqual(await page.evaluate(() => window.exportsRequested), ['png', 'json'])
    await page.keyboard.press('Escape')
    await plot.press('Home')
    for (let i = 0; i < 3; i++) await plot.press('PageUp')
    async function compare(dark) {
      const checks = await page.evaluate(require('../test/render-check.cjs'), dark)
      console.log(name, dark ? 'New York' : 'Interlaken', 'offline comparison', checks)
      for (const key of ['clock', 'print', 'mounted', 'scrub', 'independent', 'pause']) {
        assert.ok(checks[key].mean < 0.01 && checks[key].max <= 8, key)
      }
      assert.ok(checks.animation.mean > checks.mounted.mean)
      assert.equal(checks.resized, 640)
    }
    await compare(false)
    await pins.first().tap()
    await page.locator('#showArt').tap()
    assert.match(page.url(), /&story=/)
    assert.equal(await page.locator('#weekArt').getAttribute('data-view'), 'pair')
    await comparePrint(page, '#sheet canvas', await sampleChart(page, '#weekArt'))
    const storyLabel = await page.locator('#sheet canvas').getAttribute('aria-label')
    for (const id of ['storyLabel', 'insight']) {
      const line = await page.locator('#' + id).textContent()
      assert.ok(line && storyLabel.includes(line), 'same story on postcard: ' + line)
    }
    await page.locator('#artBack').tap()
    await page.waitForFunction(() => !document.querySelector('#gallery canvas'))
    await page.locator('#dismissStory').tap()
    assert.equal(requests.length, network)
    await page.context().setOffline(false)
    await choose('Mumbai')
    const first = await events()
    assert.equal(first.filter((e) => e.event === 'location_explored').at(-1).properties.transfer, 'other')
    const before = requests.filter((p) => p !== '/v1/air').length
    const archives = requests.filter((p) => p === '/v1/air').length
    await choose('Interlaken')
    assert.equal(requests.filter((p) => p === '/v1/air').length, archives, 'lost warm archive')
    await choose('Mumbai')
    assert.equal(requests.filter((p) => p !== '/v1/air').length, before, 'warm selection repeated a request')
    await page.locator('#place').tap()
    await page.locator('#query').fill('Sensitive test city')
    await page.locator('#query').press('Enter')
    await page.waitForFunction(() => document.querySelector('#searchStatus').textContent.includes('No match'))
    await page.locator('#search .close').tap()
    await page.locator('#theme').tap()
    await page.setViewportSize({ width: 320, height: 640 })
    await page.waitForTimeout(250)
    await capture('compact')
    const box = await page.locator('#transport').boundingBox()
    assert.ok(box.y + box.height <= 640 && box.x >= 0 && box.x + box.width <= 320, JSON.stringify(box))
    const log = await events()
    const count = (key) => log.filter((e) => e.event === key).length
    for (const event of [
      'clock_ready',
      'season_compared',
      'place_compared',
      'methods_opened',
      'replay_started',
      'story_dismissed',
      'story_transferred',
      'experience_error',
    ])
      assert.equal(count(event), 1, event)
    assert.equal(count('location_explored'), 4)
    assert.equal(count('story_opened'), 2)
    assert.equal(count('search_started'), 2)
    assert.equal(count('print_viewed'), 2)
    assert.equal(count('postcard_created'), 2)
    assert.equal(count('postcard_download_requested'), 1)
    assert.equal(count('postcard_shared'), 1)
    assert.equal(count('postcard_received'), 0)
    assert.equal(count('landscape_opened'), 0)
    assert.deepEqual(
      log.filter((row) => row.event === 'location_explored').map((row) => row.properties.input),
      ['search', 'suggestion', 'recent', 'recent'],
    )
    assert.deepEqual(
      log.filter((e) => e.event === 'export_requested').map((e) => e.properties.format),
      ['png', 'scene'],
    )
    assert.doesNotMatch(
      JSON.stringify(log, (key, value) => key.endsWith('share_id') ? undefined : value),
      /Mumbai|Interlaken|01234|Sensitive|2026-|latitude|longitude|\?city/i,
    )
    assert.deepEqual(unexpected, [])
    assert.deepEqual(errors, [])
    console.log(
      name,
      'mock journey',
      log.map((e) => e.event),
    )
    for (const city of ['Mumbai', 'Interlaken', 'New York']) {
      if (city !== 'Mumbai') await choose(city)
      if (city === 'New York') await capture('dense')
      await performanceCheck(page, city)
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.context().setOffline(true)
    const denseRequests = requests.length
    await plot.press('Home')
    for (let i = 0; i < 3; i++) await plot.press('PageUp')
    await page.locator('#showArt').tap()
    await page.locator('#artAction').tap()
    await page.waitForFunction(() => window.exportsRequested.length === 3)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('#gallery canvas'))
    await page.locator('#sources').tap()
    await page.locator('#saveScene').click()
    await page.keyboard.press('Escape')
    await compare(true)
    assert.equal(requests.length, denseRequests)

    // Open a link as a recipient with a different last city. Redraw only
    // the requested date, and leave the recipient's saved places intact.
    await page.context().setOffline(false)
    const lastPlace = () => page.evaluate(() => localStorage.getItem('weather.last-place'))
    const previousPlace = await lastPlace()
    await page.goto(cardURL)
    await page.locator('#sheet canvas').waitFor()
    assert.equal(await page.locator('#sheet canvas').getAttribute('aria-label'), label)
    assert.equal(await lastPlace(), previousPlace)
    assert.doesNotMatch(JSON.stringify(await events()), /Interlaken|postcard=|2026-/i)
    await page.locator('#artBack').tap()
    await page.waitForFunction(() => !document.querySelector('#gallery').open)
    assert.equal(await value(), 91)
    await page.locator('#clockHome').tap()
    assert.equal(await value(), 365)
    const airRequests = requests.filter((path) => path === '/v1/air').length
    await page.goto(cardURL + '&layout=landscape')
    await page.locator('#sheet canvas.wide').waitFor()
    assert.equal(requests.filter((path) => path === '/v1/air').length, airRequests, 'reuse fresh tab history')
    assert.deepEqual(await postcardSize(), [2700, 1800])
    await page.locator('#shareCard').tap()
    assert.equal((await page.evaluate(() => window.sharedLink)).split('&share=')[0], cardURL + '&layout=landscape')
    await capture('landscape-postcard')
    await page.goto(site + '/#postcard=2010-01-01&city=interlaken')
    await page.waitForFunction(() => document.querySelector('#sheet').textContent.includes('unavailable'))
    assert.equal(await page.locator('#sheet canvas').count(), 0)
    assert.equal((await names()).includes('postcard_received'), false)
    await postcardLoop(browser, now, intercept, output)
    assert.deepEqual(unexpected, [])
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}

async function performanceCheck(page, city) {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.waitForTimeout(300)
  const plot = page.locator('#plot')
  await plot.scrollIntoViewIfNeeded()
  await plot.evaluate((el) => {
    window.sampleTaps = new AbortController()
    window.touchTimes = []
    el.addEventListener(
      'pointerdown',
      () => {
        const start = performance.now()
        requestAnimationFrame(() => window.touchTimes.push(performance.now() - start))
      },
      { capture: true, signal: window.sampleTaps.signal },
    )
  })
  const box = await plot.boundingBox()
  for (let i = 0; i < 12; i++) {
    const angle = (i * Math.PI) / 6
    await page.touchscreen.tap(
      box.x + box.width * (0.5 + 0.37 * Math.cos(angle)),
      box.y + box.height * (0.5 + 0.37 * Math.sin(angle)),
    )
  }
  const timing = await page.evaluate(async () => {
    window.sampleTaps.abort()
    const tick = () => new Promise(requestAnimationFrame)
    const summary = (values) => {
      const sorted = values.sort((a, b) => a - b)
      const at = (q) => Math.round(sorted[Math.ceil(sorted.length * q) - 1] * 10) / 10
      return { samples: values.length, median: at(0.5), p95: at(0.95) }
    }
    const plot = document.querySelector('#plot')
    plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }))
    const frame = [],
      work = []
    let last = await tick()
    for (let i = 0; i < 40; i++) {
      const start = performance.now()
      plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
      work.push(performance.now() - start)
      const time = await tick()
      frame.push(time - last)
      last = time
    }
    const motion = []
    for (let i = 0; i < 50; i++) {
      const time = await tick()
      motion.push(time - last)
      last = time
    }
    return {
      tapToFrameMs: summary(window.touchTimes),
      stepMs: summary(work),
      steppingFrameMs: summary(frame),
      ambientRafMs: summary(motion),
    }
  })
  console.log(city, '390x844 DPR 2', timing)
}

// A cold recipient can view a dated card before the optional archive
// returns. Keep the hash of an explicitly requested story until resolved.
async function checkColdCards(browser, now, intercept, errors, output) {
  let storyURL
  for (const story of ['', '&story=snow']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(6000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.clock.setFixedTime(now)
    let release
    const held = new Promise((resolve) => { release = resolve })
    await page.route('**/*', async (route) => {
      if (new URL(route.request().url()).pathname !== '/v1/air') return intercept(route)
      await held
      return route.fulfill({ status: 502, body: '' })
    })
    try {
      await page.goto(site + '/#postcard=' + now.toISOString().slice(0, 10) + '&city=interlaken' + story)
      await page.waitForSelector('#sheet canvas')
      assert.equal(await page.locator('#shareCard').isVisible(), !story)
      assert.equal(page.url().includes('story=snow'), !!story)
      release()
      await page.waitForSelector('#shareCard')
      if (story) assert.match(await page.locator('#artStatus').innerText(), /no longer available/)
      assert.equal(await page.locator('#sheet canvas').count(), 1)
      await page.locator('#artBack').click()
      await page.waitForSelector('#stops button')
      assert.equal(await page.locator('#plot').getAttribute('aria-valuenow'), '365')
      if (!story) {
        await page.locator('#stops button').first().click()
        await page.locator('#showArt').click()
        storyURL = page.url()
        assert.match(storyURL, /&story=/)
      }
    } finally {
      release()
      await page.close()
    }
  }
  const today = now.toISOString().slice(0, 10)
  for (const link of [storyURL, site + '/#postcard=' + today + '&city=interlaken&unit=C&layout=landscape']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' })
    page.setDefaultTimeout(6000)
    page.on('pageerror', error => errors.push(error.message))
    await page.clock.setFixedTime(now)
    const date = new URLSearchParams(new URL(link).hash.slice(1)).get('postcard')
    const time = date + 'T12:00'
    const kind = link === storyURL ? 'story' : 'daily'
    const id = '50a85734-051b-42a8-a0e4-123456789abc'
    let release, calls = 0
    const held = new Promise(resolve => { release = resolve })
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.pathname !== '/v1/air') return intercept(route)
      calls++
      await held
      const point = Object.fromEntries([...url.searchParams].map(([k, v]) => [k, Number(v)]))
      const hours = { [time]: { visibility: 8000, humidity: 90, cloud: 85, code: 3 } }
      const data = { point, timezone: 'UTC', through: today, hours, fetched: now.toISOString() }
      return route.fulfill({ body: gzipSync(JSON.stringify(data)) })
    })
    try {
      await page.goto(link + '&share=' + id)
      const card = page.locator('#sheet canvas')
      await page.waitForSelector('#shareCard')
      const before = await card.getAttribute('aria-label')
      assert.match(before, /Visibility Unavailable/)
      const originalCanvas = await card.elementHandle()
      await card.evaluate(canvas => Promise.all(canvas.getAnimations().map(a => a.finished)))
      const original = page.url()
      const capture = async stage => {
        if (output) await page.screenshot({ path: resolve(output, browser.browserType().name() + '-' + kind + '-' + stage + '.png') })
      }
      await capture('before')
      release()
      await page.waitForSelector('#sheet canvas[aria-label*="Visibility · model"]')
      assert.ok(await originalCanvas.evaluate(canvas => canvas.isConnected &&
        !canvas.getAnimations().length && getComputedStyle(canvas).opacity === '1'),
        'the update keeps the original artwork mounted without replaying the entrance')
      const after = await card.getAttribute('aria-label')
      assert.equal(after.split('Visibility · model')[0], before.split('Visibility Unavailable')[0])
      assert.ok(after.includes(kind === 'daily' ? '8 km' : '5 mi'))
      assert.equal(page.url(), original)
      assert.equal(calls, 1)
      assert.equal(await card.count(), 1)
      const received = await page.evaluate(() => window.events.filter(e => e.event === 'postcard_received'))
      assert.deepEqual(received.map(e => e.properties.share_id), [id])
      await capture('after')
      // Compare the PNG handed to the browser without opening a save dialog.
      await page.evaluate(() => {
        const create = URL.createObjectURL
        URL.createObjectURL = blob => {
          const reader = new FileReader()
          reader.onload = () => { window.savedPNG = reader.result }
          reader.readAsDataURL(blob)
          return create(blob)
        }
        HTMLAnchorElement.prototype.click = () => {}
      })
      await page.locator('#artAction').click()
      await page.waitForFunction(() => !!window.savedPNG)
      assert.ok(await card.evaluate(canvas => canvas.toDataURL() === window.savedPNG),
        'download uses the refreshed canvas')
    } finally {
      release()
      await page.close()
    }
  }
}

async function checkColdMap(browser, now, intercept, errors) {
  // Split a real starter into a fast weather response and a held map.
  // Use a fresh cache so previous Seattle visits cannot mask the delay.
  const cold = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  await cold.clock.setFixedTime(now)
  cold.on('pageerror', (error) => errors.push(error.message))
  const { view, ...starter } = JSON.parse(gunzipSync(read('dist/seasons/starter/seattle.bin')))
  view.mapped = +now
  let release
  const heldMap = new Promise((resolve) => { release = resolve })
  await cold.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/seasons/starter/seattle.bin')
      return route.fulfill({ body: gzipSync(JSON.stringify(starter)) })
    if (url.pathname === '/v1/landscape') {
      const point = { latitude: starter.latitude, longitude: starter.longitude }
      await heldMap
      return route.fulfill({ body: gzipSync(JSON.stringify({ point, view })) })
    }
    return intercept(route)
  })
  await cold.goto(site + '/?city=seattle')
  await cold.waitForSelector('#progress')
  await cold.waitForTimeout(1200)
  assert.equal(await cold.locator('#arrivalCity').innerText(), 'Seattle')
  assert.equal(await cold.locator('#story.ready').count(), 0)
  assert.ok(await cold.locator('#showArt').isDisabled())
  release()
  await cold.waitForSelector('#story.ready:not([aria-busy])')
  assert.equal(await cold.locator('#arrival').isHidden(), true)
  assert.ok(await cold.locator('#stops button').count())
  assert.ok(await cold.locator('#showArt').isEnabled())
  assert.doesNotMatch(await cold.locator('#insight').innerText(), /Drawing the landscape/)
  await cold.close()
}

async function main() {
  const output = process.argv.slice(2).find(arg => !arg.startsWith('--'))
  if (output) mkdirSync(output, { recursive: true })
  if (process.argv.includes('--demo')) return Promise.all([webkit, chromium].map(engine => run(engine, output)))
  for (const engine of [webkit, chromium]) await run(engine, output)
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
