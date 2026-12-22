// A first visit and a requested demo use the same small, interruptible tour.
// Link recipients always go directly to their chosen view.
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
  const guide = $('#guide')
  const next = $('#advance')
  const skip = $('#skipIntro')
  const change = $('#changeCity')
  let stop, frame, fade
  change.onclick = choose

  function exit() {
    cancelAnimationFrame(frame)
    if (guide.contains(document.activeElement)) $('#plot').focus({ preventScroll: true })
    guide.hidden = true
    next.onclick = null
    document.querySelector('.demo-pin')?.classList.remove('demo-pin')
  }
  $('#exitGuide').onclick = exit
  function outside(event) {
    if (!guide.hidden && !guide.contains(event.target)) exit()
  }
  addEventListener('pointerdown', outside, true)
  addEventListener('click', outside, true)
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!cover.hidden && !skip.hidden) skip.click()
      else if (!guide.hidden) exit()
    } else if (e.key !== 'Tab') outside(e)
  }, true)

  // Keep the caption attached to the real instrument, including on small phones.
  function teach({ stops, current, rows, turn, open, card }) {
    if (rows.length < 2) return
    guide.hidden = false
    const target = stops.reduce((best, s) =>
      !best || Math.abs(current - s.index) > Math.abs(current - best.index) ? s : best, null)
    const to = target?.index ?? Math.floor(rows.length / 2)
    const date = new Date(rows[to].date + 'T12:00Z').toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', timeZone: 'UTC',
    })
    function step(number, text, action, run) {
      $('#step').textContent = number + ' / ' + (target ? 3 : 2)
      $('#tip').textContent = text
      next.textContent = action + ' →'
      next.onclick = run
    }
    function postcard() {
      step(target ? 3 : 2, 'Send this day to a friend.', 'Postcard', () => {
        exit()
        card()
      })
    }
    function arrive() {
      turn(to)
      if (!target) return postcard()
      const pin = $('#stops').children[stops.indexOf(target)]
      pin?.classList.add('demo-pin')
      step(2, 'Each pin tells a weather story.', 'Open pin', () => {
        pin?.classList.remove('demo-pin')
        open(target)
        postcard()
      })
    }
    step(1, 'Drag the rim to change days.', 'Try ' + date, () => {
      next.onclick = null
      if (reduced.matches) return arrive()
      const start = performance.now()
      function animate(t) {
        const p = Math.max(0, (t - start) / 1500)
        if (p >= 1) return arrive()
        turn(Math.round(current + (to - current) * (1 - Math.pow(1 - p, 2))))
        frame = requestAnimationFrame(animate)
      }
      frame = requestAnimationFrame(animate)
    })
  }

  function hide() {
    stop?.()
    stop = null
    fade?.cancel()
    fade = null
    cover.inert = false
    cover.hidden = true
    for (const el of document.querySelectorAll('header,main,footer')) el.inert = false
  }
  function start(city, intro, signal) {
    exit()
    hide()
    cover.hidden = false
    for (const el of document.querySelectorAll('header,main,footer')) el.inert = true
    $('#arrivalCity').textContent = city
    const notes = ['Winding the clock…', 'Counting the rainy days…', 'Giving the clouds a nudge…', 'Still waiting on the weather…']
    let note = 0, rotate, timer, resolve
    const invitation = new Promise((done) => { resolve = done })
    function wait() {
      clearTimeout(timer)
      $('#invitation').hidden = skip.hidden = true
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
      try { localStorage.setItem(seen, '1') } catch {}
      $('#invitation').hidden = skip.hidden = false
      $('#progress').hidden = change.hidden = true
      skip.onclick = () => {
        intro = false
        wait()
      }
      // Keep the last line in place if the scene is already ready.
      timer = setTimeout(() => {
        resolve()
        timer = setTimeout(wait, 100)
      }, 3100)
    } else wait()
    return {
      invitation,
      async reveal(actions) {
        if (signal.aborted) return
        const focused = cover.contains(document.activeElement)
        stop()
        if (intro) teach(actions)
        if (!reduced.matches && !document.hidden) {
          cover.inert = true
          fade = cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: 'ease-out' })
          await fade.finished.catch(() => {})
          if (signal.aborted) return
        }
        hide()
        if (focused) (guide.hidden ? $('#place') : next).focus({ preventScroll: true })
      },
    }
  }
  return { start, hide, exit, get active() { return !guide.hidden } }
}
