import {
  chapters,
  lessonErrors,
  predictionCode,
  comparisonCode,
  samplingCode,
  correlationCode,
} from './notebook.mjs?v=7'
import { evaluation, evaluate, matchedDays, score, leads } from './verification.mjs?v=3'
import { mean, sd, describe, regression, models, backtest, sampleMeans } from './analysis.mjs'
import { monthNames, wheelOffset, wheel, marker, histogram, series, scatter, fan } from './charts.mjs?v=4'
import {
  forecast,
  condition,
  ensemble,
  locations,
  shiftDate,
  historyFor,
  climateFor,
  nearDate,
  previousRuns,
} from './live.mjs?v=3'

const $ = (selector) => document.querySelector(selector)
const main = $('#main')
let archiveJob,
  archiveRequest,
  selectedDay,
  lookAhead = 3,
  band = 80
const routes = ['explore', 'forecast', 'accuracy', 'models', 'lessons', 'methods']
let page,
  days,
  year,
  metric = false,
  index = 364,
  comparison = 'month'
let coverage = 80,
  horizon = 1,
  count = 90,
  selectedModel,
  lesson = 'predict',
  ruleChoice,
  round,
  guess,
  lag = 1,
  adjust = false
let fanIndex = 1
let draws,
  size = 1,
  live,
  request,
  error = '',
  metricKey = 't'
const temp = (c) => (metric ? c : c * 1.8 + 32)
const delta = (c) => (metric ? c : c * 1.8)
const unit = () => (metric ? '°C' : '°F')
const f = (x, n = 1) => (Number.isFinite(x) ? x.toFixed(n) : '—')
const degree = (c) => (Number.isFinite(c) ? f(temp(c)) + unit() : '—')
const wind = (v) => (Number.isFinite(v) ? (metric ? f(v) + ' km/h' : f(v / 1.609344) + ' mph') : '—')
const rain = (v) =>
  Number.isFinite(v)
    ? metric
      ? f(v) + ' mm'
      : v > 0 && v / 25.4 < 0.005
        ? '&lt;0.01 in'
        : f(v / 25.4, 2) + ' in'
    : '—'
const dateText = (date, options = { month: 'short', day: 'numeric', year: 'numeric' }) =>
  new Date(date).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' })
const escapeHTML = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const width = (sel) => Math.max(245, Math.floor($(sel).clientWidth))
const group = (id, label, options, active) =>
  `<div id="${id}" class="seg" role="group" aria-label="${label}">${options
    .map(([key, text]) => `<button data-value="${key}" aria-pressed="${key == active}">${text}</button>`)
    .join('')}</div>`
const summary = (pairs) =>
  `<dl>${pairs.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`
const initial = { place: 'New York, NY', zip: '10001', latitude: 40.7484, longitude: -73.9967 }
let place = initial
let reference,
  verified,
  status,
  verificationError = false,
  loadingRuns = false
const openMeteo = '<a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>'
function citySelector({ short = false } = {}) {
  const fullName = escapeHTML(place.place) + (place.zip ? ' · ' + place.zip : '')
  const label = short ? escapeHTML(place.place.split(',')[0]) : fullName
  return `<button type="button" id="searchPlace" class="location ph-no-capture" aria-haspopup="dialog" aria-controls="search"
    aria-label="${fullName}, change city or US ZIP" title="Change city or US ZIP">
    <span>${label}</span>
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
  </button>`
}
const heading = (title) =>
  `<div class="pagehead"><h1>${title}</h1>${citySelector()}</div>`
const select = (id, label, list, value) =>
  `<label>${label} <select id="${id}">${list.map(([k, v]) => `<option value="${k}" ${k == value ? 'selected' : ''}>${v}</option>`).join('')}</select></label>`

const search = $('#search')
const field = $('#query')
let searchRequest
function choosePlace(p) {
  if (search.open) search.close()
  if (page === 'methods' || ['#climate', '#audit', '#ensemble', '#distribution'].includes(location.hash)) {
    history.replaceState(null, '', '#' + (page === 'methods' ? 'explore' : page))
  }
  window.scrollTo(0, 0)
  load(p)
}
function openSearch() {
  field.value = ''
  const matches = $('#matches')
  matches.innerHTML = '<p class="note">Search cities worldwide or use a five-digit US ZIP code.</p>'
  const prior = Array.from(recentPlaces.values())
    .reverse()
    .filter((row) => row.location !== place)
  if (prior.length) {
    matches.innerHTML +=
      '<p class="note">Earlier in this tab</p>' +
      prior
        .map(({ location }) => '<button>' + escapeHTML(location.place) + '<span>↗</span></button>')
        .join('')
    matches.querySelectorAll('button').forEach((b, i) => (b.onclick = () => choosePlace(prior[i].location)))
  }
  search.showModal()
  field.focus()
}
field.oninput = () => {
  searchRequest?.abort()
  $('#matches').textContent = ''
}
$('#close').onclick = () => search.close()
search.onclose = () => {
  // Native close events are queued. A new search may already be open.
  if (search.open) return
  searchRequest?.abort()
  // Weather may have finished loading and replaced the button while the dialog was open.
  if (document.activeElement === document.body || search.contains(document.activeElement))
    $('#searchPlace')?.focus({ preventScroll: true })
}
$('#lookup').onsubmit = async (e) => {
  e.preventDefault()
  searchRequest?.abort()
  const current = new AbortController()
  searchRequest = current
  const box = $('#matches')
  if (field.value.trim().length < 2) {
    box.textContent = 'Enter a city name or a five-digit US ZIP.'
    return
  }
  box.textContent = 'Finding places…'
  try {
    const options = await locations(
      field.value,
      AbortSignal.any([current.signal, AbortSignal.timeout(12000)]),
    )
    if (current !== searchRequest || current.signal.aborted) return
    if (!options.length) {
      box.textContent = 'No match. Try the city name alone, or enter a five-digit US ZIP.'
      return
    }

    if (options.length === 1) return choosePlace(options[0])
    box.innerHTML = options
      .map(
        (p) =>
          `<button>${escapeHTML(p.place)}<span>${f(p.latitude, 2)}°, ${f(p.longitude, 2)}°</span></button>`,
      )
      .join('')
    Array.from(box.children).forEach((button, i) => (button.onclick = () => choosePlace(options[i])))
  } catch (e) {
    if (!current.signal.aborted)
      box.textContent = e.message === 'ZIP code not found.' ? e.message : 'Search unavailable. Try again.'
  }
}

const dailyHistoryLimit =
  'Open-Meteo’s daily history limit has been reached. Try again tomorrow. Current weather and Forecast are still available.'
const signalFor = (controller) => AbortSignal.any([controller.signal, AbortSignal.timeout(35000)])
async function load(next, refresh = false) {
  request?.abort()
  const controller = new AbortController()
  request = controller
  const same = next === place && refresh
  if (!Array.isArray(reference)) reference = null
  loadingRuns = false
  verificationError = false
  if (!same) {
    place = next
    live = days = year = reference = verified = round = guess = draws = ruleChoice = null
    index = 364
    fanIndex = 1
  }
  error = ''
  status = 'Updating conditions…'
  render()
  let data
  try {
    data = await forecast(place, signalFor(controller))
    if (controller !== request) return
    data.received = Date.now()
    live = data
    status = 'Loading daily history…'
    if (days && days.at(-1).date !== shiftDate(data.outlook[0].date, -8)) {
      days = verified = year = null
      index = 364
    }
  } catch (e) {
    if (controller !== request) return
    error = live
      ? 'Refresh failed. Showing the previous estimate at the time below.'
      : 'Could not reach the forecast service. Check your connection and retry.'
    status = ''
    if (page === 'accuracy') audit()
    else render()
    return
  }
  if (page === 'accuracy') updateLocalTime()
  else if (!same || !days) render()
  if (same && days) {
    year = recentYear(days, data)
    status = ''
    if (page === 'explore' || page === 'forecast') render()
    if (page === 'accuracy') audit()
    return
  }
  if (['forecast', 'methods'].includes(page)) {
    remember(place, recentPlaces.get(placeKey(place))?.archive, data.timezone)
    status = ''
    return
  }
  await loadHistory(data, controller)
}

async function loadHistory(data, controller) {
  const recent = recentPlaces.get(placeKey(place))
  let archive
  try {
    archive = await historyFor(data, signalFor(controller), recent)
  } catch (cause) {
    if (controller !== request) return
    status = ''
    error = cause.limit === 'daily'
      ? dailyHistoryLimit
      : 'Daily history is unavailable. Current weather and the forecast are still available.'
    if (page === 'accuracy') audit()
    else render()
    return
  }
  if (controller !== request) return
  if (recent?.timezone === data.timezone && recent.climate) reference = recent.climate
  remember(place, archive, data.timezone)
  days = archive
  year = recentYear(days, data)
  draws = round = guess = ruleChoice = verified = null
  lesson = 'predict'
  status = ''
  if (!['forecast', 'methods', 'accuracy'].includes(page)) render()
  if (page === 'accuracy') audit()
  if (['#climate', '#distribution', '#audit', '#ensemble'].includes(location.hash))
    $(location.hash)?.scrollIntoView()
}
function recentYear(archive, data) {
  const recent = [...data.history.slice(-7), data.outlook[0]]
  const result = archive.slice(-357).concat(recent)
  if (
    result.length !== 365 ||
    result.some(
      (d, i) =>
        d.date !== shiftDate(data.outlook[0].date, i - 364) ||
        ![d.high, d.low, d.t, d.rain, d.wind].every(Number.isFinite),
    )
  )
    return null
  return result
}
const climateObserver = 'IntersectionObserver' in window && new IntersectionObserver((entries) => {
  if (entries.some((e) => e.isIntersecting && e.target === $('#climate'))) {
    climateObserver.disconnect()
    loadClimate()
  }
}, { rootMargin: '150px' })
async function loadClimate() {
  if (!live || reference !== null) return
  const current = request
  reference = 'loading'
  try {
    const rows = await climateFor(live, signalFor(current))
    if (request !== current) return
    reference = rows
    const recent = recentPlaces.get(placeKey(place))
    if (recent && rows.length) recent.climate = rows
  } catch {
    if (request !== current) return
    reference = 'error'
  }
  if ($('#climate')) climate()
}
async function loadEnsemble() {
  if (!live || live.members !== undefined || live.fetching) return
  const data = live
  data.fetching = true
  try {
    data.members = await ensemble(data, signalFor(request))
  } catch {
    data.members = null
  }
  if (live === data && $('#ensemble')) showFan()
}
async function checkGFS() {
  if (!days || verified || loadingRuns || verificationError || status) return
  const current = request
  loadingRuns = true
  try {
    const pairs = await previousRuns(live, days, signalFor(current))
    if (request !== current) return
    verified = pairs
  } catch {
    if (request !== current) return
    verificationError = true
  }
  if (request === current) {
    loadingRuns = false
    if ($('#audit')) audit()
  }
}
function updated() {
  if (!live) return ''
  const [localDate, time] = live.current.time.split('T')
  const when = page === 'forecast' ? dateText(localDate, { month: 'short', day: 'numeric' }) + ' · ' : ''
  const retry = error && error !== dailyHistoryLimit && !status ? '<button data-refresh>Retry</button>' : ''
  return `<div class="updated">${openMeteo} estimate · ${when}${escapeHTML(time)} local ${retry}</div>`
}
function currentReading() {
  const c = live.current
  const d = live.outlook[0]
  return `<div class="value">${f(temp(c.temperature_2m))}<span>${unit()}</span><small>Now</small></div>
  <p>${condition(c.weather_code)} · Feels like ${degree(c.apparent_temperature)}</p>
  ${summary([
    ['Today’s low', degree(d.low)],
    ['High', degree(d.high)],
    ['Humidity', Number.isFinite(c.relative_humidity_2m) ? c.relative_humidity_2m + '%' : '—'],
    ['Wind', wind(c.wind_speed_10m)],
  ])}
  <p class="note">Recent precipitation · ${rain(c.precipitation)}</p>
  ${updated()}`
}

function waiting() {
  main.innerHTML = `<section class="waiting"><h1>${citySelector()}</h1>
    ${live ? `<div id="reading">${currentReading()}</div>` : ''}
    <p role="status">${status || error || 'This location has incomplete daily records.'}</p>
    ${!status && (!live || !error) ? '<button class="btn" data-refresh>Retry</button>' : ''}</section>`
}

function explore() {
  main.innerHTML = `<div class="hero">
    <div class="intro">
      <div class="eyebrow ph-no-capture">${escapeHTML(place.place.split(', ').slice(1).join(', ') || 'Weather')} ${place.zip ? ' / ' + place.zip : ''}</div>
      <h1>${citySelector({ short: true })}</h1>
      <div class="datebar">
        <label class="date"><span id="dateLabel"></span><input type="date" id="date" aria-label="Archive date" min="${year[0].date}" max="${year.at(-1).date}"></label>
        <button id="today">Reset date</button>
      </div>
      <div id="reading" aria-live="polite"></div>
    </div>
    <figure>
      <div id="dial" role="slider" tabindex="0" aria-label="Day of the past year" aria-valuemin="1" aria-valuemax="365">${wheel(year, index, metric)}</div>
      <figcaption class="legend"><span class="ranges">Low to high</span><span class="line">7-day mean</span><span class="water">Precipitation</span></figcaption>
      <p class="hint">Select a day on the wheel. The dot marks its mean temperature.</p>
    </figure>
  </div>
  <section id="climate"></section>
  <section id="distribution">
    <div class="sectionhead"><h2>Daily mean temperatures</h2><div id="window"></div></div>
    <div class="split"><div><div id="hist"></div><p class="note" id="histnote"></p></div><div id="context"></div></div>
    <div id="records"></div>
  </section>
  <section>
    <div class="sectionhead"><h2>Two days in a row</h2><span class="note">Precipitation · Past year</span></div>
    <div id="transitions" class="split"></div>
  </section>
  <section id="recentWeather">
    <div class="sectionhead"><h2>Past ${live.history.length} days</h2>${select(
      'metric',
      'Show',
      Object.entries(metrics).map(([k, v]) => [k, v[0]]),
      metricKey,
    )}</div>
    <div id="history"></div>
    <details><summary>Daily values from the Open-Meteo forecast model</summary>${table(live.history, true)}</details>
  </section>
  ${comparisonPlaces().length > 1 ? '<section id="comparisonGrid"><div class="sectionhead"><h2>Places you’ve viewed</h2></div><div id="cities" class="ph-no-capture"></div></section>' : ''}`
  const dial = $('#dial')
  dial.onpointerdown = (e) => {
    if (e.pointerType === 'mouse') dial.setPointerCapture(e.pointerId)
  }
  dial.onpointermove = (e) => {
    if (dial.hasPointerCapture(e.pointerId) && e.pointerType === 'mouse') selectPoint(e)
  }
  dial.onkeydown = (e) => {
    const next = {
      ArrowRight: index + 1,
      ArrowUp: index + 1,
      ArrowLeft: index - 1,
      ArrowDown: index - 1,
      Home: 0,
      End: 364,
    }
    if (Object.hasOwn(next, e.key)) {
      e.preventDefault()
      pick(next[e.key])
    }
  }
  dial.onclick = selectPoint
  function selectPoint(e) {
    const box = $('.wheel').getBoundingClientRect()
    const x = e.clientX - box.left - box.width / 2,
      y = e.clientY - box.top - box.height / 2
    if (Math.hypot(x, y) < box.width * 0.08) return
    const day = Math.floor(((Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1) * 365)
    const target = (day + wheelOffset(year)) % 365
    if (index !== target) pick(target)
  }
  $('#date').onchange = (e) => pick(year.findIndex((d) => d.date === e.target.value))
  $('#today').onclick = () => pick(364)
  pick(index)
  transitions()
  historyPlot()
  if ($('#cities')) cityGrid()
  if (reference === null) {
    if ('IntersectionObserver' in window) climateObserver.observe($('#climate'))
    else loadClimate()
  }
}

function pick(i) {
  if (i >= 0 && i < year.length) index = i
  const d = year[index],
    month = monthNames[+d.date.slice(5, 7) - 1]
  $('#dial').setAttribute('aria-valuenow', index + 1)
  $('#dial').setAttribute('aria-valuetext', dateText(d.date) + ' · ' + degree(d.t))
  const today = index === 364
  $('#dateLabel').closest('.datebar').classList.toggle('past', !today)
  $('#date').value = d.date
  $('#dateLabel').textContent = dateText(d.date, {
    weekday: 'short',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
  $('#marker').innerHTML = marker(year, index)
  const monthly = year.filter((row) => row.date.slice(5, 7) === d.date.slice(5, 7))
  const warmer = monthly.filter((r) => r.t > d.t).length
  const cooler = monthly.filter((r) => r.t < d.t).length
  const extreme = warmer === 0 ? 'warmest' : cooler === 0 ? 'coldest' : null
  const tied = warmer + cooler < monthly.length - 1
  const diff = d.t - mean(monthly.map((r) => r.t))
  $('#reading').innerHTML = today
    ? currentReading()
    : `<div class="value">${f(temp(d.t))}<span>${unit()}</span><small>Daily mean</small></div>
    <p>${
      extreme
        ? `${tied ? 'Tied for the' : 'The'} ${extreme} ${month} day in this window.`
        : Math.abs(delta(diff)) < 0.05
          ? `Within 0.1${unit()} of the ${month} mean.`
          : `${f(Math.abs(delta(diff)))}${unit()} ${diff < 0 ? 'below' : 'above'} the ${month} mean.`
    }</p>
    ${summary([
      ['Low', degree(d.low)],
      ['High', degree(d.high)],
      ['Precipitation', rain(d.rain)],
      ['Mean wind', wind(d.wind)],
    ])}
    <div class="updated">${index < 357 ? 'ERA5 via' : 'Model history via'} ${openMeteo}</div>`
  $('#window').innerHTML = group(
    'comparison',
    'Comparison window',
    [
      ['month', month],
      ['year', 'Full year'],
    ],
    comparison,
  )
  const recordsOpen = $('#records details')?.open
  $('#records').innerHTML =
    `<details><summary>Daily records for ${month} · ${monthly.length} days</summary>${table(monthly)}</details>`
  $('#records details').open = !!recordsOpen
  distribution()
  climate()
}

function distribution() {
  const d = year[index],
    month = monthNames[+d.date.slice(5, 7) - 1]
  const xs = year
    .filter((row) => comparison === 'year' || row.date.slice(5, 7) === d.date.slice(5, 7))
    .map((r) => r.t)
  const { m, s, below, equal, rank, z } = describe(xs, d.t)
  $('#hist').innerHTML = histogram(xs.map(temp), temp(d.t), width('#hist'), '°', xs.length > 31 ? 26 : 12)
  $('#histnote').textContent =
    `Days per temperature range · ${comparison === 'year' ? 'Past year' : month + ' dates in the past year'} · ${xs.length} days. Today uses a forecast mean.`
  const explain = $('#context details')?.open
  $('#context').innerHTML = `<h3>${below} of ${xs.length} days were cooler.</h3>
    <p>${equal === 1 ? 'Only the selected day had this mean.' : equal + ' days shared this mean, including the selected day.'} Counting half the ties gives a percentile rank of <strong>${f(rank)}%</strong>.</p>
    ${summary([
      ['Mean', degree(m)],
      ['Std. deviation', f(delta(s)) + unit()],
      ['Z-score', f(z, 2)],
    ])}
    <details><summary>What does the z-score mean?</summary><p>Subtract the group mean from ${degree(d.t)}, then divide by the standard deviation. This day sits ${f(Math.abs(z), 2)} standard deviations ${z < 0 ? 'below' : 'above'} the mean. Switch between ${month} and the full year. Which comparison better describes the season?</p></details>`
  $('#context details').open = !!explain
}

function transitions() {
  const wet = (r) => r.rain > 0
  const label = (d) => (d ? 'wet' : 'dry')
  const bars = [true, false].map((state) => {
    const next = year.slice(1).filter((_, i) => wet(year[i]) === state)
    if (!next.length) return `<p>No ${label(state)} days with a following day.</p>`
    const n = next.filter(wet).length,
      percent = (100 * n) / next.length
    return `<div class="prob"><span>After a ${label(state)} day</span><b>${n} / ${next.length}</b><strong>${f(percent)}%</strong><div><i style="width:${percent}%"></i></div></div>`
  })
  $('#transitions').innerHTML =
    `<div>${bars.join('')}</div><div><h3>Does wet weather persist?</h3><p>Each bar shows the share of days followed by precipitation. A wet day has more than zero recorded precipitation, before rounding.</p><p>These conditional frequencies come from 364 adjacent pairs. Seasons can affect both days.</p></div>`
}

function table(rows, extra = false) {
  return `<div class="scroll" tabindex="0" role="region" aria-label="Daily weather"><table><thead><tr><th>Date</th>${extra ? '<th>Conditions</th>' : ''}<th>Mean</th><th>Low</th><th>High</th><th>Precip.</th><th>Mean wind</th>${extra ? '<th>Humidity</th>' : ''}</tr></thead>
    <tbody>${rows.map((d) => `<tr ${!extra && d.date === year[index].date ? 'class="active"' : ''}><td>${dateText(d.date)}</td>${extra ? `<td>${condition(d.code)}</td>` : ''}<td>${degree(d.t)}</td><td>${degree(d.low)}</td><td>${degree(d.high)}</td><td>${rain(d.rain)}</td><td>${wind(d.wind)}</td>${extra ? `<td>${Number.isFinite(d.humidity) ? d.humidity + '%' : '—'}</td>` : ''}</tr>`).join('')}</tbody></table></div>`
}

function modelLab() {
  const scores = backtest(days, horizon, count, coverage)
  const chosen = scores.find((s) => s.key === selectedModel) ?? scores[0]
  const rows = chosen.rows,
    best = scores[0]
  const span = `${dateText(rows[0].date)} – ${dateText(rows.at(-1).date)}`
  const baseline = scores.find((s) => s.key === 'persistence')
  const gain = baseline.mae ? 100 * (1 - best.mae / baseline.mae) : 0
  main.innerHTML = `${heading('Compare models')}
    <p class="lede">Which model comes closest to the daily mean? All five use 180 days of past temperatures to predict the same dates.</p>
    <div class="filters model-options">${select(
      'horizon',
      'Predict',
      [
        [1, '1 day ahead'],
        [3, '3 days ahead'],
        [7, '7 days ahead'],
      ],
      horizon,
    )}
      ${select(
        'count',
        'Test on',
        [30, 90, 180, 365].map((n) => [n, 'Last ' + n + ' days']),
        count,
      )}
      <span class="note">ERA5 via ${openMeteo} · ${span}</span></div>
    <div class="sectionhead"><h2>Average miss</h2><span class="note">Select a model for details · ${unit()}</span></div>
    <div class="scroll" role="region" aria-label="Model results"><table class="scores"><thead><tr><th>Model</th><th>Mean absolute error ↓</th><th>Bias</th></tr></thead>
    <tbody>${scores
      .map(
        (
          s,
        ) => `<tr class="${s === chosen ? 'active' : ''}"><td><button data-model="${s.key}" aria-controls="modelDetail" aria-pressed="${s === chosen}">${models[s.key][0]}</button></td>
      <td><div class="barcell"><span><i style="width:${(s.mae / (scores.at(-1).mae || 1)) * 100}%"></i></span>${f(delta(s.mae), 2)}°</div></td>
      <td>${f(delta(s.bias), 2)}°</td></tr>`,
      )
      .join('')}</tbody></table></div>
    <p class="result">${best.key === 'persistence' ? 'Repeating the last value has the lowest mean absolute error here.' : `${models[best.key][0]} reduces mean absolute error by ${f(gain)}% compared with repeating the last value.`} Try another horizon to see whether the ranking holds.</p>
    <p class="note">Smaller misses are better. A positive bias means forecasts ran warm.</p>
    <section id="modelDetail"><div class="sectionhead"><h2 tabindex="-1">${models[chosen.key][0]}</h2>${select(
      'coverage',
      'Band target',
      [50, 80, 95].map((n) => [n, n + '%']),
      coverage,
    )}</div>
      <p>${models[chosen.key][1]}</p>
      <div class="legend"><span class="line">ERA5 estimate</span><span class="pred">Predicted</span><span class="interval">Target ${coverage}% band</span></div>
      <div id="trace"></div>
      ${summary([
        ['RMSE', f(delta(chosen.rmse), 2) + unit()],
        ['Mean width', f(delta(mean(rows.map((r) => 2 * r.radius))), 2) + unit()],
        ['Coverage', f(chosen.coverage * 100) + '%'],
      ])}
      <p class="result">The band contained the ERA5 estimate on ${Math.round(chosen.coverage * count)} of ${count} days. Try changing the target. How much wider must the band get to cover more days?</p>
      <details><summary>How do these scores work?</summary><p>Root mean squared error (RMSE) gives large misses extra weight. Square the errors, take their mean, then take the square root. To draw the band, sort the last 60 absolute errors known at forecast time. Add and subtract the ${(coverage * 60) / 100}th smallest error from the prediction. Coverage measures how often the ERA5 estimate falls inside.</p></details>
      <details><summary>Inspect all predictions</summary><div class="scroll" tabindex="0" role="region" aria-label="Predictions"><table><thead><tr><th>Target date</th><th>ERA5</th><th>Predicted</th><th>Band</th><th>Error</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td>${r.date}</td><td>${degree(r.actual)}</td><td>${degree(r.pred)}</td><td>${degree(r.pred - r.radius)} to ${degree(r.pred + r.radius)}</td><td>${f(delta(r.pred - r.actual))}°</td></tr>`).join('')}
      </tbody></table></div></details>
    </section>`
  $('#trace').innerHTML = series(
    rows.map((r) => ({ ...r, actual: temp(r.actual), pred: temp(r.pred), radius: delta(r.radius) })),
    width('#trace'),
    '°',
    'Estimated and predicted daily means with rolling error band',
  )
}

// Students change the lesson controls. The Python shows the same calculation.
function example(source, label, result, explanation) {
  const code = escapeHTML(source)
    .replace(/\b(from|import|for|in)\b/g, '<b>$1</b>')
    .replace(/\b(\d+(?:\.\d+)?)\b/g, '<em>$1</em>')
  return `<figure class="example">
    <div><span class="lang">Python</span><pre><code>${code}</code></pre></div>
    <figcaption><div class="readout"><span>${label}</span><strong>${result}</strong></div>
    <p>${explanation}</p></figcaption>
  </figure>`
}

function lessons() {
  round ??= days.length - 1
  const i = chapters.findIndex(([key]) => key === lesson)
  const rows = days.slice(round - 364, round + 1)
  const last = i === chapters.length - 1
  const answered = (lesson !== 'predict' || guess != null) && (lesson !== 'compare' || ruleChoice != null)
  main.innerHTML = `<div id="workbook">
    <div class="bookhead">
      ${citySelector()}
      <div class="bookpath">Step ${i + 1} of ${chapters.length} · ${chapters[i][1]}
        <span aria-hidden="true">${chapters.map((_, n) => `<i class="${n <= i ? 'reached' : ''}"></i>`).join('')}</span>
      </div>
    </div>
    <h1 tabindex="-1" id="question">${chapters[i][2]}</h1>
    <div id="exercise"></div>
    <div class="continue" ${!answered && !i ? 'hidden' : ''}>
      ${i ? '<button class="backStep">← Back</button>' : ''}
      ${last ? '<a href="#models" id="labLink" class="btn">Compare five models →</a>' : answered ? `<button id="advance" class="btn">${['Test it over 90 days', 'Sample the errors', 'Explain the pattern'][i]} →</button>` : ''}
    </div>
    <p class="note bookFoot">ERA5 daily means via ${openMeteo} · ${dateText(rows[0].date)} – ${dateText(rows.at(-1).date)}</p>
    </div>`
  if (lesson === 'predict') prediction(rows)
  if (lesson === 'compare') compareRules(lessonErrors(rows, 1), lessonErrors(rows, 7))
  if (lesson === 'sampling') sampling(lessonErrors(rows, ruleChoice === 0 ? 1 : 7))
  if (lesson === 'correlation') correlation(rows)
  const go = (key) => {
    lesson = key
    lessons()
    window.scrollTo(0, 0)
    $('#question').focus({ preventScroll: true })
  }
  if (i) $('.backStep').onclick = () => go(chapters[i - 1][0])
  if ($('#advance')) $('#advance').onclick = () => go(chapters[i + 1][0])
  if (last)
    $('#labLink').onclick = () => {
      horizon = 1
      count = 90
      selectedModel = ruleChoice === 1 ? 'average' : 'persistence'
    }
}

function prediction(rows) {
  const target = rows.at(-1),
    history = rows.slice(-15, -1),
    yesterday = history.at(-1)
  const revealed = guess != null
  const yours = Math.abs(delta(guess - target.t)),
    baseline = Math.abs(delta(yesterday.t - target.t))
  const verdict =
    f(yours, 2) === f(baseline, 2)
      ? 'A tie.'
      : yours < baseline
        ? 'Your estimate was closer.'
        : 'Yesterday was closer.'
  $('#exercise').innerHTML =
    `<p class="lede">${revealed ? `You predicted ${f(temp(guess), 2)}${unit()}. The ERA5 mean for ${dateText(target.date)} was <strong>${f(temp(target.t), 2)}${unit()}</strong>.` : `On ${dateText(yesterday.date)}, the daily mean was <strong>${degree(yesterday.t)}</strong>. What would you predict for the next day?`}</p>
    <div class="bookSpread"><div><div id="recent"></div>
    <p class="note">${revealed ? 'The last dot shows the hidden day. Yesterday’s mean was ' + f(temp(yesterday.t), 2) + unit() + '.' : '14 daily means from ERA5. The next day is hidden.'}</p>
    ${
      revealed
        ? summary([
            ['Your miss', f(yours, 2) + unit()],
            ['Yesterday’s miss', f(baseline, 2) + unit()],
          ])
        : ''
    }</div>
    <div id="answer">${
      revealed
        ? `
      <h2 tabindex="-1" id="verdict">${verdict}</h2>
      ${example(predictionCode(temp(guess), temp(target.t)), 'Your absolute error', f(yours, 2) + unit(), '<code>abs</code> removes the sign. Guessing two degrees too low costs the same as guessing two degrees too high.')}
      <button class="link" id="again">Try another date</button>`
        : `
      <form id="guess" class="ph-no-capture">
        <label>Your prediction (${unit()})<input id="estimate" type="number" inputmode="decimal" step="any" min="${temp(-80)}" max="${temp(70)}" required placeholder="${f(temp(yesterday.t))}"></label>
        <button class="btn">Check my guess</button>
      </form>
      <div class="quickGuess">
      <details><summary>Change date</summary>
      <label class="target">Hidden day <input type="date" id="target" value="${target.date}" min="${days.at(-365).date}" max="${days.at(-1).date}"></label></details></div>
      <p class="note">Repeating yesterday is a forecasting rule called <strong>persistence</strong>. Can you do better?</p>`
    }
    </div></div>`
  $('#recent').innerHTML = series(
    (revealed ? [...history, target] : history).map((d) => ({ date: d.date, actual: temp(d.t) })),
    width('#recent'),
    '°',
    revealed ? '14 preceding daily means and the revealed target' : 'Previous fourteen daily means',
  )
  function changeDate(index) {
    round = index
    guess = draws = ruleChoice = null
    lessons()
    $('#estimate').focus({ preventScroll: true })
  }
  if (revealed) {
    $('#again').onclick = () =>
      changeDate(days.length - 1 - ((days.length - round + Math.floor(Math.random() * 364)) % 365))
    return
  }
  $('#target').onchange = (e) => {
    const n = days.findIndex((d) => d.date === e.target.value)
    if (n >= days.length - 365) changeDate(n)
  }
  $('#guess').onsubmit = (e) => {
    e.preventDefault()
    const v = $('#estimate').valueAsNumber
    guess = metric ? v : (v - 32) / 1.8
    lessons()
    $('#verdict').focus()
  }
}

function compareRules(daily, weekly) {
  const errors = [mean(daily), mean(weekly)].map(delta)
  const labels = ['Yesterday', '7-day mean']
  const winner = errors[0] < errors[1] ? 0 : 1
  const wins = daily.filter((v, i) => v < weekly[i] - 1e-9).length
  const losses = weekly.filter((v, i) => v < daily[i] - 1e-9).length
  $('#exercise').innerHTML =
    `<p class="lede">One day could be luck. Which rule will miss by less on average over the 90 days ending ${dateText(days[round].date)}?</p>
  <div id="rulePick">${labels.map((l, i) => `<button aria-pressed="${ruleChoice === i}" data-choice="${i}">${l}</button>`).join('')}</div>
  <div id="result" aria-live="polite">${
    ruleChoice == null
      ? `<p>Repeat the previous day or average the seven days before each forecast. Both rules use only past temperatures.</p>`
      : `
  <div class="bookSpread">
    <div><h2>${f(errors[0], 2) === f(errors[1], 2) ? 'A tie to two decimal places.' : (winner === 0 ? 'Yesterday' : 'The seven-day mean') + ' missed by less.'}</h2>
    <p class="note">Mean absolute error · shorter is better</p>
    ${errors.map((e, i) => `<div class="miss"><span>${labels[i]}</span><div><i style="width:${(e / Math.max(...errors, 0.001)) * 100}%"></i></div><b>${f(e, 2)}${unit()}</b></div>`).join('')}
    <p>Your rule won on <strong>${ruleChoice === 0 ? wins : losses} of 90 days</strong>. The other rule won on ${ruleChoice === 0 ? losses : wins}.${wins + losses === 90 ? '' : wins + losses === 89 ? ' They tied once.' : ' They tied on ' + (90 - wins - losses) + ' days.'}</p>
    <p>A win count ignores the size of each miss. <strong>Mean absolute error</strong> adds up all 90 misses and divides by 90.</p>
    </div>
    ${example(comparisonCode(ruleChoice === 0 ? 1 : 7), labels[ruleChoice] + ' · mean absolute error', f(errors[ruleChoice], 2) + unit(), '<code>temps</code> holds 365 daily means, oldest first. Each slice stops before day <code>i</code>, so the forecast never sees the answer. Change your rule and watch <code>window</code>.')}</div>`
  }</div>`
  for (const b of document.querySelectorAll('[data-choice]'))
    b.onclick = () => {
      if (ruleChoice !== +b.dataset.choice) draws = null
      ruleChoice = +b.dataset.choice
      lessons()
      $('#rulePick [aria-pressed=true]').focus({ preventScroll: true })
    }
}

function sampling(xs) {
  draws ??= sampleMeans(xs, size, 1000)
  $('#exercise').innerHTML =
    `<p class="lede">${ruleChoice === 0 ? 'Repeating yesterday' : 'The seven-day mean'} missed by <strong>${f(delta(mean(xs)), 2)}${unit()}</strong> on average. If you checked only ${size === 1 ? 'one random day' : size + ' random days'}, how far might your result drift?</p>
    <div class="filters">${select(
      'size',
      'Errors per sample',
      [1, 7, 30, 90].map((n) => [n, n]),
      size,
    )}<button class="btn" id="draw">Resample</button></div>
    <div class="bookSpread"><div><div id="samples"></div>
    <p class="note">We drew 1,000 samples from your rule’s 90 misses. A day can appear twice in a sample. The line marks the 90-day average.</p>
    <p>${size === 1 ? 'Each sample contains just one miss. Try 30 and look at the width of the histogram.' : 'With ' + size + ' errors per draw, the expected spread is about <strong>' + f(100 / Math.sqrt(size), 0) + '%</strong> of the spread for one error.'} These draws are independent. Real days can share a weather system.</p></div>
    <div><h2>How wide is the spread?</h2>
    ${example(samplingCode(size), 'Expected · simulated', f(delta(sd(xs)) / Math.sqrt(size), 2) + unit() + ' · ' + f(delta(sd(draws)), 2) + unit(), '<code>pstdev</code> measures spread as a standard deviation. Divide the spread of the 90 <code>errors</code> by √' + size + ' to predict the spread of the 1,000 sample <code>averages</code>.')}
    </div></div>`
  $('#samples').innerHTML = histogram(
    draws.map(delta),
    delta(mean(xs)),
    width('#samples'),
    '°',
    32,
    xs.map(delta),
  )
  $('#draw').onclick = () => {
    draws = null
    sampling(xs)
    $('#draw').focus({ preventScroll: true })
  }
}

function correlation(rows) {
  const means = monthNames.map((_, i) =>
    mean(rows.filter((d) => +d.date.slice(5, 7) === i + 1).map((d) => d.t)),
  )
  const pairs = (values) => {
    const x = values.slice(0, -lag),
      y = values.slice(lag)
    return { x, y, fit: regression(x, y) }
  }
  const raw = pairs(rows.map((d) => temp(d.t)))
  const adjusted = pairs(rows.map((d) => delta(d.t - means[+d.date.slice(5, 7) - 1])))
  const { x, y, fit } = adjust ? adjusted : raw
  $('#exercise').innerHTML =
    `<p class="lede">Two days can both be warm because it’s summer. Compare the same pairs of days after subtracting their monthly averages. Does the link remain?</p>
    <div class="filters">${select(
      'lag',
      'Gap',
      [1, 3, 7, 14, 30, 90].map((n) => [n, n + ' day' + (n > 1 ? 's' : '')]),
      lag,
    )}
    <label><input type="checkbox" id="adjust" ${adjust ? 'checked' : ''}> Subtract monthly means</label></div>
    <div class="bookSpread"><div><div id="pairs"></div><p class="note">${x.length} pairs of ${adjust ? 'departures from monthly means' : 'daily means'} (${unit()}). Earlier day across, later day up.</p>
    <p>${fit.r == null ? 'A constant series has no measurable correlation.' : Math.abs(fit.r) < 0.1 ? 'At this gap, the straight line tells you little.' : fit.r > 0 ? 'The line rises. Warmer days tend to pair with warmer days.' : 'The line falls. Warmer days tend to pair with cooler days.'} The closer Pearson’s r is to zero, the weaker the linear link.</p>
    ${summary([
      ['Original', f(raw.fit.r, 2)],
      ['After adjustment', f(adjusted.fit.r, 2)],
    ])}
    </div><div>
    ${example(correlationCode(lag, adjust), 'Pearson’s r · ' + x.length + ' pairs', fit.r == null ? 'Undefined' : f(fit.r, 2), (adjust ? '<code>monthly</code> gives the corresponding monthly mean for each day. Subtract it from each temperature. ' : '<code>temps</code> holds the 365 daily means. ') + (fit.r == null ? 'Python raises StatisticsError for constant inputs.' : 'The slices pair each day with the one ' + lag + ' day' + (lag > 1 ? 's' : '') + ' later.'))}
    <p class="note">These pairs overlap. Monthly means use the full year. A forecast can use only earlier days.</p></div></div>`
  $('#pairs').innerHTML = scatter(x, y, fit, width('#pairs'), '°')
}

const metrics = {
  t: ['Temperature', temp, () => '°'],
  rain: ['Precipitation', (v) => (metric ? v : v / 25.4), () => (metric ? ' mm' : ' in')],
  wind: ['Wind', (v) => (metric ? v : v / 1.609344), () => (metric ? ' km/h' : ' mph')],
  humidity: ['Humidity', (v) => v, () => '%'],
}

function livePage() {
  const { outlook } = live
  fanIndex = Math.min(fanIndex, outlook.length - 1)
  main.innerHTML = `${heading(outlook.length + '-day forecast')}
    ${updated()}
    <div id="weather">
    <div><p class="note">Select a day · Low to high</p>
    <div id="outlook" role="group" aria-label="Daily forecasts"></div></div>
    <section id="ensemble"></section>
    </div>`
  drawOutlook()
  showFan()
  loadEnsemble()
}

// Each row uses the same temperature scale. Missing values never become zero.
function drawOutlook() {
  const days = live.outlook
  const values = days.flatMap((d) => [d.low, d.high]).filter(Number.isFinite)
  const min = Math.min(...values),
    span = Math.max(...values) - min
  const position = (t) => (span ? (100 * (t - min)) / span : 50)
  $('#outlook').innerHTML = days
    .map((d, i) => {
      const active = i === fanIndex
      const range = Number.isFinite(d.low) && Number.isFinite(d.high)
      const bar = range ? `<i style="left:${position(d.low)}%;right:${100 - position(d.high)}%"></i>` : ''
      const day = i === 0 ? 'Today' : dateText(d.date, { weekday: 'short' })
      return `<div class="forecastDay">
      <button data-day="${i}" aria-controls="ensemble" aria-pressed="${active}" aria-label="${dateText(d.date)}, ${condition(d.code)}, low ${degree(d.low)}, high ${degree(d.high)}">
      <span>${day}<small>${dateText(d.date, { month: 'short', day: 'numeric' })}</small></span>
      <span class="sky">${condition(d.code)}</span>
      <span class="low">${degree(d.low)}</span><span class="scale">${bar}</span><span class="high">${degree(d.high)}</span></button>
      ${
        active
          ? summary([
              ['Mean', degree(d.t)],
              ['Precip.', rain(d.rain)],
              ['Mean wind', wind(d.wind)],
              ['Humidity', Number.isFinite(d.humidity) ? d.humidity + '%' : '—'],
            ])
          : ''
      }
    </div>`
    })
    .join('')
  $('#outlook').onclick = (e) => {
    const b = e.target.closest('button')
    if (!b || +b.dataset.day === fanIndex) return
    fanIndex = +b.dataset.day
    drawOutlook()
    $('#outlook [aria-pressed=true]').focus({ preventScroll: true })
    showFan()
  }
}

function showFan() {
  const rows = live.members
  const el = $('#ensemble')
  if (!rows) {
    el.innerHTML =
      rows === null
        ? '<p>NOAA’s range is unavailable. The daily outlook uses Open-Meteo’s blend.</p>'
        : '<p role="status">Loading NOAA estimates…</p>'
    return
  }
  const row = rows[fanIndex]
  el.innerHTML = `<h2>How certain is the high?</h2>
    <p class="note">NOAA GFS ensemble · ${row.values.length} forecasts per day</p>
    <div id="fan"></div>
    <div class="legend"><span class="line">Median</span><span class="innerkey">Middle 50%</span><span class="outerkey">Middle 80%</span></div>
    <div id="fanDate" aria-live="polite"><h3>${dateText(row.date)}</h3>
    ${summary([
      ['10th percentile', degree(row.lo)],
      ['Median high', degree(row.median)],
      ['90th percentile', degree(row.hi)],
    ])}</div>
    <p>Each thin line follows one model run. The middle 80% of highs span <strong>${f(delta(row.hi - row.lo))}${unit()}</strong> on this day. A wider band means more disagreement. All runs can still miss together.</p>
    <p class="note">NOAA varies the starting conditions of one model. Open-Meteo blends models for the daily outlook, so its high can differ.</p>`
  $('#fan').innerHTML = fan(rows, width('#fan'), temp)
  const point = $('#fan').querySelectorAll('circle')[fanIndex]
  point.classList.add('chosen')
  point.setAttribute('r', 6)
}

function historyPlot() {
  const [name, convert, suffix] = metrics[metricKey]
  const rows = live.history
  $('#history').innerHTML =
    rows.length > 1 && rows.every((d) => Number.isFinite(d[metricKey]))
      ? series(
          rows.map((d) => ({ date: d.date, actual: convert(d[metricKey]) })),
          width('#history'),
          suffix(),
          name + ' history',
        )
      : '<p>Some days are missing. See the table for available values.</p>'
}

function methods() {
  main.innerHTML = `<article id="methods">
    ${heading('Sources &amp; methods')}
    <p>Weather estimates describe an area around the selected place. A thermometer at your address can read differently. ERA5 combines observations with a model to reconstruct past weather.</p>

    <details><summary>Today · location and current conditions</summary>
      <p>We start in New York. A search sends a US ZIP to <a href="https://www.zippopotam.us/">Zippopotam.us</a> or a city to <a href="https://open-meteo.com/en/docs/geocoding-api">Open-Meteo</a> using <a href="https://www.geonames.org/">GeoNames</a>. The selected coordinates go to the weather services. Up to six locations stay in this tab until reload. Our Cloudflare cache shares historical weather by coordinates for up to 30 days after each write. The cache stores weather data without a visitor ID or search text.</p>
      <p>On weather.eeshans.com, PostHog uses browser identifiers to measure page views and interactions through the portfolio’s analytics proxy. The search dialog and city selector are excluded from automatic click tracking.</p>
      <p><a href="https://open-meteo.com/en/docs">Current weather</a> is a model estimate at the displayed local time. A visible tab checks for updates about every 15 minutes. Current precipitation covers the preceding model interval.</p>
    </details>
    <details><summary>Today · the wheel and historical comparisons</summary>
      <p>The wheel ends today. The first 357 days come from <a href="https://open-meteo.com/en/docs/historical-weather-api">ERA5 reanalysis</a>. To allow for publication delays we use Open-Meteo’s forecast service for the last seven days and today’s forecast. The separate 90-day history plot uses the forecast service throughout. Estimates can differ across sources.</p>
      <p>Each spoke spans the low and high, colored by mean temperature. The dot marks the daily mean. The curve averages up to seven days ending on each date. Inner strokes show the square root of precipitation relative to the wettest day. Scales adapt to each location.</p>
      <p>We compare highs with ERA5 daily highs within seven calendar days either side of the date during 1991–2020. February 29 enters only when present. At least 380 valid values are required. This reference uses a grid about 25 km across.</p>
      <p>Percentile rank equals 100 × (cooler days + half the tied days) / total days. The selected day belongs to the sample. The z-score uses the full group’s standard deviation with denominator N. A single year cannot establish a climate normal or trend.</p>
    </details>
    <details><summary>Forecast · daily outlook and NOAA ranges</summary>
      <p>The eight-day outlook starts today and uses Open-Meteo’s blend of weather models. Each bar runs from low to high on the same scale. The range chart uses the <a href="https://open-meteo.com/en/docs/ensemble-api">NOAA GFS 0.25° ensemble</a>. We keep runs with all eight daily highs and require at least ten. Percentiles interpolate at (N − 1) × p, counting from zero. The bands show agreement among runs. Their actual coverage is unknown.</p>
    </details>
    <details><summary>Accuracy · two 90-day checks</summary>
      <p><strong>Midnight UTC.</strong> We request NOAA Global Ensemble Forecast System (GEFS) runs from <a href="https://dynamical.org/catalog/noaa-gefs-forecast-35-day/">Dynamical.org</a>. We compare all 31 members at 24, 72 and 168 hours with ERA5 at the same UTC hour and nearest 0.25° grid point, with elevation adjustment off.</p>
      <p>The 90 dates end eight UTC days ago. We score only complete dates across all leads. Coverage counts ERA5 estimates inside the range, including both endpoints. The middle 80% spans the 10th to 90th percentiles. Width is the distance between endpoints. Error and bias use the median forecast. We score before rounding.</p>
      <p><strong>Local daily highs.</strong> We compare <a href="https://open-meteo.com/en/docs/previous-runs-api">GFS Global forecasts</a> against ERA5 highs for 90 days ending eight local days ago. Each hourly forecast comes from 24, 72 or 168 hours earlier. We take the maximum at each lead and require complete dates. Hourly maxima can miss between-hour extremes.</p>
      <p>Grids differ and ERA5 can be revised. Nearby dates can share a weather system. A single season cannot establish year-round reliability. Neither check evaluates the blended outlook or the daily high bands.</p>
    </details>
    <details><summary>Learn · predictions and samples</summary>
      <p>The lesson uses 365 ERA5 daily means ending on the hidden date. It compares yesterday and the trailing seven-day mean on the final 90 days, then samples your chosen rule’s absolute errors with replacement. Those samples ignore dependence between nearby days. Correlation uses overlapping pairs across the year.</p>
      <p>The browser computes results in JavaScript. Python examples illustrate the same calculations using the lesson data. Displayed values are rounded.</p>
    </details>
    <details><summary>Models · training and scoring</summary>
      <p>From 735 ERA5 days ending eight local days ago we test the last 30, 90, 180 or 365 days. Each model uses 180 days through the forecast cutoff. For a seven-day forecast, the cutoff is seven days before the target.</p>
      <dl class="definitions">${Object.values(models)
        .map(([name, text]) => `<div><dt>${name}</dt><dd>${text}</dd></div>`)
        .join('')}</dl>
      <p>Neighbour outcomes must precede the three query days. Earlier matches may overlap each other. The regression includes an intercept. Flat inputs predict the training target mean.</p>
      <p>Intervals add and subtract the nearest-rank percentile (50th, 80th or 95th) of 60 earlier absolute errors available at the cutoff. The tests overlap and use a retrospective snapshot. Rankings depend on the period.</p>
    </details>
    <p class="note">Weather data from ${openMeteo} (including NOAA and ECMWF) under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. The app converts units and computes charts locally.</p>
  </article>`
}
function render() {
  const focus = document.activeElement
  const selector = focus.closest('#outlook')
    ? '#outlook [aria-pressed=true]'
    : focus.id
      ? '#' + focus.id
      : focus.dataset.model
        ? '[data-model="' + focus.dataset.model + '"]'
        : focus.dataset.value
          ? '[data-value="' + focus.dataset.value + '"]'
          : null
  if (climateObserver) climateObserver.disconnect()
  const openDetails = Array.from(main.querySelectorAll('details'), (d) => d.open)
  const calibrationDetails = new Set(Array.from(main.querySelectorAll('details[open]'), (d) => d.id))
  const guessEntry = $('#estimate')?.value
  const previousPage = page
  page = route()
  const same = page === previousPage
  document.querySelectorAll('nav a').forEach((a) => {
    if (a.hash === '#' + page) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  })
  if (page !== 'accuracy') pauseArchive()
  const pages = { accuracy, explore, models: modelLab, lessons, forecast: livePage, methods }
  if (
    page === 'methods' ||
    page === 'accuracy' ||
    (page === 'forecast' && live) ||
    (page === 'models' && days) ||
    (days && page === 'lessons') ||
    (year && page === 'explore')
  )
    pages[page]()
  else waiting()
  if (error && error !== dailyHistoryLimit && live && !$('.waiting') && !['methods', 'accuracy'].includes(page))
    main.insertAdjacentHTML('afterbegin', '<p role="alert">' + error + '</p>')
  document.title =
    ($('nav [aria-current]')?.textContent ?? 'Methods') + ' · Weather, Statistically · Eeshan Srivastava'
  // PostHog captures the initial load. Hash routes do not reload the page.
  if (previousPage && !same) window.posthog?.capture('$pageview', { page, source_path: location.pathname })
  if (same) {
    main.querySelectorAll('details').forEach((d, i) => {
      d.open = page === 'accuracy' ? calibrationDetails.has(d.id) : !!openDetails[i]
    })
    if ($('#estimate') && guessEntry) $('#estimate').value = guessEntry
    if (selector) $(selector)?.focus({ preventScroll: true })
  }
}
const route = () =>
  location.hash === '#audit'
    ? 'accuracy'
    : location.hash === '#ensemble'
      ? 'forecast'
      : routes.includes(location.hash.slice(1))
        ? location.hash.slice(1)
        : 'explore'
function navigate() {
  if (live && !days && !status && !error && !['forecast', 'methods'].includes(route())) {
    status = 'Loading daily history…'
    loadHistory(live, request)
  }
  render()
  if (['#distribution', '#climate', '#audit', '#ensemble'].includes(location.hash))
    $(location.hash)?.scrollIntoView()
  else {
    window.scrollTo(0, 0)
    main.focus({ preventScroll: true })
  }
}
document.querySelectorAll('a[href="#main"]').forEach(
  (a) =>
    (a.onclick = (e) => {
      e.preventDefault()
      window.scrollTo(0, 0)
      main.focus({ preventScroll: true })
    }),
)
$('nav a[href="#explore"]').onclick = () => {
  index = 364
  if (page === 'explore' && $('#dial')) pick(index)
}
window.addEventListener('hashchange', navigate)
let resizeTimer,
  oldWidth = innerWidth
window.addEventListener('resize', () => {
  if (innerWidth === oldWidth) return
  oldWidth = innerWidth
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(render, 120)
})
$('#theme').onclick = () => {
  const root = document.documentElement
  const theme = root.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
  root.dataset.theme = theme === 'dark' ? 'light' : 'dark'
}
$('#units').onclick = (e) => {
  const b = e.target.closest('button')
  if (!b || b.ariaPressed === 'true') return
  const field = $('#estimate'),
    draft = field?.valueAsNumber
  metric = !metric
  if (Number.isFinite(draft)) field.value = f(metric ? (draft - 32) / 1.8 : draft * 1.8 + 32, 2)
  for (const child of $('#units').children) child.ariaPressed = String(child === b)
  render()
}
main.onchange = (e) => {
  const v = e.target.value
  switch (e.target.id) {
    case 'coverage':
      coverage = +v
      break
    case 'horizon':
      horizon = +v
      break
    case 'count':
      count = +v
      break
    case 'size':
      size = +v
      draws = null
      break
    case 'lag':
      lag = +v
      break
    case 'adjust':
      adjust = e.target.checked
      break
    case 'metric':
      metricKey = v
      historyPlot()
      return
    default:
      return
  }
  render()
}
main.onclick = (e) => {
  const b = e.target.closest('button')
  if (!b) return
  if (b.id === 'searchPlace') return openSearch()
  if (b.hasAttribute('data-refresh')) load(place, true)
  if (b.id === 'retryClimate') {
    reference = null
    loadClimate()
    climate()
  }
  if (b.id === 'retryAudit') {
    verificationError = false
    audit()
  }
  if (b.dataset.model) {
    selectedModel = b.dataset.model
    render()
    const plot = $('#trace')
    if (plot.getBoundingClientRect().bottom > innerHeight) {
      const detail = $('#modelDetail h2')
      detail.focus({ preventScroll: true })
      detail.scrollIntoView({ block: 'start' })
    }
  }
  if (b.closest('#comparison')) {
    comparison = b.dataset.value
    for (const option of b.parentElement.children) option.ariaPressed = String(option === b)
    distribution()
  }
}
const recentPlaces = new Map()
const placeKey = ({ latitude, longitude }) => latitude + ',' + longitude
load(initial)
function freshen() {
  if (!document.hidden && page === 'accuracy' && archiveJob?.today !== new Date().toISOString().slice(0, 10))
    render()
  if (!document.hidden && !status && live && Date.now() - live.received >= 900000) load(place, true)
}
document.addEventListener('visibilitychange', freshen)
setInterval(freshen, 60000)

function climate() {
  const el = $('#climate')
  const expanded = el.querySelector('details')?.open
  const day = year[index]
  const heading = `<div class="sectionhead"><h2>How unusual is this high?</h2><span class="note">1991–2020 · ERA5</span></div>`
  if (!Array.isArray(reference)) {
    el.innerHTML =
      heading +
      (reference === 'error'
        ? '<p>Climate comparison unavailable. <button class="link" id="retryClimate">Try again</button></p>'
        : '<p>Loading 30 years of daily highs…</p>')
    return
  }
  const xs = nearDate(reference, day.date)
  if (xs.length < 380) {
    el.innerHTML = heading + '<p>Too few complete records for this comparison.</p>'
    return
  }
  const { m, rank } = describe(xs, day.high)
  const change = delta(day.high - m)
  const date = dateText(day.date, { month: 'long', day: 'numeric' })
  const name = index === 364 ? 'Today’s forecast high' : date + ' high'
  el.innerHTML =
    heading +
    `<div class="split"><div><div id="climateHist"></div>
    <p class="note">Daily highs near ${date} · ${xs.length} days across 30 years. The line marks ${degree(day.high)}.</p></div>
    <div><h3>${Math.abs(change) < 0.05 ? 'Near the historical mean' : f(Math.abs(change)) + unit() + (change > 0 ? ' above' : ' below') + ' the historical mean'}</h3>
    <p>${name} is <strong>${degree(day.high)}</strong>. Around this date, the average high was ${degree(m)}. It ranks above ${f(rank)}% of those highs, counting half of ties.</p>
    <details><summary>Why compare nearby dates?</summary><p>Each year contributes the same date and up to seven days on either side. That gives us more examples of the season. ERA5 reconstructs weather on a grid. Local terrain and differences between models can affect the comparison.</p></details></div></div>`
  el.querySelector('details').open = !!expanded
  $('#climateHist').innerHTML = histogram(xs.map(temp), temp(day.high), width('#climateHist'), '°', 24, [
    temp(day.high),
  ])
}

function audit() {
  const el = $('#audit')
  const head = `<div class="sectionhead"><h2>How close was the daily high?</h2><span class="note">NOAA GFS Global via ${openMeteo}</span></div>`
  if (!verified) {
    el.innerHTML =
      head +
      (verificationError
        ? '<p>Archived forecasts unavailable. <button class="link" id="retryAudit">Retry</button></p>'
        : error === dailyHistoryLimit
          ? `<p>${dailyHistoryLimit}</p>`
          : !days && !status
            ? '<p>Daily estimates unavailable. <button data-refresh class="link">Retry daily data</button></p>'
            : '<p>Matching forecast hours with historical estimates…</p>')
    checkGFS()
    return
  }
  const groups = [1, 3, 7].map((h, i) => {
    const errors = verified.map((d) => d.predictions[i] - d.actual)
    return {
      h,
      mae: mean(errors.map(Math.abs)),
      bias: mean(errors),
      rmse: Math.sqrt(mean(errors.map((e) => e * e))),
    }
  })
  const max = Math.max(...groups.map((g) => g.mae), 0.001)
  el.innerHTML =
    head +
    `<div class="split"><div>
  <p class="note">Mean absolute error · lower is better</p>
  ${groups.map((g) => `<div class="miss"><span>${g.h * 24} hours</span><div><i style="width:${(100 * g.mae) / max}%"></i></div><b>${f(delta(g.mae), 2)}${unit()}</b></div>`).join('')}
  <p class="note">${verified.length} matched days · ${dateText(verified[0].date)} – ${dateText(verified.at(-1).date)}</p></div>
  <div><h3>How does the error change?</h3>
  <p>At 24 hours, GFS Global missed the daily high by ${f(delta(groups[0].mae))}${unit()} on average against ERA5. At seven days the average miss was ${f(delta(groups[2].mae))}${unit()}. Each bar averages the size of the daily high misses, whether too warm or too cold.</p>
  <p class="note">This second check uses GFS Global, a separate model. Neither check scores the Open-Meteo blend on Forecast.</p></div></div>
  <details id="auditTable"><summary>Inspect the forecasts and errors</summary><p>We take the highest hourly forecast on each day at each lead. These can span several issue times. We keep dates with complete forecasts at all three leads and an ERA5 high.</p>
  <div class="scroll" tabindex="0" role="region" aria-label="Forecast accuracy"><table><thead><tr><th>Lead</th><th>MAE</th><th>RMSE</th><th>Bias</th></tr></thead><tbody>${groups.map((g) => `<tr><td>${g.h * 24} hours</td><td>${f(delta(g.mae), 2)}°</td><td>${f(delta(g.rmse), 2)}°</td><td>${f(delta(g.bias), 2)}°</td></tr>`).join('')}</tbody></table>
  <table><thead><tr><th>Date</th><th>ERA5</th><th>24 h</th><th>72 h</th><th>168 h</th></tr></thead><tbody>${verified.map((r) => `<tr><td>${r.date}</td><td>${degree(r.actual)}</td>${r.predictions.map((x) => '<td>' + degree(x) + '</td>').join('')}</tr>`).join('')}</tbody></table></div></details>`
}

function remember(location, archive, timezone) {
  const key = placeKey(location)
  const monthly = new Map()
  for (const d of archive ?? []) {
    const id = d.date.slice(0, 7)
    if (!monthly.has(id)) monthly.set(id, [])
    monthly.get(id).push(d.t)
  }
  const previous = recentPlaces.get(key)
  recentPlaces.delete(key)
  recentPlaces.set(key, {
    location, monthly, archive, timezone,
    climate: previous?.timezone === timezone ? previous.climate : undefined,
    evaluation: previous?.evaluation,
  })
  if (recentPlaces.size > 6) recentPlaces.delete(recentPlaces.keys().next().value)
}
// A forecast-only visit has no ERA5 series to compare yet.
function comparisonPlaces() {
  return Array.from(recentPlaces.values()).filter((p) => p.monthly.size)
}
function cityGrid() {
  const places = comparisonPlaces()
  const last = places.map((p) => Array.from(p.monthly.keys()).at(-1)).sort()[0]
  const dates = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(last.slice(0, 7) + '-01')
    d.setUTCMonth(d.getUTCMonth() - 12 + i)
    return d.toISOString().slice(0, 7)
  })
  const head = dates.map((date) => monthNames[+date.slice(5) - 1].slice(0, 3))
  const rows = places.map(({ location, monthly }) => {
    const values = dates.map((d) => mean(monthly.get(d)))
    const label = escapeHTML(location.place)
    return `<div class="matrix"><span>${label}</span>
    ${values.map((v, i) => `<div class="heat" style="--color:var(--${v < 14 ? 'blue' : 'accent'});--mix:${Math.min(48, 7 + Math.abs(v - 14) * 2.3)}%" title="${dates[i]} · ${degree(v)}"><small>${head[i]}</small>${f(temp(v))}°</div>`).join('')}
    <span>${f(delta(Math.max(...values) - Math.min(...values)))}°</span></div>`
  })
  $('#cities').innerHTML =
    `<div class="matrix headings"><span>Monthly mean</span>${head.map((m) => '<span>' + m + '</span>').join('')}<span>Range</span></div>${rows.reverse().join('')}
  <p class="note">ERA5 · ${dates[0]} to ${dates.at(-1)} · ${unit()}. Range is the gap between the warmest and coolest monthly means. Up to six places with loaded history stay here until you reload.</p>`
}

function pauseArchive() {
  archiveRequest?.abort()
  archiveRequest = null
}

function accuracy() {
  const today = new Date().toISOString().slice(0, 10)
  const key = placeKey(place)
  if (archiveJob?.today !== today || placeKey(archiveJob.location) !== key) {
    pauseArchive()
    // Reuse only this tab's recent places, and only for the same UTC window.
    const previous = archiveJob && recentPlaces.get(placeKey(archiveJob.location))
    if (previous) previous.evaluation = archiveJob
    const saved = recentPlaces.get(key)?.evaluation
    archiveJob = saved?.today === today ? saved : evaluation(place, today)
    selectedDay = null
  }
  const { dates, completed, batches, problem } = archiveJob
  main.innerHTML = `${heading('Forecast accuracy')}
    <div id="calibration">
    <p class="context">We compare two NOAA forecasts with ERA5 estimates of past weather. First we check the temperature at midnight UTC across 31 model runs.</p>
    <p class="note sampleline">NOAA GEFS · ERA5 via ${openMeteo} · 90 days · ${dateText(dates[0], { month: 'short', day: 'numeric' })} – ${dateText(dates.at(-1))}</p>
    <div class="settings">
      <div>Forecast made ${group(
        'leadDays',
        'Forecast lead',
        leads.map((d) => [d, d === 1 ? '1 day' : d + ' days']),
        lookAhead,
      )} ahead</div>
      <div>Middle ${group(
        'centralBand',
        'Central prediction range',
        [50, 80, 90].map((p) => [p, p + '%']),
        band,
      )} of predictions</div>
    </div>
    <div class="checkhead"><h2>How often was it in range?</h2><div id="loadProgress" class="note" role="status"></div></div>
    <div id="archiveWarning"></div>
    <div class="checkLayout">
      <div><div id="tally"></div>
      <div id="marks" role="group" aria-label="Forecast dates, oldest first. Use arrow keys to explore."></div>
      <div id="markKey"></div></div>
      <div id="dayExample"></div>
    </div>
    <div id="compareLeads"></div>
    <details id="rawCheck"><summary>Inspect the forecasts and estimates</summary>
    <p class="note ph-no-capture" id="gridSource"></p><div class="scroll" tabindex="0" role="region" aria-label="90 target dates"><table id="checkTable"></table></div></details>
    <p class="note">NOAA via <a href="https://dynamical.org/catalog/noaa-gefs-forecast-35-day/">Dynamical.org</a> · We allow eight days for ERA5 publication. This check covers one hour each day. It cannot score daily highs.</p>
    </div>
    <section id="audit"></section>`
  audit()
  $('#calibration').onclick = (e) => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.id === 'retryArchive') return startArchive()
    if (b.closest('#leadDays')) lookAhead = +b.dataset.value
    else if (b.closest('#centralBand')) band = +b.dataset.value
    else return
    for (const option of b.parentElement.children) option.ariaPressed = String(option === b)
    drawScores()
  }
  if (!archiveRequest && !problem && (completed.size < batches.length || !archiveJob.reference))
    startArchive()
  else drawScores()
}

async function startArchive() {
  const controller = new AbortController()
  archiveRequest = controller
  // Several batches can arrive together. Paint the latest count once per frame.
  let frame
  const work = evaluate(archiveJob, controller.signal, () => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined
      if (!controller.signal.aborted) drawScores()
    })
  })
  drawScores()
  await work
  if (frame !== undefined) cancelAnimationFrame(frame)
  if (controller.signal.aborted) return
  archiveRequest = null
  drawScores()
}

function drawScores() {
  const days = matchedDays(archiveJob)
  const scores = leads.map((h) => score(days, h, band))
  const current = scores.find((s) => s.lead === lookAhead)
  const { rows, n, hits, coverage } = current
  const { dates, grid, problem, completed, batches } = archiveJob
  const busy = !!archiveRequest
  const progress = $('#loadProgress')
  progress.textContent = busy ? `Checking 90 days · ${n} matched` : `${n} of 90 dates matched`
  progress.style.setProperty('--complete', (100 * completed.size) / batches.length + '%')
  progress.classList.toggle('working', busy)
  $('#archiveWarning').innerHTML =
    busy || n === 90
      ? ''
      : `<p role="alert">${problem || 'Some dates have incomplete data.'} ${n ? 'Only matched dates count.' : 'No score available.'}
    ${problem ? '<button id="retryArchive" class="link">Retry missing data</button>' : ''}</p>`
  $('#tally').innerHTML = n
    ? `<div class="fraction">${f(coverage, 1)}<span>%</span></div>
    <p>${busy ? 'So far, ' : ''}<strong>${hits} of ${n}</strong> ERA5 temperature estimates fell inside the ${band}% range. <br>With good calibration, we’d expect about ${Math.round((n * band) / 100)}.</p>`
    : `<p>${busy ? 'Matching NOAA forecasts to past weather. ' : ''}If the ${band}% range is well calibrated, we’d expect about <strong>${Math.round((90 * band) / 100)} of 90</strong> temperatures inside it.</p>`
  const marks = $('#marks')
  marks.hidden = !n
  $('#markKey').hidden = !n
  $('#rawCheck').hidden = !n
  const focused = marks.contains(document.activeElement)
  const missFocused = document.activeElement.id === 'nextMiss'
  if (!rows[selectedDay]) selectedDay = rows.findLastIndex(Boolean)
  marks.innerHTML = rows
    .map(
      (r, i) => `<button type="button" data-day="${i}" class="${r?.outcome || 'emptyDay'}" tabindex="-1"
    aria-label="${dateText(dates[i])}, ${r ? `ERA5 ${degree(r.actual)}, ${r.outcome} the forecast range` : 'unmatched'}" ${r ? '' : 'disabled'}>${r?.outcome === 'above' ? '↑' : r?.outcome === 'below' ? '↓' : ''}</button>`,
    )
    .join('')
  $('#markKey').innerHTML =
    `<div class="checkKey"><span>● Inside ${hits}</span><span>↑ Warmer ${rows.filter((r) => r?.outcome === 'above').length}</span>
    <span>↓ Cooler ${rows.filter((r) => r?.outcome === 'below').length}</span></div>
    <p class="note">One day per mark, oldest first. Arrows show where ERA5 fell outside the range. Select a day to inspect it.${n < 90 ? ' Dashes are unmatched.' : ''}</p>`
  function inspect(i, focus = false) {
    if (!rows[i]) return
    selectedDay = i
    const prior = marks.querySelector('[tabindex="0"]')
    if (prior) {
      prior.tabIndex = -1
      prior.ariaPressed = 'false'
    }
    const b = marks.children[i]
    b.tabIndex = 0
    b.ariaPressed = 'true'
    if (focus) b.focus({ preventScroll: true })
    dayExample(
      rows[i],
      rows.some((r) => r && r.outcome !== 'inside'),
    )
  }
  marks.onclick = (e) => {
    const b = e.target.closest('button')
    if (b) {
      inspect(+b.dataset.day, true)
      const example = $('#dayExample')
      if (innerWidth <= 930 && example.getBoundingClientRect().bottom > innerHeight)
        example.scrollIntoView({ block: 'nearest' })
    }
  }
  marks.onkeydown = (e) => {
    const cols = getComputedStyle(marks).gridTemplateColumns.split(' ').length
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -cols, ArrowDown: cols, Home: 1, End: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    let i = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : selectedDay + step
    while (i >= 0 && i < rows.length && !rows[i]) i += Math.sign(step)
    inspect(i, true)
  }
  $('#dayExample').onclick = (e) => {
    if (e.target.id !== 'nextMiss') return
    for (let k = 1; k <= rows.length; k++) {
      const i = (selectedDay + k) % rows.length
      if (rows[i] && rows[i].outcome !== 'inside') {
        inspect(i)
        $('#nextMiss').focus({ preventScroll: true })
        break
      }
    }
  }
  if (n) inspect(selectedDay, focused)
  else
    $('#dayExample').innerHTML =
      `<h3>What’s inside the range?</h3><p>NOAA runs 31 versions of its weather model with slightly different starting conditions. Order the predictions from coldest to warmest. For a middle ${band}% range, trim ${(100 - band) / 2}% from each end.</p><p>Try changing the range. Which will catch more temperatures? Which tells you more about what to wear?</p>`
  if (missFocused) $('#nextMiss')?.focus({ preventScroll: true })
  $('#compareLeads').innerHTML = n
    ? `
    <div class="sectionhead"><h2>How does the error change with time?</h2></div>
    <div class="split"><div class="scroll" tabindex="0" role="region" aria-label="Compare forecast lead times">
    <table><thead><tr><th>Ahead</th><th>Coverage</th><th>Width</th><th>Avg. miss</th><th>Bias</th></tr></thead><tbody>
    ${scores.map((s) => `<tr class="${s.lead === lookAhead ? 'active' : ''}"><td>${s.lead * 24} h</td><td>${f(s.coverage)}%</td><td>${f(delta(s.width))}${unit()}</td><td>${f(delta(s.mae))}${unit()}</td><td>${f(delta(s.bias))}${unit()}</td></tr>`).join('')}
    </tbody></table></div><div><h3>What changes when you ${band === 90 ? 'narrow' : 'widen'} the range?</h3>
    <p>${widthLesson(days, current)}</p>
    <p class="note">Coverage counts estimates inside the range. Width averages the distance between its edges. Average miss measures how far the median was from ERA5. Positive bias means forecasts ran warm. A single season gives only part of the picture.</p></div></div>`
    : ''
  $('#gridSource').textContent = grid
    ? `Grid point ${grid.latitude}°, ${grid.longitude}° · Forecasts start at 00 UTC, ${lookAhead * 24} hours before each target. Scores use unrounded values. Dashes mark days without a complete match at all three leads.`
    : 'Waiting for a matched grid point.'
  $('#checkTable').innerHTML =
    `<thead><tr><th>Target · 00 UTC</th><th>Lower bound</th><th>Median</th><th>Upper bound</th><th>ERA5</th><th>Result</th></tr></thead><tbody>${rows.map((r, i) => `<tr><td>${dates[i]}</td>${r ? `<td>${degree(r.low)}</td><td>${degree(r.median)}</td><td>${degree(r.high)}</td><td>${degree(r.actual)}</td><td>${r.outcome}</td>` : '<td colspan="5">—</td>'}</tr>`).join('')}</tbody>`
}

function widthLesson(days, current) {
  const otherBand = band === 90 ? 50 : 90
  const other = score(days, lookAhead, otherBand)
  const diff = Math.abs(current.hits - other.hits)
  return `Switching from ${band}% to ${otherBand}% would catch ${diff === 0 ? 'the same number of' : diff + (band === 90 ? ' fewer' : ' more')} estimates. The average width would change from ${f(delta(current.width))}${unit()} to ${f(delta(other.width))}${unit()}. The middle prediction stays put, so its average miss stays at ${f(delta(current.mae))}${unit()}.`
}

function updateLocalTime() {
  const target = $('#localTarget')
  if (!target || !live) return
  const date = new Date(archiveJob.dates[selectedDay] + 'T00:00:00Z')
  target.textContent =
    ' (' +
    date.toLocaleString('en-US', {
      timeZone: live.timezone,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }) +
    ' local)'
}

function dayExample(r, hasMiss) {
  const wasOpen = !!$('#ordered')?.open
  const min = Math.min(r.actual, r.values[0]),
    max = Math.max(r.actual, r.values.at(-1))
  const x = (t) => (max === min ? 50 : 4 + (92 * (t - min)) / (max - min))
  const lanes = []
  const dots = r.values.map((v) => {
    let lane = lanes.findIndex((last) => x(v) - last >= 3.6)
    if (lane === -1) lane = lanes.length
    lanes[lane] = x(v)
    return `<i style="left:${x(v)}%;bottom:${6 + lane * 9}px"></i>`
  })
  const distance = Math.max(r.low - r.actual, r.actual - r.high, 0)
  const result = distance
    ? `${delta(distance) < 0.05 ? 'less than 0.1' : f(delta(distance))}${unit()} ${r.outcome} the range`
    : 'inside the range'
  $('#dayExample').innerHTML =
    `<div class="exampleTitle"><h3>${dateText(r.date)}</h3>${hasMiss ? '<button class="link" id="nextMiss">Next miss →</button>' : ''}</div>
    <p class="note">00 UTC<span id="localTarget"></span> · Run from ${dateText(shiftDate(r.date, -lookAhead), { month: 'short', day: 'numeric' })}</p>
    <div class="dotStrip" aria-hidden="true" style="height:${Math.max(84, lanes.length * 9 + 14)}px">
      <div style="left:${x(r.low)}%;width:${x(r.high) - x(r.low)}%"></div>${dots.join('')}<b style="left:${x(r.actual)}%"></b>
    </div>
    <div class="stripAxis"><span>${degree(min)}</span><span>${degree(max)}</span></div>
    <p><strong>ERA5 was ${degree(r.actual)}</strong>, ${result}.</p>
    <p class="note">Each dot is one forecast. The shaded band spans ${degree(r.low)} to ${degree(r.high)}. The vertical marker shows the ERA5 estimate.</p>
    <details id="ordered"><summary>How did we get this range?</summary>
      <p class="note">Sort all 31 predictions from coolest to warmest. Cut ${(100 - band) / 2}% from each end to get the ${(100 - band) / 2}th and ${(100 + band) / 2}th percentiles. ${band === 80 ? 'Here those are predictions 4 and 28.' : band === 50 ? 'The lower edge falls halfway between predictions 8 and 9. The upper edge falls halfway between 23 and 24.' : 'The lower edge falls halfway between predictions 2 and 3. The upper edge falls halfway between 29 and 30.'} The median is prediction 16.</p>
      <p class="orderedValues">${r.values.map((v, i) => `<span class="${v < r.low || v > r.high ? 'trimmed' : ''}">${i === 15 ? '<b>' : ''}${degree(v)}${i === 15 ? '</b>' : ''}</span>`).join('')}</p>
      <p class="note">The highlighted values fall inside the range before rounding. The range describes where the predictions fall. Coverage tells you how often it included the later ERA5 estimate.</p>
    </details>`
  $('#ordered').open = wasOpen
  updateLocalTime()
}
