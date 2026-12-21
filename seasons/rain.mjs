// NOAA CPC 2025. Conditional on >= 1 mm. 5 percentile points per knot.
// Run tools/rain-reference.py to reproduce, excluding the repeated longitude.
export const wetDays = [
  1, 1.158, 1.34, 1.546, 1.781, 2.029, 2.341, 2.695, 3.088, 3.579, 4.115, 4.802, 5.583, 6.546, 7.791, 9.376,
  11.454, 14.525, 19.138, 28.59,
]
export function rank(mm) {
  if (!(mm > 1)) return 0
  const i = wetDays.findIndex((x) => x > mm)
  if (i < 0) return 0.95
  return (i - 1 + (mm - wetDays[i - 1]) / (wetDays[i] - wetDays[i - 1])) * 0.05
}
export function rainIndex(mm, rows, index) {
  if (!(mm > 1)) return 0
  const window = rows.slice(Math.max(0, index - 29), index + 1)
  const wet = window.filter((d) => d.rain >= 1).length / window.length
  const q = rank(mm) / 0.95
  // Regional persistence matters most for drizzle. Keep downpours visible anywhere.
  return q * q * (0.48 + 0.52 * Math.min(1, wet * 2)) * (1 - q) + q ** 3
}
export function currentRain({ precipitation, interval, weather_code }) {
  if (!(precipitation > 0) || !(interval > 0) || !Number.isFinite(weather_code) || weather_code < 50) return 0
  const rate = (precipitation * 3600) / interval
  return rate < 1.2 ? 0 : Math.min(1, (Math.log1p(rate / 3) / Math.log(10)) ** 1.45)
}
