import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const loader = readFileSync(new URL('./tools/analytics.js', import.meta.url), 'utf8')
const dataset = {
  phKey: 'test-project',
  phHost: 'https://api-v2.eeshans.com',
  phUiHost: 'https://us.posthog.com',
  phAllowedHosts: 'weather.eeshans.com',
}

// Run the loader in a fake browser. No network requests or real analytics events.
function browser(hostname) {
  const location = { hostname, pathname: '/sensitive', search: '?zip=01234' }
  const window = { location }
  const scripts = []
  class Element {}
  const document = {
    currentScript: { dataset },
    createElement: () => ({}),
    getElementsByTagName: () => [{ parentNode: { insertBefore: (s) => scripts.push(s.src) } }],
    addEventListener: (name, fn) => {
      document[name] = fn
    },
  }
  runInNewContext(loader, { document, window, location, Element })
  const click = (dataset) => {
    const target = new Element()
    target.closest = () => (dataset ? { dataset } : null)
    document.click({ target })
  }
  return { scripts, posthog: window.posthog, click, capture: window.weatherCapture }
}

test('analytics stays off outside the exact production hostname', () => {
  for (const host of ['127.0.0.1', 'localhost', 'eeshans.com', 'weather.eeshans.com.example.org']) {
    const { scripts, posthog } = browser(host)
    assert.deepEqual(scripts, [])
    assert.equal(posthog, undefined)
  }
})

test('portfolio proxy loads once and queues tagged clicks with source path and placement', () => {
  const { scripts, posthog, click } = browser('weather.eeshans.com')
  assert.deepEqual(scripts, ['https://api-v2.eeshans.com/static/array.js'])
  const [key, config] = posthog._i[0]
  assert.equal(key, dataset.phKey)
  assert.equal(config.api_host, dataset.phHost)
  assert.equal(config.ui_host, dataset.phUiHost)
  assert.equal(config.capture_pageview, true)
  assert.equal(config.person_profiles, 'always')
  click(null)
  click({ phEvent: 'nav_clicked', phTarget: 'portfolio', phPlacement: 'header', unrelated: 'ignored' })
  assert.equal(posthog.length, 1)
  const [method, event, props, options] = posthog[0]
  assert.equal(method, 'capture')
  assert.equal(event, 'nav_clicked')
  assert.deepEqual({ ...props }, { source_path: '/', target: 'portfolio', placement: 'header' })
  assert.equal(options.send_instantly, true)
})

test('only recognized event and field combinations enter the SDK queue', () => {
  const { click, capture, posthog } = browser('weather.eeshans.com')
  click({ phEvent: 'nav_clicked', phPlacement: 'footer', phTarget: 'Delhi' })
  click({ phEvent: 'season_compared', phSeparation: '180_plus' })
  capture('date_examined', { input: '01234' })
  capture('experience_error', { category: 'private exception' })
  capture('other_event', {})
  capture('constructor', {})
  capture('print_viewed', { url: '?zip=01234', city: 'Delhi' })
  assert.equal(posthog.length, 1)
  assert.equal(posthog[0][1], 'print_viewed')
  assert.deepEqual({ ...posthog[0][2] }, {})
})

test('PostHog output strips automatic URLs, referrers, nested user data and unexpected events', () => {
  const { posthog } = browser('weather.eeshans.com')
  const config = posthog._i[0][1]
  for (const key of [
    'autocapture',
    'rageclick',
    'capture_pageleave',
    'capture_performance',
    'save_campaign_params',
    'save_referrer',
  ])
    assert.equal(config[key], false)
  for (const key of [
    'disable_session_recording',
    'disable_surveys',
    'disable_external_dependency_loading',
    'advanced_disable_flags',
  ])
    assert.equal(config[key], true)
  const leak = 'https://weather.eeshans.com/?zip=01234&city=Delhi#2026-01-14'
  const sample = {
    properties: {
      $current_url: leak,
      $referrer: leak,
      $session_entry_url: leak,
      $set: { name: leak },
      $set_once: { $initial_current_url: leak },
      $pathname: leak,
      $host: leak,
      $elements: [{ text: leak }],
      input: 'dial',
      secret: leak,
      token: 'project',
      distinct_id: 'anon',
      $session_id: 'opaque',
    },
    $set: { private: leak },
    $set_once: { url: leak },
    extra: leak,
  }
  for (const name of ['$pageview', 'date_examined']) {
    const result = config.before_send({ ...sample, event: name })
    assert.ok(!/01234|Delhi|2026-01-14/.test(JSON.stringify(result)))
    assert.equal(result.properties.$current_url, 'https://weather.eeshans.com/')
    assert.equal(result.properties.$host, 'weather.eeshans.com')
    assert.equal(result.properties.$geoip_disable, true)
    assert.equal(result.properties.$session_id, 'opaque')
    assert.equal(result.properties.distinct_id, 'anon')
    assert.equal(result.properties.token, 'project')
    assert.equal(result.properties.input, name === '$pageview' ? undefined : 'dial')
  }
  for (const event of ['$autocapture', '$snapshot', '$exception', 'unknown', 'location_explored'])
    assert.equal(config.before_send({ ...sample, event }), null)
})

test('story and search telemetry drops locations, dates, free text and invalid categories', () => {
  const { capture, posthog } = browser('weather.eeshans.com')
  const props = {
    kind: 'ridge',
    tier: 'comparison',
    input: 'marker',
    query: '01234',
    source: 'station',
    date: '2026-01-01',
  }
  capture('story_opened', props)
  capture('story_opened', { ...props, kind: 'private' })
  capture('story_opened', { ...props, input: 'automatic' })
  capture('story_dismissed', { ...props, mode: 'held' })
  for (const name of ['search_started', 'place_resumed', 'story_transferred']) capture(name, props)
  assert.equal(posthog.length, 5)
  assert.deepEqual({ ...posthog[0][2] }, { kind: 'ridge', tier: 'comparison', input: 'marker' })
  assert.deepEqual({ ...posthog[1][2] }, { input: 'marker', mode: 'held' })
  for (const event of posthog.slice(2)) assert.deepEqual({ ...event[2] }, {})
})

test('postcard attribution accepts only scoped UUIDs and explicit card properties at both gates', () => {
  const { capture, posthog } = browser('weather.eeshans.com')
  const filter = posthog._i[0][1].before_send
  const incoming = '00112233-4455-4677-8899-aabbccddeeff'
  const outgoing = '12345678-abcd-4000-a000-112233445566'
  const expected = {
    orientation: 'portrait',
    kind: 'ridge',
    entry: 'clock',
    method: 'copy',
    share_id: outgoing,
    parent_share_id: incoming,
    relation: 'other',
  }
  const noisy = {
    ...expected,
    lat: 40,
    lon: 8,
    city: 'Delhi',
    date: '2026-01-01',
    url: '#postcard=private',
    $current_url: '?zip=01234',
    $set: { query: 'Delhi' },
  }
  capture('postcard_reshared', noisy)
  assert.deepEqual({ ...posthog[0][2] }, expected)
  const event = filter({ event: 'postcard_reshared', properties: noisy })
  assert.equal(event.properties.parent_share_id, incoming)
  assert.equal(event.properties.share_id, outgoing)
  assert.doesNotMatch(JSON.stringify(event), /Delhi|01234|private|2026-|lat"|lon"/)
  for (const bad of [
    { share_id: 'a secret' },
    { share_id: [outgoing] },
    { share_id: incoming },
    { parent_share_id: undefined },
    { relation: 'postcode' },
    { entry: 'link' },
    { method: 'messenger' },
    { kind: 'private' },
  ]) {
    capture('postcard_reshared', { ...noisy, ...bad })
    assert.equal(filter({ event: 'postcard_reshared', properties: { ...noisy, ...bad } }), null)
  }
  assert.equal(posthog.length, 1)
  capture('postcard_received', noisy)
  assert.deepEqual({ ...posthog[1][2] }, { kind: 'ridge', orientation: 'portrait', share_id: outgoing })
  capture('postcard_shared', { ...expected, share_id: undefined })
  capture('postcard_received', { ...expected, share_id: undefined })
  assert.equal(posthog.length, 2)
  capture('clock_ready', { ...noisy, history: 'full', load: 'under_1s' })
  assert.deepEqual({ ...posthog[2][2] }, { history: 'full', load: 'under_1s' })
})
