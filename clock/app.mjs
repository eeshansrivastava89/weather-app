import { condition, locations, shiftDate } from '../live.mjs'
import { methods, evaluate, notebook, predictions, adjustWindow } from './forecast.mjs'
import { climate, lesson, places } from './weather.mjs'
import { seasons, landscape } from './landscape.mjs'
import { dial, geometry, hit, fmtDate } from './dial.mjs'

const $ = (s) => document.querySelector(s)
const clamp = (x) => Math.max(0, Math.min(1, x))
const smooth = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x))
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
  selected,
  week,
  results,
  guess,
  revealed = false
let p = 0,
  q = 0,
  playing = false,
  playStart,
  startIndex,
  drag,
  lastTime = 0,
  visible = true
const unit = () => (metric ? '°C' : '°F')
const convert = (t) => (metric ? t : t * 1.8 + 32)
const delta = (t) => t * (metric ? 1 : 1.8)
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
  pickList(places, 'Suggested locations')
  $('#search').showModal()
  $('#query').focus()
}
$('#query').oninput = () => {
  searching?.abort()
  $('#matches').replaceChildren()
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
    else pickList(hits, 'Select a location')
  } catch {
    if (!controller.signal.aborted)
      label($('#matches'), 'Could not find that place. Try another city or ZIP.')
  }
}
$('#sources').onclick = () => {
  play(false)
  $('#methods').showModal()
}
$('#retry').onclick = () => load(task.place)
async function load(place) {
  play(false)
  task?.abort()
  const controller = (task = new AbortController())
  controller.place = place
  $('#retry').hidden = true
  label($('#when'), 'Loading ' + escapeName(place.place) + '…')
  try {
    const key = locationKey(place)
    let fresh = yearCache.get(key)
    if (!fresh || Date.now() - fresh.loaded > 900000) {
      fresh = await climate(place, controller.signal)
      if (controller.signal.aborted) return
      fresh.loaded = Date.now()
      yearCache.set(key, fresh)
      if (yearCache.size > 6) yearCache.delete(yearCache.keys().next().value)
    }
    const initial = !data
    data = fresh
    selected = null
    geo = geometry(data.days)
    states = seasons(data.days, place.latitude)
    index = data.days.length - 1
    label($('#city'), escapeName(place.place))
    label($('#where'), place.place.split(',').slice(1).join(',').trim())
    $('#place').ariaLabel = 'Change location, ' + place.place
    $('#plot').setAttribute('aria-valuemax', data.days.length)
    label($('#reset'), data.weather && !data.stale ? 'Today' : 'Latest')
    const era = data.days.filter((d) => d.era)
    label(
      $('#coverage'),
      [
        place.place + '.',
        era.length ? 'ERA5 from ' + era[0].date + ' through ' + era.at(-1).date + '.' : 'ERA5 unavailable.',
        data.weather
          ? 'Open-Meteo forecast data for the remaining dates through ' + data.days.at(-1).date + '.'
          : '',
        data.stale ? 'Saved forecast snapshot.' : '',
        data.full ? '' : 'Only the available days are drawn.',
      ].join(' '),
    )
    $('#story').classList.add('ready')
    play(false)
    showDay(false)
    resize()
    if (initial && ['#experiment', '#predict', '#notebook'].includes(location.hash))
      $(location.hash).scrollIntoView({ behavior: 'instant' })
  } catch (err) {
    if (controller.signal.aborted) return
    console.warn(err)
    if (data) showDay()
    label(
      $('#when'),
      'Could not load ' + escapeName(place.place) + '.' + (data ? ' The last location is still shown.' : ''),
    )
    $('#retry').hidden = false
  }
}

function showDay(paint = true) {
  const d = data.days[index],
    today = index === data.days.length - 1 && data.weather
  const current = today?.current
  label($('#when'), fullDate(d.date))
  $('#temp').innerHTML = Math.round(convert(current?.temperature_2m ?? d.t)) + '<span>' + unit() + '</span>'
  const desc = current ? condition(current.weather_code) : 'Daily mean'
  $('#condition').innerHTML =
    desc +
    '<small>' +
    (current
      ? (data.stale ? 'Saved ' : '') + current.time.slice(11) + ' local'
      : d.era
        ? 'ERA5 estimate'
        : 'Model history') +
    '</small>'
  const mins = Math.round(states[index].length * 60)
  $('#facts').innerHTML = [
    ['Low', temp(d.low)],
    ['High', temp(d.high)],
    ['Precip.', metric ? d.rain.toFixed(1) + ' mm' : (d.rain / 25.4).toFixed(2) + ' in'],
    ['Daylight', Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm'],
  ]
    .map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>')
    .join('')
  const cooler = data.days.filter((row) => row.high < d.high).length
  const warmer = data.days.filter((row) => row.high > d.high).length
  const note =
    cooler === 0
      ? 'No lower high in the past year.'
      : warmer === 0
        ? 'No higher high in the past year.'
        : cooler < 10
          ? cooler === 1
            ? 'Only one day had a lower high.'
            : 'Only ' + cooler + ' days had lower highs.'
          : warmer < 10
            ? warmer === 1
              ? 'Only one day had a higher high.'
              : 'Only ' + warmer + ' days had higher highs.'
            : 'Warmer than ' + Math.round((100 * cooler) / 364) + '% of the past year’s highs.'
  $('#insight').classList.toggle('partial', !data.full)
  label(
    $('#insight'),
    !data.full
      ? 'Partial year · ' + data.days.length + ' days available.'
      : phone.matches && index === data.days.length - 1
        ? 'Drag the rim to explore the past year.'
        : note,
  )
  label($('#hubDay'), dayName(d.date))
  label($('#hubYear'), d.date.slice(0, 4))
  $('#plot').setAttribute('aria-valuenow', index + 1)
  $('#plot').setAttribute('aria-valuetext', fullDate(d.date) + ', ' + temp(d.low) + ' to ' + temp(d.high))
  if (!paint) return
  scene.paint(states[index], dark)
  scene.atmosphere(performance.now(), reduced.matches)
  draw()
}
function draw() {
  if (!data) return
  viz.draw({
    geo,
    index,
    p,
    q,
    week,
    results,
    guess,
    revealed,
    convert,
    model,
    focusDay,
    modelName: methods[model].name,
    reference: data.era ? 'ERA5' : 'Model',
  })
}
function setDay(i) {
  const next = (i + data.days.length) % data.days.length
  if (index === next) return
  index = next
  showDay()
  if (!playing && !drag) prepare()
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
  } else if (data) prepare()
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
  if (!data || p > 0.001 || e.button || drag) return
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
  prepare()
}
function animate(t) {
  if (visible && data && !document.hidden && p < 1) {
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
}
function prepare() {
  const next = lesson(data.samples, data.days[index].date)
  const target = next.rows.at(-1)
  if (selected?.rows.at(-1) === target) return
  selected = next
  focusDay = next.count - 1
  week = selected.rows.slice(-8)
  revealed = false
  guess = week.at(-2).t
  challenge()
  apply()
}
function challenge() {
  const target = week.at(-1)
  const yesterday = week.at(-2).t
  label(
    $('#challenge'),
    escapeName(data.place.place) +
      ' averaged ' +
      degrees(yesterday) +
      ' on ' +
      dayName(week.at(-2).date) +
      '. Predict the daily mean for ' +
      fmtDate(target.date, { month: 'short', day: 'numeric', year: 'numeric' }) +
      '.',
  )
  const range = $('#slider')
  const center = Math.round(convert(yesterday))
  range.min = center - (metric ? 15 : 27)
  range.max = center + (metric ? 15 : 27)
  range.step = 0.1
  range.value = convert(guess).toFixed(1)
  if (!revealed && guess !== yesterday) guess = metric ? +range.value : (+range.value - 32) / 1.8
  rangeValue()
  label($('#guess .limits span'), range.min + '°')
  label($('#guess .limits span:last-child'), range.max + '°')
  $('#guess').hidden = revealed
  $('#challenge').hidden = revealed
  $('#result').hidden = !revealed
  if (revealed) {
    const gap = delta(Math.abs(guess - target.t)),
      base = delta(Math.abs(yesterday - target.t))
    const winner =
      gap.toFixed(1) === base.toFixed(1)
        ? 'A tie with yesterday.'
        : gap < base
          ? 'You beat yesterday.'
          : 'Yesterday was closer.'
    $('#result').innerHTML =
      '<strong>' +
      winner +
      '</strong><p>' +
      dayName(target.date) +
      ' averaged ' +
      degrees(target.t) +
      ' (' +
      (data.era ? 'ERA5' : 'Open-Meteo') +
      '). You predicted ' +
      degrees(guess) +
      ', off by ' +
      gap.toFixed(1) +
      '°. Repeating yesterday missed by ' +
      base.toFixed(1) +
      '°.</p><p>Repeating yesterday is called <b>persistence</b>. Can a different model beat it over ' +
      selected.count +
      ' days?</p><a class="advance" data-ph-event="nav_clicked" data-ph-target="experiment" data-ph-placement="clock" href="#experiment">Compare five models <span>↓</span></a><button class="again">Another day</button>'
    $('#result a').onclick = () => {
      if (results.h !== 1) {
        $('#ahead input[value="1"]').checked = true
        apply()
      }
      if (focusDay !== selected.count - 1) inspectDay(selected.count - 1)
    }
    $('.again').onclick = () => {
      const j =
        selected.rows.length === 38 ? data.samples.length - 1 : Math.max(37, selected.rows.length - 15)
      const newIndex = data.days.findIndex((d) => d.date === data.samples[j - 1].date)
      setDay(newIndex < 0 || newIndex === index ? data.days.length - 1 : newIndex)
      $('#slider').focus({ preventScroll: true })
    }
  }
}
function rangeValue() {
  label($('#value'), degrees(guess))
  $('#slider').setAttribute('aria-valuetext', degrees(guess))
}
$('#slider').oninput = (e) => {
  const n = +e.target.value
  guess = metric ? n : (n - 32) / 1.8
  rangeValue()
  draw()
}
$('#guess').onsubmit = (e) => {
  e.preventDefault()
  revealed = true
  challenge()
  draw()
  if (!reduced.matches)
    $('#result').animate(
      [
        { opacity: 0, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 230, easing: 'cubic-bezier(.23,1,.32,1)' },
    )
  $('#result a').focus({ preventScroll: true })
  $('#predict').scrollIntoView({ block: 'start' })
}
let model = 'average',
  focusDay,
  example
const modelRows = {}
const degrees = (t) => convert(t).toFixed(1) + unit()
const miss = (t) => delta(t).toFixed(2) + unit()
for (const [key, method] of Object.entries(methods)) {
  const row = document.createElement('label')
  row.className = 'columns'
  row.innerHTML =
    '<input type="radio" name="model" value="' +
    key +
    '"><span>' +
    method.name +
    '<small>' +
    method.rule +
    '</small></span><span class="estimate"></span><span class="score"></span>'
  row.querySelector('input').checked = key === model
  $('#models').append(row)
  modelRows[key] = row
}
$('#models').onchange = (e) => {
  model = e.target.value
  renderModel()
}
$('#ahead').onchange = apply
$('#window').oninput = () => {
  adjustWindow(selected.rows, results, +$('#window').value)
  showScores()
}

function apply() {
  if (!selected) return
  const h = +$('#ahead input:checked').value
  const window = +$('#window').value
  results = evaluate(selected.rows, selected.count, h, window)
  showScores()
}
function showScores() {
  const { tests, window } = results

  label($('#length'), window + (window === 1 ? ' day' : ' days'))
  label(
    modelRows.average.querySelector('small'),
    window === 1 ? 'Use the last day' : 'Average the last ' + window + ' days',
  )
  label(
    $('#question'),
    escapeName(data.place.place) +
      ' · ' +
      tests.length +
      ' daily means through ' +
      fmtDate(tests.at(-1).date, { month: 'short', day: 'numeric', year: 'numeric' }) +
      '. Drag the chart to pick a day.',
  )
  for (const [key, row] of Object.entries(modelRows)) {
    label(row.querySelector('.score'), miss(results.scores[key]))
  }
  renderModel()
}
function renderModel() {
  const { h, window } = results
  const method = methods[model]
  $('#tune').hidden = model !== 'average'
  label($('#modelName'), method.name)
  label($('#how'), method.explain)
  // This is separate from the retrospective evaluation. Never fit on today's partial daily mean.
  const recent = data.days.slice(0, -1).slice(-180)
  const last = recent.at(-1).date
  const today = data.weather?.outlook[0].date
  const valid =
    today &&
    !data.stale &&
    shiftDate(last, 1) === today &&
    new Intl.DateTimeFormat('sv-SE', { timeZone: data.weather.timezone }).format() === today
  $('#forward').hidden = !valid
  if (valid) {
    const upcoming = predictions(
      recent.map((d) => d.t),
      h,
      window,
    )[model]
    label(
      $('#forecastDate'),
      (h === 1 ? 'Today’s forecast' : 'Forecast') + ' · ' + dayName(shiftDate(last, h)),
    )
    label($('#origin'), method.name + ' · Daily mean using data through ' + dayName(last))
    label($('#future'), degrees(upcoming))
  }
  inspectDay(focusDay)
}
function inspectDay(i, dragging = false) {
  focusDay = i
  const { tests, scores } = results
  const row = tests[i]
  const pred = row.pred[model]
  const source = data.era ? 'ERA5' : 'Open-Meteo'
  label($('#targetDate'), dayName(row.date))
  for (const [key, el] of Object.entries(modelRows)) {
    label(el.querySelector('.estimate'), degrees(row.pred[key]))
    el.querySelector('input').ariaLabel =
      methods[key].name +
      ', ' +
      dayName(row.date) +
      ' forecast ' +
      degrees(row.pred[key]) +
      ', average miss ' +
      miss(scores[key])
  }
  const gap = Math.abs(pred - row.t)
  const note =
    dayName(row.cutoff) +
    ' → ' +
    dayName(row.date) +
    ' · ' +
    (delta(gap) < 0.05 ? 'Within 0.05°' : delta(gap).toFixed(1) + '° too ' + (pred > row.t ? 'warm' : 'cold'))
  label($('#reading'), note)
  inspect.setAttribute('aria-valuenow', i + 1)
  inspect.setAttribute('aria-valuemax', tests.length)
  inspect.setAttribute(
    'aria-valuetext',
    note + ', ' + source + ' ' + degrees(row.t) + ', ' + methods[model].name + ' forecast ' + degrees(pred),
  )
  draw()
  if (dragging) return
  showWinners(row, scores, tests.length)
  updateNotebook(i, row, pred, source)
}
function showWinners(row, scores, count) {
  const names = Object.keys(methods)
  const daily = Object.fromEntries(names.map((k) => [k, Math.abs(row.pred[k] - row.t)]))
  const winners = (values) => {
    const best = miss(Math.min(...Object.values(values)))
    return names.filter((k) => miss(values[k]) === best)
  }
  const dayBest = winners(daily),
    overall = winners(scores)
  const describe = (keys) =>
    keys.length === 1
      ? methods[keys[0]].name
      : keys.length === 2
        ? keys.map((k) => methods[k].name).join(' and ')
        : keys.length + ' models'
  label(
    $('#verdict'),
    describe(dayBest) +
      (dayBest.length === 1 ? ' came closest' : ' tied') +
      ' on ' +
      dayName(row.date) +
      ' (' +
      miss(daily[dayBest[0]]) +
      ' off). Over ' +
      count +
      ' days, ' +
      describe(overall) +
      (overall.length === 1 ? ' had' : ' tied for') +
      ' the smallest average miss (' +
      miss(scores[overall[0]]) +
      ').' +
      (count < 30 ? ' Too few dates to draw a firm conclusion.' : ''),
  )
}
function updateNotebook(i, row, pred, source) {
  const { tests, scores, h } = results
  example = notebook(selected.rows, results, model, i, metric)
  label($('#notebookHeading'), methods[model].name + ' in Python')
  const history = selected.rows.slice(0, selected.rows.length - tests.length + i - h + 1).slice(-180)
  const last = degrees(history.at(-1).t)
  const calculations = {
    persistence:
      'The last daily mean was ' +
      last +
      '. Use it as the forecast, even when the target is several days away.',
    average:
      'Take the mean of the last ' +
      results.window +
      (results.window === 1 ? ' day' : ' days') +
      ' ending at ' +
      last +
      '. Each day gets the same weight.',
    smooth:
      'Start with the oldest temperature. On the last update, give ' +
      last +
      ' a weight of 35% and the previous estimate 65%.',
    linear:
      'Fit a line to ' +
      (history.length - h) +
      ' pairs of temperatures ' +
      h +
      (h === 1 ? ' day' : ' days') +
      ' apart. Enter ' +
      last +
      ' as the most recent temperature.',
    analog:
      'Search for sequences like ' +
      history
        .slice(-3)
        .map((d) => degrees(d.t))
        .join(', ') +
      '. Average the outcomes of the five closest matches.',
  }
  label($('#recipe'), calculations[model])

  label(
    $('#inputs'),
    'The list temps holds ' +
      source +
      ' daily means for ' +
      escapeName(data.place.place) +
      ' in Celsius, oldest first. For ' +
      dayName(row.date) +
      ', use up to 180 days through ' +
      dayName(row.cutoff) +
      '.',
  )
  label($('#answer'), dayName(row.date) + ' forecast  ' + degrees(pred))
  label($('#error'), tests.length + '-day MAE  ' + miss(scores[model]))
  code($('#python'), example.model)
  code($('#scoreCode'), example.score)
  label($('#copyStatus'), '')
  $('#manual').hidden = true
}
function code(el, source) {
  if (el.textContent === source) return
  // Highlight the fixed Python examples, never a location or input from a visitor.
  el.innerHTML = source.replace(
    /\b(from|import|def|return|if|for|in|not|[0-9]+)\b/g,
    (word) => '<span class="' + (/^[0-9]/.test(word) ? 'number' : 'keyword') + '">' + word + '</span>',
  )
}
$('#copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(example.source)
    label($('#copyStatus'), 'Copied with daily means.')
  } catch {
    const area = $('#manual')
    area.value = example.source
    area.hidden = false
    area.focus()
    area.select()
    label($('#copyStatus'), 'Code selected. Use Copy.')
  }
}
const inspect = $('#inspect')
// Let vertical swipes scroll without changing the selected date. During a drag,
// update the comparison at most once per frame and defer the notebook until release.
let gesture, inspectFrame
inspect.onpointerdown = (e) => {
  if (e.button || gesture) return
  inspect.setPointerCapture(e.pointerId)
  gesture = {
    id: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    box: inspect.getBoundingClientRect(),
    start: focusDay,
  }
}
function dayAt(x) {
  const { left, width } = gesture.box
  return Math.round(clamp((x - left) / width) * (results.tests.length - 1))
}
inspect.onpointermove = (e) => {
  if (gesture?.id !== e.pointerId) return
  if (!gesture.horizontal) {
    const dx = Math.abs(e.clientX - gesture.x)
    if (dx < 5 || dx < Math.abs(e.clientY - gesture.y)) return
    gesture.horizontal = true
  }
  gesture.day = dayAt(e.clientX)
  if (!inspectFrame)
    inspectFrame = requestAnimationFrame(() => {
      inspectFrame = 0
      if (gesture.day !== focusDay) inspectDay(gesture.day, true)
    })
}
function finishGesture(day) {
  cancelAnimationFrame(inspectFrame)
  inspectFrame = 0
  gesture = null
  inspectDay(day)
}
inspect.onpointerup = (e) => {
  if (gesture?.id === e.pointerId) finishGesture(dayAt(e.clientX))
}
inspect.onlostpointercapture = (e) => {
  if (gesture?.id === e.pointerId) finishGesture(gesture.start)
}
inspect.onkeydown = (e) => {
  const last = results.tests.length - 1
  const next = {
    ArrowLeft: focusDay - 1,
    ArrowDown: focusDay - 1,
    ArrowRight: focusDay + 1,
    ArrowUp: focusDay + 1,
    Home: 0,
    End: last,
    PageUp: focusDay + 7,
    PageDown: focusDay - 7,
  }[e.key]
  if (next != null) {
    e.preventDefault()
    inspectDay(Math.max(0, Math.min(last, next)))
  }
}
$('#units').onclick = () => {
  metric = !metric
  document.body.classList.toggle('metric', metric)
  $('#units').ariaLabel = 'Switch to ' + (metric ? 'Fahrenheit' : 'Celsius')
  if (data) {
    challenge()
    apply()
    resize()
    showDay()
  }
}
$('#theme').onclick = () => {
  dark = !dark
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  resize()
}
let topBar, slot, diameter
function resize() {
  if (!data) return
  topBar = $('header').offsetHeight
  diameter = $('.plate').offsetWidth
  slot = Math.min(innerHeight * 0.35, 278, diameter * 0.77)
  $('#story').style.setProperty('--chart-height', slot + 'px')
  const space = document.querySelector('#explore').offsetHeight + diameter + 8
  const gap = Math.max(6, document.documentElement.clientHeight - topBar - space - 132)
  $('figcaption').style.setProperty('--gap', gap + 'px')
  $('#scene').style.setProperty('--scene-h', space + gap + 86 + 'px')
  scene.size(phone.matches)
  scene.paint(states[index], dark)
  scene.atmosphere(performance.now(), reduced.matches)
  viz.setup(geo, metric, dark)
  scroll(true)
}
function stageHeight() {
  return $('#instrument').offsetHeight + 55
}
function scroll(force = false) {
  if (!data) return
  const mobile = phone.matches
  const delta = $('#predict').getBoundingClientRect().top - topBar
  const last = $('#experiment').getBoundingClientRect().top - topBar
  const room = innerHeight - topBar
  const height = stageHeight()
  const progress = mobile ? (height - delta) / (height - slot - 4) : (0.92 * room - delta) / (0.61 * room)
  const next = mobile ? (slot + room * 0.24 - last) / (room * 0.235) : (0.84 * room - last) / (0.54 * room)
  const np = reduced.matches ? +(progress > (mobile ? 0 : 0.5)) : smooth(progress)
  const nq = reduced.matches ? +(next > 0.5) : smooth(next)
  visible = delta > 0
  if (!force && p === np && q === nq) return
  p = np
  q = nq
  if (p > 0 && playing) play(false)
  const teaching = p > 0.001
  inspect.hidden = q < 0.99
  $('#reading').hidden = q < 0.99
  const stage = $('#instrument')
  stage.classList.toggle('teaching', teaching)
  stage.style.setProperty('--reveal', p)
  const travel = mobile ? (slot / 2 - diameter * 0.52 - 8) * p : 0
  const zoom = mobile ? Math.min(1, slot / (diameter * 0.71)) : 1
  $('.plate').style.transform =
    'translateY(' + (travel + (1 - zoom) * diameter * 0.52 * p) + 'px) scale(' + (1 - p * (1 - zoom)) + ')'
  $('#scene').style.opacity = 1 - p
  $('#hub').style.opacity = 1 - Math.min(1, p * 2.6)
  $('figcaption').style.opacity = 1 - Math.min(1, p * 3)
  $('#transport').inert = teaching

  $('.next').style.opacity = mobile ? 1 - clamp((height - delta) / 18) : 1 - clamp(p * 3)
  $('.next').inert = teaching
  plot.style.pointerEvents = teaching ? 'none' : 'auto'
  plot.tabIndex = teaching ? -1 : 0
  plot.setAttribute('role', teaching ? 'img' : 'slider')
  plot.setAttribute(
    'aria-label',
    q > 0.5
      ? 'Daily mean and rolling forecasts'
      : teaching
        ? 'Previous seven daily mean temperatures'
        : 'Weather clock, day of the year',
  )
  draw()
}
let frame
window.addEventListener('pageshow', () => {
  if (data) scroll(true)
})
addEventListener(
  'scroll',
  () => {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        scroll()
      })
  },
  { passive: true },
)
let resizeFrame
addEventListener('resize', () => {
  if (resizeFrame) return
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0
    resize()
  })
})
reduced.onchange = () => {
  if (playing) play(false)
  resize()
}
load(places[0])
requestAnimationFrame(animate)
