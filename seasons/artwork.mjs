import { landscape } from './print.mjs'
import { drawStory, palette, series } from './vignette.mjs'
import { storyText } from './story.mjs'

// A wide plate fits the print. Narrow frames stack the title, art and dates.
// Keep chart pixels independent of font metrics and terrain resolution.
function plate(event, metric) {
  const words = storyText(event, metric)
  const { title, delta, periods, before, after, caption, tag } = words
  const points = series(event)
  const [top, , , ink] = palette(event)
  const label = [tag, title, delta, periods[0], before, periods[1], after, caption].join('. ')
  function paint(c, seconds, compact) {
    c.save()
    const width = compact ? 400 : 816
    c.fillStyle = ink
    c.fillRect(0, 0, width, compact ? 282 : 184)
    c.fillStyle = top
    c.fillRect(0, 0, 400, compact ? 64 : 18)
    c.save()
    c.translate(0, compact ? 57 : 9)
    drawStory(c, event, seconds, 1, points)
    c.restore()
    function text(value, x, y, size, limit, color = '#fff3dd', align = 'left') {
      c.fillStyle = color
      c.textAlign = align
      c.font = size + 'px Helvetica Neue,Arial,sans-serif'
      c.fillText(value, x, y, limit)
    }
    const x = compact ? 18 : 424
    text(tag, x, compact ? 22 : 29, 15, 200, '#ddd3c0')
    text(title, x, compact ? 48 : 62, compact ? 21 : 25, 202)
    text(delta, width - 18, compact ? 45 : 62, compact ? 32 : 34, 150, '#fff3dd', 'right')
    for (let i = 0; i < 2; i++) {
      const color = i ? '#ffae75' : '#94e5f1'
      if (compact) text(periods[i] + '  ·  ' + (i ? after : before), x + i * 190, 241, 17, 173, color)
      else {
        text(periods[i], x + i * 190, 94, 18, 174, color)
        text(i ? after : before, x + i * 190, 133, 34, 174, color)
      }
    }
    text(caption, x, compact ? 268 : 165, 16, 365)
    c.restore()
  }
  return { paint, label }
}

// Hosts choose the viewport and elapsed time. Both still and moving art use
// the same painter and layers as the clock. No location or network adapter.
function layers(doc) {
  const land = doc.createElement('canvas')
  const air = doc.createElement('canvas')
  return { land, air, painter: landscape(land, air) }
}

export function mountLandscape(
  host,
  frame,
  { dark = false, paused = false, layout = {}, metric = true } = {},
) {
  const doc = host.ownerDocument
  const { land, air, painter } = layers(doc)
  for (const el of [land, air]) {
    el.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'
    host.append(el)
  }
  const story = frame.story && plate(frame.story, metric)
  const inset = story && doc.createElement('canvas')
  let compact
  if (inset) {
    inset.setAttribute('role', 'img')
    inset.dataset.story = frame.story.kind
    inset.setAttribute('aria-label', story.label)
    inset.style.cssText =
      'position:absolute;left:50%;transform:translateX(-50%);height:auto;pointer-events:none;border-radius:8px;box-shadow:0 4px 24px #12253840'
    host.append(inset)
  }
  let elapsed = 0,
    last = null,
    id,
    disposed = false,
    sizeKey
  function draw() {
    const width = host.clientWidth,
      height = host.clientHeight
    if (!width || !height || disposed) return
    const ratio = layout.ratio ?? Math.min(devicePixelRatio, 2, Math.sqrt(5000000 / (width * height)))
    const key = [width, height, ratio].join('/')
    if (key === sizeKey) return
    sizeKey = key
    painter.size({ ...layout, width, height, ratio })
    painter.paint(frame, dark, elapsed)
    if (inset) {
      compact = width < 620 && height > width
      inset.width = (compact ? 400 : 816) * 2
      inset.height = (compact ? 282 : 184) * 2
      inset.style.width = Math.min(width * 0.89, compact ? 360 : 684, height * (compact ? 0.52 : 1.45)) + 'px'
      inset.style.top = height < 480 ? '32%' : 'max(var(--story-top, 40px), 12%)'
      const ctx = inset.getContext('2d')
      ctx.scale(2, 2)
      story.paint(ctx, elapsed, compact)
    }
  }
  function animate(now) {
    if (last === null) last = now
    if (now - last >= 32) {
      elapsed += Math.min(0.1, (now - last) / 1000)
      last = now
      painter.atmosphere(elapsed)
      if (inset) story.paint(inset.getContext('2d'), elapsed, compact)
    }
    id = requestAnimationFrame(animate)
  }
  function sync() {
    cancelAnimationFrame(id)
    last = null
    if (!disposed && !paused && !doc.hidden) id = requestAnimationFrame(animate)
  }
  const observer = new ResizeObserver(draw)
  observer.observe(host)
  doc.addEventListener('visibilitychange', sync)
  draw()
  sync()
  return {
    pause(value = true) {
      paused = value
      sync()
    },
    destroy() {
      disposed = true
      sync()
      observer.disconnect()
      doc.removeEventListener('visibilitychange', sync)
      land.remove()
      air.remove()
      inset?.remove()
    },
  }
}

export function still(frame, { dark = false, seconds = 0, ...layout }) {
  const { land, air, painter } = layers(document)
  painter.size(layout)
  painter.paint(frame, dark, seconds)
  const c = land.getContext('2d')
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.drawImage(air, 0, 0)
  air.width = 0
  return land
}

export function editionDate(frame) {
  return new Date(frame.date + 'T12:00Z').toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function measurements(frame, metric) {
  const { current, reading, air, length } = frame
  const sample = current ?? reading
  const value = Math.round(metric ? sample.t : sample.t * 1.8 + 32)
  const precipitation = Number.isFinite(sample.rain) ? (metric ? sample.rain : sample.rain / 25.4) : null
  const unit = metric ? ' mm' : ' in'
  const threshold = metric ? 0.1 : 0.01
  const rain =
    precipitation == null
      ? null
      : precipitation > 0 && precipitation < threshold
        ? '<' + threshold
        : Number(precipitation.toFixed(metric ? 1 : 2))
  const minutes = Math.round(length * 60)
  const range = air && air.visibility / (metric ? 1000 : 1609.344)
  return [
    [current ? current.time.slice(11) + ' local' : 'Daily mean', value + (metric ? '°C' : '°F')],
    [
      current?.interval ? 'Precip. · ' + current.interval / 60 + ' min' : 'Precipitation',
      rain == null ? 'Unavailable' : rain + unit,
    ],
    ['Daylight', Math.floor(minutes / 60) + 'h ' + String(minutes % 60).padStart(2, '0') + 'm'],
    air
      ? [
          air.source === 'model' ? 'Visibility · model' : 'Visibility · ' + air.report.id,
          (air.source === 'station' && air.report.limit ? '≥' : '') +
            (range < 0.1 ? '<0.1' : Number(range.toFixed(1))) +
            (metric ? ' km' : ' mi'),
        ]
      : ['Visibility', 'Unavailable'],
  ]
}

// A 4:5 paper print. Rasterize the colophon too so provenance travels
// with the exported PNG. No remote fonts, images or live DOM measurements.
export function makePrint(frame, { dark = false, metric = true } = {}) {
  const paper = document.createElement('canvas')
  const ratio = 2
  paper.width = 900 * ratio
  paper.height = 1125 * ratio
  const c = paper.getContext('2d')
  c.scale(ratio, ratio)
  const ink = '#241e19',
    terra = '#ae4122',
    soft = '#615443'
  c.fillStyle = '#f7f0e2'
  c.fillRect(0, 0, 900, 1125)
  const mono = 'Menlo,monospace'
  const sans = 'Helvetica Neue,Arial,sans-serif'
  const serif = 'Times New Roman,serif'
  function type(text, x, y, width, size, font, color = ink, right = false) {
    c.fillStyle = color
    c.textAlign = right ? 'right' : 'left'
    c.font = size + 'px ' + font
    if (c.measureText(text).width > width) c.font = (size * width) / c.measureText(text).width + 'px ' + font
    c.fillText(text, x, y)
  }
  const rule = (y) => {
    c.fillStyle = '#c1b6a5'
    c.fillRect(42, y, 816, 1)
  }
  const [name, ...region] = frame.place.name.split(',').map((x) => x.trim())
  const north = frame.place.latitude,
    east = frame.place.longitude
  const coords =
    Math.abs(north).toFixed(2) +
    '° ' +
    (north < 0 ? 'S' : 'N') +
    '   ' +
    Math.abs(east).toFixed(2) +
    '° ' +
    (east < 0 ? 'W' : 'E')
  c.save()
  c.translate(55, 51)
  c.fillStyle = terra
  for (let i = 0; i < 24; i++) {
    c.fillRect(-0.9, 5, 1.8, i % 2 ? 7 : 10)
    c.rotate(Math.PI / 12)
  }
  c.restore()
  type('WEATHER CLOCK    /    EESHANS.COM', 82, 56, 452, 16, mono, terra)
  type(coords, 858, 56, 315, 16, mono, soft, true)
  rule(78)
  type(name, 40, 158, 535, 80, serif)
  type(region.join(', '), 44, 192, 490, 21, sans, soft)
  type(editionDate(frame), 858, 156, 280, 29, serif, ink, true)
  type(
    frame.story ? 'PERIOD END' : frame.current ? frame.current.time.slice(11) + ' LOCAL' : 'DAILY STUDY',
    858,
    192,
    270,
    16,
    mono,
    terra,
    true,
  )
  const story = frame.story && plate(frame.story, metric)
  const height = story ? 462 : 658
  const art = still(frame, { width: 816, height, ratio, dark })
  c.drawImage(art, 42, 219, 816, height)
  if (story) {
    c.save()
    c.translate(42, 693)
    story.paint(c, 0, false)
    c.restore()
  }
  art.width = 0
  measurements(frame, metric).forEach(([name, value], i) => {
    type(name.toUpperCase(), 42 + i * 209, 918, 189, 15, mono, soft)
    type(value, 42 + i * 209, 959, 194, 34, serif)
  })
  rule(983)
  const light = frame.sun
    ? frame.current
      ? 'Light at sample time'
      : 'Light at local noon'
    : 'Symbolic light'
  const notes = [
    frame.story && 'Comparison · ' + frame.story.source + '. Readings below the chart are for the end date.',
    'Illustration · ' + light + ' · Vegetation, snow and shading estimated.',
    frame.gaps.length ? 'Missing ' + frame.gaps.join(', ') + '.' : '',
    frame.air
      ? 'Visibility ' +
        (frame.air.source === 'station' ? frame.air.report.time : frame.air.time).slice(11) +
        ' local.'
      : '',
  ]
    .filter(Boolean)
    .join(' ')
  const origin =
    frame.temperatureSource && frame.temperatureSource !== frame.source
      ? 'Temperature from ' + frame.temperatureSource + ' · Daily precipitation from ' + frame.source
      : frame.source
  const sources = [origin, ...frame.credits.filter((item) => item !== frame.source)]
    .filter(Boolean)
    .join(' · ')
  function lines(text, size) {
    c.font = size + 'px ' + sans
    const result = ['']
    for (const word of text.split(' ')) {
      const next = (result.at(-1) + ' ' + word).trim()
      if (c.measureText(next).width > 816) result.push(word)
      else result[result.length - 1] = next
    }
    return result
  }
  let size = 16,
    rows
  do {
    rows = [...lines(notes, size), ...lines(sources, size)]
    if (rows.length * size * 1.3 <= 104) break
    size--
  } while (size > 10)
  rows.forEach((row, i) => type(row, 42, 1014 + i * size * 1.3, 816, size, sans, soft))
  paper.setAttribute('role', 'img')
  paper.setAttribute(
    'aria-label',
    [
      frame.place.name,
      editionDate(frame),
      ...(story ? [story.label] : []),
      ...measurements(frame, metric).map((x) => x.join(' ')),
      notes,
      sources,
    ].join('. '),
  )
  return paper
}
