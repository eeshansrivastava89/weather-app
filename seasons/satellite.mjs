import { unpack } from '../clock/shared.mjs'
import { clamp } from '../clock/math.mjs'

// GIBS EPSG:4326, north first, ten samples per degree. Fetch only the
// relevant square, including one cell of padding at the edges of each tile.
export function address({ latitude, longitude }) {
  const x = Math.floor(((longitude + 180) % 360) * 10),
    y = Math.min(1799, Math.floor((90 - latitude) * 10))
  return { tile: Math.floor(y / 300) * 12 + Math.floor(x / 300), x: x % 300, y: y % 300 }
}
export function monthly(bytes, x, y) {
  const median = (slot) => {
    const values = []
    for (let j = y; j < y + 3; j++)
      for (let i = x; i < x + 3; i++) {
        const v = bytes[(j * 302 + i) * 24 + slot]
        if (v <= 100) values.push(v)
      }
    if (values.length < 3) return null
    values.sort((a, b) => a - b)
    return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 200
  }
  const green = Array.from({ length: 12 }, (_, m) => median(2 * m))
  const snow = Array.from({ length: 12 }, (_, m) => median(2 * m + 1))
  const seen = green.filter(Number.isFinite)
  if (seen.length < 6) green.fill(null)
  return {
    green,
    snow,
    low: seen.length >= 6 ? Math.min(...seen) : null,
    high: seen.length >= 6 ? Math.max(...seen) : null,
  }
}
let last
export async function satellite(place, signal, assets, get = fetch) {
  const { tile, x, y } = address(place)
  if (last?.tile !== tile) {
    const res = await unpack(
      await get(new URL('./atlas/' + tile + '.bin', assets ?? import.meta.url), { signal }),
    )
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length !== 302 * 302 * 24) throw Error('Invalid satellite tile')
    signal.throwIfAborted()
    last = { tile, bytes }
  }
  return monthly(last.bytes, x, y)
}

// Interpolate cyclically between mid-month samples, reducing confidence
// instead of treating masked months as bare ground or bridging a long gap.
export function interpolate(series, month) {
  const left = Math.floor(month),
    t = month - left
  const a = series[(left + 12) % 12],
    b = series[(left + 13) % 12]
  const weight = (a == null ? 0 : 1 - t) + (b == null ? 0 : t)
  return { weight, value: weight ? ((a ?? 0) * (1 - t) + (b ?? 0) * t) / weight : 0 }
}
export function seasonalSignal(profile, date) {
  if (!profile) return null
  const m = Number(date.slice(5, 7)) - 1
  const length = new Date(Date.UTC(Number(date.slice(0, 4)), m + 1, 0)).getUTCDate()
  const phase = m - 0.5 + (Number(date.slice(8)) - 0.5) / length
  const green = interpolate(profile.green, phase),
    snow = interpolate(profile.snow, phase)
  const span = profile.high - profile.low
  const cycle = clamp((green.value - profile.low) / Math.max(0.1, span))
  const before = interpolate(profile.green, phase - 1)
  const after = interpolate(profile.green, phase + 1)
  const trend = clamp(((after.value - before.value) / Math.max(span, 0.16)) * 0.5 + 0.5) - 0.5
  return {
    green: green.value,
    cycle,
    trend: trend * before.weight * after.weight,
    strength: green.weight * clamp(span / 0.2),
    weight: green.weight,
    snow: snow.value * snow.weight,
  }
}
