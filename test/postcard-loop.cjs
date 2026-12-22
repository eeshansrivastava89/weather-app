// Each reader gets a separate cookie jar, local storage and mock SDK identity.
// Only the link passed to the browser joins the three visits.
const assert = require('node:assert/strict')
const { resolve } = require('node:path')

module.exports = async function postcardLoop(browser, now, intercept, output) {
  const engine = browser.browserType().name()
  const errors = []
  async function visit(session, url, blocked = false) {
    const page = await browser.newPage({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(12000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.clock.setFixedTime(now)
    await page.route('**/*', (route) =>
      blocked && route.request().url().startsWith('https://proxy.invalid/')
        ? route.abort()
        : intercept(route),
    )
    await page.addInitScript((session) => {
      window.testSession = session
      window.mode = 'native'
      Object.defineProperty(navigator, 'canShare', { value: () => true })
      Object.defineProperty(navigator, 'share', {
        value:
          session === 'blocked'
            ? undefined
            : async ({ url }) => {
                if (window.mode === 'cancel') throw new DOMException('Canceled', 'AbortError')
                if (window.mode !== 'native') throw Error('Native unavailable')
                window.link = url
              },
      })
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (url) => {
            if (window.mode === 'denied') throw Error('Clipboard denied')
            window.link = url
          },
        },
      })
      const click = HTMLAnchorElement.prototype.click
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) window.downloaded = this.download
        else click.call(this)
      }
    }, session)
    await page.goto(url)
    return page
  }
  const tap = (p, selector) => p.locator(selector).tap()
  const journey = []
  const collect = async (p) => journey.push(...(await p.evaluate(() => window.events)))
  const events = (p) => p.evaluate(() => window.events.filter((e) => e.event.startsWith('postcard_')))
  const names = async (p) => (await events(p)).map((e) => e.event)
  const id = (url) => new URLSearchParams(new URL(url).hash.slice(1)).get('share')
  const share = async (p, mode) => {
    await p.evaluate((mode) => {
      window.mode = mode
      window.link = null
    }, mode)
    await tap(p, '#shareCard')
    if (['denied', 'cancel'].includes(mode)) return
    await p.waitForFunction(() => !!window.link)
    const link = await p.evaluate(() => window.link)
    assert.match(id(link), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    return link
  }
  const card = (p) => p.locator('#sheet canvas').waitFor()
  const snap = async (p, label) => {
    if (output) await p.screenshot({ path: resolve(output, engine + '-loop-' + label + '.png') })
  }
  const sender = await visit('sender', 'https://weather.test/?city=interlaken')
  await tap(sender, '#stops button:first-child')
  await tap(sender, '#showArt')
  await card(sender)
  await share(sender, 'cancel')
  await share(sender, 'denied')
  await sender.locator('#cardLink').waitFor()
  const manual = await sender.locator('#cardLink').inputValue()
  assert.ok(id(manual))
  assert.deepEqual(await names(sender), [
    'postcard_created',
    'postcard_share_requested',
    'postcard_share_requested',
  ])
  const link = await share(sender, 'native')
  assert.equal(id(sender.url()), null)
  await tap(sender, '#artAction')
  await sender.waitForFunction(() => !!window.downloaded)
  const outbound = await events(sender)
  assert.equal(
    new Set(outbound.filter((e) => e.event === 'postcard_share_requested').map((e) => e.properties.share_id))
      .size,
    3,
  )
  assert.equal(outbound.at(-1).event, 'postcard_download_requested')
  assert.equal(outbound.at(-2).event, 'postcard_shared')
  assert.equal(outbound.at(-2).properties.share_id, id(link))
  assert.equal(outbound.at(-2).properties.method, 'native')
  assert.notEqual(outbound[0].properties.kind, 'none')
  await snap(sender, 'created')
  // The same browser opening its own freshly shared link isn't a recipient.
  await collect(sender)
  await sender.goto('about:blank')
  await sender.goto(link)
  await sender.waitForFunction(() => !location.hash.includes('&share='))
  await card(sender)
  assert.deepEqual(await names(sender), [])
  await sender.close()

  const reader = await visit('reader', link)
  await card(reader)
  assert.equal(id(reader.url()), null)
  assert.deepEqual(await names(reader), ['postcard_received'])
  assert.equal((await events(reader))[0].properties.kind, outbound[0].properties.kind)
  await snap(reader, 'received')
  const forwarded = await share(reader, 'native')
  assert.notEqual(id(forwarded), id(link))
  assert.equal((await names(reader)).includes('postcard_reshared'), false)
  await tap(reader, '#artBack')
  await tap(reader, '#place')
  await reader.locator('#matches button').filter({ hasText: 'Mumbai' }).first().tap()
  await reader.waitForFunction(
    () =>
      document.querySelector('#city').textContent === 'Mumbai' &&
      !document.querySelector('#story').hasAttribute('aria-busy'),
  )
  await tap(reader, '#showArt')
  await card(reader)
  const next = await share(reader, 'copy')
  await snap(reader, 'new-card')
  assert.notEqual(id(next), id(link))
  assert.ok(!next.includes(id(link)))
  const received = await events(reader)
  assert.deepEqual(await names(reader), [
    'postcard_received',
    'postcard_share_requested',
    'postcard_shared',
    'postcard_to_clock',
    'postcard_city_explored',
    'postcard_created',
    'postcard_share_requested',
    'postcard_shared',
    'postcard_reshared',
  ])
  for (const e of received) assert.equal(e.properties.parent_share_id ?? e.properties.share_id, id(link))
  assert.equal(received.at(-1).properties.share_id, id(next))
  assert.equal(received.at(-1).properties.method, 'copy')
  assert.equal(received.at(-1).properties.relation, 'other')
  await tap(reader, '#artBack')
  await reader.goForward()
  await card(reader)
  assert.deepEqual(await events(reader), received)
  await collect(reader)
  await reader.close()

  const nextReader = await visit('next', next)
  await card(nextReader)
  const third = await events(nextReader)
  assert.deepEqual(await names(nextReader), ['postcard_received'])
  assert.equal(third[0].properties.share_id, id(next))
  assert.equal(await nextReader.locator('#city').textContent(), 'Mumbai')
  await collect(nextReader)
  await nextReader.reload()
  await card(nextReader)
  assert.deepEqual(await names(nextReader), [])
  await nextReader.goto(next.replace(/postcard=[0-9-]+/, 'postcard=2000-01-01'))
  await nextReader.locator('#sheet').filter({ hasText: 'unavailable' }).waitFor()
  assert.deepEqual(await names(nextReader), [])
  await nextReader.close()

  const log = [...outbound, ...received, ...third]
  assert.equal(new Set(log.map((e) => e.properties.$session_id)).size, 3)
  assert.equal(new Set(log.map((e) => e.properties.distinct_id)).size, 3)
  assert.doesNotMatch(
    JSON.stringify(log),
    /Interlaken|Mumbai|weather.test|postcard=|latitude|longitude|2026-01-/i,
  )
  const { postcardReport } = await import('../tools/postcard-report.mjs')
  const summary = postcardReport(journey)
  assert.deepEqual(summary, {
    readySessions: 3,
    creatorSessions: 2,
    downloadSessions: 1,
    attempts: 5,
    sharedLinks: 3,
    matchedOpens: 2,
    enteredClock: 1,
    exploredAnotherCity: 1,
    becameCreators: 1,
    sharedNewCard: 1,
    sharedDifferentCityCard: 1,
    reachedThirdVisitor: 1,
    creationRate: 2 / 3,
    shareRate: 1,
    opensPerSharedLink: 2 / 3,
    explorationRate: 0.5,
    recipientCreatorRate: 0.5,
  })
  if (output)
    require('node:fs').writeFileSync(
      resolve(output, engine + '-synthetic-loop.json'),
      JSON.stringify(summary, null, 2),
    )
  const blocked = await visit('blocked', link, true)
  await card(blocked)
  assert.equal(await blocked.locator('#shareCard span').innerText(), 'Copy link')
  const copied = await share(blocked, 'copy')
  assert.notEqual(id(copied), id(link))
  await tap(blocked, '#artBack')
  await blocked.locator('#gallery').waitFor({ state: 'hidden' })
  await blocked.close()
  assert.deepEqual(errors, [])
  console.log(engine, 'postcards passed: sender → reader → different city → new card → next reader')
}
