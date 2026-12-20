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
  const location = { hostname, pathname: '/' }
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
  return { scripts, posthog: window.posthog, click }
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
  click({ phEvent: 'nav_clicked', phTarget: 'forecast', phPlacement: 'header', unrelated: 'ignored' })
  assert.equal(posthog.length, 1)
  const [method, event, props, options] = posthog[0]
  assert.equal(method, 'capture')
  assert.equal(event, 'nav_clicked')
  assert.deepEqual({ ...props }, { source_path: '/', target: 'forecast', placement: 'header' })
  assert.equal(options.send_instantly, true)
})
