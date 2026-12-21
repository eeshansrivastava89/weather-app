import { fresh as isFresh } from './weather.mjs'
import { condition, locations, intervalMs, intervalStart } from './feed.mjs'
import { climate, seasons, places, examples } from '../seasons/year.mjs'
import { landscape } from '../seasons/print.mjs'
import { dial, geometry, hit, fmtDate } from './dial.mjs'
const choices = [...places, ...examples]
const $ = (s) => document.querySelector(s)
const phone = matchMedia('(max-width:599px), (max-width:760px) and (min-height:481px)'),
  reduced = matchMedia('(prefers-reduced-motion:reduce)')
const viz = dial($('#plot')),
  scene = landscape($('#land'), $('#air'))
const yearCache = new Map()
let data,
  geo,
  states,
  task,
  metric = false,
  dark = matchMedia('(prefers-color-scheme:dark)').matches
let index,
  playing = false,
  playStart,
  startIndex,
  drag,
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

function pickList(list, heading) {
  const box = $('#matches')
  box.replaceChildren()
  const title = document.createElement('div')
  title.className = 'soft'
  label(title, heading)
  box.append(title)
  for (const row of list) {
    const b = document.createElement('button')
    label(b, row.place)
    b.onclick = () => {
      $('#search').close()
      load(row)
    }
    box.append(b)
  }
}
let searching
$('#place').onclick = () => {
  play(false)
  $('#query').value = ''
  pickList(choices, 'Suggested locations')
  $('#search').showModal()
  $('#query').focus()
}
$('#query').oninput = () => {
  searching?.abort()
  if (!$('#query').value.trim()) pickList(choices, 'Suggested locations')
  else $('#matches').replaceChildren()
}
$('#search').onclose = () => searching?.abort()
$('#lookup').onsubmit = async (e) => {
  e.preventDefault()
  searching?.abort()
  const controller = (searching = new AbortController())
  const query = $('#query').value.trim()
  label($('#matches'), 'Finding places…')
  try {
    const hits = await locations(query, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]))
    if (controller.signal.aborted) return
    if (!hits.length) label($('#matches'), 'No match. Try the city name alone.')
    else if (hits.length === 1 && hits[0].zip) {
      $('#search').close()
      load(hits[0])
    } else pickList(hits, 'Select a location')
  } catch {
    if (controller.signal.aborted) return
    label($('#matches'), 'Could not find that place. Try another city or ZIP.')
  }
}
$('#sources').onclick = () => {
  play(false)
  $('#methods').showModal()
}

let nextRefresh = 0,
  refreshTimer,
  retryPlace
function scheduleRefresh(time) {
  nextRefresh = time
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(refresh, Math.max(0, Math.min(2147483647, time - Date.now())))
}
const args = new URLSearchParams(location.search)
const zip = args.get('zip')
const start =
  choices.find((p) => p.key === (args.get('city') ?? args.get('seasons'))) ??
  examples.find((p) => p.key === 'bellevue')
async function load(place, refresh = false) {
  task?.abort()
  clearTimeout(refreshTimer)
  retryPlace = null
  const controller = (task = new AbortController())
  const { signal } = controller
  loading = true
  $('#story').setAttribute('aria-busy', 'true')
  $('#retry').hidden = true
  if (!refresh || !data) {
    play(false)
    if (!data) {
      for (const field of ['#temp', '#condition', '#insight', '#facts']) $(field).replaceChildren()
      label($('#city'), escapeName(place.place ?? place.zip))
      label($('#where'), place.place?.split(',').slice(1).join(',').trim() || 'US ZIP')
    }
    label($('#when'), 'Loading ' + escapeName(place.place ?? place.zip) + '…')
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
    const cached = yearCache.get(key)
    const selection = () => (data && index < data.days.length - 1 ? data.days[index].date : null)
    let selected = selection(),
      presented = false
    function display(result) {
      if (signal.aborted) return
      if (presented) selected = selection()
      if (result.pending && selected && selected < result.days[0].date) return
      present(result, place, selected)
      presented = true
    }
    if (!refresh && isFresh(cached) && cached.complete && cached.full) display(cached)
    else {
      const result = await climate(place, signal, cached, display)
      signal.throwIfAborted()
      yearCache.set(key, result)
      if (yearCache.size > 6) yearCache.delete(yearCache.keys().next().value)
      display(result)
    }
  } catch (error) {
    if (signal.aborted) return
    controller.abort()
    if (!data) label($('#insight'), '')
    if (!error.retry) console.warn(error)
    if (error.retry) retryPlace = place
    if (data) {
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
      $('#when'),
      (error.limit
        ? 'Weather request limit reached.'
        : 'Could not load ' + escapeName(place.place ?? place.zip) + '.') +
        (data ? ' Showing the last reading.' : ''),
    )
    $('#retry').hidden = false
    $('#retry').onclick = () => load(place, true)
  } finally {
    if (controller === task) {
      loading = false
      $('#story').removeAttribute('aria-busy')
    }
  }
}
function present(fresh, place, selected) {
  scheduleRefresh(intervalStart(fresh.loaded) + intervalMs)

  data = { ...fresh, place, stale: !isFresh(fresh) }
  geo = geometry(data.days)
  states = seasons(data.days, place.latitude, data)
  index = data.days.findIndex((d) => d.date === selected)
  if (index < 0) index = data.days.length - 1
  $('#city').classList.toggle('long', escapeName(place.place).length > 10)
  label($('#city'), escapeName(place.place))
  const region = place.place.split(',').slice(1).join(',').trim()
  label($('#where'), place.zip ? region + ' · ' + place.zip : region)
  $('#place').ariaLabel = 'Change location, ' + place.place + (place.zip ? ' ' + place.zip : '')
  $('#plot').setAttribute('aria-valuemax', data.days.length)
  $('#plot').setAttribute('aria-label', 'Weather clock, day in the selected period')
  const { days, map, terrain, frame } = data
  $('#instrument').style.visibility = days.length === 1 ? 'hidden' : ''
  const history = days.filter((d) => d.source === 'NASA POWER')
  const recent = days[history.length]
  const target = frame.target
  const distance = target
    ? target.km.toFixed(1) +
      ' km to ' +
      (target.name === 'Midtown' ? 'the Empire State Building' : target.name + ' center') +
      '.'
    : ''
  const satellite = data.profile
  const satelliteNote =
    satellite?.low != null
      ? 'Satellite greenness available for ' +
        satellite.green.filter(Number.isFinite).length +
        ' of 12 months.'
      : ''

  const district = { seattle: 'Elliott Bay', mumbai: 'Colaba', rio: 'Botafogo' }[data.city]
  label(
    $('#coverage'),
    [
      place.place + '.',
      history.length ? 'NASA POWER from ' + history[0].date + ' through ' + history.at(-1).date + '.' : '',
      days.length === 1
        ? 'Open-Meteo for ' + recent.date + '.'
        : 'Open-Meteo from ' + recent.date + ' through ' + days.at(-1).date + '.',
      district ? 'The illustration centers on ' + district + '.' : '',
      distance,
      satelliteNote,
      map
        ? 'Map layers available include ' +
          [
            map.count && 'footprints (' + map.count + '/4 tiles)',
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
    ]
      .filter(Boolean)
      .join(' '),
  )
  $('#story').classList.add('ready')
  historyURL(place)
  if (!playing) play(false)
  else {
    startIndex = index
    playStart = performance.now()
  }
  showDay(false)
  resize()
}
function historyURL(place) {
  const query = place.zip ? '?zip=' + place.zip : place.key ? '?city=' + place.key : ''
  if (location.search && location.search !== query) history.replaceState(null, '', location.pathname)
}
function refresh() {
  if (document.hidden) return
  if (data && !data.stale && !isFresh(data)) {
    data.stale = true
    showDay(false)
  }
  if (loading || (!data && !retryPlace) || Date.now() < nextRefresh) return
  if (playing || drag) {
    scheduleRefresh(Date.now() + 1000)
    return
  }
  load(retryPlace ?? data.place, true)
}
// Also recheck when waking from sleep or after a system clock change.
setInterval(refresh, 60000)
function reading(d, current, length) {
  $('#temp').innerHTML = Math.round(convert(current?.temperature_2m ?? d.t)) + '<span>' + unit() + '</span>'
  const desc = current ? condition(current.weather_code) : 'Daily mean'
  const detail = document.createElement('small')
  label(detail, current ? (data?.stale ? 'Saved ' : '') + current.time.slice(11) + ' local' : d.source)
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
function showDay(paint = true) {
  const d = data.days[index],
    today = index === data.days.length - 1 && data.weather
  const current = today?.current
  $('#explore').classList.toggle('night', states[index].night)
  label($('#when'), fullDate(d.date))
  const amount = reading(d, current, states[index].length)
  const km = data.frame.target?.km
  const distance =
    km != null
      ? (metric ? km.toFixed(1) + ' km' : (km / 1.609344).toFixed(1) + ' mi') +
        ' to ' +
        data.frame.target.name
      : ''
  const month = states[index].rain30
  const rain30 = metric ? Math.round(month) + ' mm' : (month / 25.4).toFixed(2) + ' in'
  const note =
    data.days.length === 1
      ? data.pending
        ? 'Loading the year…'
        : 'Today only · History unavailable'
      : !data.full
        ? data.days.length + (data.pending ? ' days · Loading the year…' : ' days available')
        : distance ||
          (current
            ? 'Drag the rim to explore the past year.'
            : index >= 29
              ? 'Precipitation over 30 days · ' + rain30
              : 'Daily precipitation · ' + amount)
  $('#insight').classList.toggle('important', km != null || !data.full)
  label($('#insight'), current && data.stale && retryPlace ? 'Update delayed · Retrying automatically' : note)
  label($('#hubDay'), dayName(d.date))
  label($('#hubYear'), d.date.slice(0, 4))
  $('#plot').setAttribute('aria-valuenow', index + 1)
  $('#plot').setAttribute('aria-valuetext', fullDate(d.date) + ', ' + temp(d.low) + ' to ' + temp(d.high))
  if (!paint) return
  scene.paint(states[index], dark)
  scene.atmosphere(performance.now(), reduced.matches)
  viz.draw({ geo, index })
}
function setDay(i) {
  const next = (i + data.days.length) % data.days.length
  if (index === next) return
  index = next
  showDay()
}
function play(active) {
  if (!data && active) return
  playing = active
  const b = $('#play')
  const name = active ? 'Pause' : !data || data.full ? 'Play year' : 'Play days'
  label(b.querySelector('span'), name)
  b.ariaLabel = name
  b.querySelector('path').setAttribute('d', active ? 'M1 0H5V14H1ZM8 0H12V14H8Z' : 'M1 0L13 7L1 14Z')
  if (active) {
    playStart = performance.now()
    startIndex = index
  }
}
$('#play').onclick = () => play(!playing)
function seek(i) {
  if (playing) play(false)
  setDay(i)
}
$('#prev').onclick = () => seek(index - 1)
$('#next').onclick = () => seek(index + 1)
$('#reset').onclick = () => seek(data.days.length - 1)
const plot = $('#plot')
plot.onkeydown = (e) => {
  if (!data) return
  const i = {
    ArrowRight: index + 1,
    ArrowUp: index + 1,
    ArrowDown: index - 1,
    ArrowLeft: index - 1,
    PageUp: index + 30,
    PageDown: index - 30,
    Home: 0,
    End: data.days.length - 1,
  }[e.key]
  if (i != null) {
    e.preventDefault()
    seek(i)
  }
}
function scrub(e) {
  const box = plot.getBoundingClientRect()
  const x = e.clientX - box.x - box.width / 2,
    y = e.clientY - box.y - box.height / 2
  if (Math.hypot(x, y) < box.width * 0.09) return
  setDay(hit(x, y, geo))
}
plot.onpointerdown = (e) => {
  if (!data || e.button || drag) return
  play(false)
  drag = e.pointerId
  plot.setPointerCapture(drag)
  scrub(e)
}
plot.onpointermove = (e) => {
  if (drag === e.pointerId) scrub(e)
}
plot.onlostpointercapture = () => {
  drag = null
}
function animate(t) {
  if (data && !document.hidden) {
    if (playing) {
      const steps = Math.floor((t - playStart) / (reduced.matches ? 550 : 82))
      if (steps >= data.days.length) {
        setDay(startIndex)
        play(false)
      } else if (steps) setDay(startIndex + steps)
    }
    if (!reduced.matches && t - lastTime > 33) {
      scene.atmosphere(t, false)
      lastTime = t
    }
  }
  requestAnimationFrame(animate)
}
document.onvisibilitychange = () => {
  if (document.hidden && playing) play(false)
  else refresh()
}
$('#units').onclick = () => {
  metric = !metric
  document.body.classList.toggle('metric', metric)
  $('#units').ariaLabel = 'Switch to ' + (metric ? 'Fahrenheit' : 'Celsius')
  if (data) resize()
}
$('#theme').onclick = () => {
  dark = !dark
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  resize()
}

function resize() {
  if (!data) return
  const space = $('#explore').offsetHeight + $('.plate').offsetWidth + 8
  const gap = Math.max(
    innerHeight <= 780 ? 88 : 104,
    document.documentElement.clientHeight - $('header').offsetHeight - space - 132,
  )
  $('figcaption').style.setProperty('--gap', gap + 'px')
  $('#scene').style.setProperty('--scene-h', space + gap + 86 + 'px')
  scene.size(phone.matches)
  viz.setup(geo, metric, dark)
  showDay()
}
let frame
addEventListener('resize', () => {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(resize)
})
reduced.addEventListener('change', resize)
load(/^\d{5}$/.test(zip) ? { zip } : start)
requestAnimationFrame(animate)
