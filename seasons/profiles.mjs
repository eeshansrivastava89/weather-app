import { mix } from './studio.mjs'

// Illustration coordinates, never metres. These are interpretations of a
// verified identity or a specific structural type, not surveyed elevations.
const portraits = new Map([
  [7252778, 'academy'],
  [7060175, 'depot'],
  [79306837, 'chapel'],
  [2942242, 'cathedral'],
  [2671118, 'xieng'],
  [448450, 'aloha'],
  [45178, 'shells'],
  [91274, 'galata'],
  [12506, 'sophia'],
  [29294, 'bundled'],
  [2981, 'twin'],
  [1419675, 'crossing'],
  [287165, 'shrine'],
  [14546973, 'spire'],
  [19796924, 'spire'],
  [188856, 'pantheon'],
  [1071500, 'museum'],
  [134883, 'broadcast'],
])
const families = new Map([
  [1440300, 'clocktower'],
  [62832, 'observatory'],
  [39715, 'beacon'],
  [274153, 'tank'],
  [11166728, 'broadcast'],
  [38720, 'mill'],
  [143912, 'arch'],
  [12516, 'pyramid'],
  [199451, 'pagoda'],
  [180987, 'stupa'],
  [483110, 'stadium'],
])

const structures = new Map([
  ['clock_tower', 'clocktower'],
  ['water_tower', 'tank'],
  ['windmill', 'mill'],
  ['observatory', 'observatory'],
])

export function profileFor(item) {
  const reviewed = portraits.get(item.qid)
  // A reviewed illustration can also use a linked OSM way or relation
  // even when the map sampler omitted its roof. Never promote a lone pin.
  if (item.index == null && !(reviewed && item.match === 'linked point' && [2, 3].includes(item.point % 10)))
    return
  return reviewed || families.get(item.typeId) || structures.get(item.structure)
}

export function illustratedSites(map, sites) {
  const result = [...sites]
  if (result.length >= 3) return result
  const candidates = (map.landmarks || [])
    .filter((x) => profileFor(x))
    .sort((a, b) => Number(portraits.has(b.qid)) - Number(portraits.has(a.qid)) || b.score - a.score)
  for (const item of candidates) {
    const { x, y, index, qid, name } = item
    if (index != null && result.some((site) => site.index === index)) continue
    const id = profileFor(item)
    const [, , width] = profiles[id]
    if (y > 50 || x < 10 || x > 390) continue
    const plan = map.ground.buildings[index]
    if (plan?.inferred || (qid && result.some((site) => site.qid === qid))) continue
    // Fit the illustration to the available space without moving its anchor.
    // A nearby portrait may shrink a secondary one but never displace it.
    let scale = portraits.has(qid)
      ? 1
      : Math.min(1, 0.68 + 0.003 * (plan?.height ?? plan?.detail?.height ?? 0))
    scale = Math.min(scale, (2 * Math.min(x - 2, 398 - x)) / width)
    for (const other of result) {
      const gap = Math.abs(other.x - x)
      const halfWidth = ((profiles[other.id]?.[2] || 65) * other.scale) / 2
      scale = Math.min(scale, ((gap - halfWidth - 2) * 2) / width)
    }
    if (scale < 0.59) continue
    result.push({ id, x, y, index, name, qid, scale, reviewed: portraits.has(qid) })
    if (result.length >= 3) break
  }
  return result.sort((a, b) => a.y - b.y)
}

function colors(p) {
  return {
    light: p.dark ? '#ffd58a' : p.foam,
    face: mix(p.stone, p.dark ? '#9bb1c7' : '#fff2ca', p.dark ? 0.32 : 0.62),
    shadow: mix(p.mid, p.ink, 0.58),
    trim: mix(p.stone, p.ink, 0.38),
    verdigris: mix('#518780', p.ink, p.dark ? 0.65 : 0.22),
  }
}

function arcade(g, p, x, y, n, w, h) {
  for (let i = 0; i < n; i++) {
    const u = x + (i + 0.5) * w
    g.rect(u - w * 0.29, y - h * 0.74, w * 0.58, h * 0.74, p.ink)
    g.dot(u, y - h * 0.74, w * 0.29, h * 0.2, p.ink)
    g.rect(u - w * 0.13, y - h * 0.65, w * 0.26, h * 0.65, p.dark ? '#ffc574' : p.mid)
  }
}

function shells(g, p) {
  const { face, shadow, light } = colors(p)
  const tile = p.dark ? '#b1becd' : '#fff9dd'
  g.path('M-88 0V-6L-63 -10L-52 -19H57L62 -12L83 -7V0Z', shadow)
  g.path('M-86 -2L-58 -10H69L85 -2Z', mix('#bf6945', p.stone, 0.6))
  for (let j = 0; j < 4; j++) g.line(-85 + 3 * j, -2 - 1.7 * j, 68 - j * 3, -2 - 1.7 * j, face, 0.95)
  function sail(x, y, size, flip) {
    g.at(x, y, size, () => {
      if (flip) g.c.scale(-1, 1)
      g.path('M0 0Q-12 -24 -43 -53Q-10 -53 21 -14L26 0Z', tile)
      g.path('M0 0Q-10 -36 -43 -53Q-15 -52 10 -16L16 0Z', mix(tile, p.mid, 0.32))
      g.path('M0 0Q6 -33 21 -14L26 0Z', shadow)
      for (let i = 1; i < 6; i++) g.line(i * 4, -Math.sin((i / 7) * Math.PI) * 15, i * 4 + 1, 0, light, 0.7)
      g.path('M-43 -53Q-11 -53 21 -14', null, tile, 1.6)
      g.line(-2, 0, 26, 0, face, 1.5)
    })
  }
  sail(-35, -13, 0.89, false)
  sail(16, -14, 1.14, false)
  sail(41, -13, 0.88, true)
  sail(-30, -9, 0.52, false)
  sail(-5, -10, 0.78, false)
  sail(18, -10, 0.55, true)
  sail(52, -9, 0.39, true)
}

function galata(g, p) {
  const { face, light, shadow, trim } = colors(p)
  g.rect(-15, -65, 30, 65, face)
  g.rect(4, -65, 11, 65, trim)
  for (let i = 0; i < 5; i++) {
    g.line(-15, -9 - i * 11, 15, -9 - i * 11, shadow, 0.7)
    for (const x of [-10, -3, 4, 10]) g.rect(x, -7 - i * 11, 1.6, 3, p.ink)
  }
  g.path('M-15 -57L-20 -65H20L15 -57Z', shadow)
  g.rect(-18, -78, 36, 13, face)
  arcade(g, p, -18, -66, 8, 4.5, 11)
  g.rect(-21, -66, 42, 2, light)
  g.path('M-21 -78L0 -121L21 -78Z', p.ink)
  g.path('M-21 -78L0 -121L-5 -78Z', p.mid)
  g.line(0, -118, 0, -127, light, 1.5)
  g.dot(0, -124, 1.3, 1.3, light)
}

function dome(g, p, x, y, r) {
  const { face, shadow, light, verdigris } = colors(p)
  g.at(x, y, r, () => {
    g.rect(-1, -0.28, 2, 0.28, face)
    g.path('M-1 -.28Q-.93 -1.05 0 -1.07Q.92 -1.05 1 -.28Z', verdigris)
    g.path('M0 -1.07Q.44 -.98 .47 -.28H1Q.92 -.98 0 -1.07Z', shadow)
    g.path('M-.9 -.32Q-.73 -.88 -.12 -1.03Q-.65 -.84 -.71 -.32Z', face)
    for (let j = -0.85; j < 1; j += 0.2) g.rect(j, -0.23, 0.07, 0.19, p.dark ? light : shadow)
    g.line(0, -1.06, 0, -1.32, light, 0.055)
    g.dot(0, -1.29, 0.06, 0.06, light)
  })
}
function domed(g, p, id) {
  const { face, shadow, light } = colors(p)
  const wall = id === 'sophia' ? mix(face, '#b95339', 0.53) : face
  if (id === 'sophia')
    for (const x of [-64, -46, 47, 63]) {
      const h = Math.abs(x) > 50 ? 82 : 95
      g.rect(x - 2.2, -h, 4.4, h, face)
      g.rect(x, -h, 2.2, h, shadow)
      g.polygon([x - 4, -h, x, -h - 19, x + 4, -h], p.ink)
      g.rect(x - 4.5, -h + 7, 9, 2, light)
    }
  g.rect(-52, -26, 104, 26, wall)
  g.rect(-26, -55, 52, 50, wall)
  dome(g, p, 0, -54, 27)
  if (id === 'pantheon') {
    g.rect(-29, -55, 58, 22, face)
    arcade(g, p, -27, -34, 10, 5.4, 20)
    g.path('M-53 -26L0 -47L53 -26Z', face, shadow, 1.4)
    g.path('M-42 -28L0 -43L42 -28Z', shadow)
    for (let x = -47; x <= 47; x += 8) g.rect(x, -27, 3, 27, shadow)
    return
  }
  for (const sign of [-1, 1]) {
    dome(g, p, sign * 33, -25, 17)
    if (id === 'museum') dome(g, p, sign * 49, -27, 8)
  }
  g.rect(-56, -16, 112, 16, wall)
  arcade(g, p, -54, 0, 16, 6.75, 14)
  g.line(-56, -17, 56, -17, light, 1.6)
  arcade(g, p, -22, -26, 6, 7.3, 24)
}

function church(g, p, id) {
  const { face, shadow, light, verdigris, trim } = colors(p)
  if (id === 'twin') {
    g.rect(-40, -61, 80, 61, face)
    for (const x of [-27, 27]) {
      g.rect(x - 13, -91, 26, 91, face)
      g.rect(x + 9, -91, 4, 91, trim)
      arcade(g, p, x - 10, -66, 2, 10, 23)
      g.rect(x - 14, -92, 28, 2, light)
      for (let j = -12; j <= 12; j += 6) g.rect(x + j, -96, 2, 5, face)
    }
    g.dot(0, -47, 11, 11, shadow)
    for (let i = 0; i < 12; i++)
      g.line(0, -47, 10 * Math.sin((i * Math.PI) / 6), -47 + 10 * Math.cos((i * Math.PI) / 6), light, 0.9)
    arcade(g, p, -38, 0, 3, 25.3, 29)
    g.line(-40, -31, 40, -31, shadow, 2)
    g.line(-40, -61, 40, -61, shadow, 2)
    return
  }
  const crossing = id === 'crossing'
  const w = crossing ? 65 : 32
  g.rect(-w, -27, 2 * w, 27, face)
  arcade(g, p, -w, 0, crossing ? 14 : 7, w / (crossing ? 7 : 3.5), 24)
  g.polygon([-w - 3, -26, -w + 9, -45, w - 13, -45, w + 3, -26], verdigris)
  if (crossing) {
    // Nieuwe Kerk has a lantern above the crossing and a Gothic transept.
    g.path('M-8 -45V-67H8V-45Z', trim)
    arcade(g, p, -7, -49, 3, 4.7, 16)
    g.path('M-11 -67Q-4 -70 -3 -83L0 -103L3 -83Q4 -70 11 -67Z', verdigris)
    for (const y of [-67, -49, -45]) g.rect(-10, y, 20, 1.6, light)
    g.line(0, -99, 0, -108, light, 1.4)
    g.path('M-21 0V-31L0 -52L21 -31V0Z', face, trim, 1)
    g.path('M-13 0V-23Q-13 -32 0 -39Q13 -32 13 -23V0Z', shadow)
    for (let j = -10; j <= 10; j += 5) g.line(j, 0, j, -35 + Math.abs(j) * 0.7, face, 1.3)
    g.line(-13, -20, 13, -20, light, 1.4)
    g.dot(0, -31, 4, 4, face)
    g.dot(0, -31, 2.4, 2.4, trim)
    for (const j of [-60, -42, -21, 21, 42, 60]) {
      g.rect(j - 2, -32, 4, 32, trim)
      g.polygon([j - 2, -32, j, -39, j + 2, -32], face)
    }
    return
  }
  const x = -18
  g.rect(x - 9, -64, 18, 64, face)
  g.rect(x + 4, -64, 5, 64, trim)
  g.rect(x - 11, -64, 22, 2, shadow)
  g.polygon([x - 11, -64, x, -103, x + 11, -64], p.ink)
  g.polygon([x - 9, -64, x, -103, x - 2, -64], verdigris)
  arcade(g, p, x - 7, -46, 2, 7, 15)
  g.dot(x, -37, 5, 5, shadow)
  g.line(x, -37, x, -41, light, 1)
  g.line(x, -37, x + 3, -36, light, 1)
  g.line(x, -99, x, -108, light, 1)
}

function timber(g, p, id) {
  const { face, light, shadow, verdigris } = colors(p)
  const count = id === 'pagoda' ? 4 : 1
  for (let i = 0; i < count; i++) {
    const y = -i * 24,
      w = (count === 1 ? 64 : 42) - i * 5
    g.rect(-w * 0.69, y - 22, w * 1.38, 22, shadow)
    for (let j = -3; j <= 3; j++) {
      g.rect(j * w * 0.21 - 1, y - 22, 2, 22, face)
      if (j < 3) g.rect(j * w * 0.21 + 2, y - 17, w * 0.13, 11, p.dark ? light : p.mid)
    }
    g.at(0, y - 21, w / 60, () => {
      g.path('M-60 -6Q-34 1 -21 -26H21Q34 1 60 -6L48 1H-48Z', verdigris)
      g.path('M-60 -6Q0 4 60 -6', null, face, 2)
      g.rect(-26, -27, 52, 2, light)
    })
  }
  if (count > 1) g.line(0, -108, 0, -130, light, 2)
}

function towers(g, p, id) {
  const { face, light, shadow, trim } = colors(p)
  if (id === 'bundled') {
    for (const [x, h] of [
      [-24, 75],
      [14, 94],
      [-17, 116],
      [-8, 139],
      [3, 139],
    ]) {
      g.rect(x, -h, 11, h, p.ink)
      g.rect(x, -h, 2, h, trim)
      for (let y = 4; y < h; y += 3) g.rect(x + 2, -y, 8, 0.7, p.dark && y % 5 === 0 ? light : p.mid)
    }
    for (const x of [-4, 11]) g.line(x, -137, x, -164, face, 1.6)
    return
  }
  if (id === 'broadcast') {
    g.path('M-10 0L-4 -103H4L10 0Z', face)
    g.path('M0 0L2 -103L9 0Z', shadow)
    g.path('M-15 -106H15L10 -95H-10Z', shadow)
    g.rect(-14, -105, 28, 3, light)
    g.rect(-7, -119, 14, 13, face)
    g.rect(-3, -134, 6, 15, shadow)
    g.line(0, -132, 0, -168, face, 2)
    return
  }
  if (id === 'tank') {
    for (let x = -12; x <= 12; x += 8) g.line(x, 0, x * 0.74, -49, shadow, 2)
    g.path('M-19 -68Q0 -82 19 -68V-47Q0 -32 -19 -47Z', face, trim, 1)
    g.rect(-19, -51, 38, 3, shadow)
    return
  }
  g.path('M-17 0L-10 -62H10L17 0Z', face)
  g.path('M4 0L4 -62H10L17 0Z', trim)
  g.path('M-14 -62Q0 -83 14 -62Z', shadow)
  if (id === 'beacon') {
    for (const j of [14, 39]) g.rect(-12, -j - 8, 24, 8, shadow)
    g.rect(-13, -62, 26, 10, light)
    g.rect(-16, -53, 32, 2, p.ink)
  } else
    for (let i = 0; i < 4; i++)
      g.at(0, -53, 1, () => {
        g.c.rotate(Math.PI * (i * 0.5 + 0.12))
        g.rect(0, -46, 1.5, 46, p.ink)
        g.rect(1, -46, 5, 32, shadow)
      })
}
function monument(g, p, id) {
  const { face, light, shadow } = colors(p)
  if (id === 'arch') {
    g.path('M-42 0V-67H42V0H18V-26A18 18 0 0 0 -18 -26V0Z', face)
    g.rect(-45, -61, 90, 5, shadow)
    g.rect(-45, -56, 90, 1, light)
  } else if (id === 'stadium') {
    g.path('M-63 -30L-48 0H48L63 -30Z', face)
    g.dot(0, -30, 63, 13, light)
    g.dot(0, -30, 52, 8, shadow)
    for (let x = -48; x <= 48; x += 8) g.line(x, 0, x * 1.2, -24, shadow, 1)
  } else if (id === 'stupa') {
    for (let i = 0; i < 4; i++) g.rect(-43 + i * 4, -5 - i * 5, 86 - i * 8, 5, i % 2 ? face : shadow)
    dome(g, p, 0, -20, 29)
    g.polygon([-6, -50, 0, -86, 6, -50], light)
  } else {
    g.path('M-46 0L0 -50L46 0Z', face)
    g.path('M-46 0L0 -50L-16 0Z', shadow)
    for (let i = 1; i < 8; i++)
      g.line(-46 + (46 * i) / 8, (-50 * i) / 8, 46 - (46 * i) / 8, (-50 * i) / 8, p.mid, 0.8)
  }
}

// Small-town portraits share details at print scale. Each distinctive
// roofline belongs to a reviewed entity, never to its whole building class.
function gable(g, p, x, y, radius, rise, wall, trim) {
  g.polygon([x - radius, y, x, y - rise, x + radius, y], wall)
  for (const side of [-1, 1]) {
    g.line(x, y - rise, x + side * radius, y, p.ink, 2.8)
    g.line(x, y - rise + 1, x + side * radius, y + 1, trim, 1)
  }
}

function academy(g, p) {
  const { face, shadow, light } = colors(p)
  const brick = mix('#ac5036', p.ink, p.dark ? 0.53 : 0.14)
  g.rect(-54, -36, 108, 36, brick)
  g.path('M-58 -35L-43 -54H41L58 -35Z', shadow)
  for (const x of [-48, 21, 43]) g.rect(x, -58, 4, 17, brick)
  for (const x of [-37, 9, 34]) {
    gable(g, p, x, -35, 13, 22, brick, face)
    arcade(g, p, x - 5, -35, 2, 5, 10)
  }
  for (const y of [-20, -5]) {
    arcade(g, p, -52, y, 16, 6.5, 12)
    g.rect(-55, y, 110, 1.6, face)
  }
  g.at(-13, 0, 1, () => {
    g.rect(-11, -53, 22, 53, brick)
    g.rect(7, -53, 5, 53, shadow)
    arcade(g, p, -8, -38, 3, 5, 13)
    arcade(g, p, -8, -19, 2, 8, 15)
    arcade(g, p, -6, 0, 1, 12, 16)
    for (const y of [-54, -36, -18]) g.rect(-12, y, 24, 2, face)
    g.path('M-15 -54L0 -80L15 -54Z', mix('#b2492b', brick, 0.4))
    g.path('M0 -80L15 -54H6Z', shadow)
    g.line(0, -85, 0, -79, light, 1.4)
  })
}

function depot(g, p) {
  const { light, shadow, trim } = colors(p)
  const boards = mix('#e5ac59', p.stone, p.dark ? 0.55 : 0.15)
  g.rect(-64, -25, 128, 25, boards)
  for (let x = -61; x <= 61; x += 4) g.rect(x, -25, 0.6, 25, trim)
  for (let x = -58; x < 59; x += 13) {
    g.rect(x, -18, 8, 18, shadow)
    g.rect(x + 1, -16, 6, 8, light)
    g.line(x + 4, -16, x + 4, -8, p.ink, 1)
  }
  g.path('M-75 -24L-52 -44H51L75 -24Z', shadow, p.ink)
  for (const x of [-40, 31]) g.at(x, -30, 1, () => {
    g.path('M-11 0Q0 -13 11 0Z', boards, p.ink, 1.6)
    g.rect(-4, -3, 8, 3, p.ink)
  })
  g.rect(-73, -25, 146, 2, boards)
  g.at(-8, 0, 1, () => {
    g.rect(-12, -34, 24, 34, boards)
    g.rect(6, -34, 6, 34, trim)
    for (const x of [-10, -3, 4]) {
      g.rect(x, -25, 6, 17, p.ink)
      g.rect(x + 1, -23, 4, 13, light)
    }
    g.path('M-17 -32Q-5 -48 0 -66Q5 -48 17 -32Z', shadow, p.ink)
    g.path('M0 -66Q-2 -48 -10 -32H-16Z', trim)
    g.line(0, -70, 0, -63, boards, 1.4)
  })
}

function chapel(g, p) {
  const { light, shadow, face, trim } = colors(p)
  g.rect(-38, -25, 76, 25, trim)
  g.path('M-42 -25L-17 -60H14L42 -25Z', shadow)
  arcade(g, p, 10, -4, 4, 7, 18)
  g.rect(-35, -25, 42, 25, face)
  gable(g, p, -14, -25, 23, 37, face, trim)
  for (let i = -1; i <= 1; i++) {
    const x = -14 + 7 * i, h = 34 - Math.abs(i) * 9
    gable(g, p, x, -h, 3, 5, shadow, shadow)
    g.rect(x - 3, -h, 6, h - 7, shadow)
    g.rect(x - 1.6, -h, 3.2, h - 10, light)
  }
  g.rect(-20, -69, 12, 11, trim)
  arcade(g, p, -18, -60, 1, 8, 9)
  gable(g, p, -14, -69, 8, 7, shadow, face)
}

function cathedral(g, p) {
  const { shadow, face, light, trim } = colors(p)
  g.rect(-56, -34, 112, 34, trim)
  for (const x of [-43, 43]) g.at(x, 0, 1, () => {
    g.rect(-12, -60, 24, 60, face)
    g.rect(7, -60, 5, 60, trim)
    g.dot(0, -61, 9, 7, shadow)
    for (const y of [-62, -41, -35]) g.rect(-14, y, 28, 3, face)
    arcade(g, p, -10, -43, 2, 10, 15)
    arcade(g, p, -6, -17, 1, 12, 13)
    for (const u of [-11, 0, 11]) g.rect(u - 1, u ? -67 : -73, 2, u ? 6 : 8, face)
  })
  g.path('M-22 -33Q-10 -35 -10 -48Q0 -59 10 -48Q10 -35 22 -33Z', face)
  for (const x of [-21, 0, 21]) {
    const h = x ? 25 : 38
    g.rect(x - 9, -h, 18, h, face)
    arcade(g, p, x - 6, 0, 1, 12, x ? 17 : 24)
    g.rect(x - 10, -h, 20, 2, shadow)
    for (const sign of [-1, 1]) g.rect(x + sign * 7, -h + 3, 1.5, h - 3, trim)
    g.dot(x, -h + 5, 2.3, 2.3, light)
  }
}

function monastery(g, p) {
  const { shadow, verdigris } = colors(p)
  const gold = mix('#ffc457', p.stone, p.dark ? 0.32 : 0.1)
  g.rect(-43, -25, 86, 25, shadow)
  for (let x = -40; x <= 40; x += 8) g.rect(x, -24, 2, 23, gold)
  for (const [w, y] of [[64, -12], [53, -26], [41, -39]]) g.at(0, y, w / 64, () => {
    g.path('M-64 -8Q-44 6 -12 -48H17Q45 5 64 -8Q53 0 51 0H-53Z', verdigris, gold, 2)
    g.path('M-61 -3Q-38 -2 -12 -48Q13 -4 40 -3Z', shadow, gold, 1.8)
    g.path('M-15 -48Q-22 -55 -16 -61Q-17 -53 -9 -48Z', gold)
  })
  gable(g, p, -8, -22, 24, 39, '#973923', gold)
  gable(g, p, -8, -22, 17, 29, shadow, gold)
  g.path('M-8 -44L-4 -31L-8 -25L-12 -31Z', gold)
  for (const x of [-29, -23, 5, 11]) g.rect(x, -22, 2.3, 22, gold)
  g.rect(-15, -19, 14, 19, gold)
  g.rect(-13, -17, 10, 17, p.ink)
  g.rect(-46, -3, 92, 3, gold)
}

function timekeeper(g, p, id) {
  const { face, trim, shadow, light } = colors(p)
  const harbor = id === 'aloha'
  g.rect(-13, -73, 26, 73, face)
  g.rect(7, -73, 6, 73, trim)
  for (const x of [-10, -4, 2, 8]) {
    g.rect(x, -63, 3, 59, shadow)
    for (let y = -59; y < -4; y += 9) g.rect(x, y, 3, 4, light)
  }
  g.rect(-15, -92, 30, 26, face)
  g.rect(9, -92, 6, 26, trim)
  g.dot(-2, -79, 10, 10, p.ink)
  g.dot(-2, -79, 8, 8, light)
  g.line(-2, -79, -7, -82, p.ink, 1.6)
  g.line(-2, -79, 1, -85, p.ink, 1.6)
  if (harbor) {
    g.rect(-16, -106, 32, 14, face)
    arcade(g, p, -15, -94, 5, 6, 11)
    g.rect(-18, -107, 36, 3, face)
    g.rect(-9, -114, 18, 7, trim)
    g.rect(-5, -120, 10, 6, face)
    g.line(0, -135, 0, -120, face, 1.4)
  } else g.path('M-17 -92L0 -111L17 -92Z', shadow)
}

function observatory(g, p) {
  const { face, shadow, trim } = colors(p)
  g.rect(-37, -21, 74, 21, trim)
  arcade(g, p, -34, -3, 9, 7.5, 15)
  g.dot(0, -22, 31, 30, face)
  g.rect(-32, -22, 64, 22, face)
  g.path('M-3 -52Q-17 -44 -17 -22H-7Q-7 -43 5 -52Z', shadow)
  g.rect(-34, -23, 68, 4, shadow)
  g.rect(-4, -14, 8, 14, shadow)
}

// Natural height, target height and collision width in print units.
export const profiles = {
  academy: [85, 76, 104, academy],
  depot: [70, 53, 114, depot],
  chapel: [76, 58, 66, chapel],
  cathedral: [73, 72, 114, cathedral],
  xieng: [78, 69, 114, monastery],
  aloha: [135, 111, 30, timekeeper],
  clocktower: [111, 80, 26, timekeeper],
  observatory: [52, 44, 64, observatory],
  shells: [75, 59, 136, shells],
  galata: [127, 114, 40, galata],
  sophia: [114, 94, 108, domed],
  pantheon: [90, 73, 86, domed],
  museum: [90, 66, 82, domed],
  twin: [96, 91, 76, church],
  crossing: [108, 75, 92, church],
  spire: [108, 78, 48, church],
  shrine: [50, 39, 100, timber],
  pagoda: [130, 105, 68, timber],
  broadcast: [168, 155, 28, towers],
  bundled: [164, 150, 46, towers],
  beacon: [74, 72, 34, towers],
  tank: [75, 63, 33, towers],
  mill: [99, 74, 70, towers],
  arch: [67, 52, 70, monument],
  stadium: [43, 35, 103, monument],
  pyramid: [50, 38, 70, monument],
  stupa: [86, 68, 70, monument],
}
