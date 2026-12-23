import { firstVisit, welcome } from './welcome.mjs'
import { picker } from './picker.mjs'
import {
  travel,
  prepareGlobe,
  dissolve,
  landscapeMs,
  dialMs,
  remember,
  lastPlace,
  recentPlaces,
  passportTrail,
} from './journey.mjs'
import { measurement } from './metrics.mjs'
import { airFor, airReading, airNote, completedAir } from './air.mjs'
import { airAt } from '../seasons/air.mjs'
import { fresh as isFresh } from './weather.mjs'
import { locations, contrastPlace, surprisePlace } from './search.mjs'
import { condition, intervalMs, intervalStart } from './feed.mjs'
import { climate, composeYear, places, examples } from '../seasons/year.mjs'
import { visibleRise, ridgeTemperature } from '../seasons/snow.mjs'
import { frameAt } from '../seasons/scene.mjs'
import { openGallery, paintCard, saveScene, postcardHash, readPostcard, thumbnail } from './gallery.mjs'
import { identity } from '../seasons/identity.mjs'
import { landscape } from '../seasons/print.mjs'
import { replay, hold } from './replay.mjs'
import { symbol, yearExtremes } from './stories.mjs'
import { storyContext, storyText } from '../seasons/story.mjs'
import { moment, paintMoment } from '../seasons/moment.mjs'
import { dial, geometry, hit, markerPosition, fmtDate } from './dial.mjs'
const airEnabled = !!document.querySelector('meta[name="air-api"]')
const choices = [...places, ...examples]
const $ = (s) => document.querySelector(s)
$('#airMethods').hidden = !airEnabled
const phone = matchMedia('(max-width:559px), (max-width:760px) and (min-height:481px)'),
  reduced = matchMedia('(prefers-reduced-motion:reduce)')
// Keep one set of controls, including its labels and playback state, on rotation.
const compactHeader = matchMedia('(max-width:760px), (max-height:480px)')
function placeControls() {
  if (compactHeader.matches) {
    $('#sources').before($('#units'), $('#theme'), $('#demo'))
    $('.prefs').before($('#transport'))
    $('.prefs').prepend($('#reset'))
  } else {
    $('figcaption').append($('#transport'))
    $('#transport').append($('#reset'))
    $('.prefs').prepend($('#demo'), $('#units'), $('#theme'))
  }
}
compactHeader.addEventListener('change', placeControls)
placeControls()

const viz = dial($('#plot')),
  scene = landscape($('#land'), $('#air'))
const yearCache = new Map()
let data,
  geo,
  year,
  task,
  metric = false,
  dark = matchMedia('(prefers-color-scheme:dark)').matches
let index,
  playing,
  highlight,
  drag,
  elapsed = 0,
  lastTime = 0,
  loading = false
const unit = () => (metric ? '°C' : '°F')
const convert = (t) => (metric ? t : t * 1.8 + 32)
const temp = (t) => Math.round(convert(t)) + '°'
const dayName = (d) => fmtDate(d, { month: 'short', day: 'numeric' })
const fullDate = (d) => fmtDate(d, { month: 'long', weekday: 'short', day: 'numeric', year: 'numeric' })
const locationKey = (loc) => [loc.latitude, loc.longitude].join(',')
const label = (el, s) => (el.textContent = s)
const escapeName = (s) => s.split(',')[0]

// No loader on local previews. Only the in-memory comparison sees the city.
let dialVisible = true
const metrics =
  window.weatherCapture &&
  measurement(
    window.weatherCapture,
    (key, date) =>
      dialVisible &&
      !document.hidden &&
      !document.querySelector('dialog[open]') &&
      key === locationKey(data.place) &&
      data.days[index]?.date === date,
  )
if (metrics) {
  let session
  window.posthog?.onSessionId?.((id) => {
    if (session && id !== session) metrics.reset()
    session = id
  })
  if (window.IntersectionObserver)
    new IntersectionObserver(
      ([entry]) => {
        dialVisible = entry.intersectionRatio >= 0.25
        if (!dialVisible) metrics.cancel()
      },
      { threshold: 0.25 },
    ).observe($('#plot'))
  addEventListener('pagehide', metrics.cancel)
}
function examine(input) {
  if (!metrics || !data) return
  metrics.examine(locationKey(data.place), data.days[index].date, index < data.days.length - 1, input)
}
let contrastTarget
$('#hopContrast').onclick = () => {
  if (!contrastTarget) return
  play(false)
  load(contrastTarget, false, 'suggestion')
}
$('#hopSurprise').onclick = () => {
  const next = surprisePlace(data?.place, recentPlaces())
  if (!next) return
  play(false)
  load(next, false, 'suggestion')
}
function updateWander(d, age) {
  const bar = $('#wander')
  const ready = data && !data.preview && data.days.length > 1
  bar.hidden = !ready
  if (!ready) return
  if (!contrastTarget || locationKey(contrastTarget) === locationKey(data.place)) {
    contrastTarget = contrastPlace(data.place, recentPlaces(), d.t)
  }
  if (!contrastTarget) {
    bar.hidden = true
    return
  }
  const name = escapeName(contrastTarget.place)
  label(
    $('#hopContrast'),
    age === 0 ? 'Opposite weather · ' + name + ' →' : 'See ' + dayName(d.date) + ' in ' + name + ' →',
  )
}
const openPicker = picker(choices, (row, source) => load(row, false, source), metrics)
$('#place').onclick = () => {
  metrics?.cancel()
  play(false)
  openPicker(data?.place, '', data?.days?.[index]?.t ?? null)
}
const welcomeView = welcome(reduced, () => openPicker(data?.place, '', data?.days?.[index]?.t ?? null))
$('#demo').onclick = () => {
  window.scrollTo({ top: 0, behavior: 'instant' })
  load(choices.find((place) => place.key === 'seattle'), false, 'demo')
}
const gallery = $('#gallery')
// The landscape comparison is link-only. The main clock stays portrait.
const args = new URLSearchParams(location.search)
let wide = args.get('postcard') === 'landscape'
let requestedCard, refreshCard
function resetCard(message = '') {
  requestedCard = null
  refreshCard = null
  $('#cardTools').hidden = true
  $('#shareCard').onclick = $('#artAction').onclick = null
  const canvas = $('#sheet canvas')
  if (canvas) canvas.width = 0
  label($('#sheet'), message)
}
function displayCard(frame, style) {
  const redraw = openGallery(gallery, frame, style, metrics, geo, () => {
    closeCard(new Event('click'))
    openPicker(data?.place)
  })
  refreshCard = null
  if (frame.air) return
  // The dial can defer rebuilding while a story is held. Fill only the
  // missing atmosphere, using the original day, comparison and map.
  const snapshot = year
  refreshCard = (series) => {
    if (!gallery.open || locationKey(frame.place) !== locationKey(data.place)) return
    const air = airAt(series, frame.date, frame.current, frame.place.timezone, data.loaded, data.rise)
    if (!air) return
    redraw(frameAt(snapshot, frame.date, { story: !!frame.story, air }))
    refreshCard = null
  }
  if (data.pendingAir) refreshCard(data.pendingAir)
}
function finishCard() {
  if (
    !requestedCard ||
    !data ||
    data.pending ||
    year.storiesPending ||
    locationKey(data.place) !== locationKey(requestedCard.place)
  )
    return
  const card = requestedCard
  const day = year.days.findIndex((d) => d.date === card.date)
  if (day < 0) {
    resetCard(
      'Weather for ' + fullDate(card.date) + ' is unavailable. Return to the clock to pick another day.',
    )
    return
  }
  const story = year.events.find((e) => e.date === card.date && e.kind === card.story)
  // A link may request a specific story that needs the temperature
  // archive. Show the dated artwork now and count the opening only once.
  if (card.story && !story && data.checkingHistory) {
    if (!$('#sheet canvas')) {
      index = day
      highlight = null
      showDay()
      $('#sheet').replaceChildren(paintCard(frameAt(year, card.date), card, geo))
    }
    return
  }
  requestedCard = null
  index = day
  highlight = story
  showDay()
  const hash = postcardHash(data.place, card.date, { ...card, story })
  history.replaceState(history.state, '', location.pathname + hash)
  displayCard(frameAt(year, card.date, { story: !!story }), card)
}
function followCard() {
  resetCard()
  if (!location.hash.startsWith('#postcard=')) {
    gallery.close()
    return
  }
  welcomeView.hide()
  welcomeView.exit()
  endOpening()
  play(false)
  stopFlight()
  if (!gallery.open) gallery.showModal()
  const entry = history.state?.fromClock ? 'history' : 'link'
  if (entry === 'link') metrics?.followLink()
  requestedCard = readPostcard(location.hash, choices)
  if (requestedCard) requestedCard.entry = entry
  if (!requestedCard)
    return resetCard('This postcard link is incomplete. Return to the clock to choose a city.')
  wide = requestedCard.wide
  const { place, date } = requestedCard
  label($('#sheet'), 'Drawing ' + escapeName(place.place) + ' · ' + fullDate(date) + '…')
  if (data && locationKey(data.place) === locationKey(place) && !loading) finishCard()
  else load(place)
}
function closeCard(event) {
  event.preventDefault()
  if (history.state?.fromClock) history.back()
  else {
    history.replaceState(null, '', location.pathname + (wide ? '?postcard=landscape' : ''))
    metrics?.toClock()
    resetCard()
    gallery.close()
    $('#showArt').focus({ preventScroll: true })
  }
}
addEventListener('popstate', followCard)
gallery.oncancel = closeCard
$('#artBack').onclick = closeCard
$('#showArt').onclick = () => {
  if (!data || data.pending || !$('#arrival').hidden) return
  play(false)
  const frame = frameAt(year, data.days[index].date, { story: !!highlight })
  const style = { dark, metric, wide }
  history.pushState(
    { fromClock: true },
    '',
    location.pathname + postcardHash(data.place, frame.date, { ...style, story: frame.story }),
  )
  displayCard(frame, style)
}
$('#clockHome').onclick = (event) => {
  event.preventDefault()
  if (data) seek(data.days.length - 1)
  window.scrollTo(0, 0)
}
$('#saveScene').onclick = () => {
  saveScene(year, data.days[index].date)
  metrics?.action('export_requested', { format: 'scene' })
}
$('#sources').onclick = () => {
  play(false)
  $('#methods').showModal()
  metrics?.action('methods_opened')
}

let nextRefresh = 0,
  refreshTimer,
  retryPlace
function scheduleRefresh(time) {
  nextRefresh = time
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(refresh, Math.max(0, Math.min(2147483647, time - Date.now())))
}
const zip = args.get('zip')
const linked = choices.find((p) => p.key === (args.get('city') ?? args.get('seasons')))
const returning = lastPlace()
const start = linked ?? returning ?? examples.find((p) => p.key === 'interlaken')
let flight
function stopFlight() {
  flight?.stop()
  flight = null
}
addEventListener('pagehide', stopFlight)
// Only the visible clock advances this animation. The loader and the film
// can be on screen for any length of time without consuming its first frame.
let opening
function beginOpening() {
  if (data.pendingAir) showDay()
  if (document.hidden || reduced.matches || gallery.open || data.days.length < 2) return
  clearTimeout(thumbnailTimer)
  thumbnail($('#thumbnail'), $('#land'), $('#air'))
  opening = { terrain: 0, dial: 0, last: -Infinity }
  $('#story').classList.add('opening')
  paintDay()
}
function endOpening() {
  if (!opening) return
  opening = null
  $('#story').classList.remove('opening', 'unfold')
  showDay()
  if (!reduced.matches && geo?.stops?.length) {
    const stops = $('#stops')
    stops.classList.remove('invite')
    void stops.offsetWidth
    stops.classList.add('invite')
  }
}
function openingFrame(t) {
  if (opening.start == null) {
    opening.start = t
    $('#story').classList.add('unfold')
  }
  const age = t - opening.start
  if (age >= dialMs) return endOpening()
  if (t - opening.last < 32) return
  opening.last = t
  opening.dial = age / dialMs
  if (opening.terrain < 1) {
    opening.terrain = Math.min(1, age / landscapeMs)
    scene.paint(opening.frame, dark, elapsed, opening.terrain)
  } else scene.atmosphere(elapsed)
  viz.draw({ geo, index, reveal: opening.dial })
}
for (const type of ['pointerdown', 'keydown', 'pagehide']) addEventListener(type, endOpening, true)

async function load(place, refresh = false, source = 'initial') {
  endOpening()
  const fromCard = !!requestedCard
  const started = performance.now()
  const demo = source === 'demo'
  stopFlight()
  if (!refresh) metrics?.begin(demo ? 'initial' : source)
  task?.abort()
  clearTimeout(refreshTimer)
  retryPlace = null
  const controller = (task = new AbortController())
  const { signal } = controller
  const intro = demo || (!data && !returning && source === 'initial' && firstVisit())
  const arrival = !fromCard && (!refresh || !data || locationKey(place) !== locationKey(data.place))
    ? welcomeView.start(escapeName(place.place ?? place.zip), intro, signal) : null
  let fallback
  loading = true
  $('#story').setAttribute('aria-busy', 'true')
  $('#retry').hidden = true
  if (!refresh || !data) play(false)
  if (!data) {
    for (const field of ['#temp', '#condition', '#insight', '#facts']) $(field).replaceChildren()
    label($('#city'), escapeName(place.place ?? place.zip))
    label($('#region'), place.place?.split(',').slice(1).join(',').trim() || 'US ZIP')
    label($('#when'), 'Loading weather…')
  }
  try {
    if (place.zip && !place.place) {
      const hits = await locations(place.zip, AbortSignal.any([signal, AbortSignal.timeout(8500)]))
      if (!hits.length) throw Error('Unknown ZIP')
      place = hits[0]
    }

    const key = locationKey(place)
    const preset = choices.find((p) => locationKey(p) === key)
    if (preset) place = { ...place, key: preset.key }
    const switching = data && locationKey(data.place) !== key
    if (switching) {
      $('#showArt').disabled = true
      highlight = null
      if (arrival && !intro) {
        const trail = passportTrail(data.place, place)
        flight = travel($('#travelFace'), data.place, place, dark, reduced, trail.legs)
        if (flight) arrival.route(escapeName(data.place.place), escapeName(place.place), flight.km, metric, trail)
      }
    }
    const journey = flight
    const cached = yearCache.get(key)
    // Reuse only completed noons while the current archive is in flight.
    let air = completedAir(cached?.air, place)
    let archivePending = true
    let presented = false
    const archive = airFor(place, signal, cached?.air).then((series) => {
      if (signal.aborted) return
      archivePending = false
      air = series
      const saved = yearCache.get(key)
      if (saved && air) saved.air = air
      if (!presented || !data || locationKey(data.place) !== key) return
      if (!air || (air.historyOnly && data.air?.historyOnly)) {
        data.checkingHistory = false
        finishCard()
        return
      }
      if (!opening && !welcomeView.active && !playing && !highlight && !drag && !gallery.open && !reduced.matches && !document.hidden)
        dissolve($('#scene'), 260)
      data.pendingAir = series
      refreshCard?.(series)
      if (!drag && !highlight && !welcomeView.active) showDay()
      finishCard()
    })
    let result = cached
    if (refresh || !isFresh(cached) || !cached.complete || !cached.full) {
      // Hold the starter for offline recovery only. Never mount a second,
      // incomplete dial while the live reading or the map is in flight.
      result = await climate(place, signal, cached, null, (pack) => { fallback = pack })
      signal.throwIfAborted()
      yearCache.set(key, { ...result, air })
      if (yearCache.size > 6) yearCache.delete(yearCache.keys().next().value)
    }
    if (arrival) {
      // A stalled optional archive must not hold the visitor for its full
      // transport timeout. The verified base year is already complete.
      let timer
      const grace = new Promise((resolve) => {
        timer = setTimeout(resolve, Math.max(0, 10000 - (performance.now() - started)))
      })
      await Promise.all([arrival.invitation, journey?.landed, Promise.race([archive, grace])])
      clearTimeout(timer)
    }
    signal.throwIfAborted()
    const selected = !demo && data && !data.preview && index !== data.days.length - 1
      ? data.days[index].date : null
    const checkingHistory = archivePending && result.days.some((d) => d.source === 'NASA POWER')
    present({ ...result, air, checkingHistory }, place, selected)
    presented = true
    if (!fromCard && !refresh && !demo && (source !== 'initial' || linked || zip))
      remember(place, source !== 'initial')
    if (!refresh && source === 'initial' && !fromCard && !zip && !linked && returning && result.days.length > 1)
      metrics?.action('place_resumed')
    metrics?.rendered(key, result.days.length, result.complete, false, year.place)
    const filmChips = ['mumbai', 'rio', 'honolulu', 'nyc', 'interlaken', 'albuquerque']
      .map((k) => choices.find((p) => p.key === k))
      .filter((p) => p && locationKey(p) !== key)
      .slice(0, 4)
    await arrival?.reveal({
      city: escapeName(place.place), geo, year, metric, dark,
      chips: filmChips,
      onPick: (row) => load(row, false, 'suggestion'),
      onSearch: (text) => openPicker(data?.place, text),
      done: () => { if (!signal.aborted) beginOpening() },
    })
    signal.throwIfAborted()
    stopFlight()
    finishCard()
  } catch (error) {
    if (signal.aborted) return
    if (requestedCard) resetCard('Could not load this postcard. Return to the clock to try again.')
    controller.abort()
    welcomeView.hide()
    if (!data && !fromCard && place.key === 'interlaken' && fallback?.older?.length && fallback.view) {
      present({ ...fallback.view, days: fallback.older.slice(30), samples: fallback.older,
        preview: true, pending: true, weather: { timezone: 'Europe/Zurich' } }, place, null)
    }
    stopFlight()
    metrics?.action('experience_error', { category: error.limit ? 'limit' : 'weather' })
    if (!data) label($('#insight'), '')
    if (!error.retry) console.warn(error)
    if (error.retry) retryPlace = place
    if (data) {
      // A failed switch may leave the previous city on screen after its
      // archive request was aborted. Settle it with the available evidence.
      data.checkingHistory = false
      data.stale = !isFresh(data)
      showDay()
    }
    if (error.retry) {
      scheduleRefresh(Date.now() + error.retry * 1000)
      // During a scheduled retry, preserve the selected date and controls.
      if (!data || locationKey(data.place) !== locationKey(place)) {
        const name = escapeName(place.place ?? place.zip)
        label(
          $('#when'),
          error.limit ? 'Weather service busy. Retrying automatically.' : 'Waiting for ' + name + ' weather…',
        )
      }
      return
    }
    scheduleRefresh(Date.now() + intervalMs)
    label(
      $(data?.preview ? '#insight' : '#when'),
      (error.limit
        ? 'Weather request limit reached.'
        : 'Could not load ' + escapeName(place.place ?? place.zip) + '.') +
        (data?.preview ? ' Showing the archive.' : data ? ' Showing the last reading.' : ''),
    )
    $('#retry').hidden = false
    $('#retry').onclick = () => load(place, true)
  } finally {
    if (controller === task) {
      $('#showArt').disabled = !data || !!data.pending
      loading = false
      $('#story').removeAttribute('aria-busy')
    }
  }
}
// The visitor can scrub a past day while the city's clock keeps ticking.
let localTimer
function localTime() {
  clearTimeout(localTimer)
  const timeZone = data.weather.timezone
  const node = $('#localTime')
  const now = new Date()
  const clock = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  })
  node.title = timeZone
  label(node, 'Now ' + clock.format(now))
  localTimer = setTimeout(localTime, 60000 - (now.getTime() % 60000))
}
function rebuildYear() {
  year = composeYear(data)
  geo = geometry(year.days.map((day) => ({ ...day.reading, date: day.date, source: day.temperatureSource })))
  updateStories()
}

function updateStories() {
  geo.stops = year.events
  markStops()
  const count = year.days.filter((day) => day.temperatureSource !== day.source).length
  const elevation = Number.isFinite(year.modelElevation)
    ? ' at a model elevation of ' + year.modelElevation + ' m'
    : ''
  const notes = []
  if (year.storiesPending) notes.push('Checking the weather history before selecting stories.')
  else {
    if (count)
      notes.push(
        'Open-Meteo’s forecast archive supplies temperatures for ' +
          count +
          ' older ' +
          (count === 1 ? 'day' : 'days') +
          elevation +
          '. NASA POWER still supplies their daily precipitation.',
      )
    if (year.days.some((d) => d.temperatureSource === 'NASA POWER'))
      notes.push('Temperature and snow stories skip days with only NASA POWER temperatures.')
  }
  label($('#refinement'), notes.join(' '))
}

function present(fresh, place, selected) {
  highlight = null
  contrastTarget = null
  if (!fresh.preview) scheduleRefresh(intervalStart(fresh.loaded) + intervalMs)

  data = { ...fresh, place, stale: !isFresh(fresh), rise: visibleRise(fresh.terrain, fresh.rises) }
  rebuildYear()
  index = data.days.findIndex((d) => d.date === selected)
  if (index < 0) index = data.days.length - 1
  $('#city').classList.toggle('long', escapeName(place.place).length > 10)
  label($('#city'), escapeName(place.place))
  const region = place.place.split(',').slice(1).join(',').trim()
  label($('#region'), place.zip ? region + ' · ' + place.zip : region)
  localTime()
  $('#place').ariaLabel = 'Change location, ' + place.place + (place.zip ? ' ' + place.zip : '')
  $('#plot').setAttribute('aria-valuemax', data.days.length)
  $('#plot').setAttribute('aria-label', 'Weather clock, day in the selected period')
  const { days, map, terrain, frame } = data
  const paths = map?.ground?.paths
  const outlines = map?.ground?.buildings || []
  const inferred = outlines.filter((b) => b.inferred).length
  const mapped = outlines.filter((b) => b.height != null || b.detail?.height != null).length
  const estimated = outlines.filter((b) => b.nearby != null && !b.detail?.height).length
  const taggedRoofs = outlines.filter((b) => b.detail?.roof).length
  $('#instrument').style.visibility = days.length === 1 ? 'hidden' : ''
  $('#transport').hidden = $('#reset').hidden = days.length === 1
  const history = days.filter((d) => d.source === 'NASA POWER')
  const recent = days[history.length]
  const target = frame.target
  const distance = target
    ? target.km.toFixed(1) +
      ' km to ' +
      (target.name === 'Midtown' ? 'the Empire State Building' : target.name + (target.anchor ? '' : ' center')) +
      '.'
    : ''
  const satellite = data.profile
  const satelliteNote =
    satellite?.low != null
      ? 'Satellite greenness available for ' +
        satellite.green.filter(Number.isFinite).length +
        ' of 12 months.'
      : ''

  const sites = map ? identity(data).sites : []
  const portraits = sites.map((s) => s.name)
  const discoveries = $('#discoveries')
  discoveries.replaceChildren()
  for (const item of map?.landmarks || []) {
    if (sites.some(site => site.name === item.name ||
        (!site.far && Math.abs(site.x-item.x)<7 && Math.abs(site.y-item.y)<2.5))) continue
    if (!discoveries.childNodes.length) discoveries.append('Local landmarks · ')
    else discoveries.append(' · ')
    const name = document.createElement(item.qid ? 'a' : 'span')
    name.textContent = item.name
    if (item.qid) name.href = 'https://www.wikidata.org/wiki/Q' + item.qid
    discoveries.append(name, item.index == null ? ' (map point)' : item.match === 'identifier' ? ' (map ID)' : ' (footprint)')
  }
  discoveries.hidden = !discoveries.childNodes.length
  const district = { seattle: 'Elliott Bay', mumbai: 'Colaba', rio: 'Botafogo' }[data.city]
  label(
    $('#coverage'),
    [
      place.place + '.',
      history.length
        ? 'NASA POWER daily totals from ' + history[0].date + ' through ' + history.at(-1).date + '.'
        : '',
      !recent
        ? ''
        : days.length === 1
          ? 'Open-Meteo for ' + recent.date + '.'
          : 'Open-Meteo from ' + recent.date + ' through ' + days.at(-1).date + '.',
      district ? 'The illustration centers on ' + district + '.' : '',
      frame.district
        ? 'The illustration centers on ' +
          (frame.district.anchor ? 'the area near ' + frame.district.anchor : 'a denser district') +
          ', ' + frame.district.km.toFixed(1) + ' km from the weather point.'
        : '',
      portraits.length ? 'Illustrated here · ' + portraits.join(' · ') + '.' : '',
      distance,
      Number.isFinite(frame.bearing) && (map || terrain)
        ? 'View direction ' + (Math.round(frame.bearing) % 360) + '° clockwise from north.'
        : '',
      satelliteNote,
      map
        ? 'Map layers available include ' +
          [
            map.count && 'vector map (' + map.count + '/4 tiles)',
            (paths?.avenue || paths?.road || paths?.street) && 'roads',
            paths?.rail && 'railways',
            (paths?.river || paths?.stream) && 'waterways',
            map.cover && 'land cover',
            terrain && 'terrain',
            map.distant && target.name + ' skyline',
          ]
            .filter(Boolean)
            .join(', ') +
          '.'
        : data.pending
          ? 'Drawing the landscape…'
          : 'Local map unavailable.' + (terrain ? ' Terrain only.' : ''),
      outlines.length
        ? `Of ${outlines.length} building outlines sampled, ${mapped} use map heights and ${estimated} use neighborhood averages.` +
          (mapped + estimated < outlines.length ? ' The rest use a low silhouette.' : '')
        : map && 'No detailed building outlines in this view.',
      inferred ? 'Outlines estimated from satellite imagery · ' + inferred + '.' : '',
      taggedRoofs ? 'Mapped roof shapes · ' + taggedRoofs + '.' : '',
    ]
      .filter(Boolean)
      .join(' '),
  )
  $('#showArt').disabled = !!data.pending
  $('#saveScene').disabled = !!data.pending
  $('#story').classList.add('ready')
  historyURL(place)
  if (playing) startReplay()
  showDay(false)
  resize()
}
function historyURL(place) {
  const query = place.zip ? '?zip=' + place.zip : place.key ? '?city=' + place.key : ''
  if (!gallery.open && location.search && location.search !== query)
    history.replaceState(null, '', location.pathname + (wide ? '?postcard=landscape' : ''))
}
function refresh() {
  if (document.hidden) return
  if (data && !data.stale && !isFresh(data)) {
    data.stale = true
    showDay(false)
  }
  if (loading || (!data && !retryPlace) || Date.now() < nextRefresh) return
  if (playing || drag || opening || welcomeView.active) {
    scheduleRefresh(Date.now() + 1000)
    return
  }
  load(retryPlace ?? data.place, true)
}
// Also recheck when waking from sleep or after a system clock change.
setInterval(refresh, 60000)
function reading(d, current, length, relative) {
  $('#temp').innerHTML = Math.round(convert(current?.temperature_2m ?? d.t)) + '<span>' + unit() + '</span>'
  const desc = current ? condition(current.weather_code) : 'Daily mean'
  const detail = document.createElement('small')
  label(detail, current ? (data.stale ? 'Saved ' : 'As of ') + current.time.slice(11) : relative)
  detail.title = d.source
  $('#condition').replaceChildren(desc, detail)
  const mins = Math.round(length * 60)
  const rain = current ? current.precipitation : d.rain
  const amount = !Number.isFinite(rain)
    ? '—'
    : metric
      ? rain.toFixed(1) + ' mm'
      : rain > 0 && rain < 0.127
        ? '<0.01 in'
        : (rain / 25.4).toFixed(2) + ' in'
  $('#facts').innerHTML = [
    [current ? 'Est. low' : 'Low', temp(d.low)],
    [current ? 'Est. high' : 'High', temp(d.high)],
    [
      current && Number.isFinite(current.interval) ? 'Precip. · ' + current.interval / 60 + 'm' : 'Precip.',
      amount,
    ],
    ['Daylight', Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm'],
  ]
    .map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + String(v).replace('<', '&lt;') + '</dd></div>')
    .join('')
  return amount
}
function dismissStory(input) {
  if (!highlight) return
  metrics?.action('story_dismissed', { input, mode: playing ? 'replay' : 'held' })
  highlight = null
  if (playing) play(false)
  else showDay()
  plot.focus({ preventScroll: true })
}
$('#dismissStory').onclick = () => dismissStory('close')
function selectStory(stop, input = 'marker') {
  if (!stop) return
  metrics?.story(locationKey(data.place), stop, input)
  // Select before pausing so a late archive waits for this comparison.
  highlight = stop
  if (playing) {
    playing.hand = stop.index
    play(false)
  } else {
    index = stop.index
    showDay()
  }
  examine('dial')
}
function stepStory(delta) {
  if (!highlight || !geo?.stops?.length) return
  const i = geo.stops.indexOf(highlight)
  if (i < 0) return
  const next = geo.stops[(i + delta + geo.stops.length) % geo.stops.length]
  if (!reduced.matches) dissolve($('#scene'), 240)
  selectStory(next, 'marker')
}
$('#prevStory').onclick = () => stepStory(-1)
$('#nextStory').onclick = () => stepStory(1)
let swipeStart
$('#comparison').onpointerdown = (e) => {
  if (e.button || playing || !geo?.stops || geo.stops.length < 2) return
  swipeStart = { id: e.pointerId, x: e.clientX, y: e.clientY }
}
$('#comparison').onpointerup = (e) => {
  if (!swipeStart || swipeStart.id !== e.pointerId) return
  const dx = e.clientX - swipeStart.x,
    dy = e.clientY - swipeStart.y
  swipeStart = null
  if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.4) stepStory(dx < 0 ? 1 : -1)
}
$('#comparison').onpointercancel = () => {
  swipeStart = null
}
document.addEventListener('click', (event) => {
  if (!highlight || event.defaultPrevented || event.target.closest('button, a, dialog, .plate, #chapters')) return
  dismissStory('outside')
})
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) dismissStory('escape')
})
function markStops() {
  const group = $('#stops')
  const chapters = $('#chapters')
  group.hidden = !geo.stops.length
  const items = geo.stops.map((stop) => {
    const row = geo.rows[stop.index]
    const words = storyText(stop, metric, storyContext(stop, year))
    return { stop, row, words }
  })
  group.replaceChildren(
    ...items.map(({ stop, row, words }) => {
      const [x, y] = markerPosition(row)
      const pin = document.createElement('button')
      pin.style.setProperty('--x', x)
      pin.style.setProperty('--y', y)
      pin.innerHTML = symbol(stop.kind)
      pin.title = dayName(row.date) + ' · ' + words.headline + ' · ' + words.title
      pin.ariaLabel = 'Show comparison for ' + pin.title
      pin.onclick = () => {
        if (highlight === stop && !playing) return dismissStory('marker')
        selectStory(stop, 'marker')
      }
      // A drag can start on a pin. Transfer it to the dial once the
      // pointer leaves the tap tolerance, without snapping to the stop.
      pin.onpointerdown = (start) => {
        if (start.button || drag != null) return
        pin.setPointerCapture(start.pointerId)
        pin.onpointermove = (e) => {
          if (!pin.hasPointerCapture(e.pointerId)) return
          if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 6) beginScrub(e)
        }
      }
      return pin
    }),
  )
  chapters.replaceChildren(
    ...items.map(({ stop, row, words }, i) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.innerHTML =
        symbol(stop.kind) +
        '<span><strong>' +
        words.headline +
        '</strong><small>' +
        dayName(row.date) +
        ' · ' +
        (i + 1) +
        ' of ' +
        items.length +
        '</small></span>'
      b.onclick = () => {
        if (highlight === stop && !playing) return dismissStory('marker')
        if (!reduced.matches) dissolve($('#scene'), 240)
        selectStory(stop, 'marker')
      }
      return b
    }),
  )
}
$('#instrument').style.setProperty('--hold', hold + 'ms')
const storyCanvas = $('#weekArt')
const storyInk = storyCanvas.getContext('2d')
storyInk.scale(2, 2)
let storyStart, storyModel
function paintStory() {
  const seconds = reduced.matches ? 0 : (performance.now() - storyStart) / 1000
  paintMoment(storyInk, storyModel, seconds, 'dial', !playing || reduced.matches)
}
function showComparison(model) {
  const group = $('#stops')
  const chapters = $('#chapters')
  const activeIndex = geo.stops.indexOf(highlight)
  const active = group.children[activeIndex]
  const previous = group.querySelector('[aria-current]')
  if (previous !== active) {
    previous?.removeAttribute('aria-current')
    active?.setAttribute('aria-current', 'true')
  }
  const activeChapter = chapters.children[activeIndex]
  const previousChapter = chapters.querySelector('[aria-current]')
  if (previousChapter !== activeChapter) {
    previousChapter?.removeAttribute('aria-current')
    activeChapter?.setAttribute('aria-current', 'true')
  }
  const panel = $('#comparison')
  const nav = !!highlight && !playing && geo.stops.length > 1
  $('#prevStory').hidden = $('#nextStory').hidden = !nav
  $('#dismissStory').hidden = !highlight
  chapters.hidden = !highlight || !geo.stops.length
  panel.hidden = !highlight
  panel.classList.toggle('timed', !!playing && !!highlight)
  $('#explore').classList.toggle('telling', !!highlight)
  $('#explore').classList.toggle('playing', !!playing)
  if (storyModel?.event !== model?.event) storyStart = performance.now()
  storyModel = model
  if (!highlight) return
  panel.dataset.kind = highlight.kind
  storyCanvas.dataset.view = playing && !reduced.matches ? 'chart' : 'pair'
  label($('#storyLabel'), model.label)
  label($('#insight'), model.words.caption)
  paintStory()
}

function showDay(paint = true) {
  // A late archive can add upcoming stops. Keep the day and any held comparison stable.
  if (data.pendingAir && !opening && !highlight && !drag && !welcomeView.active) {
    data.checkingHistory = false
    data.air = data.pendingAir
    data.pendingAir = null
    if (playing) index = playing.hand
    rebuildYear()
    viz.setup(geo, metric, dark, data.preview)
    if (playing) startReplay()
  }
  const d = geo.rows[index],
    today = index === data.days.length - 1 && data.weather
  const current = today?.current
  const night = year.days[index].night
  const info = $('#explore')
  if (!dark && night !== info.classList.contains('night')) {
    // Never place the new reading over a previous sky of opposite contrast.
    for (const layer of document.querySelectorAll('.afterimage')) layer.classList.add('sky-change')
  }
  info.classList.toggle('night', night)
  label($('#when'), fullDate(d.date))
  const age = data.days.length - 1 - index
  const relative = data.preview
    ? 'Archive'
    : age === 0
      ? 'Today'
      : age === 1
        ? 'Yesterday'
        : age + ' days ago'
  $('#reset').disabled = !!data.preview || (age === 0 && !highlight && !playing)
  $('#reset').classList.toggle('active', age > 0 && !data.preview)
  updateWander(d, age)
  $('#prev').disabled = index === 0
  $('#next').disabled = age === 0
  if (!playing) playbackButton()
  const amount = reading(d, current, year.days[index].length, relative)
  const km = data.frame.target?.km
  const distance =
    km != null
      ? (metric ? km.toFixed(1) + ' km' : (km / 1.609344).toFixed(1) + ' mi') +
        ' to ' +
        data.frame.target.name
      : ''
  const month = year.days[index].rain30
  const rain30 = metric ? Math.round(month) + ' mm' : (month / 25.4).toFixed(2) + ' in'
  const ridge = data.rise >= 500 && !current
  let comparison = ''
  if (ridge) {
    const height = Math.round((metric ? data.rise : data.rise / 0.3048) / 100) * 100
    const higher = height.toLocaleString('en-US') + (metric ? ' m' : ' ft')
    const estimate = Math.round(convert(ridgeTemperature(d.t, data.rise))) + unit()
    comparison = 'Ridge estimate · ' + estimate + ', ' + higher + ' higher'
  }
  label(
    $('#rolling'),
    [
      ridge && index >= 29 && 'Precipitation over 30 days ending ' + dayName(d.date) + ' · ' + rain30 + '.',
      year.days[index].air?.visibility < 10000 && comparison,
    ]
      .filter(Boolean)
      .join(' '),
  )
  const air = year.days[index].air
  const low = air?.visibility < 10000 && !air?.report?.limit
  const day = year.days[index]
  label(
    $('#airNote'),
    airEnabled
      ? [
          !current &&
            'Temperature · ' + day.temperatureSource + '. Daily precipitation · ' + day.source + '.',
          day.noonCloud != null && 'Noon cloud cover · ' + Math.round(day.noonCloud * 100) + '%.',
          day.noonPrecip && 'Hour ending at noon · ' + day.noonPrecip.mm + ' mm.',
          airNote(air, metric),
        ]
          .filter(Boolean)
          .join(' ')
      : '',
  )
  const model =
    highlight &&
    (storyModel?.event === highlight && storyModel.metric === metric
      ? storyModel
      : moment(highlight, metric, storyContext(highlight, year)))
  const note = playing
    ? ''
    : data.preview
      ? 'Archive · Live weather unavailable'
      : data.days.length === 1
        ? 'Today only · History unavailable'
        : !data.full
          ? data.days.length + ' days · Older history unavailable'
          : (low && airReading(air, metric)) ||
            distance ||
            comparison ||
            (current
              ? 'Drag the rim to explore the past year.'
              : index >= 29
                ? 'Precipitation over 30 days · ' + rain30
                : 'Daily precipitation · ' + amount)
  $('#insight').classList.toggle(
    'important',
    !!playing || !!highlight || airEnabled || km != null || data.rise >= 500 || !data.full,
  )
  if (!highlight)
    label($('#insight'), current && data.stale && retryPlace ? 'Update delayed · Retrying automatically' : note)
  showComparison(model)
  label($('#hubDay'), dayName(d.date))
  label($('#hubYear'), d.date.slice(0, 4))
  $('#plot').setAttribute('aria-valuenow', index + 1)
  $('#plot').setAttribute(
    'aria-valuetext',
    relative + ', ' + fullDate(d.date) + ', ' + temp(d.low) + ' to ' + temp(d.high),
  )
  if (paint) paintDay()
}
function paintDay() {
  const state = frameAt(year, data.days[index].date)
  if (opening) opening.frame = state
  scene.paint(state, dark, reduced.matches ? 0 : elapsed, opening?.terrain ?? 1)
  if (!opening && !drag && !playing) updateThumbnail()
  viz.draw({
    geo,
    index,
    reveal: opening?.dial ?? 1,
    comparing: highlight && highlight.values.length / 2,
    replayFrom: playing?.from,
  })
}
// Copying two full-size GPU canvases can force a synchronous readback.
// Coalesce repeated steps. Opening a postcard always renders the selected
// day directly from the scene, independently of this small preview.
let thumbnailTimer
function updateThumbnail() {
  clearTimeout(thumbnailTimer)
  thumbnailTimer = setTimeout(() => {
    if (!drag && (!playing || highlight)) thumbnail($('#thumbnail'), $('#land'), $('#air'))
  }, 90)
}
function setDay(i) {
  const next = Math.max(0, Math.min(i, data.days.length - 1))
  if (index === next) return
  index = next
  highlight = null
  showDay()
}
function playbackButton() {
  const b = $('#play')
  const historical = data && index < data.days.length - 1
  const name = playing ? 'Pause' : historical ? 'Continue' : !data || data.full ? 'Play year' : 'Play days'
  b.ariaLabel = historical && !playing ? 'Continue to today' : name
  b.title = b.ariaLabel
  if (b.querySelector('span').textContent === name) return
  label(b.querySelector('span'), name)
  b.querySelector('path').setAttribute('d', playing ? 'M1 0H5V14H1ZM8 0H12V14H8Z' : 'M1 0L13 7L1 14Z')
}
function startReplay() {
  highlight = null
  const now = performance.now()
  playing = {
    timeline: replay(year.days.length, geo.stops, index),
    start: now,
    from: index,
    lastPaint: now,
    hand: index,
  }
}
function play(active) {
  if (active === !!playing) return
  if (active) {
    if (!data || data.days.length < 2) return
    metrics?.cancel()
    if (index === data.days.length - 1) {
      if (!reduced.matches) dissolve($('#scene'), 240)
      index = 0
    }
    startReplay()
  } else {
    index = playing.hand
    playing = null
    $('#scene .afterimage')?.remove()
  }
  playbackButton()
  $('#when').setAttribute('aria-live', active ? 'off' : 'polite')
  showDay()
}
function replayFrame(t) {
  const { position, stop, done } = playing.timeline.at(t - playing.start, reduced.matches)
  const last = data.days.length - 1
  playing.hand = Math.min(done ? last : last - 1, Math.round(position))
  if (done) {
    playing = null
    highlight = null
    index = last
    if (!reduced.matches) dissolve($('#scene'), 300)
    $('#when').setAttribute('aria-live', 'polite')
    showDay()
    return
  }
  const changed = stop !== highlight
  highlight = stop
  // Keep one dated reading and its landscape together during each blend.
  // Pausing or dragging always resolves the exact day beneath the hand.
  const advance = playing.hand !== index
  if (changed || (advance && (reduced.matches || t - playing.lastPaint >= 250))) {
    if (playing.hand !== index && !reduced.matches) dissolve($('#scene'), 240)
    playing.lastPaint = t
    index = playing.hand
    showDay(false)
    if (advance) {
      scene.paint(frameAt(year, data.days[index].date), dark, reduced.matches ? 0 : elapsed)
      if (stop) updateThumbnail()
    }
  } else if (stop || reduced.matches) return
  viz.draw({
    geo,
    index: playing.hand,
    position,
    replayFrom: playing.from,
    comparing: stop && stop.values.length / 2,
  })
}
$('#play').onclick = () => {
  play(!playing)
  if (playing) metrics?.action('replay_started')
  else {
    if (highlight) metrics?.story(locationKey(data.place), highlight, 'pause')
    examine('pause')
  }
}
function seek(i, input = 'step') {
  if (playing) play(false)
  setDay(i)
  examine(input)
}
$('#prev').onclick = () => seek((playing?.hand ?? index) - 1)
$('#next').onclick = () => seek((playing?.hand ?? index) + 1)
$('#reset').onclick = () => seek(data.days.length - 1)
const dateJump = $('#dateJump')
function formatExtreme(item) {
  if (item.kind === 'hot' || item.kind === 'cold') return temp(item.value) + (metric ? 'C' : 'F')
  if (item.kind === 'wet')
    return metric
      ? item.value.toFixed(1) + ' mm'
      : item.value < 0.127
        ? '<0.01 in'
        : (item.value / 25.4).toFixed(2) + ' in'
  const mins = Math.round(item.value * 60)
  return Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm'
}
function jumpTo(targetIndex) {
  if (targetIndex < 0 || !data) return
  dateJump.close()
  if (!reduced.matches && targetIndex !== index) dissolve($('#scene'), 240)
  seek(targetIndex, 'step')
}
function openDateJump() {
  if (!data || data.days.length < 2 || highlight || playing) return
  const list = $('#extremes')
  const items = yearExtremes(year.days)
  list.replaceChildren(
    ...items.map((item) => {
      const b = document.createElement('button')
      b.type = 'button'
      if (item.index === index) b.setAttribute('aria-current', 'true')
      b.innerHTML =
        '<span>' +
        item.label +
        '</span><strong>' +
        formatExtreme(item) +
        '</strong><small>' +
        dayName(item.date) +
        '</small>'
      b.onclick = () => jumpTo(item.index)
      return b
    }),
  )
  const input = $('#dateInput')
  input.min = year.days[0].date
  input.max = year.days.at(-1).date
  input.value = year.days[index].date
  dateJump.showModal()
}
$('#hub').onclick = openDateJump
$('#hub').onkeydown = (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    openDateJump()
  }
}
$('#pickDate').onsubmit = (e) => {
  e.preventDefault()
  const chosen = $('#dateInput').value
  if (!chosen || !year) return
  let target = year.days.findIndex((d) => d.date === chosen)
  if (target < 0) target = year.days.findIndex((d) => d.date >= chosen)
  jumpTo(target < 0 ? year.days.length - 1 : target)
}
const plot = $('#plot')
plot.onkeydown = (e) => {
  if (!data) return
  const cursor = playing?.hand ?? index
  const i = {
    ArrowRight: cursor + 1,
    ArrowUp: cursor + 1,
    ArrowDown: cursor - 1,
    ArrowLeft: cursor - 1,
    PageUp: cursor + 30,
    PageDown: cursor - 30,
    Home: 0,
    End: data.days.length - 1,
  }[e.key]
  if (i != null) {
    e.preventDefault()
    seek(i, 'keyboard')
  }
}
// One full landscape paint per animation frame, even on high-rate touch screens.
let pendingMove
function scrub(e) {
  const box = plot.getBoundingClientRect()
  const x = e.clientX - box.x - box.width / 2,
    y = e.clientY - box.y - box.height / 2
  if (Math.hypot(x, y) < box.width * 0.09) return
  setDay(hit(x, y, geo))
  return true
}
plot.onpointerdown = (e) => {
  if (!e.button) beginScrub(e)
}
function beginScrub(e) {
  if (!data || drag != null) return
  play(false)
  metrics?.cancel()
  drag = e.pointerId
  plot.setPointerCapture(drag)
  scrub(e)
}
plot.onpointermove = (e) => {
  if (drag === e.pointerId) pendingMove = e
}
plot.onpointerup = (e) => {
  if (drag !== e.pointerId) return
  pendingMove = null
  if (scrub(e)) examine('dial')
}
plot.onlostpointercapture = () => {
  pendingMove = null
  drag = null
  if (data?.pendingAir) showDay()
  else updateThumbnail()
}
function animate(t) {
  if (data && !document.hidden && !gallery.open && $('#arrival').hidden && !welcomeView.active) {
    const repaintAir = !reduced.matches && t - lastTime > 33
    if (repaintAir) {
      if (lastTime) elapsed += Math.min(0.08, (t - lastTime) / 1000)
      lastTime = t
    }
    if (opening) openingFrame(t)
    else animateClock(t, repaintAir)
  }
  requestAnimationFrame(animate)
}
function animateClock(t, repaintAir) {
  const previous = index
  if (pendingMove) {
    scrub(pendingMove)
    pendingMove = null
  }
  if (playing) replayFrame(t)
  if (highlight && repaintAir) paintStory()
  // A date change already repaints both layers with the new elapsed time.
  if (repaintAir && index === previous) scene.atmosphere(elapsed)
}
document.onvisibilitychange = () => {
  if (!document.hidden && data) localTime()
  if (document.hidden) {
    endOpening()
    flight?.settle()
    metrics?.cancel()
  }
  if (document.hidden && playing) play(false)
  else refresh()
}
$('#units').onclick = () => {
  metric = !metric
  document.body.classList.toggle('metric', metric)
  $('#units').ariaLabel = 'Switch to ' + (metric ? 'Fahrenheit' : 'Celsius')
  if (data) resize()
}
function syncTheme() {
  const button = $('#theme')
  button.ariaLabel = dark ? 'Switch to light theme' : 'Switch to dark theme'
  button.title = dark ? 'Light theme' : 'Dark theme'
  button.innerHTML = dark
    ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/></svg>'
    : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/></svg>'
}
syncTheme()
$('#theme').onclick = () => {
  dark = !dark
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  syncTheme()
  resize()
}

function resize() {
  if (!data) return
  const plateWidth = $('.plate').offsetWidth
  const space = phone.matches ? $('#instrument').offsetTop + $('.plate').offsetTop + plateWidth : 0
  // Leave the outside markers within reach when a short phone enlarges a story.
  const extra = Math.max(0, Math.min(68, document.documentElement.clientWidth - 76 - plateWidth))
  $('.plate').style.setProperty('--story-scale', 1 + extra / Math.max(1, plateWidth))
  const land = $('#land').getBoundingClientRect()
  const plate = $('.plate').getBoundingClientRect()
  const dial = {
    x: plate.left - land.left + plate.width / 2,
    y: plate.top - land.top + plate.height / 2,
    radius: plate.width / 2,
  }
  const text = $('.intro').getBoundingClientRect()
  const textBottom = text.bottom - land.top
  const textRight = text.right - land.left
  scene.size({
    width: $('#land').clientWidth,
    height: $('#land').clientHeight,
    ratio: Math.min(devicePixelRatio, phone.matches ? 2 : 1.5),
    mobile: phone.matches,
    safeArea: { top: space, bottom: land.height - 32, dial, textBottom, textRight },
  })
  viz.setup(geo, metric, dark, data.preview)
  showDay()
}
let frame
addEventListener('resize', () => {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(resize)
})
reduced.addEventListener('change', () => {
  endOpening()
  flight?.settle()
  play(false)
  resize()
})
if (location.hash.startsWith('#postcard=')) {
  followCard()
  if (!task) load(start)
} else load(/^\d{5}$/.test(zip) ? { zip } : start)
requestAnimationFrame(animate)
if (!reduced.matches) prepareGlobe()
