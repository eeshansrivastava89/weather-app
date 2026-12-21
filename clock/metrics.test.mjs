import test from 'node:test'
import assert from 'node:assert/strict'
import { measurement } from './metrics.mjs'

function scenario(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let now = 0,
    showing = true
  const events = []
  const tracker = measurement(
    (event, props) => events.push({ event, ...props }),
    () => showing,
    () => now,
  )
  const key = '40.76078,-111.89105'
  const tick = (ms = 2000) => {
    now += ms
    t.mock.timers.tick(ms)
  }
  function pick(place = key, source = 'suggestion') {
    tracker.begin(source)
    tracker.rendered(place, 365, true, false)
  }
  function seek(date, place = key) {
    tracker.examine(place, date, true, 'dial')
  }
  return {
    tracker,
    events,
    pick,
    seek,
    tick,
    key,
    hide: () => {
      showing = false
    },
    count: (name) => events.filter((e) => e.event === name).length,
  }
}

test('usable, partial and final history have separate milestones, refresh never counts twice', (t) => {
  const { tracker, tick, events, key, count } = scenario(t)
  tracker.begin('initial')
  tracker.rendered(key, 1, false, true)
  assert.equal(events.length, 0)
  tick(1234)
  tracker.rendered(key, 91, false, true)
  tick(5000)
  tracker.rendered(key, 365, true, false)
  tracker.rendered(key, 365, true, false)
  assert.deepEqual(events, [
    { event: 'clock_ready', history: 'short', load: '1_3s' },
    { event: 'history_loaded', history: 'full', landscape: 'complete', load: '3_10s' },
  ])
  tracker.begin('search')
  tracker.rendered(key, 1, false, false)
  assert.equal(count('location_explored'), 0)
  assert.equal(events.at(-1).category, 'history')
  tracker.rendered(key, 92, false, false)
  assert.equal(count('location_explored'), 1)
  assert.equal(events.at(-1).history, 'comparable')
  assert.equal(events.at(-1).landscape, 'partial')
  assert.equal(count('clock_ready'), 1)
})

test('automatic places, playback, obscured views, today and quick scrubs cannot qualify', (t) => {
  const { tracker, pick, seek, tick, key, count, hide } = scenario(t)
  pick(key, 'initial')
  seek('2026-01-01')
  tick()
  pick()
  seek('2026-01-01')
  tick(1999)
  tracker.action('replay_started')
  tick(10000)
  seek('2026-02-01')
  tracker.action('methods_opened')
  tick()
  tracker.examine(key, '2026-01-01', false, 'step')
  tick()
  seek('2026-02-01')
  tracker.cancel()
  tick()
  seek('2026-03-01')
  tick(1800)
  seek('2026-04-01')
  hide()
  tick()
  assert.equal(count('date_examined'), 0)
  assert.equal(count('replay_started'), 1)
})

test('only two distinct dates 90 days apart at one chosen place qualify, including an explicit pause', (t) => {
  const { tracker, pick, seek, tick, key, count, events } = scenario(t)
  pick()
  seek('2026-01-01')
  tick()
  seek('2026-01-01')
  tick()
  seek('2026-03-31')
  tick()
  assert.equal(count('season_compared'), 0)
  pick('other', 'zip')
  seek('2026-04-01', 'other')
  tick()
  assert.equal(count('place_compared'), 1)
  assert.equal(count('season_compared'), 0)
  pick()
  tracker.examine(key, '2026-04-01', true, 'pause')
  tick(1999)
  assert.equal(count('season_compared'), 0)
  tick(1)
  assert.equal(events.at(-1).separation, '90_179')
  seek('2026-10-15')
  tick()
  pick('other', 'search')
  assert.equal(events.at(-2).transfer, 'other')
  assert.equal(count('date_examined'), 5)
  assert.equal(count('season_compared'), 1)
  assert.equal(count('place_compared'), 1)
  assert.doesNotMatch(JSON.stringify(events), /40\.76078|111\.89105|2026-/)
})

test('session change and inactivity clear comparisons without storing a location identifier', (t) => {
  const { tracker, pick, seek, tick, count, events } = scenario(t)
  pick()
  seek('2026-01-01')
  tick()
  tracker.reset()
  pick()
  seek('2026-10-01')
  tick()
  tick(1800001)
  pick()
  seek('2026-01-01')
  tick()
  assert.equal(count('season_compared'), 0)
  seek('2026-10-01')
  tick()
  assert.equal(events.at(-1).separation, '180_plus')
})

test('capture failure never prevents the host from continuing', () => {
  const tracker = measurement(
    () => {
      throw Error('client blocked')
    },
    () => true,
  )
  tracker.begin('search')
  tracker.rendered('a', 365, true, false)
  tracker.action('export_requested', { format: 'scene' })
})

test('reselecting the same point and a refresh that replaces the date do not count as comparisons', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = []
  let date = '2026-01-01'
  const tracker = measurement(
    (name) => events.push(name),
    (key, day) => key === 'point' && day === date,
  )
  for (const source of ['zip', 'search']) {
    tracker.begin(source)
    tracker.rendered('point', 365, true, false)
  }
  tracker.examine('point', date, true, 'step')
  date = '2026-02-01'
  t.mock.timers.tick(2000)
  assert.ok(!events.includes('date_examined'))
  assert.ok(!events.includes('place_compared'))
})

test('a deliberate story carries over to the next distinct usable location only once', (t) => {
  const { tracker, events, key, pick, count } = scenario(t)
  const story = { kind: 'ridge', tier: 'comparison', date: '2026-02-20', source: 'location' }
  pick(key, 'initial')
  tracker.story(key, story, 'marker')
  assert.deepEqual(events.at(-1), {
    event: 'story_opened',
    kind: 'ridge',
    tier: 'comparison',
    input: 'marker',
  })
  pick(key)
  tracker.begin('search')
  tracker.rendered('different', 1, false, true)
  assert.equal(count('story_transferred'), 0)
  tracker.rendered('different', 365, true, false)
  pick(key)
  assert.equal(count('story_transferred'), 1)
  tracker.story(key, story, 'pause')
  tracker.reset()
  pick('new')
  assert.equal(count('story_transferred'), 1)
  assert.ok(!JSON.stringify(events).includes(key))
})
