import {
  catalogue,
  groups,
  rank,
  samePlace,
  locations,
  atlasMeta,
  atlasGroups,
  ringMarkup,
  contrastPlace,
  surprisePlace,
  nearestCity,
} from './search.mjs'
import { recentPlaces, clearPlaces } from './journey.mjs'
import { unpack } from './shared.mjs'

export function picker(choices, choose, metrics) {
  const dialog = document.querySelector('#search')
  const query = dialog.querySelector('#query')
  const list = dialog.querySelector('#matches')
  const status = dialog.querySelector('#searchStatus')
  const clear = dialog.querySelector('#clearPlaces')
  const actions = dialog.querySelector('#atlasActions')
  const nearMe = dialog.querySelector('#nearMe')
  const opposite = dialog.querySelector('#pickOpposite')
  const surprise = dialog.querySelector('#pickSurprise')
  let current, currentTemp, recent, timer, request, loading, active, submitted, error, searched
  let index = [],
    buttons = [],
    remote = []
  function cancel() {
    clearTimeout(timer)
    request?.abort()
  }
  function pick(row, source) {
    if (!row) return
    cancel()
    dialog.close()
    const { place, latitude, longitude, zip, key } = row
    choose({ place, latitude, longitude, zip, ...(key ? { key } : {}) }, source)
  }
  function select(button) {
    active?.setAttribute('aria-selected', 'false')
    active = button
    if (!active) return query.removeAttribute('aria-activedescendant')
    active.setAttribute('aria-selected', 'true')
    query.setAttribute('aria-activedescendant', active.id)
    active.scrollIntoView({ block: 'nearest' })
  }
  function add(rows, source, heading) {
    if (!rows.length) return
    if (heading) {
      const title = document.createElement('div')
      title.className = 'section'
      title.role = 'presentation'
      title.textContent = heading
      list.append(title)
    }
    for (const row of rows) {
      const b = document.createElement('button')
      b.role = 'option'
      b.id = 'place-' + buttons.length
      b.tabIndex = -1
      b.setAttribute('aria-selected', 'false')
      const [name, ...area] = row.place.split(', ')
      const meta = row.key && atlasMeta[row.key]
      if (meta) {
        b.className = 'atlasRow'
        b.innerHTML = ringMarkup(meta.months)
        const text = document.createElement('span')
        const detail = document.createElement('small')
        detail.textContent = [...area, meta.hook].filter(Boolean).join(' · ')
        text.append(name, detail)
        b.append(text)
      } else {
        const detail = document.createElement('small')
        detail.textContent = area.join(', ')
        b.append(name, detail)
      }
      b.place = row
      b.onclick = () => pick(row, source)
      list.append(b)
      buttons.push(b)
    }
  }
  function render(message = '', keep = false) {
    const text = query.value.trim()
    const numeric = /^\d+$/.test(text)
    const rows = !text || numeric ? remote : rank(text, index, choices, recent, remote)
    // Preserve a keyboard selection or a tap already in progress.
    if (
      keep &&
      buttons.length &&
      (active ||
        list.matches(':active') ||
        (rows.length === buttons.length && rows.every((row, i) => samePlace(row, buttons[i].place))))
    )
      return
    select(null)
    list.replaceChildren()
    buttons = []
    if (!keep) list.parentElement.scrollTop = 0
    clear.hidden = !!text || !recent.length
    if (actions) actions.hidden = !!text
    if (!text) {
      const available = groups(choices, recent, current)
      clear.textContent = available.recent.length ? 'Clear' : 'Clear history'
      add(available.recent, 'recent', 'Recent')
      for (const group of atlasGroups) {
        const inGroup = available.explore.filter((row) => atlasMeta[row.key]?.group === group)
        add(inGroup, 'suggestion', group)
      }
      const ungrouped = available.explore.filter((row) => !atlasMeta[row.key]?.group)
      add(ungrouped, 'suggestion', 'Explore')
    } else add(rows, numeric ? 'zip' : 'search')
    status.classList.toggle('count', !!buttons.length && !message)
    status.textContent = message || (buttons.length ? buttons.length + ' locations' : '')
    query.setAttribute('aria-expanded', String(!!buttons.length))
  }
  function report() {
    if (submitted && error && !buttons.length) {
      metrics?.action('experience_error', { category: error })
      submitted = false
    }
  }
  function update(explicit = false) {
    cancel()
    submitted = explicit
    error = null
    remote = []
    const text = query.value.trim()
    const zip = /^\d+$/.test(text)
    if (!text) return render()
    if (!searched) {
      metrics?.action('search_started')
      searched = true
    }
    if (zip && text.length !== 5) return render('Enter a five-digit US ZIP.')
    if (!zip && text.split(',')[0].trim().length < (explicit ? 2 : 3))
      return render('Type at least three letters for more places.')
    render('Searching…')
    const controller = (request = new AbortController())
    timer = setTimeout(async () => {
      try {
        const rows = await locations(text, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]))
        if (controller.signal.aborted) return
        remote = rows
        if (!zip && !rows.length && !buttons.length) await loading
        if (controller.signal.aborted) return
        render(zip ? 'No match for this ZIP.' : 'No match. Check the spelling or add a region.', true)
        if (!buttons.length) error = 'no_match'
      } catch {
        if (controller.signal.aborted) return
        error = 'search'
        render(
          zip ? 'Could not check this ZIP. Try again.' : 'City lookup unavailable. Try a larger town.',
          true,
        )
      }
      report()
    }, 220)
  }
  query.oncompositionstart = cancel
  query.oninput = (e) => {
    if (!e.isComposing) update()
  }
  query.oncompositionend = () => update()
  query.onkeydown = (e) => {
    if (e.isComposing || !buttons.length) return
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const i = active ? buttons.indexOf(active) : d === 1 ? -1 : 0
    select(buttons[(i + d + buttons.length) % buttons.length])
  }
  dialog.querySelector('#lookup').onsubmit = (e) => {
    e.preventDefault()
    if (active) return active.click()
    const name = query.value.split(',')[0].trim()
    if (name.length === 2 && !/^\d+$/.test(name)) return update(true)
    submitted = true
    if (buttons.length) select(buttons[0])
    else report()
  }
  clear.onclick = () => {
    clearPlaces()
    recent = []
    query.focus()
    render()
  }
  if (opposite) {
    opposite.onclick = () => pick(contrastPlace(current, recent, currentTemp), 'suggestion')
  }
  if (surprise) {
    surprise.onclick = () => pick(surprisePlace(current, recent), 'suggestion')
  }
  if (nearMe) {
    nearMe.onclick = () => {
      if (!navigator.geolocation) {
        status.classList.remove('count')
        status.textContent = 'Location unavailable in this browser. Type a city or ZIP.'
        return
      }
      status.classList.remove('count')
      status.textContent = 'Finding your nearest city…'
      navigator.geolocation.getCurrentPosition(
        async ({ coords }) => {
          if (!dialog.open) return
          await loading
          const hit = nearestCity(coords.latitude, coords.longitude, index, choices)
          if (hit) pick(hit, 'search')
          else {
            status.classList.remove('count')
            status.textContent = 'Could not match your location. Type a city or ZIP.'
          }
        },
        () => {
          if (!dialog.open) return
          status.classList.remove('count')
          status.textContent = 'Location permission unavailable. Type a city or ZIP.'
        },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 },
      )
    }
  }
  // On phones the keyboard can cover the bottom of a fixed dialog.
  const viewport = window.visualViewport
  function fit() {
    if (viewport) dialog.style.setProperty('--available', viewport.height + 'px')
  }
  dialog.onclose = () => {
    viewport?.removeEventListener('resize', fit)
    cancel()
    query.value = ''
  }
  return (place, initial = '', tempC = null) => {
    current = place
    currentTemp = tempC
    searched = false
    recent = recentPlaces()
    query.value = initial
    update(!!initial)
    fit()
    viewport?.addEventListener('resize', fit)
    dialog.showModal()
    query.focus()
    if (initial) query.setSelectionRange(initial.length, initial.length)
    loading ??= fetch(new URL('./places.bin', import.meta.url), { signal: AbortSignal.timeout(8000) })
      .then(unpack)
      .then((response) => response.json())
      .then((data) => {
        index = catalogue(data)
        if (dialog.open && query.value.trim() && !/^\d+$/.test(query.value.trim()))
          render(error ? status.textContent : 'Searching…', true)
      })
      .catch(() => {
        loading = null
      })
  }
}
