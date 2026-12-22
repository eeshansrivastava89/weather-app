import { narrator, tourScript } from './narrator.mjs'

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
  const sound = $('#voice')
  const skip = $('#skipIntro')
  const change = $('#changeCity')
  const print = $('#demoPrint')
  const close = $('#exitGuide')
  let stop, fade, session, skipTour
  change.onclick = choose

  const voice = narrator(window, (available, audible, speaking) => {
    sound.hidden = !available
    sound.setAttribute('aria-pressed', String(audible))
    sound.title = audible ? 'Mute narration' : 'Hear the clock'
    sound.classList.toggle('speaking', speaking)
  })
  let words, speech
  function say(text) {
    words = text
    speech = voice.speak(text)
  }
  sound.onclick = () => {
    voice.enable(!voice.enabled)
    if (voice.enabled && words) say(words)
  }
  function exit() {
    session?.abort()
    session = null
    voice.cancel()
    words = ''
    if (guide.contains(document.activeElement)) $('#plot').focus({ preventScroll: true })
    guide.hidden = true
    print.hidden = true
    print.replaceChildren()
    document.querySelector('.demo-pin')?.classList.remove('demo-pin')
    $('#when').setAttribute('aria-live', 'polite')
  }
  close.onclick = exit
  function outside(event) {
    if (!guide.hidden && !guide.contains(event.target)) exit()
  }
  addEventListener('pointerdown', outside, true)
  addEventListener('click', outside, true)
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (skipTour) skipTour()
      else if (!guide.hidden) exit()
    } else if (e.key !== 'Tab') outside(e)
  }, true)
  function leave() {
    skipTour?.()
    exit()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) leave()
  })
  addEventListener('pagehide', leave)

  async function play(actions) {
    const { rows, stops, turn, open, card } = actions
    const script = tourScript(actions)
    const { target, to } = script
    const last = rows.length - 1
    session = new AbortController()
    const { signal } = session
    guide.hidden = false
    guide.prepend(sound)
    $('#when').setAttribute('aria-live', 'off')

    // Captions have a minimum reading time. An unmuted voice can hold the
    // scene longer, including when enabled halfway through a sentence.
    async function line(number, title, text, duration) {
      $('#step').textContent = number + ' / 4  ·  ' + title
      $('#tip').textContent = text
      say(number === 3 && target ? 'Compare two ' + target.values.length / 2 + ' day periods. ' + text : text)
      await new Promise(done => setTimeout(done, duration))
      while (!signal.aborted) {
        const heard = speech
        await heard
        if (heard === speech) break
      }
    }
    await line(1, 'Weather Clock', script.reading, 2700)
    if (signal.aborted) return
    const pin = target && $('#stops').children[stops.indexOf(target)]
    pin?.classList.add('demo-pin')
    const sweep = line(2, 'Rewind', script.rewind, 3200)
    if (!reduced.matches) {
      const start = performance.now()
      let painted = 0
      await new Promise(done => {
        function step(t) {
          if (signal.aborted) return done()
          const p = Math.max(0, (t - start) / 2500)
          if (p >= 1 || reduced.matches) return done()
          if (t - painted >= 32) {
            turn(Math.round(to + (last - to) * (1 - p) ** 2))
            painted = t
          }
          requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      })
    }
    if (signal.aborted) return
    turn(to)
    await sweep
    if (signal.aborted) return
    pin?.classList.remove('demo-pin')
    if (target) open(target)
    await line(3, script.period, script.story, 4400)
    if (signal.aborted) return
    // A proof print stays out of gallery history, sharing and creation metrics.
    print.replaceChildren(card())
    print.hidden = false
    await line(4, 'Postcard', script.postcard, 3400)
    if (signal.aborted) return
    exit()
    turn(last)
  }

  function hide() {
    stop?.()
    voice.cancel()
    stop = null
    skipTour = null
    fade?.cancel()
    fade = null
    cover.inert = false
    cover.hidden = true
    for (const el of document.querySelectorAll('header,main,footer')) el.inert = false
  }
  function start(city, intro, signal, demo) {
    exit()
    hide()
    $('#introActions').prepend(sound)
    voice.enable(demo)
    $('#introActions').classList.toggle('tour', intro)
    cover.hidden = false
    for (const el of document.querySelectorAll('header,main,footer')) el.inert = true
    $('#arrivalCity').textContent = city
    const notes = ['Winding the clock…', 'Counting the rainy days…', 'Giving the clouds a nudge…', 'Still waiting on the weather…']
    let note = 0, rotate, timer, resolve
    const invitation = new Promise((done) => { resolve = done })
    function wait() {
      clearTimeout(timer)
      $('#invitation').hidden = true
      skip.hidden = !intro
      $('#progress').hidden = change.hidden = false
      words = ''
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
      // The explicit Demo click speaks synchronously in the user gesture.
      say('What’s it like to live in a city for a whole year?')
      skip.onclick = skipTour = () => {
        intro = false
        skipTour = null
        skip.hidden = true
        voice.cancel()
        $('#introActions').classList.remove('tour')
        if (!$('#invitation').hidden) wait()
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
        if (intro) await speech
        if (signal.aborted) return
        if (!reduced.matches && !document.hidden) {
          cover.inert = true
          fade = cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: 'ease-out' })
          await fade.finished.catch(() => {})
          if (signal.aborted) return
        }
        hide()
        if (intro && actions.rows.length > 1 && !document.hidden)
          play(actions).catch(() => exit())
        if (focused) (guide.hidden ? $('#place') : close).focus({ preventScroll: true })
      },
    }
  }
  return { start, hide, exit, get active() { return !guide.hidden } }
}
