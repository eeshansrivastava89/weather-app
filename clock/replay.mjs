export const hold = 7000

// Motion interpolates the angle only. Each stop is an actual day in the
// scene. Continuing never revisits an earlier stop or wraps a partial arc.
export function replay(length, markers, start) {
  const end = length - 1
  const stops = markers.filter((s) => s.index > start + 5)
  const legs = []
  let from = start
  let time = 0
  const pace = stops.length === 4 ? 20 : stops.length ? 32 - 2 * stops.length : 33
  const msPerDay = Math.min(400, Math.max(pace, 5000 / end))
  for (const stop of [...stops, null]) {
    const to = stop?.index ?? end
    const duration = Math.max(400, (to - from) * msPerDay)
    const arrival = time + duration
    const leave = arrival + (stop ? hold : 0)
    legs.push({ from, to, time, duration, arrival, leave, stop })
    from = to
    time = leave
  }
  function at(ms, reduced = false) {
    for (const leg of legs) {
      if (ms >= leg.leave) continue
      if (ms >= leg.arrival) return { position: leg.to, stop: leg.stop }
      const age = Math.max(0, ms - leg.time)
      const f = (reduced ? Math.floor(age / 550) * 550 : age) / leg.duration
      // Play and Continue start at cruising speed, then ease into the
      // first stop. Subsequent legs ease out of their story holds.
      const travel = leg === legs[0] ? f + f * f * (1 - f) : (1 - Math.cos(Math.PI * f)) / 2
      const position = leg.from + (leg.to - leg.from) * travel
      return { position: reduced ? Math.round(position) : position }
    }
    return { position: end, done: true }
  }
  return { at, duration: time, stops }
}
