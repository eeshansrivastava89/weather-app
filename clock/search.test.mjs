import test from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import {
  catalogue,
  groups,
  locations,
  rank,
  contrastPlace,
  surprisePlace,
  nearestCity,
  ringMarkup,
  atlasMeta,
} from './search.mjs'
import { remember, recentPlaces, clearPlaces, lastPlace } from './journey.mjs'
import { examples, places } from '../seasons/year.mjs'

const cities = catalogue(JSON.parse(gunzipSync(readFileSync(new URL('./places.bin', import.meta.url)))))
const choices = [...places, ...examples]
const find = (query, recent = [], remote = []) => rank(query, cities, choices, recent, remote)
test('the packaged city index handles common typos, accents and aliases across scripts', () => {
  for (const [q, name] of Object.entries({
    Seatle: 'Seattle',
    Mumabi: 'Mumbai',
    Banglore: 'Bengaluru',
    'San Fransisco': 'San Francisco',
    'Sao Paulo': 'São Paulo',
    Munchen: 'Munich',
    siettle: 'Seattle',
    दिल्ली: 'Delhi',
    Dheli: 'Delhi',
    Sidney: 'Sidney',
    'Vancouver, BC': 'Vancouver',
    'Toronto, ON': 'Toronto',
    'Sydney, NSW': 'Sydney',
    'Indore, MP': 'Indore',
    'Lucknow, UP': 'Lucknow',
    NYC: 'New York',
    東京: 'Tokyo',
    Kiev: 'Kyiv',
    BomBay: 'Mumbai',
    'St. Louis': 'St. Louis',
  }))
    assert.equal(find(q)[0]?.place.split(',')[0], name, q)
  assert.equal(find('Mumabi')[0].key, 'mumbai')
  assert.equal(find('Bellevue, WA').length, 1)
  assert.deepEqual(find('02139'), [])
  assert.deepEqual(find('Qzxqzzzzzz'), [])
})
test('disambiguation keeps location identity and puts exact matches above recent prefixes', () => {
  const [fr, tx] = find('Paris')
  assert.match(fr.place, /France/)
  assert.match(tx.place, /Texas/)
  for (const q of ['Paris, TX', 'Paris TX', 'Paris, Texas, USA', 'Paris, US'])
    assert.deepEqual(find(q), [tx], q)
  assert.equal(find('Paris', [tx])[0], tx)
  assert.equal(find('Paris, France', [tx])[0], fr)
  assert.equal(find('York', [find('Yorkville')[0]])[0].place.split(',')[0], 'York')
  assert.ok(find('Springfield').length >= 3)
  assert.equal(find('London, UK').at(0).place, 'London, England, United Kingdom')
  assert.deepEqual(find('Paris, Washington'), [])
  const { recent, explore } = groups(choices, [places[0], tx, places[1]], places[0])
  assert.deepEqual(recent, [tx, places[1]])
  assert.ok(!explore.includes(places[0]) && !explore.includes(places[1]))
})
test('geocoder covers small places and abbreviated regions even without a local catalogue', async (t) => {
  const hit = {
    name: 'Tinyton',
    admin1: 'Texas',
    country: 'United States',
    country_code: 'US',
    latitude: 32,
    longitude: -95,
  }
  const urls = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url)
    if (url.endsWith('/us/00000')) return new Response(null, { status: 404 })
    return Response.json({ results: [hit, { ...hit, latitude: 99 }, { ...hit, admin1: 'Ohio' }] })
  })
  for (const n of ['01', '0213', '021390']) assert.deepEqual(await locations(n), [])
  assert.equal(urls.length, 0)
  assert.deepEqual(await locations('00000'), [])
  const rows = await locations('Tinyton, TX')
  assert.equal(rows.length, 1)
  assert.deepEqual(rank('Tinyton, TX', [], [], [], rows), rows)
})
test('only five successful choices survive, timestamps expire independently and history can be cleared', (t) => {
  const saved = new Map()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => saved.get(k),
      setItem: (k, v) => saved.set(k, v),
      removeItem: (k) => saved.delete(k),
    },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  remember(choices[0])
  assert.equal(recentPlaces().length, 0)
  for (const row of choices.slice(0, 6)) remember({ ...row, zip: '00239', query: 'Sensitive query' }, true)
  assert.equal(recentPlaces().length, 5)
  assert.equal(recentPlaces()[0].place, choices[5].place)
  assert.doesNotMatch([...saved.values()].join(''), /00239|Sensitive query|zip|query/)
  now += 1000
  remember(choices[2], true)
  assert.equal(recentPlaces().length, 5)
  now += 7 * 86400000 - 1000
  assert.deepEqual(
    recentPlaces().map((r) => r.place),
    [choices[2].place],
  )
  clearPlaces()
  assert.deepEqual(recentPlaces(), [])
  assert.equal(lastPlace(), undefined)
  assert.equal(saved.size, 0)
})

test('climate atlas, contrast hopping, surprise deck and on-device nearest city work offline', () => {
  const seattle = choices.find((p) => p.key === 'seattle')
  const opp = contrastPlace(seattle, [], 2)
  assert.ok(opp && opp.place !== seattle.place && opp.latitude < 0)
  const fresh = surprisePlace(seattle, [opp], 0.25)
  assert.ok(fresh && fresh.place !== seattle.place && fresh.place !== opp.place)
  const near = nearestCity(47.61, -122.33, cities, choices)
  assert.match(near.place, /^Seattle/)
  assert.match(ringMarkup(atlasMeta.interlaken.months), /<svg.*<line/)
})
