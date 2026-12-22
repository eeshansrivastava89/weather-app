import test from 'node:test'
import assert from 'node:assert/strict'
import { postcardHash, readPostcard } from './gallery.mjs'
import { places, examples } from '../seasons/year.mjs'

const choices = [...places, ...examples]
const date = '2024-02-29'

test('shared postcards keep only the selected place, day, palette, units and optional story kind', () => {
  for (const place of choices) {
    const hash = postcardHash(place, date, {
      metric: true,
      dark: true,
      story: { kind: 'ridge', values: [66] },
    })
    assert.equal(hash, '#postcard=2024-02-29&city=' + place.key + '&unit=C&night=1&story=ridge')
    assert.deepEqual(readPostcard(hash, choices), {
      place,
      date,
      wide: false,
      metric: true,
      dark: true,
      story: 'ridge',
    })
  }
})

test('links preserve searched map points and Unicode labels without a search query or ZIP', () => {
  for (const place of [
    { place: 'São Paulo, Brazil', latitude: -23.55, longitude: -46.63 },
    { place: '東京都, 日本', latitude: 35.6895, longitude: 139.69171 },
    { place: 'Snoqualmie, WA, USA', latitude: 47.52871, longitude: -121.82539 },
    { place: 'A & B, C+D', latitude: 0, longitude: 0 },
  ]) {
    const hash = postcardHash({ ...place, zip: '12345', query: 'private' }, date, {})
    assert.doesNotMatch(hash, /12345|private|query|zip/)
    assert.deepEqual(readPostcard(hash, choices), {
      place,
      date,
      wide: false,
      metric: false,
      dark: false,
      story: null,
    })
  }
})

test('bad dates, unknown presets and broken or unsafe location fragments are rejected', () => {
  const prefix = '#postcard=' + date
  for (const hash of [
    '#story',
    prefix,
    '#postcard=2026-02-29&city=rio',
    '#postcard=&city=nyc',
    prefix + '&city=unknown',
    prefix + '&place=A&lon=1',
    prefix + '&place=A&lat=NaN&lon=0',
    prefix + '&place=A&lat=-91&lon=14',
    prefix + '&place=A&lat=32&lon=181',
    prefix + '&place=%3Ctag%3E&lat=25&lon=0',
    prefix + '&place=A%0AB&lat=32&lon=0',
    prefix + '&place=' + 'a'.repeat(257) + '&lat=32&lon=0',
  ])
    assert.equal(readPostcard(hash, choices), null, hash)
})

test('a landscape test link keeps its layout across a redraw', () => {
  const hash = postcardHash(places[0], date, { wide: true })
  assert.equal(hash, '#postcard=2024-02-29&city=seattle&layout=landscape')
  assert.equal(readPostcard(hash, choices).wide, true)
})

test('a validated share ID is consumed on open, and only a new handoff can add one', () => {
  const id = '00112233-4455-4677-8899-aabbccddeeff'
  const base = postcardHash(choices[0], date, { wide: true })
  const card = readPostcard(base + '&share=' + id, choices)
  assert.equal(card.shareId, id)
  assert.equal(postcardHash(card.place, card.date, card), base)
  for (const bad of ['', '12345', 'London', id + '%0A', id + '&share=' + id, id.replace('-4677', '-3677')]) {
    assert.deepEqual(readPostcard(base + '&share=' + bad, choices), readPostcard(base, choices))
  }
})
