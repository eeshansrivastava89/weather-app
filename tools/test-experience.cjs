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
    if (process.argv.includes('--demo')) {
      deliverArchive()
      await page.addInitScript(() => {
        // No sound leaves the test. Offer a remote default first.
        window.lines = []
        const synth = {
          getVoices: () => [
            { lang: 'en-US', localService: false, default: true },
            { lang: 'en-US', localService: true },
          ],
          addEventListener() {},
          speak(line) {
            if (!line.voice?.localService) throw Error('Unexpected voice')
            window.lines.push(line.text)
            this.timer = setTimeout(() => line.onend(), 600)
          },
          cancel() { clearTimeout(this.timer) },
        }
        Object.defineProperty(window, 'speechSynthesis', { value: synth })
        Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class {
          constructor(text) { this.text = text }
        } })
      })
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.goto(site + '/')
      await page.waitForSelector('#invitation')
      await page.waitForTimeout(1900)
      await capture('splash')
      await ready()
      await capture('guide')
      for (const width of [320, 360, 390, 400, 844, 1250]) {
        await page.setViewportSize({width, height: width < 390 ? 640 : width === 844 ? 390 : 844})
        await page.waitForTimeout(210)
        await capture('guide-' + width)
        assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth &&
          document.querySelector('#showArt').getBoundingClientRect().right <= innerWidth &&
          document.querySelector('#exitGuide').getBoundingClientRect().bottom <= innerHeight), 'layout ' + width)
      }
      await page.setViewportSize({width:390,height:844})
      async function finish() {
        await page.waitForSelector('#comparison:not([hidden])')
        await page.waitForTimeout(900)
        await capture('story-' + await page.locator('#city').textContent())
        const title = await page.locator('#headline').textContent()
        const card = page.locator('#demoPrint canvas')
        await card.waitFor()
        assert.ok((await card.getAttribute('aria-label')).includes(title))
        await page.waitForTimeout(850)
        await capture('demo-card')
        await page.waitForSelector('#guide', {state:'hidden'})
        assert.equal(await page.locator('#plot').getAttribute('aria-valuenow'), '365')
        assert.equal(await page.locator('#gallery[open], #demoPrint canvas, .demo-pin').count(), 0)
        assert.equal(await page.evaluate(() => location.hash), '')
      }
      await finish()
      assert.deepEqual(await page.evaluate(() => window.lines), [])
      await page.reload()
      await ready()
      assert.ok(await page.locator('#guide').isHidden())
      await page.locator('#demo').tap()
      await ready()
      assert.equal(await page.locator('#city').textContent(), 'Seattle')
      await finish()
      const lines = await page.evaluate(() => window.lines)
      assert.equal(lines.length, 5)
      assert.match(lines[1], /Seattle.*55 degrees Fahrenheit/)
      assert.match(lines[4], /postcard from Seattle/)
      assert.equal(await page.evaluate(() => localStorage.getItem('weather.last-place')), null)
      assert.equal(await page.evaluate(() => window.events.some(e =>
        ['location_explored','story_opened','postcard_created','date_examined','replay_started'].includes(e.event))), false)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.locator('#demo').tap()
      await page.locator('#voice').tap()
      await ready()
      assert.equal(await page.locator('#voice').getAttribute('aria-pressed'), 'false')
      await page.locator('#voice').tap()
      await page.waitForSelector('.demo-pin')
      await page.keyboard.press('Escape')
      assert.ok(await page.locator('#guide').isHidden())
      await page.locator('#demo').tap()
      await page.locator('#skipIntro').tap()
      await ready()
      assert.ok(await page.locator('#guide').isHidden())
      await page.waitForTimeout(3600)
      assert.equal(await page.locator('#comparison:not([hidden]), #demoPrint canvas').count(), 0)
      assert.deepEqual(errors, [])
      assert.deepEqual(unexpected, [])
      console.log(name, 'automatic demo passed', lines)
      return
    }
    await checkColdCards(browser, now, intercept, errors)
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
    assert.equal(await page.locator('#guide').isVisible(), true)
    await page.locator('#exitGuide').tap()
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
    assert.match(await page.locator('#headline').innerText(), /^[A-Z].+ /)
    assert.match(await page.locator('#measure').innerText(), / · [+−±]\d/)
    assert.ok(
      await panel.evaluate((p) => {
        const face = p.getBoundingClientRect()
        return [...p.querySelectorAll('#headline, #measure, #evidenceType, span, b')].every((el) => {
          const box = el.getBoundingClientRect()
          return box.left >= face.left && box.right <= face.right && el.scrollWidth <= el.clientWidth + 1
        })
      }),
      'comparison fits the dial',
    )
    const pins = page.locator('#stops button')
    const currentPin = page.locator('#stops button[aria-current="true"]')
    assert.ok((await pins.count()) > 0 && (await pins.count()) <= 4)
    assert.equal(await currentPin.count(), 1)
    assert.ok((await currentPin.getAttribute('title')).startsWith(await shownDate()))
    const explanation = await panel.innerText()
    const held = await value()
    assert.ok(held > 27 && held < 365)
    assert.ok(Math.abs((await top()) - initialY) < 1, 'dial shifted during comparison')
    await capture('replay')
    await play.tap()
    await page.waitForTimeout(350)
    assert.equal(await value(), held)
    assert.equal(await panel.innerText(), explanation)
    assert.match(await page.locator('#refinement').textContent(), /1 older day/)
    assert.equal(await panel.locator('.timer').isVisible(), false)
    assert.equal(await play.innerText(), 'Continue')
    await play.tap()
    await page.waitForFunction(
      (n) => Number(document.querySelector('#plot').getAttribute('aria-valuenow')) > n,
      held,
    )
    await page.waitForFunction(() => document.querySelector('#play span').textContent === 'Play year')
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
    assert.equal(await play.innerText(), 'Continue')
    assert.ok((await currentPin.getAttribute('title')).startsWith(await shownDate()))
    const storyDay = await value()
    const visited = () =>
      page.evaluate(() =>
        window.events.filter((e) => e.event === 'story_opened').map((e) => e.properties.input),
      )
    assert.deepEqual(await visited(), ['pause', 'marker'])
    for (const action of ['close', 'marker', 'Escape']) {
      if (action !== 'close') await pins.first().tap()
      assert.equal(await panel.isVisible(), true)
      if (action === 'close') await page.locator('#dismissStory').tap()
      if (action === 'marker') await currentPin.tap()
      if (action === 'Escape') await page.keyboard.press('Escape')
      assert.equal(await panel.isVisible(), false)
      assert.equal(await value(), storyDay)
      assert.equal(await play.innerText(), 'Continue')
    }
    assert.deepEqual(await visited(), ['pause', 'marker', 'marker', 'marker'])
    assert.deepEqual(
      await page.evaluate(() =>
        window.events.filter((e) => e.event === 'story_dismissed').map((e) => e.properties.input),
      ),
      ['close', 'marker', 'escape'],
    )
    assert.equal(requests.includes('/clock/places.bin'), false)
    await page.locator('#reset').tap()
    assert.equal(await currentPin.count(), 0)
    await play.tap()
    await page.waitForTimeout(1150)
    await page.locator('#plot').press('Home')
    assert.equal(await value(), 1)
    assert.match(await page.locator('#airNote').textContent(), /Open-Meteo archive.*NASA POWER.*9%/)
    assert.equal(await play.innerText(), 'Continue')
    const chosen = await shownDate()
    await pick('Mumbai')
    await page.waitForSelector('.globe')
    await page.waitForTimeout(1100)
    await capture('flight')
    await ready()
    assert.equal(await cityName(), 'Mumbai')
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
    assert.equal(await play.innerText(), 'Continue')
    await page.reload()
    await ready()
    assert.equal(await cityName(), 'Mumbai')
    assert.ok(await page.locator('#arrival').isHidden())
    assert.equal(await play.innerText(), 'Play year')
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
    await page.waitForSelector('.globe', { state: 'detached' })
    assert.equal(await cityName(), 'Mumbai')
    assert.equal(await page.locator('#arrivalCity').textContent(), 'Seattle')
    resume()
    await ready()
    assert.equal(await cityName(), 'Seattle')
    assert.ok(await page.locator('#arrival').isHidden())
    await pick('Bellevue')
    await page.waitForSelector('.globe')
    assert.equal(await page.locator('main[inert]').count(), 1)
    await ready()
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
    assert.equal(await page.locator('#matches .section').first().textContent(), 'Explore')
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
    assert.equal(await play.innerText(), 'Play year')
    await play.tap()
    assert.equal(await page.locator('main[inert]').count(), 0)
    assert.equal(await play.innerText(), 'Pause')
    assert.equal(await value(), 1)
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
    // The dial and postcard render the same 400×166 scene at 2× resolution.
    const compareArt = async (selector, x, y) => {
      const difference = await page.evaluate(
        ({ selector, x, y }) => {
          const face = document.querySelector('#weekArt')
          const surface = document.querySelector(selector)
          const pixels = (canvas, x, y) =>
            canvas.getContext('2d').getImageData(x, y, face.width, face.height).data
          const dial = pixels(face, 0, 0),
            other = pixels(surface, x, y)
          let sum = 0,
            nonBlank = 0
          for (let i = 0; i < dial.length; i += 4) {
            if (dial[i + 3]) nonBlank++
            for (let j = 0; j < 3; j++) sum += Math.abs(dial[i + j] - other[i + j])
          }
          return nonBlank ? sum / (nonBlank * 3) : Infinity
        },
        { selector, x, y },
      )
      assert.ok(difference < 0.5, selector + ' story diverged by ' + difference)
    }
    const storyLabel = await page.locator('#sheet canvas').getAttribute('aria-label')
    for (const id of ['headline', 'measure', 'evidenceType', 'insight']) {
      const line = await page.locator('#' + id).textContent()
      assert.ok(line && storyLabel.includes(line), 'same story on postcard: ' + line)
    }
    await compareArt('#sheet canvas', 84, 1404)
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
async function checkColdCards(browser, now, intercept, errors) {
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
  for (const engine of [webkit, chromium]) await run(engine, output)
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
