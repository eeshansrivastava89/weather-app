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
export function remember({ latitude, longitude, place }) {
  try {
    localStorage.setItem(key, JSON.stringify({ latitude, longitude, place, saved: Date.now() }))
  } catch {}
}
export function lastPlace() {
  try {
    const { latitude, longitude, place, saved } = JSON.parse(localStorage.getItem(key))
    if (!Number.isFinite(saved) || saved > Date.now() || Date.now() - saved >= 7 * 86400000) {
      localStorage.removeItem(key)
      return
    }
    if (
      Number.isFinite(latitude) &&
      Math.abs(latitude) <= 90 &&
      Number.isFinite(longitude) &&
      Math.abs(longitude) <= 180 &&
      typeof place === 'string' &&
      place.length > 0 &&
      place.length <= 256
    )
      return { latitude, longitude, place }
  } catch {}
}

export const landscapeMs = 2600
export const assemblyMs = 3200
