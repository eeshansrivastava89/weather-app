import { coast, globe, route } from './globe.mjs'

const ease = 'cubic-bezier(0.23,1,0.32,1)'
const edgeMs = 420
let map
export function prepareGlobe() {
  map ??= fetch(new URL('./land.bin', import.meta.url))
    .then((r) => {
      if (!r.ok) throw Error('Globe unavailable')
      return r.arrayBuffer()
    })
    .then(coast)
    .catch(() => null)
  return map
}

// The old view remains interactive beneath the canvas. The caller waits
// only until final approach and never waits for a missing globe asset.
export function travel(plate, from, to, dark) {
  const trip = route(from, to)
  if (trip.km < 0.1) return
  const layer = document.createElement('canvas')
  layer.className = 'globe'
  layer.setAttribute('aria-hidden', 'true')
  const start = performance.now()
  let frame,
    finish,
    resolveDone,
    closed = false
  const done = new Promise((resolve) => {
    resolveDone = resolve
  })
  const approach = new Promise((resolve) => {
    finish = resolve
  })
  const timeout = setTimeout(stop, edgeMs)
  function stop() {
    clearTimeout(timeout)
    if (closed) return
    closed = true
    resolveDone()
    cancelAnimationFrame(frame)
    layer.remove()
    plate.classList.remove('travelling')
    finish()
  }
  prepareGlobe()
    .then((earth) => {
      if (!earth || closed || performance.now() - start > edgeMs) return stop()
      clearTimeout(timeout)
      plate.append(layer)
      plate.classList.add('travelling')
      const paint = globe(layer, earth, trip, dark)
      function step(time) {
        if (closed) return
        const progress = Math.max(0, (time - start) / trip.duration)
        if (progress >= 1) return stop()
        const remaining = trip.duration - (time - start)
        if (remaining <= edgeMs) {
          finish()
          plate.classList.remove('travelling')
          layer.style.opacity = remaining / edgeMs
          layer.style.transform = 'scale(' + (1 + 0.12 * (1 - remaining / edgeMs)) + ')'
        }
        try {
          paint(progress)
        } catch {
          return stop()
        }
        frame = requestAnimationFrame(step)
      }
      layer.animate(
        [
          { opacity: 0, transform: 'scale(.92)' },
          { opacity: 1, transform: 'scale(1)' },
        ],
        { duration: edgeMs, easing: ease },
      )
      step(performance.now())
    })
    .catch(stop)
  return { approach, done, stop, km: trip.km }
}

// Hold one composite, never a second weather engine. A dissolve keeps
// the horizon fixed across seasons and hides the canvas resize at arrival.
export function dissolve(host, ms) {
  for (const old of host.querySelectorAll('.afterimage')) old.remove()
  const copy = document.createElement('canvas')
  const first = host.firstElementChild
  copy.width = first.width
  copy.height = first.height
  const c = copy.getContext('2d')
  for (const layer of host.querySelectorAll('canvas')) c.drawImage(layer, 0, 0)
  copy.className = 'afterimage'
  host.append(copy)
  const fade = copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-in-out' })
  fade.onfinish = () => copy.remove()
}

const key = 'weather.last-place'
const historyKey = 'weather.recent'
function valid(entry) {
  return (
    entry &&
    Number.isFinite(entry.saved) &&
    entry.saved <= Date.now() &&
    Date.now() - entry.saved < 7 * 86400000 &&
    Number.isFinite(entry.latitude) &&
    Math.abs(entry.latitude) <= 90 &&
    Number.isFinite(entry.longitude) &&
    Math.abs(entry.longitude) <= 180 &&
    typeof entry.place === 'string' &&
    entry.place.length > 0 &&
    entry.place.length <= 256
  )
}
export function recentPlaces() {
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey) || '[]')
    const rows = saved.filter(valid).slice(0, 5)
    if (saved.length !== rows.length) localStorage.setItem(historyKey, JSON.stringify(rows))
    return rows
  } catch {
    return []
  }
}
export function clearPlaces() {
  try {
    localStorage.removeItem(historyKey)
    localStorage.removeItem(key)
  } catch {}
}
export function remember({ latitude, longitude, place }, chosen = false) {
  const row = { latitude, longitude, place, saved: Date.now() }
  try {
    localStorage.setItem(key, JSON.stringify(row))
    if (chosen && valid(row)) {
      const rest = recentPlaces().filter((r) => r.latitude !== latitude || r.longitude !== longitude)
      localStorage.setItem(historyKey, JSON.stringify([row, ...rest.slice(0, 4)]))
    }
  } catch {}
}
export function lastPlace() {
  try {
    const row = JSON.parse(localStorage.getItem(key))
    if (!valid(row)) return void localStorage.removeItem(key)
    const { latitude, longitude, place } = row
    return { latitude, longitude, place }
  } catch {}
}

export const landscapeMs = 2600
export const assemblyMs = 3200
