import test from 'node:test'
import assert from 'node:assert/strict'
import { locations } from './search.mjs'
import { parseForecast } from './feed.mjs'

test('live dates use location time, reject stale results and preserve missing values', () => {
  const data = {
    timezone: 'America/Los_Angeles',
    utc_offset_seconds: -28800,
    current: { time: '2025-01-01T19:00', temperature_2m: 0 },
    daily: { time: ['2024-12-31', '2025-01-01', '2025-01-02'], temperature_2m_mean: [null, 0, 1] },
  }
  const result = parseForecast(data, 'Test', '01234', new Date('2025-01-02T03:00Z'))
  assert.equal(result.offset, -28800)
  assert.equal(result.history.length, 1)
  assert.equal(result.history[0].t, null)
  assert.equal(result.outlook.length, 2)
  assert.equal(result.outlook[0].t, 0)
  assert.throws(() => parseForecast(data, 'Test', '01234', new Date('2025-01-03T03:00Z')), /out-of-date/)
})

test('location lookup keeps leading zeros and disambiguates city names', async (t) => {
  const response = (data) => new Response(JSON.stringify(data))
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/us/02139'))
      return response({
        places: [
          { 'place name': 'Cambridge', 'state abbreviation': 'MA', latitude: '42.36', longitude: '-71.1' },
        ],
      })
    return response({
      results: [
        { name: 'Paris', country: 'France', latitude: 48.85, longitude: 2.35 },
        { name: 'Paris', country: 'United States', admin1: 'Texas', latitude: 33.66, longitude: -95.55 },
      ],
    })
  })
  assert.equal((await locations('02139'))[0].zip, '02139')
  assert.equal((await locations('Paris')).length, 2)
  assert.equal((await locations('Paris, France'))[0].latitude, 48.85)
})
