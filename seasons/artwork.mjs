import { landscape } from './print.mjs'
import { drawStory, palette, series } from './vignette.mjs'
import { storyText } from './story.mjs'

// A wide plate fits the print. Narrow frames stack the title, art and dates.
// Keep chart pixels independent of font metrics and terrain resolution.
function plate(event, metric, context) {
  const words = storyText(event, metric, context)
  const { headline, measure, periods, before, after, caption, tag } = words
  const points = series(event)
  const [top, , , ink] = palette(event)
  const label = [headline, tag, measure, periods[0], before, periods[1], after, caption.replace(/\.$/, '')].join('. ')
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
    text(tag, x, compact ? 21 : 27, 15, 139, '#ddd3c0')
    text(measure, width - 18, compact ? 21 : 27, 16, 215, '#fff3dd', 'right')
    text(headline, x, compact ? 50 : 63, compact ? 28 : 32, 364)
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
  const story = frame.story && plate(frame.story, metric, frame.storyContext)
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

// Standalone prints without a clock use the illustrated stamp.
function drawStamp(c, clock, temperature) {
  const red = '#b14124',
    blue = '#204359',
    cream = '#fff3d5'
  function circle(x, y, r) {
    c.beginPath()
    c.arc(x, y, r, 0, 2 * Math.PI)
    c.fillStyle = cream
    c.fill()
  }
  c.save()
  if (clock) {
    c.translate(743, 142)
    c.fillStyle = cream
    c.fillRect(-90, -90, 180, 180)
    for (let i = -8; i <= 8; i++) {
      for (const edge of [-90, 90]) {
        circle(i * 10, edge, 4)
        circle(edge, i * 10, 4)
      }
    }
    c.fillStyle = blue
    c.fillRect(-83, -83, 166, 166)
    c.drawImage(clock, -82, -82, 164, 164)
  } else {
    c.translate(770, 124)
    c.rotate(0.084)
    c.fillStyle = cream
    c.fillRect(-57, -68, 114, 136)
    for (let i = -5; i <= 5; i++) for (const y of [-68, 68]) circle(10 * i, y, 4)
    for (let i = -6; i <= 6; i++) for (const x of [-57, 57]) circle(x, 10 * i, 4)
    c.fillStyle = blue
    c.fillRect(-50, -61, 100, 122)
    c.save()
    c.beginPath()
    c.rect(-46, -57, 92, 82)
    c.clip()
    c.fillStyle = '#efab5d'
    c.fillRect(-46, -57, 92, 82)
    c.translate(0, -12)
    c.fillStyle = red
    for (let i = 0; i < 36; i++) {
      c.rotate(Math.PI / 18)
      c.fillRect(-1.7, 24, 3.4, 44)
    }
    circle(0, 0, 20)
    for (let i = 0; i < 3; i++) {
      c.beginPath()
      for (let x = -47; x <= 47; x++) c.lineTo(x, 11 + 10 * i + 6 * Math.sin(x / 15 + i * 2))
      c.lineTo(47, 38)
      c.lineTo(-47, 38)
      c.fillStyle = [blue, cream, blue][i]
      c.fill()
    }
    c.restore()
    c.fillStyle = cream
    c.font = 'bold 27px Georgia,serif'
    c.textAlign = 'center'
    c.fillText(temperature, 0, 52, 89)
  }
  c.restore()
}

// A portrait or landscape postcard. Rasterize the colophon too so provenance travels
// with the exported PNG. No remote fonts, images or live DOM measurements.
export function makePrint(frame, { dark = false, metric = true, clock, wide = false } = {}) {
  const paper = document.createElement('canvas')
  const ratio = 2
  const width = wide ? 1350 : 900
  const height = wide ? 900 : 1125
  const inner = width - 84
  paper.width = width * ratio
  paper.height = height * ratio
  const c = paper.getContext('2d')
  c.scale(ratio, ratio)
  const ink = '#241e19',
    terra = '#ae4122',
    soft = '#615443'
  c.fillStyle = '#f7f0e2'
  c.fillRect(0, 0, width, height)
  const mono = 'Menlo,monospace'
  const sans = 'Helvetica Neue,Arial,sans-serif'
  const serif = 'Georgia,Times New Roman,serif'
  function type(text, x, y, width, size, font, color = ink, right = false) {
    c.fillStyle = color
    c.textAlign = right ? 'right' : 'left'
    c.font = size + 'px ' + font
    if (c.measureText(text).width > width) c.font = (size * width) / c.measureText(text).width + 'px ' + font
    c.fillText(text, x, y)
  }
  const rule = (y) => {
    c.fillStyle = '#c1b6a5'
    c.fillRect(42, y, inner, 1)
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
  const story = frame.story && plate(frame.story, metric, frame.storyContext)
  const top = wide ? 145 : 219
  const bottom = wide ? (story ? 548 : 661) : story ? 681 : 877
  const art = still(frame, { width: inner, height: bottom - top, ratio, dark })
  // Extend the sky into the title margin without obscuring the local skyline.
  c.drawImage(art, 0, 0, art.width, 1, 42, 30, inner, top - 30)
  c.drawImage(art, 42, top, inner, bottom - top)
  art.width = 0
  const wash = c.createLinearGradient(0, 30, 0, wide ? 276 : 340)
  const night = frame.night || dark
  const sky = night ? '#1a2639' : '#f5e9cc'
  wash.addColorStop(0, sky)
  wash.addColorStop(0.55, sky + 'f5')
  wash.addColorStop(1, sky + '00')
  c.fillStyle = wash
  c.fillRect(42, 30, inner, 310)
  const blue = '#204359'
  const stripes = wide ? 52 : 34
  for (let i = 0; i < stripes; i++) {
    c.fillStyle = i % 2 ? blue : terra
    for (const y of [10, height - 19]) {
      const x = 42 + (inner / stripes) * i
      c.beginPath()
      c.moveTo(x, y + 9)
      c.lineTo(x + 8, y)
      c.lineTo(x + 22, y)
      c.lineTo(x + 14, y + 9)
      c.fill()
    }
  }
  c.save()
  if (wide) {
    c.translate(15, 10)
    c.scale(0.85, 0.85)
  }
  c.font = 'italic 42px Georgia,serif'
  c.fillStyle = night ? '#ffab7a' : terra
  c.fillText('Greetings from', 68, 80)
  c.font = 'bold 126px ' + serif
  const sizeName = Math.min(126, ((wide ? 1020 : clock ? 565 : 610) * 126) / c.measureText(name).width)
  c.font = 'bold ' + sizeName + 'px ' + serif
  // Fit accented capitals and descenders between the greeting and the region.
  const bounds = c.measureText(name)
  const baseline = Math.max(144 + sizeName * 0.34, 99 + bounds.actualBoundingBoxAscent)
  c.fillStyle = night ? '#ae4122' : '#d99668'
  c.fillText(name, 67, baseline + 4)
  c.fillStyle = night ? '#fff3d5' : blue
  c.fillText(name, 64, baseline)
  type(
    region.join(', '),
    70,
    baseline + bounds.actualBoundingBoxDescent + 39,
    wide ? 990 : 464,
    26,
    sans,
    night ? '#fff3d5' : blue,
  )
  c.restore()
  const readings = measurements(frame, metric)
  c.save()
  c.translate(width - 900, 0)
  drawStamp(c, clock, readings[0][1])
  c.restore()
  if (story) {
    c.save()
    c.translate(42, bottom + 12)
    story.paint(c, 0, false)
    c.restore()
  }
  const side = wide && story
  const dateX = side ? 890 : 42
  const row = wide ? (side ? 618 : 712) : 931
  type(editionDate(frame), dateX, row, 417, 43, serif, blue)
  type(coords, dateX + 1, row + 33, 355, 19, mono, soft)
  const step = wide && !story ? 218 : 132
  const measureY = side ? row + 80 : row - 14
  readings.slice(0, 3).forEach(([label, value], i) => {
    const x = (side ? dateX : wide ? width - 42 - 3 * step : 480) + i * step
    type(label.toUpperCase(), x, measureY, step - 14, 16, mono, terra)
    type(value, x, measureY + 43, step - 14, 31, serif)
  })
  rule(height - 143)
  type('WEATHER.EESHANS.COM', 42, height - 114, 420, 22, mono, terra)
  type(readings[3].join('  '), width - 42, height - 114, 372, 17, mono, soft, true)
  const light = frame.sun
    ? frame.current
      ? 'Light at sample time'
      : 'Light at local noon'
    : 'Symbolic light'
  const notes = [
    frame.story && 'Comparison · ' + frame.story.source + '. Daily readings are for the end date.',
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
      if (c.measureText(next).width > inner) result.push(word)
      else result[result.length - 1] = next
    }
    return result
  }
  let size = 16,
    rows
  do {
    rows = [...lines(notes, size), ...lines(sources, size)]
    if (rows.length * size * 1.2 <= 76) break
    size--
  } while (size > 10)
  rows.forEach((row, i) => type(row, 42, height - 91 + i * size * 1.2, inner, size, sans, soft))
  paper.setAttribute('role', 'img')
  paper.setAttribute(
    'aria-label',
    [
      frame.place.name,
      editionDate(frame),
      ...(story ? [story.label] : []),
      ...readings.map((x) => x.join(' ')),
      notes,
      sources,
    ].join('. '),
  )
  return paper
}
