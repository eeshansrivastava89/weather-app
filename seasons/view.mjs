import { region, vectors, mappedCenter } from './geography.mjs'

// The three prints use a fixed district for composition. Weather always uses
// the selected location. Elsewhere the selected point centers the map too.
const districts = {
  seattle: [47.611, -122.346, 42, 1460],
  rio: [-22.943, -43.184, 214, 1800],
  mumbai: [18.925, 72.834, 266, 1620],
}

const midtown = ['Midtown', 40.748817, -73.985428, 8804190]
const rad = Math.PI / 180
let centers
const profiles = new Map()

// Coordinates are close enough for local tangent distances. Wrap the dateline.
function offset(place, [name, latitude, longitude, population]) {
  const north = (latitude - place.latitude) * 111.195
  const delta = ((longitude - place.longitude + 540) % 360) - 180
  const east = delta * 111.195 * Math.cos(((latitude + place.latitude) * rad) / 2)
  return {
    name,
    latitude,
    longitude,
    population,
    km: Math.hypot(north, east),
    bearing: (Math.atan2(east, north) / rad + 360) % 360,
  }
}

// Population selects a search area. Only actual mapped footprints can put
// a tower in the scene. Keep the existing Midtown reference in the NYC area.
export function candidate(place, rows) {
  const ny = offset(place, midtown)
  if (ny.km <= 35) return ny
  let best = 0,
    target,
    local = 0
  for (const row of rows) {
    if (Math.abs(row[1] - place.latitude) > 0.316) continue
    const point = offset(place, row)
    if (point.km > 35) continue
    if (point.km <= 2.6) {
      local = Math.max(local, point.population)
      continue
    }
    const score = point.population / (12 + point.km) ** 2
    if (score > best) {
      target = { ...point, alternate: row[4] }
      best = score
    }
  }
  // A neighboring city must outweigh a center already in the foreground.
  return target?.population >= 2 * local ? target : undefined
}
export function framing(place, city = 'auto', rows = []) {
  if (districts[city]) {
    const [latitude, longitude, bearing, range] = districts[city]
    return { city, point: { latitude, longitude }, bearing, range }
  }
  const target = candidate(place, rows)
  if (!target || (target.km <= 2.6 && target.name !== 'Midtown')) return { city, point: place }
  return { city, point: place, target, bearing: target.bearing, range: 1250 }
}

export async function camera(place, city, signal, assets, get = fetch) {
  if (districts[city] || Math.abs(place.latitude) > 85) return framing(place, city)
  if (!centers) {
    const response = await get(new URL('./centers.json', assets ?? import.meta.url), { signal })
    if (!response.ok) throw Error('City index unavailable')
    centers = await response.json()
  }
  const frame = framing(place, city, centers)
  const { target } = frame
  if (!target || target.km <= 2.6) return frame
  const budget = AbortSignal.any([signal, AbortSignal.timeout(8500)])
  const profile = await profileFor(target, budget, get)
  if (hasCluster(profile)) return { ...frame, profile }
  // Some large cities are geocoded well outside their commercial core. Try
  // one independent point within the same city, bounded to one extra survey.
  if (target.population >= 300000) {
    const alt = target.alternate ?? (await mappedCenter(target, budget, get))
    if (alt) {
      const row = [target.name, ...alt, target.population]
      const delta = offset(target, row).km
      const second = offset(place, row)
      if (delta > 1 && delta < 12 && second.km > 2.6 && second.km <= 35) {
        const other = await profileFor(second, budget, get)
        if (hasCluster(other)) return { ...frame, target: second, bearing: second.bearing, profile: other }
      }
    }
  }
  return { city, point: place }
}

async function profileFor(target, signal, get) {
  const key = target.latitude + ',' + target.longitude
  if (profiles.has(key)) return profiles.get(key)
  const area = region(target)
  const tiles = await vectors(area, signal, get)
  signal.throwIfAborted()
  if (tiles.some((t) => !t)) throw Error('Partial skyline')
  const profile = buildProfile(area, tiles)
  profiles.set(key, profile)
  if (profiles.size > 8) profiles.delete(profiles.keys().next().value)
  return profile
}

export function hasCluster(profile) {
  return (
    profile.length >= 6 &&
    profile.some((t) => t.height >= 75) &&
    new Set(profile.map((t) => Math.floor(t.x / 150) + ',' + Math.floor(t.y / 150))).size >= 4
  )
}

function buildProfile(area, tiles) {
  const blocks = new Map()
  tiles.forEach((pixels, tile) => {
    const side = Math.sqrt(pixels.length / 4)
    for (let i = 0; i < pixels.length; i += 4) {
      const height = pixels[i + 1] * 3
      if (pixels[i + 2] < 200 || height < 45) continue
      const x = ((tile % 2) + ((i / 4) % side) / side - area.x) * area.metres
      const y = (Math.floor(tile / 2) + Math.floor(i / 4 / side) / side - area.y) * area.metres
      if (x * x + y * y > 1400 ** 2) continue
      const key = Math.floor(x / 75) + ',' + Math.floor(y / 75)
      if (!(blocks.get(key)?.height >= height)) blocks.set(key, { x, y, height })
    }
  })
  // A single tall footprint can straddle several adjacent blocks.
  const profile = []
  for (const tower of blocks.values()) {
    if (
      tower.height >= 120 &&
      profile.some((b) => b.height === tower.height && Math.hypot(b.x - tower.x, b.y - tower.y) < 105)
    )
      continue
    profile.push(tower)
  }
  return profile
}
export function silhouette(profile, km, bearing) {
  const cos = Math.cos(rad * bearing),
    sin = Math.sin(rad * bearing)
  const scale = 1 / (1 + km / 6)
  return profile
    .map(({ x, y, height }) => ({
      x: 200 + (x * cos + y * sin) * 0.145 * scale,
      h: height * 0.285 * scale,
      w: Math.max(0.9, 7 * scale),
    }))
    .sort((a, b) => b.h - a.h)
}
