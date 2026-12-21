import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { emerge } from '../seasons/studio.mjs'
import { route, coast } from './globe.mjs'
import { landscapeMs, assemblyMs, lastPlace, remember } from './journey.mjs'

const place = (latitude, longitude) => ({ latitude, longitude })
const dot = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0)
test('shortest great-circle paths, including the date line, poles and antipodes, have stable cameras', () => {
  for (const [a, b] of [
    [place(0, 179), place(0, -179)],
    [place(90, 0), place(-90, 180)],
    [place(51, 0), place(-51, 180)],
    [place(0, 0), place(0, 0)],
    [place(-22, -43), place(19, 72)],
  ]) {
    const journey = route(a, b)
    assert.ok(journey.duration >= 1550 && journey.duration <= 2950)
    assert.ok(dot(journey.at(1), route(b, a).at(0)) > 0.999999)
    for (let i = 0; i <= 40; i++) {
      const p = journey.at(i / 40)
      const { x, y, z } = journey.camera(i / 40, 0.1)
      for (const v of [p, x, y, z]) assert.ok(Math.abs(dot(v, v) - 1) < 1e-7)
      for (const v of [dot(x, y), dot(y, z), dot(z, x)]) assert.ok(Math.abs(v) < 1e-7)
      assert.ok(dot(p, z) > 0.99)
    }
  }
  const dateline = route(place(0, 179), place(0, -179))
  assert.equal(Math.round(dateline.km), 222)
  assert.ok(dateline.at(0.5)[0] < -0.999)
})
test('land rings are complete and closed after packing', () => {
  const rings = coast(Uint8Array.from(readFileSync(new URL('./land.bin', import.meta.url))).buffer)
  assert.ok(rings.length >= 127)
  for (const ring of rings) assert.deepEqual(ring[0], ring.at(-1))
})
test('the dial finishes assembling after the landscape', () => {
  assert.equal(landscapeMs, 2600)
  assert.equal(assemblyMs, 3200)
})
test('delayed elements grow, gently overshoot and settle on the mapped point', () => {
  assert.equal(emerge(0.2, 0.3, 0.6), 0)
  assert.ok(emerge(0.72, 0.3, 0.6) > 1)
  assert.equal(emerge(1, 0.3, 0.6), 1)
})
test('only validated coordinates and a place label survive reload, never a raw ZIP', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  try {
    let saved
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: () => saved,
        setItem: (key, v) => {
          saved = v
        },
      },
    })
    assert.equal(lastPlace(), undefined)
    const point = { latitude: 0, longitude: 0, place: 'Town' }
    remember({ ...point, zip: '00000', key: 'user-input' })
    assert.deepEqual(lastPlace(), point)
    assert.ok(!saved.includes('00000') && !saved.includes('user-input'))
    remember({ ...point, latitude: 120 })
    assert.equal(lastPlace(), undefined)
    saved = 'malformed'
    assert.equal(lastPlace(), undefined)
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  }
})
