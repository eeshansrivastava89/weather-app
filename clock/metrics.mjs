// All place and date comparisons happen in memory. Only outcomes and fixed
// categories reach the capture callback. The engine has no analytics dependency.
import { normalize } from './search.mjs'

const day = 86400000
const sessionLimit = 30 * 60000

// Same city center and ZIP centroids can differ. Err on the side of
// undercounting nearby namesakes. Neither coordinates nor labels leave here.
function sameCity(a, b) {
  const lat = Math.abs(a.latitude - b.latitude)
  const lon = Math.abs(a.longitude - b.longitude)
  if (lat === 0 && lon === 0) return true
  return (
    lat < 0.5 &&
    Math.min(lon, 360 - lon) < 0.5 &&
    normalize(a.name.split(',')[0]) === normalize(b.name.split(',')[0])
  )
}

// A share identifies a link, never a person. Suppress recent self-opens
// across tabs. No incoming IDs, locations or visitor IDs go into this list.
function ownShares() {
  const key = 'weather.sent-links'
  let recent = []
  return (id, add = false) => {
    const now = Date.now()
    try {
      const stored = JSON.parse(localStorage.getItem(key))
      if (Array.isArray(stored)) recent = stored
    } catch {} // Storage can be blocked.
    const valid = recent.filter(
      (row) => Number.isFinite(row?.at) && row.at <= now && now - row.at < sessionLimit,
    )
    if (add) valid.push({ id, at: now })
    if (add || valid.length !== recent.length) {
      recent = valid.slice(-32)
      try {
        if (recent.length) localStorage.setItem(key, JSON.stringify(recent))
        else localStorage.removeItem(key)
      } catch {}
    }
    return recent.some((row) => row.id === id)
  }
}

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
  const sent = ownShares()
  let incoming

  function cancel() {
    clearTimeout(timer)
    timer = undefined
  }

  function reset() {
    cancel()
    examined.clear()
    storyPlace = compared = selected = undefined
    transferred = false
    incoming = undefined
  }

  function active() {
    const t = now()
    if (t - last >= sessionLimit) reset()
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

  function rendered(key, count, mapped, pending, place) {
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
      if (incoming?.entered && !incoming.explored && place && !sameCity(incoming.place, place)) {
        incoming.explored = true
        send('postcard_city_explored', { ...incoming.props, input: selection.source })
      }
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

  function followLink() {
    incoming = undefined
  }

  function toClock() {
    active()
    if (!incoming || incoming.entered) return
    incoming.entered = true
    send('postcard_to_clock', incoming.props)
  }

  // Called once the actual artwork is visible. Keep a snapshot per card so
  // a delayed native share cannot acquire a different recipient's attribution.
  function postcard({ place, story }, { entry = 'clock', wide, shareId }) {
    action('print_viewed')
    const card = { orientation: wide ? 'landscape' : 'portrait', kind: story?.kind ?? 'none' }
    if (entry === 'link' && shareId && !sent(shareId)) {
      incoming = { place, props: { ...card, share_id: shareId } }
      send('postcard_received', incoming.props)
    }
    const parent = incoming
    function properties() {
      active()
      if (!parent || parent !== incoming) return { ...card, entry }
      return {
        ...card,
        entry,
        parent_share_id: parent.props.share_id,
        relation: sameCity(parent.place, place) ? 'same' : 'other',
      }
    }
    if (entry === 'clock') send('postcard_created', properties())
    return {
      download() {
        send('postcard_download_requested', properties())
      },
      request(id, method) {
        const attempt = { ...properties(), share_id: id, method }
        send('postcard_share_requested', attempt)
        sent(id, true)
        return (completedBy) => {
          const result = { ...properties(), share_id: id, method: completedBy }
          send('postcard_shared', result)
          if (entry === 'clock' && parent?.entered && result.parent_share_id)
            send('postcard_reshared', result)
        }
      },
    }
  }

  function action(name, props) {
    cancel()
    active()
    send(name, props)
  }
  return { begin, rendered, examine, cancel, action, story, reset, followLink, toClock, postcard }
}
