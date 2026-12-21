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
