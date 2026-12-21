import { mix } from './studio.mjs'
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

export function landmark(g, p, city, aspect) {
  function place(x, y, k, draw) {
    g.at(x, y, k, () => {
      g.c.scale(1 / aspect, 1)
      draw(g, p)
    })
  }
  if (city === 'seattle') place(52, 2, 1.14, needle)
  if (city === 'rio') {
    g.path(
      'M-2 -47V-85Q10 -94 21 -117L37 -135Q43 -141 53 -138L64 -129Q74 -117 79 -97L108 -78L158 -47Z',
      p.mid,
    )
    g.path('M42 -138L36 -94L58 -122L76 -95L62 -125L51 -138Z', p.ink + '55')
    place(48, -138, 1.25, () => redeemer(g, p.dark ? { ...p, ink: '#0c1421', mid: p.stone } : p))
  }
  if (city === 'mumbai') {
    place(aspect > 1.3 ? 153 : 300, -7, 0.83, hotel)
    place(aspect > 1.3 ? 65 : 103, 1, 0.94, () =>
      gateway(g, {
        ...p,
        stone: mix(p.stone, '#ffc677', p.dark ? 0.08 : 0.4),
        mid: mix(p.mid, '#7c4634', 0.35),
      }),
    )
  }
}
