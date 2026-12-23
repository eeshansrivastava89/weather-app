import { clamp } from './math.mjs'
import { dial, fmtDate } from './dial.mjs'
import { landscapeMs } from './journey.mjs'
import { panorama, still, makePrint } from '../seasons/artwork.mjs'
import { frameAt } from '../seasons/scene.mjs'
import { storyContext } from '../seasons/story.mjs'
import { moment, paintMoment } from '../seasons/moment.mjs'

const date = (d) => fmtDate(d, { month: 'short', day: 'numeric', year: 'numeric' })

// Prefer concrete daily changes already supported by the clock. Only use
// validated extremes, never infer freezing days from the mean.
export function screenplay(year, metric) {
  const events = (year.events ?? []).filter((e) => e.values?.length)
  let fallback
  for (const kind of ['temperature', 'daylight', 'precip', 'ridge', 'snow', 'visibility', 'green']) {
    for (const event of events.filter((e) => e.kind === kind)) {
      const scene = moment(event, metric, storyContext(event, year))
      if (scene.change || scene.words.before !== scene.words.after) {
        if (scene.change || kind !== 'temperature') return scene
        fallback ??= scene
      }
    }
    if (fallback) return fallback
  }
  // A single dated print makes no claims about seasonal change.
  const day = year.days[Math.floor((year.days.length - 1) / 2)]
  const temp = (n) => Math.round(metric ? n : n * 1.8 + 32) + (metric ? '°C' : '°F')
  const figures = [temp(day.reading.low), temp(day.reading.high)]
  const unit = day.current ? 'Estimated' : 'Daily reading'
  return {
    day,
    date: date(day.date),
    label: date(day.date) + ' · ' + unit + ' · low ' + figures[0] + ', high ' + figures[1],
    figures,
    unit,
  }
}

const $ = (selector) => document.querySelector(selector)
const ease = (p) => p * p * (3 - 2 * p)

// The clock underneath stays on today. The film uses its immutable scene,
// detector output and print renderer without generating user actions.
export function film({ city, year, geo, dark, metric, chips = [], onPick, onSearch }, reduced, finish) {
  const reel = screenplay(year, metric)
  const { event } = reel
  const last = geo.rows.length - 1
  const end = event?.index ?? Math.floor(last / 2)
  const half = event ? event.values.length / 2 : 0
  const start = event ? end - half * 2 + 1 : end
  const first = event ? end - half : end
  const frame = (i) => frameAt(year, geo.rows[i].date, { story: i === end && !!event })
  const finalFrame = frame(end)
  const root = $('#film'),
    title = $('#filmTitle'),
    backdrop = $('#panorama')
  const proof = $('#proof')
  const launch = $('#filmLaunch'),
    lookup = $('#filmLookup'),
    query = $('#filmQuery'),
    chipRow = $('#filmChips')
  const art = $('#lens').getContext('2d')
  art.setTransform(2, 0, 0, 2, 0, 0)
  const watch = dial($('#face'))
  let arrival,
    shot,
    tick,
    resizeTimer,
    began,
    held = false,
    previous = -Infinity
  // The opening question and network wait are outside the film clock.
  const dialAt = 5100
  const storyAt = dialAt + 5300
  const printAt = storyAt + 8500
  const askAt = printAt + 7600
  const finishAt = askAt + 4000
  root.style.setProperty('--film-duration', finishAt + 'ms')
  root.style.setProperty('--closing-duration', finishAt - askAt + 'ms')
  const cityStart = $('#arrivalFace').getBoundingClientRect()
  root.style.setProperty('--iris', cityStart.top + cityStart.height / 2 + 'px')
  root.hidden = false
  launch.hidden = true
  delete root.dataset.held
  function holdFinale() {
    if (held) return
    held = true
    root.dataset.held = 'true'
  }
  query.onfocus = query.oninput = holdFinale
  lookup.onsubmit = (e) => {
    e.preventDefault()
    const text = query.value.trim()
    finish(false)
    onSearch?.(text)
  }
  chipRow.replaceChildren(
    ...chips.map((place) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = place.place.split(',')[0]
      b.onclick = () => {
        finish(false)
        onPick?.(place)
      }
      return b
    }),
  )

  function layout() {
    watch.setup(geo, metric, dark)
    const width = root.clientWidth,
      height = root.clientHeight
    const options = {
      width,
      height,
      ratio: Math.min(devicePixelRatio, 2, 1750 / Math.max(width, height)),
      dark,
    }
    arrival = panorama(first === end ? finalFrame : frame(first), options)
    backdrop.replaceChildren(arrival.canvas)
    if (first !== end) backdrop.append(still(finalFrame, options))
    previous = -Infinity
    if (shot === 'print') watch.draw({ geo, index: end })
  }
  function resize() {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      try {
        layout()
      } catch (error) {
        console.warn(error)
        finish(false)
      }
    }, 160)
  }
  function caption(kicker, main, emphasis, description = '') {
    const parts = [kicker, main, emphasis, description]
    for (const [i, element] of [...title.children].entries()) {
      element.textContent = parts[i]
      if (!reduced.matches)
        element.animate(
          [
            { opacity: 0, transform: 'translateY(.55em)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          { duration: 640, delay: i * 85, fill: 'backwards', easing: 'cubic-bezier(.2,.75,.24,1)' },
        )
    }
  }
  function cut(next) {
    shot = root.dataset.shot = next
    launch.hidden = shot !== 'question'
    if (shot === 'city') caption('', 'Meet', city + '.')
    if (shot === 'dial') caption(city, 'One spoke', 'for each day.')
    if (shot === 'story') {
      for (const child of title.children) child.textContent = ''
      title.lastElementChild.textContent = reel.label
    }
    if (shot === 'print') {
      // Leave the stamp empty. The animated face lands in the printed border.
      proof.replaceChildren(makePrint(finalFrame, { dark, metric, clock: document.createElement('canvas') }))
      caption(date(finalFrame.date), 'A day worth', 'keeping.')
    }
    if (shot === 'question') {
      caption('', 'What about', 'your city?')
      $('#exitFilm').textContent = 'Explore ' + city + ' →'
    }
  }
  function paint(now) {
    began ??= now
    const t = now - began
    if (t >= finishAt && !held) return finish(true)
    const next =
      t < dialAt
        ? 'city'
        : t < storyAt
          ? 'dial'
          : t < printAt
            ? 'story'
            : t < askAt
              ? 'print'
              : 'question'
    const changed = next !== shot
    if (changed) cut(next)
    if (changed || (!reduced.matches && now - previous >= 30) || previous === -Infinity) {
      previous = now
      if (arrival) {
        const growth = reduced.matches ? 1 : clamp(t / landscapeMs)
        arrival.paint(growth)
        if (growth === 1) arrival = null
      }
      const progress = (from, span) => (reduced.matches ? 1 : ease(clamp((t - from) / span)))
      const sweep = progress(dialAt + 450, storyAt - dialAt - 850)
      const pos = last + (start - last) * sweep + (end - start) * progress(storyAt, 1700)
      const position = reduced.matches ? (shot === 'city' ? last : shot === 'dial' ? start : end) : pos
      if (t < printAt || changed) {
        const tracing = event && shot === 'story' && position >= start
        watch.draw({
          geo,
          index: Math.round(position),
          position,
          reveal: progress(2000, 2200),
          replayFrom: tracing ? start : undefined,
        })
      }
      if (shot === 'story') {
        paintMoment(art, reel, reduced.matches ? 0 : (t - storyAt) / 1000, 'film', false)
      }
    }
    tick = requestAnimationFrame(run)
  }
  function run(now) {
    try {
      paint(now)
    } catch (error) {
      console.warn(error)
      finish(false)
    }
  }
  function dispose() {
    cancelAnimationFrame(tick)
    clearTimeout(resizeTimer)
    removeEventListener('resize', resize)
    root.hidden = true
    launch.hidden = true
    delete root.dataset.shot
    delete root.dataset.held
    query.value = ''
    query.onfocus = query.oninput = lookup.onsubmit = null
    chipRow.replaceChildren()
    backdrop.replaceChildren()
    proof.replaceChildren()
    $('#exitFilm').textContent = 'Skip demo →'
    art.clearRect(0, 0, art.canvas.width, art.canvas.height)
    $('#face').width = 0
  }
  try {
    layout()
    addEventListener('resize', resize)
    tick = requestAnimationFrame(run)
    return dispose
  } catch (error) {
    dispose()
    throw error
  }
}
