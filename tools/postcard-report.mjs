// Offline only. Read one reporting window, return aggregate counts and ratios.
// Join link IDs across people, then require each follow-up in the reader's
// own session. PostHog delivery can be batched or out of order.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function postcardReport(events) {
  const sessions = new Set(),
    creators = new Set(),
    sharers = new Set()
  const shares = new Map(),
    attempts = new Set(),
    downloads = new Set()
  const visitorsByLink = new Map()
  const readers = new Set(),
    entered = new Set(),
    explored = new Set(),
    created = new Set(),
    reshared = new Set(),
    sharedOther = new Set(),
    completed = new Set()
  const rows = []
  for (const { event, properties: p, distinct_id } of events) {
    if (p?.$host !== 'weather.eeshans.com' || !p.$session_id) continue
    const user = distinct_id || p.distinct_id
    if (!user) continue
    const session = JSON.stringify([user, p.$session_id])
    const link = p.share_id
    if (event === 'clock_ready') sessions.add(session)
    if (event === 'postcard_created') creators.add(session)
    if (event === 'postcard_download_requested') downloads.add(session)
    if (event === 'postcard_share_requested' && link) attempts.add(link)
    if (event === 'postcard_shared' && link) {
      shares.set(link, { user, session })
      if (p.entry === 'clock') sharers.add(session)
    }
    if (event?.startsWith('postcard_')) rows.push({ event, p, user, session })
  }
  for (const { event, p, user, session } of rows) {
    if (event !== 'postcard_received') continue
    const sender = shares.get(p.share_id)
    if (!sender || sender.user === user) continue
    const exposure = JSON.stringify([session, p.share_id])
    readers.add(exposure)
    if (!visitorsByLink.has(p.share_id)) visitorsByLink.set(p.share_id, new Set())
    visitorsByLink.get(p.share_id).add(user)
  }
  for (const { event, p, session } of rows) {
    const exposure = JSON.stringify([session, p.parent_share_id ?? p.share_id])
    if (!readers.has(exposure)) continue
    if (event === 'postcard_to_clock') entered.add(exposure)
    if (event === 'postcard_city_explored') explored.add(exposure)
    if (event === 'postcard_created') created.add(exposure)
    if (
      event === 'postcard_reshared' &&
      p.parent_share_id &&
      shares.get(p.share_id)?.session === session &&
      p.share_id !== p.parent_share_id
    ) {
      reshared.add(exposure)
      if (p.relation !== 'other') continue
      sharedOther.add(exposure)
      // The middle visitor cannot open their own handoff above. Also exclude
      // the original sender opening a reply when counting a third visitor.
      const original = shares.get(p.parent_share_id).user
      const onward = visitorsByLink.get(p.share_id)
      if (onward && (onward.size > 1 || !onward.has(original))) completed.add(exposure)
    }
  }
  const overlap = (a, ...sets) => [...a].filter((key) => sets.every((set) => set.has(key))).length
  const ratio = (n, d) => (d ? n / d : null)
  const newCards = overlap(entered, created)
  const otherCities = overlap(entered, explored)
  return {
    readySessions: sessions.size,
    creatorSessions: creators.size,
    downloadSessions: downloads.size,
    attempts: attempts.size,
    sharedLinks: shares.size,
    matchedOpens: readers.size,
    enteredClock: entered.size,
    exploredAnotherCity: otherCities,
    becameCreators: newCards,
    sharedNewCard: overlap(entered, created, reshared),
    sharedDifferentCityCard: overlap(entered, explored, created, sharedOther),
    reachedThirdVisitor: overlap(entered, explored, created, completed),
    creationRate: ratio(overlap(sessions, creators), sessions.size),
    shareRate: ratio(overlap(creators, sharers), creators.size),
    opensPerSharedLink: ratio(readers.size, shares.size),
    explorationRate: ratio(otherCities, readers.size),
    recipientCreatorRate: ratio(newCards, readers.size),
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const events = JSON.parse(readFileSync(process.argv[2] ?? 0, 'utf8'))
  if (!Array.isArray(events)) throw new Error('Expected an array of event rows')
  console.log(JSON.stringify(postcardReport(events), null, 2))
}
