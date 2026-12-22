// Projection choices only. Never move weather, satellite or search coordinates.
import { bounds } from './buildings.mjs'
import { nearbySites } from './sites.mjs'

export const framingSettings = Object.freeze({
  minimumPopulation: 300000,
  surveyMs: 4000,
  landmarkOffset: 0.29,
  maximumHomeCover: 0.12,
  minimumDistrictCover: 0.15,
  minimumGain: 0.08,
  maximumCoverLoss: 0.03,
  strongCluster: 24,
  minimumTower: 45,
  minimumBlocks: 6,
  range: 1550,
})

const rad = Math.PI / 180

export function skylineAnchor(place) {
  return nearbySites(place)
    .filter((s) => s.distance > 2600 && s.height >= 200 && s.height / s.distance >= 0.04)
    .sort((a, b) => b.height / b.distance - a.height / a.distance)[0]
}

// An exact city match keeps nearby addresses and suburbs out of this path.
// A skyline anchor is a survey suggestion, never proof of urban density.
export function districtCandidate(place, centers) {
  const city = centers.find(([, lat, lon]) => place.latitude === lat && place.longitude === lon)
  if (!city || city[3] < framingSettings.minimumPopulation) return
  const anchor = skylineAnchor(place)
  if (anchor) {
    // Look along the approach to the city. Set the tower a little left
    // of center so the desktop dial leaves its crown in view.
    const bearing = (Math.atan2(anchor.east, anchor.north) / rad + 360) % 360
    const angle = bearing * rad
    const right = framingSettings.range * framingSettings.landmarkOffset
    const ahead = framingSettings.range * 0.24
    const latitude = anchor.latitude - (right * Math.sin(angle) + ahead * Math.cos(angle)) / 111195
    const east = right * Math.cos(angle) - ahead * Math.sin(angle)
    const longitude = ((anchor.longitude + east / (111195 * Math.cos(latitude * rad)) + 540) % 360) - 180
    if (Math.abs(latitude) < 85) return { point: { latitude, longitude }, bearing, anchor: anchor.name }
  }
  return { name: city[0], alternate: city[4] }
}

// Equal-area samples in the inscribed circle of each four-tile survey.
// Building parts overlap, so measure their union instead of counting roofs.
export function coverage(raw, radius) {
  let total = 0,
    built = 0
  for (let x = -39; x < 40; x += 2)
    for (let y = -39; y < 40; y += 2) {
      if (x * x + y * y > 1600) continue
      if (raw.sample((x * radius) / 40, (y * radius) / 40) >= 256) built++
      total++
    }
  return built / total
}

export function needsSurvey(local) {
  if (local?.count !== 4) return false
  const cfg = framingSettings
  return (
    coverage(local, Math.min(1000, local.metres * 0.48)) < cfg.maximumHomeCover ||
    towers(local.ground).length < cfg.minimumBlocks
  )
}

export function preferDistrict(local, other) {
  if (local?.count !== 4 || other?.count !== 4) return false
  const radius = Math.min(1000, 0.48 * local.metres, 0.48 * other.metres)
  const home = coverage(local, radius),
    district = coverage(other, radius)
  const cfg = framingSettings
  if (district < cfg.minimumDistrictCover) return false
  const blocks = towers(other.ground).length
  if (blocks < cfg.minimumBlocks) return false
  if (home < cfg.maximumHomeCover && district - home >= cfg.minimumGain) return true
  // An already built-up area may be entirely low-rise. Require a much
  // stronger cluster and similar footprint cover before changing it.
  return (
    blocks >= cfg.strongCluster &&
    district >= home - cfg.maximumCoverLoss &&
    towers(local.ground).length < cfg.minimumBlocks
  )
}

// Keep the highest known roof per 150 m block. Heights inferred from
// neighborhood averages must never elevate a block into the skyline.
function towers(ground) {
  const cells = new Map()
  for (const plan of ground?.buildings ?? []) {
    if (!(plan.height >= framingSettings.minimumTower)) continue
    const { east, south } = bounds(plan.rings[0])
    if (east * east + south * south > 1400 ** 2) continue
    const key = Math.floor(east / 150) + ',' + Math.floor(south / 150)
    if (!(cells.get(key)?.height >= plan.height)) cells.set(key, { east, south, height: plan.height })
  }
  return [...cells.values()]
}

// For flat, inland views, spread the actual roofs across the picture.
// Prefer open foreground and distinct high points clear of the dial.
export function urbanHeading(raw) {
  if (raw?.count !== 4) return
  const blocks = towers(raw.ground)
  if (blocks.length < framingSettings.minimumBlocks) return
  let best = -Infinity,
    bearing
  for (let angle = 0; angle < 360; angle += 15) {
    const cos = Math.cos(angle * rad),
      sin = Math.sin(angle * rad)
    const bins = new Float32Array(24)
    for (const { east, south, height } of blocks) {
      const cross = (east * cos + south * sin) / framingSettings.range
      const depth = (east * sin - south * cos) / framingSettings.range
      const i = Math.floor((1 + cross) * 12)
      const weight = 1 + 0.25 * depth + (cross > -0.7 && cross < -0.1 ? 0.4 : 0)
      bins[i] = Math.max(bins[i], Math.sqrt(height) * weight)
    }
    const score = bins.reduce((sum, n) => sum + n, 0)
    if (score > best) {
      best = score
      bearing = angle
    }
  }
  return { bearing, range: framingSettings.range }
}
