import { clamp } from '../clock/math.mjs'

// Temperature-index illustration. The bands are metres above the weather
// location, not altitude above sea level. Each replay starts with empty bands.
const step = 100
const lapse = 6.5 / 1000
const melt = 3

export function mountainSnow(rises) {
  if (!rises) return () => null
  const top = Math.max(...rises.flat())
  if (top <= 0) return () => null
  const pack = new Float64Array(Math.ceil(top / step) + 1)
  const height = (i) => Math.min(top, i * step)

  // Interpolate where each amount of retained water first appears. Warmer
  // bands can never retain more snow than colder ones under this model.
  function line(mm) {
    const i = pack.findIndex((value) => value >= mm)
    if (i < 0) return null
    if (i === 0) return 0
    const f = (mm - pack[i - 1]) / (pack[i] - pack[i - 1])
    return height(i - 1) + f * (height(i) - height(i - 1))
  }

  return (day) => {
    // The current day's total includes future hours. Hold yesterday's cover.
    if (day && Number.isFinite(day.t) && Number.isFinite(day.rain) && day.rain >= 0) {
      for (let i = 0; i < pack.length; i++) {
        const t = ridgeTemperature(day.t, height(i))
        const snowfall = day.rain * clamp((2 - t) / 2)
        pack[i] = Math.max(0, pack[i] + snowfall - melt * Math.max(0, t))
      }
    }
    return { trace: line(2), cover: line(15) }
  }
}

// Only compare with the highest crest in front of the sky. A taller
// summit hidden behind a closer ridge must not set the readout.
export function visibleRise(terrain, rises) {
  if (!terrain || !rises) return 0
  let highest = 0
  for (let i = 0; i < terrain[0].length; i++) {
    let angle = 0
    for (let j = 0; j < terrain.length; j++) {
      if (terrain[j][i] > angle) {
        angle = terrain[j][i]
        highest = Math.max(highest, rises[j][i])
      }
    }
  }
  return highest
}

export const ridgeTemperature = (t, metres) => t - lapse * metres
