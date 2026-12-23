import { coast, globe, route } from './globe.mjs'

const ease = 'cubic-bezier(0.23,1,0.32,1)'
export const landscapeMs = 2150
export const dialMs = 2450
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

// The flight and the weather load run concurrently. Landing stops all
// canvas work, but keeps the route mounted through the cover's exit.
export function travel(plate, from, to, dark, reduced) {
  const trip = route(from, to)
  if (trip.km < .1) return
  const layer = document.createElement('canvas')
  layer.className = 'globe'
  plate.append(layer)
  let frame, finish, paint, start
  let earth = [], closed = false, progress = reduced.matches ? 1 : 0
  const landed = new Promise(resolve => { finish = resolve })
  const observer = new ResizeObserver(resize)
  function stop() {
    closed = true
    observer.disconnect()
    cancelAnimationFrame(frame)
    layer.remove()
    delete plate.dataset.landed
    finish()
  }
  function render() {
    if (!paint) return
    try {
      const end = paint(progress)
      if (progress === 1) {
        plate.style.setProperty('--pin-x', end.x + '%')
        plate.style.setProperty('--pin-y', end.y + '%')
      }
    } catch {
      stop()
    }
  }
  function resize() {
    if (closed) return
    try {
      paint = globe(layer, earth, trip, dark)
      render()
    } catch {
      stop()
    }
  }
  function settle() {
    if (closed) return
    cancelAnimationFrame(frame)
    plate.dataset.landed = 'true'
    progress = 1
    render()
    finish()
  }
  function step(time) {
    if (closed) return
    start ??= time
    const elapsed = (time - start) / trip.duration
    if (elapsed >= 1) return settle()
    if (!reduced.matches) {
      progress = elapsed
      render()
    }
    if (!closed) frame = requestAnimationFrame(step)
  }
  observer.observe(plate)
  // The sphere and route work without a coastline. Late outlines can
  // still join a long wait without restarting the journey.
  prepareGlobe().then(rings => {
    if (!rings || closed) return
    earth = rings
    resize()
  })
  if (document.hidden) settle()
  else if (!closed) frame = requestAnimationFrame(step)
  return { landed, stop, settle, km: trip.km }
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
