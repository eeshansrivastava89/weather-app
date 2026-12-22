import { profiles } from './profiles.mjs'
import { mix, emerge } from './studio.mjs'
function needle(g, p) {
  const { path, line, rect, dot } = g
  const { ink, mid, stone } = p
  path(
    'M-11 0 Q-3 -46 -4 -76 L-9 -106 L-6 -107 L-1 -77 Q-1 -42 -6 0Z M11 0 Q3 -46 4 -76 L9 -106 L6 -107 L1 -77 Q1 -42 6 0Z',
    ink,
  )
  path('M-9 0 Q-1 -54 -4 -76 L-8 -106 L-7 -106 L-2 -77 Q0 -42 -7 0Z', stone)
  rect(-1.3, -106, 2.6, 106, mid)
  line(0, -106, 0, -3, ink, 1)
  for (let i = 0; i < 3; i++) rect(-1.9, -78 + i * 16, 3.8, 2.5, ink)
  path('M-18 -114 L-10 -108 L-7 -103 L7 -103 L10 -108 L18 -114 L12 -116 L6 -120 L-6 -120 L-12 -116Z', ink)
  path('M-14 -115 L-6 -120 L6 -120 L14 -115Z', stone)
  rect(-6, -121, 12, 2, ink)
  rect(-2, -125, 4, 4, mid)
  path('M-1.2 -123 L0 -143 L1.2 -123Z', ink)
  dot(0, -142, 1, 1, '#d85430')
  rect(-18, -114, 36, 1.2, stone)
  for (let x = -11; x <= 11; x += 2) rect(x, -112, 1.4, 1.8, p.dark ? '#ffbd60' : mid)
  rect(-10, -109, 20, 0.8, stone)
  rect(-7, -105, 14, 1, stone)
}
function redeemer(g, p) {
  const { path, dot, rect } = g
  rect(-6, -4, 12, 5, p.ink)
  path(
    'M-4 -4L-3 -15 -5 -22 -16 -25 -17 -28 -19 -28 -19 -29 -8 -29 -3 -30 3 -30 8 -29 19 -29 19 -28 17 -28 16 -25 5 -22 3 -16 5 -4Z',
    p.ink,
  )
  path('M-17 -28L-5 -28 -1 -29 1 -26 -2 -24 -4 -26 -15 -26Z M0 -23L-1 -6 -3 -6Z', p.mid)
  rect(-1.4, -32, 2.8, 3, p.ink)
  dot(0, -33, 2.45, 3, p.ink)
}
function arch(g, x, y, w, h, color) {
  g.at(x, y, w, () => {
    const a = h / w
    g.path('M-.5 0V' + (-a + 0.55) + 'q0 -.33 .5 -.55q.5 .22 .5 .55V0Z', color)
  })
}
function cupola(g, p, x, y, k, color) {
  g.at(x, y, k, () => {
    const { rect, line, path } = g
    rect(-5, -6, 10, 6, p.ink)
    for (let j = -4; j < 5; j += 3) rect(j, -5, 1.35, 5, p.stone)
    path('M-6 -6 Q-6 -10 0 -14 Q6 -10 6 -6Z', color)
    path('M-5 -7 Q-4 -11 0 -13L-2 -7Z', p.stone)
    rect(-6, -7, 12, 1, p.ink)
    line(0, -13, 0, -18, p.ink, 0.85)
  })
}
function gateway(g, p) {
  const { rect, path, polygon, line, at } = g
  const side = mix(p.mid, p.ink, 0.45)
  const face = mix(p.stone, p.mid, 0.34)
  rect(-68, -46, 136, 46, face)
  polygon([68, 0, 77, 0, 77, -42, 68, -46], side)
  for (const x of [-48, 48]) {
    rect(x - 20, -49, 40, 4, p.mid)
    rect(x - 19, -44, 38, 1, p.ink)
    rect(x - 16, -53, 32, 4, face)
    for (let i = -14; i < 15; i += 4) arch(g, x + i, -34, 2.6, 6.5, side)
    arch(g, x, 0, 20, 30, side)
    arch(g, x + 1, 0, 16, 26, p.ink)
    for (let i = -7; i <= 7; i += 3) line(x + i, 0, x + i, -19, p.mid, 0.5)
    for (const i of [-16, 16]) {
      rect(x + i - 2, -61, 5, 61, p.mid)
      rect(x + i - 2, -61, 2, 61, face)
      cupola(g, p, x + i, -60, 0.63, side)
    }
  }
  // Recessed central span and stepped parapet
  rect(-29, -79, 58, 79, face)
  rect(-30, -81, 60, 4, p.mid)
  for (let i = -27; i < 29; i += 3) rect(i, -84, 1.8, 4, p.mid)
  for (let i = -23; i <= 23; i += 4) arch(g, i, -67, 2.5, 6, p.ink)
  rect(-29, -65, 58, 2, side)
  for (const x of [-27, 27]) {
    rect(x - 3, -85, 7, 85, p.mid)
    rect(x - 2, -85, 2, 85, p.stone)
    for (let y = -80; y < 0; y += 13) rect(x - 4, y, 9, 1.5, side)
    cupola(g, p, x, -85, 0.78, side)
  }
  arch(g, 0, 0, 44, 61, p.stone)
  arch(g, 0, 0, 41, 59, side)
  arch(g, 1, 0, 35, 55, p.ink)
  arch(g, 3, 0, 29, 50, p.far)
  for (let i = -1; i <= 1; i += 2) {
    const x = i * 21
    rect(x - 2, -33, 4, 33, face)
    rect(x - 3, -37, 6, 4, side)
  }
  rect(-72, -3, 148, 4, side)
  for (let y = 0; y < 5; y++) rect(-76 - y * 2, y * 1.4, 156 + y * 4, 1.6, y % 2 ? face : side)
}
function hotel(g, p) {
  const { path, rect, line } = g
  const walls = mix(p.mid, p.stone, 0.3)
  const roof = mix('#a83326', p.ink, p.dark ? 0.75 : 0.23)
  rect(-77, -45, 154, 45, walls)
  for (let x = -70; x < 75; x += 10) {
    for (let y = -39; y <= -5; y += 8) arch(g, x, y, 5, 7, p.ink)
    rect(x - 4, -46, 1.2, 45, p.stone)
  }
  for (let i = 0; i < 6; i++) rect(-77, -i * 8, 154, 1.25, p.stone)
  for (let i of [-68, -33, 33, 68]) {
    rect(i - 6, -51, 12, 51, p.mid)
    for (let y = -37; y <= 0; y += 9) arch(g, i, y, 6, 9, p.ink)
    cupola(g, p, i, -51, 1.1, roof)
  }
  rect(-16, -69, 32, 69, p.mid)
  for (let i = -12; i <= 13; i += 6) {
    arch(g, i, -53, 3.4, 12, p.ink)
    rect(i - 2.7, -69, 1, 18, p.stone)
    for (let y = -40; y <= -2; y += 10) arch(g, i, y, 4, 7, p.ink)
  }
  path('M-18 -72C-21 -92 -4 -98 0 -103C5 -98 21 -91 18 -72Z', roof)
  path('M-15 -75Q-15 -94 0 -101Q-10 -88 -8 -75Z', mix(p.stone, roof, 0.46))
  for (let i = -16; i < 18; i += 5) path('M' + i + ' -73Q' + i + ' -93 0 -102', null, p.ink + '88', 0.65)
  rect(-19, -73, 38, 4, p.ink)
  line(0, -101, 0, -114, p.ink, 1.1)
  for (const x of [-19, 19]) cupola(g, p, x, -56, 0.85, roof)
}

// Building portraits use local coordinates, with ground level at y = 0.
// Keep the same ink, sun and shadow colors as the surrounding print.
function masonry(p, color) {
  return mix(color, p.dark ? p.mid : p.stone, p.dark ? 0.64 : 0.22)
}
function rajwada(g, p) {
  const { rect, line, dot, path } = g
  const saffron = masonry(p, '#cf692d')
  const teak = mix('#622b1e', p.ink, 0.55)
  const cream = masonry(p, '#ffdf92')
  rect(-53, -64, 106, 64, saffron)
  for (let level = 0; level < 7; level++) {
    const y = -level * 10
    const w = 49 - Math.max(0, level - 3) * 6
    rect(-w, y - 10, 2 * w, 10, level < 3 ? cream : saffron)
    for (let x = -w + 5; x < w - 2; x += 8) {
      arch(g, x, y - 1, 5, 7, teak)
      rect(x - 2, y - 4, 4, 1, cream)
    }
    rect(-w - 2, y - 11, 2 * w + 4, 2, teak)
    rect(-w - 2, y - 9, 2 * w + 4, 1, cream)
  }
  for (const x of [-49, 49]) {
    rect(x - 8, -52, 16, 52, saffron)
    rect(x - 7, -51, 5, 51, cream)
    rect(x + 5, -51, 4, 51, teak)
    for (let y = -51; y < 0; y += 10) {
      rect(x - 9, y, 18, 2, teak)
      rect(x - 9, y + 2, 18, 1, cream)
      for (const dx of [-5, 0, 5]) arch(g, x + dx, y + 9, 2, 5, p.ink)
    }
    cupola(g, p, x, -52, 1.55, teak)
  }
  rect(-17, -36, 34, 36, saffron)
  arch(g, 0, 0, 30, 34, cream)
  arch(g, 0, 0, 25, 31, teak)
  arch(g, 0, 0, 20, 28, p.ink)
  line(0, 0, 0, -27, teak, 1)
  for (let y = -20; y < 0; y += 5) for (let x = -7; x < 9; x += 4) dot(x, y, 0.6, 0.6, cream)
  path('M-20 -36L-13 -41H13L20 -36Z', teak)
  line(0, -70, 0, -85, p.ink)
  path('M0 -85L15 -82L0 -78Z', '#e45324')
}
function mosque(g, p, delhi) {
  const { rect, line, path } = g
  const wall = masonry(p, delhi ? '#a53521' : '#d67869')
  const marble = masonry(p, '#fff6dd')
  const shadow = mix(wall, p.ink, 0.65)
  function dome(x, y, size) {
    g.at(x, y, size, () => {
      rect(-14, -6, 28, 6, shadow)
      path('M-14 -5C-25 -23 -7 -23 0 -33C7 -23 25 -23 14 -5Z', marble, shadow, 0.9)
      path('M9 -5Q16 -20 0 -33Q25 -18 14 -5Z', p.mid + '99')
      if (delhi)
        for (const v of [-9, -3, 3, 9]) path('M' + v + ' -5Q' + v * 1.9 + ' -21 0 -33', null, p.mid, 1.35)
      line(0, -31, 0, -40, p.ink, 1.3)
      g.dot(0, -36, 1.8, 1.8, p.stone)
    })
  }
  for (const x of [-38, 38]) dome(x, -26, 0.92)
  dome(0, -35, 1.22)
  rect(-71, -29, 142, 29, wall)
  for (let i = -5; i <= 5; i++) {
    arch(g, i * 12, 0, 10, 23, marble)
    arch(g, i * 12, 0, 8, 21, shadow)
  }
  rect(-72, -31, 144, 3, marble)
  rect(-19, -46, 38, 46, wall)
  rect(-16, -43, 32, 43, marble)
  arch(g, 0, 0, 30, 41, wall)
  arch(g, 0, 0, 24, 36, p.ink)
  for (const x of [-18, 18]) cupola(g, p, x, -45, 0.82, marble)
  for (const x of [-68, 68]) {
    const h = delhi ? 81 : 101
    for (let i = 0; i < 4; i++) {
      const w = 7 - i * 0.83,
        y = (-h * i) / 4
      rect(x - w, y - h / 4, w * 2, h / 4, wall)
      rect(x - w, y - h / 4, w * 0.38, h / 4, shadow)
      rect(x + 1, y - h / 4, 1.2, h / 4, marble)
      if (delhi) for (let j = 1; j < 4; j++) rect(x - w, y - (j * h) / 16, 2 * w, 2, marble)
      rect(x - w - 2, y - h / 4, 2 * w + 4, 3, shadow)
      rect(x - w - 2, y - h / 4, 2 * w + 4, 1.5, marble)
    }
    cupola(g, p, x, -h, 1.23, marble)
  }
}
function face(g, p, x, y, r) {
  g.dot(x, y, r + 1, r + 1, p.ink)
  g.dot(x, y, r, r, p.dark ? '#ffdc8a' : '#fff0c9')
  for (let i = 0; i < 12; i++)
    g.dot(
      x + Math.sin((i * Math.PI) / 6) * r * 0.8,
      y + Math.cos((i * Math.PI) / 6) * r * 0.8,
      r * 0.08,
      r * 0.08,
      p.ink,
    )
  g.line(x - r * 0.47, y - r * 0.32, x, y, p.ink, 0.95)
  g.line(x, y, x + r * 0.55, y - r * 0.4, p.ink, 0.95)
}
function charbagh(g, p) {
  const { rect, path } = g
  const red = masonry(p, '#b83325'),
    trim = masonry(p, '#fff1d6')
  rect(-115, -27, 230, 27, red)
  for (let x = -108; x <= 108; x += 12) {
    arch(g, x, 0, 11, 17, trim)
    arch(g, x, 0, 8, 15, p.ink)
    arch(g, x, -19, 7, 7, trim)
  }
  for (const y of [-29, -18, -16]) rect(-116, y, 232, 1.8, trim)
  for (const x of [-98, -62, -30, 30, 62, 98]) {
    const y = Math.abs(x) === 62 ? -53 : -39
    rect(x - 6, y, 12, -y, red)
    rect(x - 5, y, 2, -y, trim)
    rect(x + 3, y, 2, -y, trim)
    for (let j = y + 10; j < 0; j += 10) arch(g, x, j, 4, 8, p.ink)
    cupola(g, p, x, y, 1.4, trim)
  }
  rect(-20, -46, 40, 46, red)
  path('M-21 -45L0 -61L21 -45Z', trim)
  arch(g, 0, 0, 33, 38, trim)
  arch(g, 0, 0, 26, 33, p.ink)
  for (const x of [-20, 20]) cupola(g, p, x, -45, 1, trim)
  face(g, p, 0, -44, 6)
  cupola(g, p, 0, -58, 1.17, red)
}
function clockTower(g, p, london) {
  const { rect, path, line } = g
  const sand = masonry(p, london ? '#ce9654' : '#aa7050')
  const slate = mix(p.ink, '#30535b', 0.35)
  if (!london) {
    path('M-70 -25L-58 -45H58L70 -25Z', slate)
    rect(-70, -27, 140, 27, sand)
    for (let x = -65; x < 70; x += 7) for (let y = -18; y < 0; y += 9) arch(g, x, y, 4, 7, p.ink)
    for (const x of [-55, -33, 33, 55])
      g.at(x, -23, 1, () => {
        rect(-7, -10, 14, 32, sand)
        path('M-9 -10L0 -23L9 -10Z', slate)
        for (const dx of [-3, 3]) arch(g, dx, 0, 4, 9, p.ink)
      })
  }
  rect(-12, -97, 24, 97, sand)
  rect(-12, -97, 5, 97, p.ink + '88')
  for (let x = -9; x <= 9; x += 4.5) {
    line(x, -69, x, -4, p.ink, london ? 1.7 : 2.8)
    line(x + 1, -69, x + 1, -4, p.stone, 0.82)
    arch(g, x, -95, 3, 9, p.ink)
  }
  for (const y of [-97, -92, -72, -68, -47, -22]) rect(-14, y, 28, 2, p.stone)
  rect(-14, -94, 28, 22, slate)
  face(g, p, 0, -83, 9)
  path('M-15 -104L-7 -119V-125H7V-119L15 -104Z M-8 -125L0 -149L8 -125Z', slate)
  rect(-8, -124, 16, 4, sand)
  line(0, -147, 0, -156, p.ink, 1.3)
  for (const x of [-12, 12]) line(x, -71, x, -113, p.stone, 1.7)
  if (!london) arch(g, 0, 0, 20, 21, p.ink)
}
function eiffel(g, p) {
  const { path, line, rect } = g
  const iron = p.dark ? mix(p.ink, '#ed9945', 0.61) : p.ink
  for (const sign of [-1, 1]) {
    g.c.save()
    g.c.scale(sign, 1)
    path('M47 0Q6 -59 3 -148H0Q5 -59 30 0Z', iron)
    for (let j = 0; j < 16; j++) {
      const t = j / 16,
        x = 3 + 41 * t * t,
        y = -146 + 146 * t
      line(x, y, x - 1 - 12 * t, y + 8, p.stone, 1)
      line(x - 1 - 12 * t, y, x + 4 * t, y + 8, p.stone, 0.75)
    }
    g.c.restore()
  }
  path('M-33 0Q0 -53 33 0L27 -28H-27Z', iron)
  for (const [y, w] of [
    [-147, 6],
    [-62, 17],
    [-30, 31],
  ]) {
    rect(-w, y, w * 2, 5, iron)
    rect(-w, y + 1, w * 2, 1, p.dark ? '#ffcb72' : p.stone)
  }
  line(0, -146, 0, -162, iron, 1.7)
}
function highrise(g, p, id) {
  const { rect, path, line } = g
  const glass = mix(p.mid, p.ink, 0.48),
    light = p.dark ? '#ffd293' : p.foam
  function block(x, y, w, h, grid = false) {
    rect(x, y, w, h, glass)
    rect(x + w * 0.55, y, w * 0.45, h, p.mid)
    for (let j = y + 2; j < y + h; j += 3)
      rect(x + 0.6, j, w - 1.2, 0.75, p.dark && Math.floor(j) % 5 === 0 ? light : p.stone + '92')
    if (grid) for (let j = x + 1; j < x + w; j += 3) rect(j, y, 1, h, p.ink)
    rect(x, y, 0.9, h, light)
    rect(x, y, w, 1, light)
  }
  if (id === 'tocho') {
    block(-30, -87, 60, 87, true)
    for (const x of [-30, 5]) {
      block(x, -134, 25, 47, true)
      block(x + 3, -145, 19, 11, true)
      block(x + 6, -150, 13, 5, true)
      rect(x + 6, -134, 3, 47, p.stone)
      rect(x + 20, -134, 3, 47, p.ink)
    }
  } else if (id === 'liberty') {
    path('M-17 0L-11 -132H11L17 0Z', glass, light, 0.9)
    path('M-17 0L-11 -132L0 0Z', p.mid)
    path('M17 0L11 -132L0 0Z', p.foam + 'aa')
    for (let j = -129; j < 0; j += 3) rect(-10, j, 20, 0.6, p.stone + '72')
    rect(-7, -137, 14, 5, glass)
    line(0, -136, 0, -167, p.ink, 2)
  } else if (id === 'salesforce') {
    path('M-19 0Q-19 -99 -11 -137Q0 -141 11 -137Q19 -99 19 0Z', glass, light, 0.9)
    for (let j = -136; j < 0; j += 3) {
      const x = 18 - 7 * (j / 136) ** 2
      line(-x, j, x, j, j < -120 ? light : p.stone, 1)
    }
  } else if (id === 'burj') {
    // Overlapping wings step down from the spire to the podium.
    line(0, -141, 0, -184, light, 1.15)
    for (let i = 0; i < 14; i++) {
      const w = 24 - 1.58 * i
      const x = -w / 2 + (i % 3 - 1) * w * 0.06
      const y = -12 - 11 * i
      block(x, y, w, 12)
      rect(x + w * 0.42, y, w * 0.14, 12, p.foam + '64')
      if (i % 3 === 0) rect(x, y + 1, w, 0.8, light)
    }
    line(0, -149, 0, -169, p.stone, 2.3)
    g.dot(0, -184, 0.95, 0.95, p.dark ? '#ff8463' : glass)
  } else {
    block(-22, -32, 44, 32, true)
    block(-15, -96, 30, 64, true)
    for (let i = 0; i < 5; i++) block(-14 + 2 * i, -102 - 6 * i, 28 - 4 * i, 6, true)
    block(-3, -142, 6, 16)
    line(0, -142, 0, -161, p.ink, 1.7)
  }
}
function apollo(g, p) {
  g.at(63, -7, 0.74, () => hotel(g, p))
  g.at(-38, 0, 0.84, () =>
    gateway(g, {
      ...p,
      stone: mix(p.stone, '#ffc677', p.dark ? 0.08 : 0.4),
      mid: mix(p.mid, '#7c4634', 0.35),
    }),
  )
}
function corcovado(g, p) {
  g.path('M-140 0Q-65 -27 -33 -69L-11 -87Q-5 -93 6 -90L17 -81Q27 -69 32 -49L66 -26L110 0Z', p.mid)
  g.path('M-5 -90L-11 -46L11 -74L29 -47L15 -77L4 -90Z', p.ink + '55')
  g.at(0, -90, 1.2, () => redeemer(g, p.dark ? { ...p, ink: '#0c1421', mid: p.stone } : p))
}

// Natural height, desired print height and drawing function, in print units.
const portraits = {
  ...Object.fromEntries(Object.entries(profiles).map(([id, [natural, h, , draw]]) => [id, [natural, h, draw]])),
  needle: [143, 155, needle],
  corcovado: [134, 134, corcovado],
  apollo: [92, 94, apollo],
  rajwada: [85, 75, rajwada],
  taj: [123, 99, (g, p) => mosque(g, p, false)],
  jama: [103, 80, (g, p) => mosque(g, p, true)],
  charbagh: [79, 66, charbagh],
  county: [156, 82, (g, p) => clockTower(g, p, false)],
  elizabeth: [156, 122, (g, p) => clockTower(g, p, true)],
  eiffel: [162, 154, eiffel],
  tocho: [150, 138, highrise],
  liberty: [167, 170, highrise],
  empire: [161, 142, highrise],
  salesforce: [141, 135, highrise],
  burj: [184, 184, highrise],
}
export function portraitHeight(site) {
  return portraits[site.id][1] * site.scale
}
export function landmark(g, p, site, aspect, headroom, assembly) {
  const { id, x, y } = site
  const [natural, , draw] = portraits[id]
  const side = x < 200 ? -1 : 1
  const lift = emerge(assembly, site.far ? 0.12 : side < 0 ? 0.38 : 0.29, 0.6)
  if (!lift) return
  const room = headroom == null ? Infinity : Math.max(48, headroom + y + (Math.abs(x - 200) / 200) ** 2 * 80)
  // A narrow phone projects fewer horizontal print units. Keep the
  // building anchored and fit both eaves inside the frame.
  const profile = profiles[id]
  const edge = profile ? 2 * Math.min(x - 2, 398 - x) * aspect * profile[1] / profile[2] : Infinity
  const k = Math.min(portraitHeight(site), room, edge) / natural
  g.at(x + side * 42 * (1 - lift), y, k * lift, () => {
    g.c.scale(1 / aspect, 1)
    if (!site.far) g.dot(0, 0, Math.min(51, natural * 0.34), 2.4, p.ink + '65')
    draw(g, p, id)
  })
}
