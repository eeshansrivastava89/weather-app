import { prepareDiscovery, enrichView } from './discovery.mjs'
import { mapLifetime } from './ground.mjs'
import { focusBearing } from './sites.mjs'
import { discoverScene } from './events.mjs'
import { sceneOf, daylight } from './scene.mjs'
import { airAt, refineHistory } from './air.mjs'
import { climate as weatherFor } from '../clock/weather.mjs'
import { mean, clamp } from '../clock/math.mjs'
import { mountainSnow, visibleRise } from './snow.mjs'
import { rainIndex, currentRain } from './rain.mjs'
import { framing, camera, districtView, silhouette } from './view.mjs'
import { satellite, seasonalSignal } from './satellite.mjs'
import { readView, saveView, starter, sharedView } from './local.mjs'
import { relief, skyline, mountainScores } from './terrain.mjs'

import { urbanHeading } from './district.mjs'
import { geography, pixelReader, view as chooseView } from './geography.mjs'
import { project } from './projection.mjs'

export const places = [
  ['seattle', 'Seattle, Washington, USA', 47.60621, -122.33207],
  ['rio', 'Rio de Janeiro, Brazil', -22.90642, -43.18223],
  ['mumbai', 'Mumbai, Maharashtra, India', 19.07283, 72.88261],
  ['albuquerque', 'Albuquerque, New Mexico, USA', 35.08449, -106.65114],
].map(([key, place, latitude, longitude]) => ({ key, place, latitude, longitude }))

export const examples = [
  ['nyc', 'New York, New York, USA', 40.71427, -74.00597],
  ['honolulu', 'Honolulu, Hawaii, USA', 21.30694, -157.85833],
  ['kochi', 'Kochi, Kerala, India', 9.93988, 76.26022],
  ['interlaken', 'Interlaken, Switzerland', 46.68387, 7.86638],
  ['bellevue', 'Bellevue, Washington, USA', 47.6155, -122.2072],
  ['cairo', 'Cairo, Egypt', 30.06263, 31.24967],
].map(([key, place, latitude, longitude]) => ({ key, place, latitude, longitude }))

function smooth(x, low, high) {
  const k = clamp((x - low) / (high - low))
  return k * k * (3 - 2 * k)
}

export function cityFor(p) {
  return (
    places
      .slice(0, 3)
      .find(
        (c) =>
          Math.hypot(
            c.latitude - p.latitude,
            (c.longitude - p.longitude) * Math.cos((c.latitude * Math.PI) / 180),
          ) < 0.028,
      )?.key ?? 'auto'
  )
}

function basis(place) {
  const { latitude, longitude } = place
  const seed = Math.round((latitude + 91) * 1000) * 36001 + Math.round(100 * longitude)
  const city = cityFor(place)
  return { seed, city, frame: framing(place, city) }
}

export async function landscapeFor(
  place, signal, onMap, { decode, assets, get, prepareBuildings, layers, pixels } = {},
) {
  const { city, seed, frame: home } = basis(place)
  if (!globalThis.document && !decode && !pixels)
    return { city, seed, frame: home, map: null, terrain: null, complete: false }
  let missed = false,
    raw,
    heights,
    captured,
    profile,
    previewed = false,
    projected,
    orientation,
    ridges
  // Fixed views can draw footprints before the elevation data arrives.
  // Wait for the camera choice to avoid spinning the view under the dial.
  function partial() {
    if (
      onMap &&
      raw &&
      captured &&
      (captured.bearing != null || heights !== undefined) &&
      !previewed &&
      !signal.aborted
    ) {
      previewed = true
      onMap(compose())
    }
  }
  function surface(result) {
    raw = result
    partial()
  }
  function orient(frame) {
    if (frame.bearing != null) return frame
    return chooseView(raw?.sample, mountainScores(heights), focusBearing(frame.point), () =>
      urbanHeading(raw),
    )
  }
  function compose() {
    const { profile: towers, ...frame } = captured
    orientation ??= orient(frame)
    const { bearing, range } = orientation
    frame.bearing = bearing
    frame.range = range
    if (heights) ridges ??= skyline(heights, bearing)
    const terrain = ridges?.terrain ?? null
    const rises = ridges?.rises ?? null
    if (raw && projected?.raw !== raw) projected = { raw, map: project({ ...raw, bearing, range }, seed) }
    const map = projected?.map ?? null
    if (map && towers)
      map.distant = {
        blocks: silhouette(towers, frame.target.km, bearing, frame.target.anchor),
        km: frame.target.km,
      }
    const complete = !!(map?.count === 4 && map.cover && terrain && profile && !missed)
    return {
      city,
      seed,
      frame,
      terrain,
      rises,
      distances: ridges?.distances ?? null,
      map,
      profile,
      complete,
      mapped: Date.now(),
    }
  }
  // Both camera candidates share the same source tiles, never projected geometry.
  if (layers?.cooldowns?.size) {
    const read = get ?? fetch
    get = (url, options) => {
      if (layers.cooldowns.has(new URL(url).hostname)) throw Error('Map provider cooling down')
      return read(url, options)
    }
  }
  pixels ??= pixelReader(decode)
  layers ??= { blocks: new Map(), terrain: new Map(), tileBytes: new Map() }
  const local = geography(
    home.point,
    signal,
    onMap && home.bearing != null ? surface : null,
    pixels,
    get,
    layers,
  ).catch(() => null)
  const terrainAtHome = relief(home.point, signal, pixels, get, layers.terrain).catch(() => null)
  const viewpoint = camera(place, city, signal, assets, get).catch(() => {
    missed = true
    return { city, point: home.point }
  })
  const vegetation = satellite(place, signal, assets, get).catch(() => null)
  const { survey, ...frame } = await viewpoint
  captured = frame
  // The optional pass runs alongside the other layers. Read just one
  // district, and never decorate the partial preview in place.
  let finishBuildings
  if (!survey) {
    finishBuildings = prepareBuildings?.(captured.point, signal, get)
    partial()
    await Promise.all([
      local.then(surface),
      terrainAtHome.then((result) => {
        heights = result
        partial()
      }),
    ])
  } else {
    raw = await local
    const district = await districtView(place, raw, survey, signal, pixels, get, layers).catch(() => null)
    if (district) {
      raw = district.raw
      heights = district.heights
      captured = { city, ...district.frame }
    }
    finishBuildings = prepareBuildings?.(captured.point, signal, get)
    heights ??= await terrainAtHome
    partial()
  }
  profile = await vegetation
  const view = compose()
  if (finishBuildings && view.map) view.map = await finishBuildings(view.map, raw)
  signal.throwIfAborted()
  return view
}

export async function climate(place, signal, previous, progress, onStarter) {
  const saved = previous ?? (await readView(place))
  signal.throwIfAborted()
  // Fetch the preset's historical pack alongside the current request.
  const pack = saved ? null : starter(place, signal)
  const cached = saved?.view
  let view =
    cached?.complete && Date.now() - cached.mapped < mapLifetime(cached.map?.ground?.heightSource)
      ? cached
      : null
  const model = basis(place)
  const enrich = !view && !place.key && globalThis.document
    ? prepareDiscovery(model.frame.point, signal)
    : (v) => enrichView(v, signal)
  let weather,
    settled = false
  function preview() {
    if (!signal.aborted && weather) progress?.({ ...weather, ...(view ?? model), pending: true })
  }
  const record = weatherFor(
    place,
    signal,
    saved,
    (recent) => {
      weather = recent
      preview()
    },
    pack,
  ).then((full) => {
    weather = full
    settled = true
    if (!view?.complete) preview()
  })
  async function loadScene() {
    if (view) {
      if (globalThis.document) view = await enrich(view)
      return
    }
    const initial = await pack
    signal.throwIfAborted()
    if (initial?.view && !weather?.full) onStarter?.(initial)
    const partial = progress
      ? (map) => {
          view = map
          preview()
        }
      : null
    let layers
    view = initial?.view ?? (await sharedView(place, signal, (saved) => { layers = saved }))
    view ??= await landscapeFor(place, signal, partial, { layers })
    if (globalThis.document) view = await enrich(view)
    if (!settled) preview()
  }
  await Promise.all([record, loadScene()])
  signal.throwIfAborted()
  if (weather.full && view.complete && (saved?.loaded !== weather.loaded || view !== cached))
    void saveView({ ...weather, view })
  return { ...weather, ...view, view }
}

// Compute the entire path once so scrubbing backwards gives the same state as playback.
// Moisture is a visual index, not a physical measurement of soil water.
export function seasons(days, lat, data) {
  const year = days.map((d) => d.t)
  const annualRain = days.reduce((sum, d) => sum + d.rain, 0)
  const dry =
    days.length === 365 &&
    annualRain < 420 &&
    !(data.map?.trees > 0.1 || (data.map?.water > 0.16 && data.map?.trees > 0.04))
  const tropical = Math.min(...year) > 10 && mean(year) > 19
  const monthly = Array.from({ length: 12 }, (_, i) =>
    mean(days.filter((d) => Number(d.date.slice(5, 7)) === i + 1).map((d) => d.t)),
  )
  const cold = Math.min(...monthly.filter(Number.isFinite)),
    hot = Math.max(...monthly.filter(Number.isFinite))
  const accumulate = mountainSnow(data.rises)
  const relief = visibleRise(data.terrain, data.rises)
  let water = 0,
    wet = 0,
    snow = 0
  return data.samples
    .map((d, i, rows) => {
      const length = daylight(lat, d.date)
      const growing =
        daylight(lat, new Date(Date.parse(d.date) + 604800000).toISOString().slice(0, 10)) > length
      const recent = mean(rows.slice(Math.max(0, i - 20), i + 1).map((v) => v.t))
      const heat = clamp((recent - cold) / Math.max(6, hot - cold))
      const warmth = smooth(recent, 4, 15)
      const light = clamp((length - 12) / 8 + 0.5)
      const current = i === rows.length - 1 ? data.weather?.current : null
      if (!current) {
        water = clamp(water * (0.973 - 0.03 * warmth) - 0.004 * warmth + Math.min(d.rain, 22) / 74)
        snow = clamp(snow * 0.983 + (d.t < 1 ? d.rain / 15 : 0) - Math.max(0, d.high - 1) * 0.022)
        wet = wet * 0.84 + 0.16 * clamp(d.rain / 12)
      }
      const monsoon = smooth(wet, 0.09, 0.59)
      const sunlight = tropical ? heat : smooth(heat * 0.6 + light * 0.4, 0.12, 0.82)
      let autumn =
        tropical || growing
          ? 0
          : smooth(length, 13.6, 10.7) * smooth(length, 8.7, 10.6) * smooth(recent, 1, 7)
      let bud = tropical ? 1 : clamp(smooth(recent, 3, 10) * 0.65 + smooth(length, 10, 14) * 0.35)
      let bloom =
        growing && !tropical
          ? smooth(length, 11, 12.7) * smooth(length, 14.9, 13.1) * smooth(recent, 1, 6)
          : 0

      const local = seasonalSignal(data.profile, d.date)
      if (local) {
        const weight = local.strength
        // NDVI sets the shape of the local growing cycle. Temperature
        // gates spring growth and prevents vigorous leaves in a freeze.
        const canopy = (0.25 + 0.75 * local.cycle) * (tropical ? 1 : warmth)
        bud = bud * (1 - 0.68 * weight) + canopy * 0.68 * weight
        bloom *= 1 + weight * (local.trend * 1.6 - 0.45)
        autumn *= 1 + weight * (-local.trend * 1.5 - 0.35)
        bloom = clamp(bloom)
        autumn = clamp(autumn)
      }
      // A wet day can still have a clear noon. Use an hourly amount and
      // code together when available, leaving the daily total on the dial.
      const noon = d.noonPrecip
      const dayRain = current
        ? currentRain(current)
        : noon
          ? currentRain({ precipitation: noon.mm, interval: 3600, weather_code: noon.code })
          : rainIndex(d.rain, rows, i)
      const clouds = rows
        .slice(Math.max(0, i - 4), i + 1)
        .map((v) => v.cloud)
        .filter(Number.isFinite)
      const cloud = clouds.length ? mean(clouds) : 0
      const code = current ? current.weather_code : (noon?.code ?? d.code)
      const flurries = Number.isFinite(code) ? [71, 73, 75, 77, 85, 86].includes(code) : d.t < 1

      return {
        night: current?.is_day === 0,
        air: airAt(data.air, d.date, current, data.weather?.timezone, data.loaded, relief),
        mountainSnow: accumulate(current ? null : d),
        tropical,
        dry,
        water,
        wet,
        monsoon,
        heat,
        light,
        sunlight,
        length,
        // Seasonal snow can reinforce recent accumulation but never create it.
        snow: clamp(snow * (1 + (local?.snow ?? 0) * 0.38)),
        green: local?.weight ? local.green : null,
        greenWeight: local?.weight ?? 0,
        autumn,
        bloom,
        bud,
        cloud: Number.isFinite(current?.cloud_cover)
          ? current.cloud_cover / 100
          : (d.noonCloud ?? 0.76 * cloud + 0.24 * (d.cloud ?? cloud)),
        dayRain,
        wind: clamp(
          Number.isFinite(current?.wind_speed_10m) ? current.wind_speed_10m / 32.4 : (d.wind ?? 0) / 9,
        ),
        flurries,
        rain30: rows.slice(Math.max(0, i - 29), i + 1).reduce((sum, v) => sum + v.rain, 0),
      }
    })
    .slice(-days.length)
}

export function composeYear(record) {
  const data = refineHistory(record)
  const scene = sceneOf(data, seasons(data.days, data.place.latitude, data))
  // Only the base map and daily record gate selection. Each detector
  // checks its own sources, including snow inherited from unrefined days.
  if (record.pending) scene.storiesPending = true
  return selectStories(scene, record.eventSettings)
}

export function selectStories(scene, overrides) {
  const result = discoverScene(scene, overrides)
  scene.events = result.events
  scene.eventSettings = result.settings
  return scene
}
