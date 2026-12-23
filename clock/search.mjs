import { json } from './feed.mjs'

// The picker and the geocoder share spelling and region rules. Never edit ZIPs.
export function normalize(value) {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim()
}

const countries = new Intl.DisplayNames(['en'], { type: 'region' })
const aliases = { US: ['usa', 'united states of america'], GB: ['uk', 'britain'], AE: ['uae'] }

// Postal abbreviations also apply to smaller US towns from the online feed.
// GeoNames admin1CodesASCII, available even if the large index is offline.
const states = {
  Arkansas: 'AR',
  'District of Columbia': 'DC',
  Delaware: 'DE',
  Florida: 'FL',
  Georgia: 'GA',
  Kansas: 'KS',
  Louisiana: 'LA',
  Maryland: 'MD',
  Missouri: 'MO',
  Mississippi: 'MS',
  'North Carolina': 'NC',
  Oklahoma: 'OK',
  'South Carolina': 'SC',
  Tennessee: 'TN',
  Texas: 'TX',
  'West Virginia': 'WV',
  Alabama: 'AL',
  Connecticut: 'CT',
  Iowa: 'IA',
  Illinois: 'IL',
  Indiana: 'IN',
  Maine: 'ME',
  Michigan: 'MI',
  Minnesota: 'MN',
  Nebraska: 'NE',
  'New Hampshire': 'NH',
  'New Jersey': 'NJ',
  'New York': 'NY',
  Ohio: 'OH',
  'Rhode Island': 'RI',
  Vermont: 'VT',
  Wisconsin: 'WI',
  California: 'CA',
  Colorado: 'CO',
  'New Mexico': 'NM',
  Nevada: 'NV',
  Utah: 'UT',
  Arizona: 'AZ',
  Idaho: 'ID',
  Montana: 'MT',
  'North Dakota': 'ND',
  Oregon: 'OR',
  'South Dakota': 'SD',
  Washington: 'WA',
  Wyoming: 'WY',
  Hawaii: 'HI',
  Alaska: 'AK',
  Kentucky: 'KY',
  Massachusetts: 'MA',
  Pennsylvania: 'PA',
  Virginia: 'VA',
}
const provinces = {
  Alberta: 'AB',
  'British Columbia': 'BC',
  Manitoba: 'MB',
  'New Brunswick': 'NB',
  'Northwest Territories': 'NT',
  'Nova Scotia': 'NS',
  Nunavut: 'NU',
  Ontario: 'ON',
  'Prince Edward Island': 'PE',
  Quebec: 'QC',
  Saskatchewan: 'SK',
  Yukon: 'YT',
  'Newfoundland and Labrador': 'NL',
}
function area(country, code, region, admin) {
  const tags = [country, code, region, ...(aliases[code] ?? [])]
  if (code === 'US') tags.push(admin || states[region])
  if (code === 'CA') tags.push(provinces[region])
  if (region && code !== 'US' && code !== 'CA') {
    const words = normalize(region).split(' ')
    if (words.length > 1) tags.push(words.map((word) => word[0]).join(''))
  }
  return tags.filter((tag) => typeof tag === 'string' && tag).map(normalize)
}
function qualifies(tags, parts) {
  return parts.every(
    (part) => !part || tags.some((tag) => tag === part || (part.length >= 3 && tag.startsWith(part))),
  )
}
function regionTags(row) {
  return area(row.country, row.country_code, row.admin1)
}

export function catalogue([regions, rows]) {
  const areas = new Map()
  return rows.map(([name, key, latitude, longitude, population, ...extra]) => {
    if (!areas.has(key)) {
      const [code, admin] = key.split('.')
      const country = countries.of(code)
      const region = regions[key]
      areas.set(key, {
        suffix: [...new Set([region, code === 'US' ? 'USA' : country].filter(Boolean))].join(', '),
        tags: area(country, code, region, admin),
      })
    }
    const { suffix, tags } = areas.get(key)
    return {
      place: name + ', ' + suffix,
      latitude,
      longitude,
      population,
      names: [...new Set([name, ...extra].map(normalize))],
      tags,
    }
  })
}

// Bounded edits including adjacent transpositions. Only branch at a mismatch.
function near(a, b, left, i = 0, j = 0) {
  if (Math.abs(a.length - i - b.length + j) > left) return false
  while (i < a.length && a[i] === b[j]) {
    i++
    j++
  }
  if (i === a.length || j === b.length) return true
  if (!left) return false
  return (
    (a[i] === b[j + 1] && a[i + 1] === b[j] && near(a, b, left - 1, i + 2, j + 2)) ||
    near(a, b, left - 1, i + 1, j + 1) ||
    near(a, b, left - 1, i + 1, j) ||
    near(a, b, left - 1, i, j + 1)
  )
}

function quality(name, q, tags) {
  if (name === q) return 0
  if (name.startsWith(q)) return 1
  if (q.startsWith(name + ' ') && qualifies(tags, [q.slice(name.length + 1)])) return 0
  if (q.length < 4 || name.length < 4 || Math.abs(name.length - q.length) > 2) return Infinity
  if (near(name, q, 1)) return 2
  if (name[0] !== q[0]) return Infinity
  if (q.length >= 7 && name.length >= 7 && near(name, q, 2)) return 3
  // For shorter words, two edits must move one letter, not replace two.
  if (
    q.length >= 5 &&
    q.length < 7 &&
    q.length === name.length &&
    near(name, q, 2) &&
    [...q].sort().join('') === [...name].sort().join('')
  )
    return 3
  return Infinity
}

export function samePlace(a, b) {
  return (
    (a.latitude === b.latitude && a.longitude === b.longitude) ||
    (Math.abs(a.latitude - b.latitude) < 0.02 &&
      Math.abs(a.longitude - b.longitude) < 0.02 &&
      normalize(a.place.split(',')[0]) === normalize(b.place.split(',')[0]))
  )
}

export function groups(choices, recent, current) {
  const available = (row) => !current || !samePlace(row, current)
  return {
    recent: recent.filter(available),
    explore: choices.filter((row) => available(row) && !recent.some((r) => samePlace(r, row))),
  }
}

export function rank(query, index, choices, recent, remote = []) {
  const [q, ...parts] = query.split(',').map(normalize)
  if (!q || /^\d+$/.test(q)) return []
  const hits = []
  function consider(row, preferred = false, provider = false) {
    const [name, ...regions] = row.names ? [] : row.place.split(',').map(normalize)
    const tags = row.tags ?? regions
    let score = Infinity
    for (const word of row.names ?? [name]) score = Math.min(score, quality(word, q, tags))
    // A geocoder can resolve local names beyond the bundled aliases.
    if (provider && !Number.isFinite(score)) score = 4
    if (!Number.isFinite(score) || !qualifies(tags, parts)) return
    const preset = choices.find((p) => samePlace(p, row))
    const seen = recent.findIndex((p) => samePlace(p, row))
    hits.push({
      row: preset ?? row,
      score,
      seen: seen < 0 ? Infinity : seen,
      pop: row.population ?? 0,
      preferred,
    })
  }
  for (const row of index) consider(row)
  for (const row of choices) consider(row, true)
  for (const row of recent) consider(row)
  for (const row of remote) consider(row, false, true)
  hits.sort((a, b) => a.score - b.score || a.seen - b.seen || b.pop - a.pop || b.preferred - a.preferred)
  const list = []
  for (const hit of hits) {
    if (hit.score >= 2 && hit.score < 4 && hits[0].score < 2) continue
    if (!list.some((p) => samePlace(hit.row, p))) list.push(hit.row)
    if (list.length === 8) break
  }
  return list
}

export async function locations(query, signal) {
  const text = query.trim()
  if (/^\d{5}$/.test(text)) {
    const response = await fetch('https://api.zippopotam.us/us/' + text, { signal })
    if (response.status === 404) return []
    if (!response.ok) throw Error('ZIP service unavailable.')
    const result = await response.json()
    const matches = (result.places ?? []).map((p) => ({
      place: p['place name'] + ', ' + p['state abbreviation'] + ', USA',
      zip: text,
      latitude: Number(p.latitude),
      longitude: Number(p.longitude),
    }))
    return matches.filter(validPoint)
  }
  if (/^\d+$/.test(text)) return []
  const [name, ...regions] = text.split(',').map((s) => s.trim())
  if (name.length < 2) throw Error('Enter at least two letters or a five-digit US ZIP.')
  const result = await json(
    'https://geocoding-api.open-meteo.com/v1/search?' +
      new URLSearchParams({ name, count: 40, language: 'en' }),
    signal,
  )
  return (result.results ?? [])
    .filter((r) => validPoint(r) && r.name)
    .map((r) => ({
      population: r.population,
      tags: regionTags(r),
      names: [normalize(r.name)],
      place: [r.name, r.admin1, r.country].filter(Boolean).join(', '),
      latitude: r.latitude,
      longitude: r.longitude,
    }))
    .filter((r) => qualifies(r.tags, regions.filter(Boolean).map(normalize)))
}
const validPoint = (p) =>
  Number.isFinite(p.latitude) &&
  Number.isFinite(p.longitude) &&
  Math.abs(p.latitude) <= 90 &&
  Math.abs(p.longitude) <= 180

// Precomputed starter climate profiles for the Explore atlas (monthly mean °C).
export const atlasMeta = {
  seattle: { hook: 'Mild Pacific rain', group: 'Coastal & Islands', months: [4, 5, 6, 8, 12, 15, 17, 17, 12, 11, 6, 3] },
  rio: { hook: 'Southern summer coast', group: 'Coastal & Islands', months: [26, 26, 25, 24, 23, 21, 21, 22, 22, 23, 25, 27] },
  honolulu: { hook: 'Steady island warmth', group: 'Coastal & Islands', months: [24, 23, 23, 24, 25, 26, 26, 27, 27, 26, 25, 24] },
  mumbai: { hook: 'Monsoon deluge', group: 'Monsoons & Deserts', months: [23, 26, 30, 31, 32, 31, 27, 27, 27, 28, 26, 22] },
  kochi: { hook: 'Tropical monsoon coast', group: 'Monsoons & Deserts', months: [27, 29, 29, 30, 29, 28, 27, 26, 27, 28, 27, 26] },
  cairo: { hook: 'Saharan dry heat', group: 'Monsoons & Deserts', months: [14, 16, 16, 21, 25, 29, 30, 31, 28, 24, 19, 14] },
  albuquerque: { hook: 'High-desert swings', group: 'Monsoons & Deserts', months: [3, 8, 14, 15, 20, 27, 29, 28, 23, 16, 10, 8] },
  interlaken: { hook: 'Alpine snow retreat', group: 'Mountains & Four Seasons', months: [-8, -4, -3, 5, 7, 13, 15, 15, 11, 7, 1, -5] },
  nyc: { hook: 'Four sharp seasons', group: 'Mountains & Four Seasons', months: [0, -1, 5, 10, 15, 21, 24, 24, 21, 16, 9, 2] },
  bellevue: { hook: 'Lake & mountain edge', group: 'Mountains & Four Seasons', months: [4, 5, 6, 8, 12, 15, 17, 17, 12, 11, 6, 3] },
}

export const atlasGroups = ['Coastal & Islands', 'Monsoons & Deserts', 'Mountains & Four Seasons']

export const wanderDeck = [
  { key: 'rio', place: 'Rio de Janeiro, Brazil', latitude: -22.90642, longitude: -43.18223, mean: 24 },
  { key: 'mumbai', place: 'Mumbai, Maharashtra, India', latitude: 19.07283, longitude: 72.88261, mean: 28 },
  { key: 'interlaken', place: 'Interlaken, Switzerland', latitude: 46.68387, longitude: 7.86638, mean: 5 },
  { key: 'cairo', place: 'Cairo, Egypt', latitude: 30.06263, longitude: 31.24967, mean: 22 },
  { key: 'honolulu', place: 'Honolulu, Hawaii, USA', latitude: 21.30694, longitude: -157.85833, mean: 25 },
  { key: 'albuquerque', place: 'Albuquerque, New Mexico, USA', latitude: 35.08449, longitude: -106.65114, mean: 16 },
  { key: 'nyc', place: 'New York, New York, USA', latitude: 40.71427, longitude: -74.00597, mean: 12 },
  { key: 'kochi', place: 'Kochi, Kerala, India', latitude: 9.93988, longitude: 76.26022, mean: 28 },
  { key: 'seattle', place: 'Seattle, Washington, USA', latitude: 47.60621, longitude: -122.33207, mean: 10 },
  { place: 'Reykjavik, Iceland', latitude: 64.13548, longitude: -21.89541, mean: 4 },
  { place: 'Tromsø, Troms, Norway', latitude: 69.6489, longitude: 18.95508, mean: 3 },
  { place: 'Tokyo, Japan', latitude: 35.6895, longitude: 139.69171, mean: 16 },
  { place: 'Cusco, Peru', latitude: -13.52264, longitude: -71.96734, mean: 12 },
  { place: 'Cape Town, Western Cape, South Africa', latitude: -33.92584, longitude: 18.42322, mean: 17 },
  { place: 'Singapore, Singapore', latitude: 1.28967, longitude: 103.85007, mean: 28 },
  { place: 'Sydney, New South Wales, Australia', latitude: -33.86785, longitude: 151.20732, mean: 18 },
]

const ringPalette = ['#3a627d', '#527d95', '#6297a6', '#809d91', '#ba995a', '#d58a44', '#cd612f', '#ac3921']
export function ringMarkup(months) {
  if (!Array.isArray(months) || !months.length) return ''
  const spokes = months
    .map((t, i) => {
      const a = ((i + 0.5) / months.length) * Math.PI * 2
      const col = ringPalette[Math.min(7, Math.max(0, Math.floor(t / 5) + 2))]
      const r1 = 6.2
      const r2 = 8.4 + Math.max(0, Math.min(4.6, (t + 15) / 11))
      const x1 = (14 + Math.sin(a) * r1).toFixed(1)
      const y1 = (14 - Math.cos(a) * r1).toFixed(1)
      const x2 = (14 + Math.sin(a) * r2).toFixed(1)
      const y2 = (14 - Math.cos(a) * r2).toFixed(1)
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="2" stroke-linecap="round"/>`
    })
    .join('')
  return `<svg class="climateRing" viewBox="0 0 28 28" width="28" height="28" aria-hidden="true"><circle cx="14" cy="14" r="13" fill="none" stroke="currentColor" stroke-opacity=".16"/>${spokes}</svg>`
}

function sphericalKm(a, b) {
  const rad = Math.PI / 180
  const dLat = (b.latitude - a.latitude) * rad
  const dLon = (b.longitude - a.longitude) * rad
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2
  return 12742 * Math.atan2(Math.sqrt(s), Math.sqrt(Math.max(0, 1 - s)))
}

export function contrastPlace(current, recent = [], tempC = null) {
  const candidates = wanderDeck.filter((p) => !current || !samePlace(p, current))
  if (!candidates.length) return null
  const fresh = candidates.filter((p) => !recent.some((r) => samePlace(r, p)))
  const pool = fresh.length ? fresh : candidates
  if (!current) return pool[0]
  return pool
    .map((p) => {
      const oppHemisphere = Math.sign(p.latitude) !== Math.sign(current.latitude) && Math.abs(p.latitude) > 10 ? 18 : 0
      const tempGap = Number.isFinite(tempC) ? Math.abs(p.mean - tempC) : Math.abs(p.latitude - current.latitude) * 0.4
      const dist = Math.min(14, sphericalKm(current, p) / 1000)
      return { p, score: oppHemisphere + tempGap + dist }
    })
    .sort((a, b) => b.score - a.score)[0].p
}

export function surprisePlace(current, recent = [], random = Math.random()) {
  const candidates = wanderDeck.filter((p) => !current || !samePlace(p, current))
  if (!candidates.length) return null
  const fresh = candidates.filter((p) => !recent.some((r) => samePlace(r, p)))
  const pool = fresh.length ? fresh : candidates
  return pool[Math.floor(Math.max(0, Math.min(0.999999, random)) * pool.length)]
}

export function nearestCity(latitude, longitude, index = [], choices = []) {
  const point = { latitude, longitude }
  if (!validPoint(point)) return null
  const pool = index.length ? index : choices
  let best = null,
    bestKm = Infinity
  for (const row of pool) {
    if (!validPoint(row)) continue
    const km = sphericalKm(point, row)
    if (km < bestKm) {
      bestKm = km
      best = row
    }
  }
  if (!best) return null
  return { place: best.place, latitude: best.latitude, longitude: best.longitude, key: best.key }
}
