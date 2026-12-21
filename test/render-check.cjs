// Playwright evaluates this function in the browser after taking it offline.
// Compare independently rasterized canvases at the same size and elapsed time.
module.exports = async function renderCheck(dark) {
  const { frameAt } = await import('/seasons/scene.mjs')
  const { mountLandscape, still } = await import('/seasons/artwork.mjs')
  const year = await window.savedYear
  const { discoverScene } = await import('/seasons/events.mjs')
  if (JSON.stringify(discoverScene(year).events) !== JSON.stringify(year.events))
    throw Error('Saved highlights diverged from the offline series')
  if (document.querySelectorAll('#stops button').length !== year.events.length)
    throw Error('Saved highlights diverged from the clock')
  const frame = frameAt(year, year.days[90].date)
  const $ = (selector) => document.querySelector(selector)
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  function pixels(layers, width = layers[0].width, height = layers[0].height, x = 0, y = 0) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const c = canvas.getContext('2d')
    for (const layer of layers) c.drawImage(layer, -x, -y)
    const data = c.getImageData(0, 0, width, height).data
    canvas.width = 0
    return data
  }
  function difference(a, b) {
    if (a.length !== b.length) throw Error('Mismatched frame size')
    let max = 0,
      total = 0
    for (let i = 0; i < a.length; i++) {
      const d = Math.abs(a[i] - b[i])
      max = Math.max(max, d)
      total += d
    }
    return { max, mean: total / a.length }
  }
  const width = $('#land').clientWidth,
    height = $('#land').clientHeight
  const top = $('#explore').offsetHeight + $('.plate').offsetWidth + 8
  const bottom = top + parseFloat($('figcaption').style.getPropertyValue('--gap'))
  const land = $('#land').getBoundingClientRect()
  const plate = $('.plate').getBoundingClientRect()
  const dial = {
    x: plate.left - land.left + plate.width / 2,
    y: plate.top - land.top + plate.height / 2,
    radius: plate.width / 2,
  }
  const text = $('.intro').getBoundingClientRect()
  const textBottom = text.bottom - land.top
  const textRight = text.right - land.left
  const layout = { mobile: true, ratio: 2, safeArea: { top, bottom, dial, textBottom, textRight } }
  const clock = () => pixels([$('#land'), $('#air')])
  const original = clock()
  const saved = pixels([still(frame, { dark, width, height, ...layout })])
  const print = await window.savedPrint
  // Below the lettered sky, the landscape must match the standalone painter pixel for pixel.
  const crop = pixels([print], 1632, 1060, 84, 694)
  const art = pixels([still(frame, { dark, width: 816, height: 658, ratio: 2 })])
  print.close()
  function mount() {
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;visibility:hidden;width:' + width + 'px;height:' + height + 'px'
    document.body.append(host)
    const player = mountLandscape(host, frame, { dark, layout, paused: true })
    return { host, player, shot: () => pixels(host.children) }
  }
  const a = mount(),
    b = mount()
  const checks = {
    clock: difference(original, saved),
    print: difference(crop, art.subarray(1632 * 256 * 4)),
    mounted: difference(saved, a.shot()),
  }
  try {
    $('#prev').click()
    $('#next').click()
    checks.scrub = difference(original, clock())
    const frozen = b.shot()
    a.player.pause(false)
    await wait(300)
    a.player.pause()
    const stopped = a.shot()
    checks.animation = difference(saved, stopped)
    checks.independent = difference(frozen, b.shot())
    b.host.style.width = '320px'
    await wait(150)
    checks.pause = difference(stopped, a.shot())
    checks.resized = b.host.firstChild.width
  } finally {
    for (const { player, host } of [a, b]) {
      player.destroy()
      if (host.childElementCount) throw Error('Leaked canvas')
      host.remove()
    }
  }
  return checks
}
