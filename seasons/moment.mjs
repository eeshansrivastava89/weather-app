// One chronological series, one vertical scale and one comparison in every host.
import { storyText } from './story.mjs'
import { drawStory, palette, periodInks, series } from './vignette.mjs'

function calendar(start, end) {
  const sameMonth = start.slice(0, 7) === end.slice(0, 7)
  const month = (date) => new Date(date + 'T12:00Z').toLocaleDateString('en-US', {
    month: sameMonth ? 'long' : 'short', timeZone: 'UTC',
  })
  const first = start.slice(0, 4)
  const last = end.slice(0, 4)
  const span = sameMonth ? '' : month(start) + (first === last ? '' : ' ' + first) + '–'
  return span + month(end) + ' ' + last
}

export function moment(event, metric, context) {
  const words = storyText(event, metric, context)
  const { kind, windows } = event
  const first = windows[0][0].slice(0, 4)
  const last = windows[1][1].slice(0, 4)
  // The satellite profile follows the calendar, not the observation year.
  const year = kind === 'green' ? 'Satellite · 2025' : first === last ? first : first + '–' + last
  const source = kind === 'visibility' ? (event.source?.startsWith('Open-Meteo') ? 'Modeled' : 'Reported')
    : kind === 'snow' ? 'Index 0–1' : ''
  const stamp = [source, year].filter(Boolean).join(' · ')
  const note = kind === 'snow' || kind === 'visibility' || kind === 'green' ? stamp : words.tag + ' · ' + stamp
  const label = [
    words.headline, note, words.measure,
    ...words.periods.map((period, i) => period + ' · ' + words.readings[i]),
    words.caption,
  ].join('. ')
  const date = kind === 'green' ? year : calendar(windows[0][0], windows[1][1])
  const subtitle = {
    snow: 'Modeled snow index · 0–1',
    ridge: 'Modeled ridge snow cover',
    visibility: source + ' noon visibility',
    green: 'Seasonal greenness · NDVI',
  }[kind] ?? words.title
  return { event, words, stamp, date, subtitle, change: words.change, label, colors: palette(event), points: series(event) }
}

const muted = '#c4d1df'
function text(c, value, x, y, width, color = muted, emphasis = false) {
  c.textAlign = 'center'
  c.fillStyle = color
  // Canvas maxWidth can squeeze the glyphs. Fit the font proportionally.
  const size = emphasis ? 31 : 18
  const font = px => `${emphasis ? 600 : 400} ${px}px system-ui, sans-serif`
  c.font = font(size)
  const natural = c.measureText(value).width
  if (natural > width) c.font = font(Math.floor(size * width / natural))
  c.fillText(value, x, y)
}

// A single day has a range, never a fabricated second period.
function dailyRange(c, model) {
  c.fillStyle = '#152c47'
  c.fillRect(0, 0, 400, 400)
  text(c, model.date, 200, 132, 270, '#fffaf0', true)
  text(c, model.unit, 200, 162, 260)
  for (const [i, value] of model.figures.entries()) {
    const x = i ? 275 : 125
    text(c, i ? 'High' : 'Low', x, 215, 138)
    text(c, value, x, 247, 140, periodInks[i], true)
  }
}

export function paintMoment(c, model, seconds, layout, detail = true) {
  c.save()
  c.textBaseline = 'alphabetic'
  if (!model.event) {
    dailyRange(c, model)
    c.restore()
    return
  }
  const { words, points, colors, date, subtitle, event } = model
  // Only the film has no close button. The dial keeps the same space
  // under its chart in both play and pause, so showing a fact never shifts it.
  const film = layout === 'film'
  const round = film || layout === 'dial'
  const wide = layout === 'wide'
  const left = wide ? 408 : 0
  const top = round ? 99 : wide ? 0 : 72
  // In the dial, inset the header from the circular edge and shorten
  // the panorama by the same amount. The chart labels stay anchored.
  const inset = layout === 'dial' ? 11 : 0
  const offset = film ? 22 : inset
  c.fillStyle = colors[3]
  c.fillRect(0, 0, wide ? 816 : 400, wide ? 184 : round ? 400 : 282)
  c.fillStyle = colors[0]
  c.fillRect(0, 0, wide ? left : 400, wide ? 184 : top + offset)
  c.translate(0, offset)
  c.save()
  c.translate(left, top)
  c.scale(1, round ? 1 - inset / 158 : .8)
  drawStory(c, event, seconds, points)
  c.restore()

  text(c, date, 200, wide ? 34 : round ? 44 : 18, inset ? 168 : round ? 200 : 376)
  text(c, words.headline, 200, wide ? 72 : round ? 74 : 47, inset ? 252 : round ? 267 : 376, '#fffaf0', true)
  text(c, subtitle, 200, wide ? 102 : round ? 98 : 70, round ? 278 : 376)
  c.translate(0, -inset)
  const baseline = wide ? 146 : round ? 274 : 217
  for (const i of [0, 1]) {
    const x = left + (i ? 275 : 125)
    text(c, words.periods[i], x, baseline, 144)
    text(c, words.readings[i], x, baseline + 32, 144, periodInks[i], true)
  }
  if (detail && !film) text(c, words.fact, 200, wide ? 147 : round ? 333 : 273, round ? 230 : 376)
  c.restore()
}
