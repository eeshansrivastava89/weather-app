import { comparison } from '../seasons/story.mjs'
import { fmtDate } from './dial.mjs'
import { condition } from './feed.mjs'

// Use the same rounding as the printed comparison, even near zero.
export function storyLine(event, metric) {
  const { before, after } = comparison(event, metric)
  const verb = before === after ? 'went' : event.after > event.before ? 'climbed' : 'fell'
  const pair = (unit = '') => verb + ' from ' + before + ' to ' + after + unit + '.'
  switch (event.kind) {
    case 'temperature':
      return 'The average temperature ' + pair(metric ? '°C' : '°F')
    case 'precip':
      return 'Precipitation ' + pair(metric ? ' mm' : ' in')
    case 'daylight':
      return 'Daylight averaged ' + before + ', then ' + after + '.'
    case 'snow':
      return 'The town’s modeled snow index ' + pair()
    case 'ridge':
      return 'The model shows ridge snow on ' + before + (event.before === 1 ? ' day, then ' : ' days, then ') + after + '.'
    case 'green':
      return 'The satellite greenness index ' + pair()
    case 'visibility':
      return 'Average noon visibility ' + pair(metric ? ' km' : ' mi')
  }
}

export function tourScript({ city, rows, current, stale, stops, metric }) {
  const last = rows.length - 1
  const degrees = (c) => Math.round(metric ? c : c * 1.8 + 32) + (metric ? '°C' : '°F')
  const target = stops.reduce((best, s) => !best || s.index < best.index ? s : best, null)
  const to = target?.index ?? Math.floor(last / 2)
  const date = fmtDate(rows[to].date, { month: 'long', day: 'numeric' })
  const reading = current
    ? (stale ? 'Last reading for ' : 'Here’s ') + city + ' at ' + degrees(current.temperature_2m) +
      '. ' + condition(current.weather_code) + '.'
    : city + '. The daily mean was ' + degrees(rows[last].t) + '.'
  return {
    target, to,
    reading: 'I’m the Weather Clock. ' + reading,
    rewind: 'I tick backwards, too. Let’s visit ' + date + '.',
    story: target ? storyLine(target, metric) : 'That day ranged from ' + degrees(rows[to].low) + ' to ' + degrees(rows[to].high) + '.',
    period: target ? 'Two ' + target.values.length / 2 + '-day periods' : date,
    postcard: 'A postcard from ' + city + '. No stamp required.',
  }
}

export function spoken(text) {
  return text.replace(/-(?=\d)/g, 'minus ')
    .replaceAll('°F', ' degrees Fahrenheit').replaceAll('°C', ' degrees Celsius')
    .replace(/(\d+)h (\d+)m/g, '$1 hours and $2 minutes')
    .replace(/ mm\b/g, ' millimeters').replace(/ in\./g, ' inches.')
    .replace(/ km\b/g, ' kilometers').replace(/ mi\b/g, ' miles')
}

// Never allow the browser to choose an implicit voice. Some defaults are remote.
export function localVoice(voices, locale) {
  const english = voices.filter(v => v.localService === true && /^en(?:[-_]|$)/i.test(v.lang))
  const matched = english.filter(v => v.lang === locale)
  const choices = matched.length ? matched : english
  return choices.find(v => /premium|enhanced/i.test(v.name)) ??
    choices.find(v => v.default) ?? choices.find(v => /samantha|daniel|karen|alex/i.test(v.name)) ?? choices[0]
}

export function narrator(host, update) {
  let synth, voice, active, enabled = false, failed = false
  function refresh() {
    try {
      voice = localVoice(synth.getVoices(), host.navigator.language)
    } catch { voice = undefined }
    update(!!voice && !failed, enabled && !!voice && !failed, !!active)
  }
  try {
    if (host.SpeechSynthesisUtterance) {
      synth = host.speechSynthesis
      synth?.addEventListener('voiceschanged', refresh)
      refresh()
    }
  } catch {} // Captions work without speech APIs.

  function cancel() {
    if (!active) return
    active.finish()
    try { synth.cancel() } catch {}
  }
  function enable(value) {
    cancel()
    enabled = value
    failed = false
    refresh()
  }
  function speak(text) {
    cancel()
    refresh()
    if (!voice || !enabled || failed) return Promise.resolve()
    return new Promise(resolve => {
      let timeout
      function finish(error = false) {
        if (active?.finish !== finish) return
        clearTimeout(timeout)
        active = null
        failed = error
        refresh()
        resolve()
      }
      active = { finish }
      try {
        const line = new host.SpeechSynthesisUtterance(spoken(text))
        line.voice = voice
        line.lang = voice.lang
        line.rate = 1
        line.onend = () => finish()
        line.onerror = () => finish(true)
        // An unavailable audio route can leave a browser without an end event.
        timeout = setTimeout(() => {
          finish(true)
          try { synth.cancel() } catch {}
        }, 9000)
        refresh()
        synth.speak(line)
      } catch { finish(true) }
    })
  }
  return { speak, enable, cancel, get enabled() { return enabled && !!voice && !failed } }
}
