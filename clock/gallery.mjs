import { editionDate, makePrint } from '../seasons/artwork.mjs'
import { dial } from './dial.mjs'
import { frameAt } from '../seasons/scene.mjs'

function save(blob, name) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

function filename(frame) {
  return (
    frame.place.name
      .split(',')[0]
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .toLowerCase() +
    '-' +
    frame.date
  )
}

export function saveScene(year, date) {
  const frame = frameAt(year, date)
  save(new Blob([JSON.stringify(year)], { type: 'application/json' }), filename(frame) + '-year.json')
}

// Only the public map point and label travel with a non-preset place. Keep
// search terms, ZIPs, session state and the weather record out of the link.
export function postcardHash(place, date, { metric, dark, story, wide }) {
  const params = new URLSearchParams({ postcard: date })
  if (place.key) params.set('city', place.key)
  else {
    params.set('place', place.place)
    params.set('lat', place.latitude)
    params.set('lon', place.longitude)
  }
  if (wide) params.set('layout', 'landscape')
  if (metric) params.set('unit', 'C')
  if (dark) params.set('night', '1')
  if (story) params.set('story', story.kind)
  return '#' + params
}

// Fragments are public input. Invalid tracking data must not break a valid card.
const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export function readPostcard(hash, choices) {
  if (!hash.startsWith('#postcard=') || hash.length > 3000) return null
  const args = new URLSearchParams(hash.slice(1))
  const date = args.get('postcard')
  const time = Date.parse(date + 'T00:00Z')
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== date
  )
    return null
  let place = choices.find((p) => p.key === args.get('city'))
  if (!place) {
    const name = args.get('place')?.trim()
    const lat = args.get('lat'),
      lon = args.get('lon')
    const decimal = /^-?\d{1,3}(?:\.\d+)?$/
    if (
      !name ||
      name.length > 256 ||
      !name.split(',')[0].trim() ||
      /[<>\p{Cc}\p{Bidi_Control}]/u.test(name) ||
      !decimal.test(lat) ||
      !decimal.test(lon) ||
      Math.abs(Number(lat)) > 90 ||
      Math.abs(Number(lon)) > 180
    )
      return null
    place = { place: name, latitude: Number(lat), longitude: Number(lon) }
  }
  const ids = args.getAll('share')
  return {
    ...(ids.length === 1 && validId.test(ids[0]) ? { shareId: ids[0] } : {}),
    date,
    place,
    wide: args.get('layout') === 'landscape',
    metric: args.get('unit') === 'C',
    dark: args.get('night') === '1',
    story: args.get('story'),
  }
}

export function thumbnail(canvas, land, air) {
  if (!land.width || !land.height) return
  const c = canvas.getContext('2d')
  const h = Math.min(land.height, land.width / 1.5)
  const w = h * 1.5
  const x = (land.width - w) / 2
  const y = Math.max(0, land.height * 0.94 - h)
  for (const layer of [land, air]) c.drawImage(layer, x, y, w, h, 0, 0, canvas.width, canvas.height)
}

// The PNG freezes the visible reading. The link redraws it from the
// recipient's available history, which can change after the card is sent.
export function paintCard(frame, style, geo, paper) {
  // Render from the same year as the dial. A shared link can select a
  // different palette or unit from the recipient's own clock.
  const clock = document.createElement('canvas')
  const face = dial(clock, { miniature: true })
  face.setup(geo, style.metric, style.dark)
  face.draw({ geo, index: geo.rows.findIndex((row) => row.date === frame.date) })
  const card = makePrint(frame, { ...style, clock }, paper)
  clock.width = 0
  card.classList.toggle('wide', !!style.wide)
  return card
}

export function openGallery(dialog, frame, style, metrics, geo, onChooseCity) {
  const find = (id) => dialog.querySelector('#' + id)
  const sheet = find('sheet'),
    status = find('artStatus'),
    input = find('cardLink'),
    explore = find('cardExplore'),
    clockBtn = find('cardClock'),
    cityBtn = find('cardYourCity')
  const share = find('shareCard'),
    download = find('artAction')
  const card = paintCard(frame, style, geo)
  const url = location.href
  const placeName = frame.place.name.split(',')[0]
  const title = placeName + ' · ' + editionDate(frame)
  const note =
    style.story && !frame.story
      ? 'This story is no longer available. Showing the day’s weather.'
      : frame.current
        ? 'Today’s weather updates. Save the image to keep this moment.'
        : 'The link works while this date is on the clock. Save the image to keep it.'
  status.textContent = note
  input.hidden = true
  find('cardTools').hidden = false
  if (explore) {
    const incoming = style.entry === 'link'
    explore.hidden = !incoming
    if (incoming) {
      clockBtn.textContent = 'Explore ' + placeName + '’s year'
      clockBtn.onclick = () => find('artBack').click()
      cityBtn.onclick = () => onChooseCity?.()
    } else {
      clockBtn.onclick = cityBtn.onclick = null
    }
  }
  sheet.replaceChildren(card)
  if (!dialog.open) dialog.showModal()
  let tracking
  function viewed() {
    if (card.isConnected && dialog.open && !document.hidden) tracking = metrics?.postcard(frame, style)
  }
  if (document.hidden) document.addEventListener('visibilitychange', viewed, { once: true })
  else viewed()
  const payload = { title: 'Weather Clock · ' + title, text: 'Greetings from ' + title, url }
  const native = navigator.share && (!navigator.canShare || navigator.canShare(payload))
  share.querySelector('span').textContent = native ? 'Share link' : 'Copy link'
  share.onclick = async () => {
    status.textContent = note
    input.hidden = true
    // Only the outgoing fragment gets an ID. Each tap starts a new chain,
    // even when forwarding a received link. Do not delay user activation.
    const id = globalThis.crypto?.randomUUID?.()
    const link = id ? url + '&share=' + id : url
    const complete = id && tracking?.request(id, native ? 'native' : 'copy')
    if (native) {
      try {
        await navigator.share({ ...payload, url: link })
        complete?.('native')
        return
      } catch (error) {
        if (error.name === 'AbortError' || !card.isConnected) return
      }
    }
    try {
      await navigator.clipboard.writeText(link)
      complete?.('copy')
      if (card.isConnected) status.textContent = 'Postcard link copied.'
    } catch {
      if (!card.isConnected) return
      status.textContent = 'Select and copy this link.'
      input.hidden = false
      input.value = link
      input.focus()
      input.select()
    }
  }
  download.onclick = () => {
    card.toBlob((blob) => {
      if (blob) {
        save(blob, filename(frame) + (style.wide ? '-landscape.png' : '.png'))
        tracking?.download()
        metrics?.action('export_requested', { format: 'png' })
      } else {
        metrics?.action('experience_error', { category: 'export' })
        if (card.isConnected) status.textContent = 'Image unavailable. Try again.'
      }
    })
  }
  // Reuse the canvas so the delivery animation runs only on first open.
  return (updated) => {
    if (dialog.open && card.isConnected) paintCard(updated, style, geo, card)
  }
}
