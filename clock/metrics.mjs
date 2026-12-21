// All place and date comparisons happen in memory. Only outcomes and fixed
// categories reach the capture callback. The engine has no analytics dependency.
const day = 86400000
const latency = (ms) => (ms < 1000 ? 'under_1s' : ms < 3000 ? '1_3s' : ms < 10000 ? '3_10s' : 'over_10s')

export function measurement(capture, visible, now = () => performance.now()) {
  let timer,
    ready = false,
    last = now(),
    selection,
    selected,
    compared,
    storyPlace,
    transferred = false
  const examined = new Map()

  function cancel() {
    clearTimeout(timer)
    timer = undefined
  }

  function reset() {
    cancel()
    examined.clear()
    storyPlace = compared = selected = undefined
    transferred = false
  }

  function active() {
    const t = now()
    if (t - last >= 30 * 60000) reset()
    last = t
  }

  function send(name, props = {}) {
    try {
      capture(name, props)
    } catch {
      // A blocked or failed client must never interrupt the clock.
    }
  }

  function begin(source) {
    cancel()
    active()
    selection = { source, start: now(), rendered: false, complete: false }
    selected = undefined
  }

  function rendered(key, count, mapped, pending) {
    if (!selection || selection.complete) return
    if (count < 2) {
      if (!pending) send('experience_error', { category: 'history' })
      return
    }
    const history = count === 365 ? 'full' : count >= 92 ? 'comparable' : 'short'
    const props = { history, load: latency(now() - selection.start) }
    if (!ready) {
      send('clock_ready', props)
      ready = true
    }
    if (!selection.rendered && selection.source !== 'initial') {
      selected = key
      const nextPlace = !examined.has(key)
      if (nextPlace) examined.set(key, new Set())
      send('location_explored', {
        ...props,
        input: selection.source,
        transfer: compared && compared !== key ? 'other' : 'none',
      })
      if (storyPlace && storyPlace !== key) {
        send('story_transferred')
        storyPlace = undefined
      }
      if (!transferred && examined.size > 1) {
        send('place_compared')
        transferred = true
      }
    }
    selection.rendered = true
    if (!pending) {
      selection.complete = true
      send('history_loaded', { ...props, landscape: mapped ? 'complete' : 'partial' })
    }
  }

  function examine(key, date, historical, input) {
    cancel()
    active()
    if (!historical || !visible(key, date) || key !== selected) return
    const days = examined.get(key)
    const time = Date.parse(date)
    if (!days || !Number.isFinite(time) || days.has(time)) return
    timer = setTimeout(() => {
      if (!visible(key, date) || key !== selected) return
      const distance = Math.max(0, ...Array.from(days, (t) => Math.abs(t - time) / day))
      days.add(time)
      send('date_examined', { input })
      if (!compared && distance >= 90) {
        compared = key
        send('season_compared', { separation: distance >= 180 ? '180_plus' : '90_179' })
      }
    }, 2000)
  }

  // Only direct marker activation or pausing on a story counts. The place
  // stays in this closure and is forgotten after a transfer or session reset.
  function story(key, { kind, tier }, input) {
    active()
    storyPlace = key
    send('story_opened', { kind, tier, input })
  }

  function action(name, props) {
    cancel()
    active()
    send(name, props)
  }
  return { begin, rendered, examine, cancel, action, story, reset }
}
