import { film } from './film.mjs'

const $ = (selector) => document.querySelector(selector)
const seen = 'weather.intro-v1'
export function firstVisit() {
  if (location.search || location.hash) return false
  try {
    return !localStorage.getItem(seen)
  } catch {
    return false
  }
}

export function welcome(reduced, choose) {
  const cover = $('#arrival')
  const skip = $('#skipIntro')
  const change = $('#changeCity')
  const close = $('#exitFilm')
  const place = $('#place')
  const page = document.querySelectorAll('header,main,footer')
  let stop, fade, session, skipTour
  change.onclick = choose
  function block(value) {
    for (const el of page) el.inert = value
  }
  function exit(complete = false) {
    if (!session) return
    const focused = document.activeElement === close
    const { dispose, done } = session
    session = null
    dispose()
    block(false)
    done()
    if (focused) place.focus({ preventScroll: true })
    if (complete && !reduced.matches) {
      $('#place svg')?.animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }],
        { delay: 380, duration: 620 },
      )
    }
  }
  close.onclick = () => exit()
  function leave() {
    skipTour?.()
    exit()
  }
  addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') leave()
    },
    true,
  )
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) leave()
  })
  addEventListener('pagehide', leave)

  function hide() {
    stop?.()
    stop = null
    skipTour = null
    fade?.cancel()
    fade = null
    cover.inert = false
    cover.hidden = true
    cover.classList.remove('traveling', 'long')
    $('#departure').textContent = $('#distance').textContent = $('#trailNote').textContent = ''
    block(!!session)
  }
  function start(city, intro, signal) {
    exit()
    hide()
    cover.hidden = false
    block(true)
    $('#arrivalCity').textContent = city
    const notes = [
      'Winding the clock…',
      'Counting the rainy days…',
      'Giving the clouds a nudge…',
      'Still waiting on the weather…',
    ]
    let note = 0,
      rotate,
      timer,
      resolve
    const invitation = new Promise((done) => {
      resolve = done
    })
    function wait() {
      clearTimeout(timer)
      $('#invitation').hidden = true
      skip.hidden = !intro
      $('#progress').hidden = change.hidden = false
      $('#arrivalNote').textContent = notes[0]
      rotate = setInterval(() => {
        $('#arrivalNote').textContent = notes[++note]
        if (note === notes.length - 1) clearInterval(rotate)
      }, 3200)
      resolve()
    }
    stop = () => {
      clearTimeout(timer)
      clearInterval(rotate)
      resolve()
    }
    signal.addEventListener('abort', stop, { once: true })
    if (intro) {
      try {
        localStorage.setItem(seen, '1')
      } catch {}
      $('#invitation').hidden = skip.hidden = false
      $('#progress').hidden = change.hidden = true
      skip.onclick = skipTour = () => {
        intro = false
        skipTour = null
        skip.hidden = true
        if (!$('#invitation').hidden) wait()
      }
      timer = setTimeout(() => {
        resolve()
        timer = setTimeout(wait, 100)
      }, 3100)
    } else wait()
    return {
      invitation,
      route(from, to, km, metric, trail) {
        const distance = metric ? km : km / 1.609344
        const digits = distance < 10 ? 1 : 0
        $('#distance').textContent = distance.toLocaleString('en-US', { maximumFractionDigits: digits }) +
          (metric ? ' km' : ' mi')
        $('#departure').textContent = from
        $('#arrivalCity').textContent = to
        if (trail && trail.placesCount >= 3 && trail.totalKm > km + 1) {
          const total = metric ? trail.totalKm : trail.totalKm / 1.609344
          $('#trailNote').textContent =
            trail.placesCount +
            ' places · ' +
            Math.round(total).toLocaleString('en-US') +
            (metric ? ' km explored' : ' mi explored')
        } else {
          $('#trailNote').textContent = ''
        }
        cover.classList.add('traveling')
        cover.classList.toggle('long', from.length + to.length > 18)
      },
      async reveal(actions) {
        if (signal.aborted) return
        const focused = cover.contains(document.activeElement)
        stop()
        if (intro && !document.hidden) {
          try {
            session = { dispose: film(actions, reduced, exit), done: actions.done }
          } catch (error) {
            console.warn(error)
          }
        }
        if (!session) actions.done()
        if (!session && !reduced.matches && !document.hidden) {
          cover.inert = true
          if (cover.classList.contains('traveling')) {
            const face = $('#arrivalFace')
            const a = face.getBoundingClientRect(), b = $('#plot').getBoundingClientRect()
            const x = b.left + b.width / 2 - a.left - a.width / 2
            const y = b.top + b.height / 2 - a.top - a.height / 2
            face.animate([{ transform: 'none' }, {
              transform: 'translate(' + x + 'px,' + y + 'px) scale(' + b.width / a.width + ')',
            }], { duration: 380, easing: 'ease-in-out' })
          }
          fade = cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: 'ease-out' })
          await fade.finished.catch(() => {})
          if (signal.aborted) return
        }
        hide()
        if (focused) (session ? close : place).focus({ preventScroll: true })
      },
    }
  }
  return {
    start,
    hide,
    exit,
    get active() {
      return !!session
    },
  }
}
