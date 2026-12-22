import test from 'node:test'
import assert from 'node:assert/strict'
import { localVoice, narrator, spoken, storyLine, tourScript } from './narrator.mjs'
import { comparison } from '../seasons/story.mjs'

const rows = [1, 2, 3, 4].map(day => ({ date: '2026-01-0' + day, t: 1, low: -2, high: 4 }))
const base = { city: 'Seattle', current: { weather_code: 45, temperature_2m: 0 }, rows, stops: [] }

test('the demo uses the displayed day, reading and scale, and labels a stale reading', () => {
  const stops = [2, 1].map(index => ({ index, kind: 'temperature', values: [0, 1], before: 0, after: 1 }))
  const result = tourScript({ ...base, stops })
  assert.match(result.reading, /Seattle at 32°F. Fog/)
  assert.equal(result.target, stops[1])
  assert.match(result.rewind, /January 2/)
  assert.match(result.story, /32.0 to 33.8°F/)
  const old = tourScript({ ...base, stale: true, metric: true })
  assert.match(old.reading, /Last reading for Seattle at 0°C/)
})

test('a short record without a story describes a real daily range', () => {
  const script = tourScript({ ...base, current: null, metric: true })
  assert.match(script.reading, /daily mean was 1°C/)
  assert.match(script.story, /-2°C to 4°C/)
  assert.match(spoken(script.story), /minus 2 degrees Celsius/)
  assert.equal(script.period, 'January 2')
  assert.equal(script.target, null)
})

test('all comparisons agree with printed values in both units and retain model scope', () => {
  for (const [kind, before, after] of [
    ['temperature', -0.215, 4.83], ['precip', 5.5, 97], ['ridge', 2, 1],
    ['snow', 0.95, 0.052], ['visibility', 3367, 5929], ['daylight', 7.5, 9],
    ['green', 0.174, 0.624],
  ]) {
    for (const metric of [true, false]) {
      const event = { kind, before, after }
      const printed = comparison(event, metric)
      const line = storyLine(event, metric)
      assert.ok(line.includes(printed.before) && line.includes(printed.after), line)
      if (kind === 'snow' || kind === 'ridge') assert.match(line, /model/)
      if (kind === 'green') assert.match(line, /satellite/)
      assert.doesNotMatch(spoken(line), /°|\bmm\b|\bkm\b|\bmi\b|\d+h /)
    }
  }
})

const cloud = { default: true, lang: 'en-US', localService: false }
const local = { name: 'Local', lang: 'en-US', localService: true }
test('only explicitly local English voices qualify even with a remote default', () => {
  const voices = [cloud, { lang: 'en-GB' }, { lang: 'fr', localService: true }]
  assert.equal(localVoice(voices, 'en-US'), undefined)
  assert.equal(localVoice([...voices, local], 'en-US'), local)
  assert.equal(localVoice([local, { ...local, name: 'Enhanced' }], 'en-US').name, 'Enhanced')
})

function device() {
  const calls = []
  let list = [cloud], changed, cancelled = 0
  const host = {
    navigator: { language: 'en-US' },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text } },
    speechSynthesis: {
      speak: line => calls.push(line),
      getVoices: () => list,
      cancel: () => { cancelled++ },
      addEventListener: (_, cb) => { changed = cb },
    },
  }
  return {
    player: narrator(host, () => {}), calls,
    get cancelled() { return cancelled },
    install() { list = [cloud, local]; changed() },
  }
}

test('late arrival, explicit activation, muting, stale callbacks and audio failure', async () => {
  const d = device()
  d.player.enable(true)
  await d.player.speak('No local voice')
  d.player.enable(false)
  d.install()
  await d.player.speak('Silent visit')
  assert.equal(d.calls.length, 0)
  d.player.enable(true)
  const first = d.player.speak('Seattle')
  assert.equal(d.calls[0].voice, local)
  d.player.enable(false)
  await first
  assert.equal(d.cancelled, 1)
  d.player.enable(true)
  const second = d.player.speak('One more')
  d.calls[0].onerror()
  assert.equal(d.player.enabled, true)
  d.calls[1].onerror()
  await second
  await d.player.speak('Captions continue')
  assert.equal(d.calls.length, 2)
  await narrator({}, () => {}).speak('Unsupported')
})

test('a stuck device releases playback and stops audio', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const d = device()
  d.install()
  d.player.enable(true)
  const speech = d.player.speak('No callback')
  t.mock.timers.tick(10000)
  await speech
  assert.equal(d.cancelled, 1)
  assert.equal(d.player.enabled, false)
})
