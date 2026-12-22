import test from 'node:test'
import assert from 'node:assert/strict'
import { postcardReport } from './tools/postcard-report.mjs'

function row(event, user, session, properties = {}) {
  return {
    event,
    distinct_id: user,
    properties: { $host: 'weather.eeshans.com', $session_id: session, ...properties },
  }
}

test('only independent recipients of confirmed shares count, once per session and link', () => {
  const link = { share_id: 'a' }
  const log = [
    row('clock_ready', 'a', '1'),
    row('postcard_created', 'a', '1'),
    row('postcard_shared', 'a', '1', { ...link, entry: 'clock' }),
    row('postcard_received', 'a', '2', link),
    row('postcard_received', 'b', '3', { share_id: 'never-sent' }),
    row('postcard_received', 'b', '3', link),
    row('postcard_received', 'b', '3', link),
    row('postcard_received', 'c', '4', link),
    row('postcard_received', 'd', '5', { ...link, $host: 'unrelated.test' }),
    row('postcard_to_clock', 'b', '3', link),
    row('postcard_city_explored', 'b', '6', link),
    row('postcard_created', 'b', '3', { parent_share_id: 'a' }),
    row('postcard_reshared', 'b', '3', { parent_share_id: 'a', share_id: 'missing' }),
  ]
  const r = postcardReport(log)
  assert.deepEqual(postcardReport(log.toReversed()), r)
  assert.equal(r.matchedOpens, 2)
  assert.equal(r.opensPerSharedLink, 2)
  assert.equal(r.enteredClock, 1)
  assert.equal(r.exploredAnotherCity, 0)
  assert.equal(r.recipientCreatorRate, 0.5)
  assert.equal(r.sharedNewCard, 0)
  assert.equal(r.creationRate, 1)
  assert.equal(r.shareRate, 0.5)
})

test('onward reach requires a different city and a third visitor, even with repeat opens', () => {
  const first = { share_id: 'a' }
  const next = { parent_share_id: 'a', share_id: 'b', entry: 'clock', relation: 'other' }
  const log = [
    row('postcard_shared', 'sender', '1', first),
    row('postcard_received', 'reader', '2', first),
    row('postcard_to_clock', 'reader', '2', first),
    row('postcard_city_explored', 'reader', '2', first),
    row('postcard_created', 'reader', '2', { parent_share_id: 'a' }),
    row('postcard_shared', 'reader', '2', next),
    row('postcard_reshared', 'reader', '2', next),
    row('postcard_received', 'sender', '3', { share_id: 'b' }),
  ]
  assert.equal(postcardReport(log).sharedDifferentCityCard, 1)
  assert.equal(postcardReport(log).reachedThirdVisitor, 0)
  log.push(row('postcard_received', 'third', '4', { share_id: 'b' }))
  log.push(row('postcard_received', 'third', '5', { share_id: 'b' }))
  assert.equal(postcardReport(log.toReversed()).reachedThirdVisitor, 1)
  const sameCity = log.map((e) =>
    e.properties.relation ? { ...e, properties: { ...e.properties, relation: 'same' } } : e,
  )
  assert.equal(postcardReport(sameCity).reachedThirdVisitor, 0)
  assert.equal(postcardReport(sameCity).sharedNewCard, 1)
})

test('without a denominator, rates stay unavailable and output contains no identifiers', () => {
  const r = postcardReport([row('postcard_share_requested', 'private', 'secret', { share_id: 'one-id' })])
  assert.equal(r.attempts, 1)
  assert.equal(r.explorationRate, null)
  assert.equal(r.opensPerSharedLink, null)
  assert.equal(r.shareRate, null)
  assert.equal(r.recipientCreatorRate, null)
  assert.equal(r.creationRate, null)
  assert.doesNotMatch(JSON.stringify(r), /private|secret|one-id/)
})
