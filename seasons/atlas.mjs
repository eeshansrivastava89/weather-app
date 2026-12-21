import { landmark } from './landmarks.mjs'
import { mix, random } from './studio.mjs'
import { horizon } from './projection.mjs'
import { palm, branches } from './vegetation.mjs'

// Each ridge is a measured elevation profile. Vary the facet shading with
// slope instead of inventing a range over flat country.
function ridges(g, p, s, top) {
  const { line, polygon } = g
  if (!s.terrain) return
  for (let j = 2; j >= 0; j--) {
    const angles = s.terrain[j]
    const r = random(s.seed + j)
    const col = mix(p.mid, p.horizon, 0.12 + 0.22 * j)
    const ridge = []
    for (let x = 0; x <= 400; x++) {
      const k = (x * (angles.length - 1)) / 400,
        i = Math.min(angles.length - 2, Math.floor(k)),
        t = k - i
      const angle = angles[i] * (1 - t) + angles[i + 1] * t
      const rise = Math.min(115, 40 * Math.log1p(Math.max(0, angle) * 25))
      const y = top - 2 - j * 3 - rise - r() * 1.4
      ridge.push(y)
      line(x, top + 1, x, y, col, 1.5)
    }
    if (s.snow > 0.025) {
      const cap = []
      for (let x = 0; x <= 400; x++) cap.push(x, ridge[x])
      for (let x = 400; x >= 0; x--) {
        const cover = 0.2 + 0.12 * Math.sin(x * 0.09) + 0.07 * Math.cos(x * 0.31) + r() * 0.13
        cap.push(x, ridge[x] + (top - ridge[x]) * s.snow * cover)
      }
      polygon(cap, mix(col, p.dark ? '#a4b7dc' : '#fffdf4', Math.min(1, s.snow * 2)))
    }
    // Join neighboring samples into sloping facets, clipped by the ridge.
    for (let i = 0; i < 400;) {
      const j = Math.min(400, i + 5 + Math.floor(r() * 14))
      const fall = (ridge[i] - ridge[j]) * 0.9 + (r() - 0.5) * 8
      const edge = []
      for (let x = i; x <= j; x++) edge.push(x, ridge[x])
      const foot = ridge[i] + (top - ridge[i]) * (0.55 + r() * 0.45)
      polygon([...edge, j + fall, foot, i + fall * 0.45, top], (fall < 0 ? p.stone : p.ink) + '1a')
      i = j
    }
  }
}

function facade(g, p, s, obj) {
  const { line, rect, polygon } = g
  const { x, y, w, h, seed } = obj
  const r = random(seed)
  const side = mix(p.mid, p.ink, 0.42 + r() * 0.54),
    sunlit = mix(p.stone, p.mid, (p.dark ? 0.45 : 0) + r() * 0.56)
  const snow = mix(p.stone, p.dark ? '#8d92b8' : '#fff9ed', s.snow)
  if (obj.kind === 'roof') {
    rect(x, y - h, w, h, mix(p.mid, p.stone, r() * 0.45))
    rect(x, y - h, w, 1.3, snow + 'c0')
    rect(x + w * 0.64, y - h, w * 0.36, h, side + '80')
    return
  }
  const l = x - w * 0.5,
    t = y - h,
    split = l + w * 0.66
  polygon([l, y, x + w * 0.5, y, x + w * 1.35, y + 2, x, y + 2], p.ink + '66')
  rect(l, t, w, h, side)
  rect(l, t, w * 0.65, h, sunlit)
  polygon([l, t, l + w * 0.27, t - 1, l + w, t - 1, split, t], snow)
  if (h > 18) {
    if (r() > 0.54) rect(x - w * 0.18, t - 2, w * 0.45, 3, side)
    const glass = r() < 0.48
    for (let j = t + 2; j < y - 1; j += glass ? 2.4 : 3.2) {
      const lit = p.dark && r() > 0.59
      if (glass) rect(l + 0.4, j, w * 0.56, 1, lit ? '#ffdc8e' : side)
      else for (let k = l + 0.6; k < split - 1; k += 2) rect(k, j, 1.15, 1.5, lit ? '#ffe4a0' : side)
      if (r() > 0.55) rect(split + 0.45, j, w * 0.2, 1, p.stone + 'ab')
    }
    line(l, t, l, y, p.stone, 0.55)
  } else if (h > 5) {
    rect(l + 1, y - 3, 1.5, 3, side)
    if (w > 6 && !s.dry)
      polygon(
        [l - 0.8, t, l + w * 0.44, t - w * 0.28, l + w + 0.5, t],
        mix(mix(p.mid, '#b2492d', r() * 0.67), snow, s.snow),
      )
  }
}

function woodland(g, p, s, obj, leaf) {
  const { line, polygon, dot } = g
  const { x, y, h, seed, kind } = obj
  const r = random(seed),
    k = 0.65 + (y - horizon) / 195
  if (kind === 'tree') {
    const color = mix(mix(leaf, p.ink, r() * 0.7), p.foam, s.snow * 0.4)
    const size = h * k
    line(x, y, x, y - size * 0.8, p.ink, 0.85)
    if (!s.tropical && !s.dry && r() < 0.45) {
      for (let j = 0; j < 3; j++) {
        const z = y - j * size * 0.24
        polygon(
          [x - size * 0.29, z, x, z - size * 0.65, x + size * 0.29, z],
          j === 2 && s.snow > 0.3 ? mix(color, p.foam, s.snow * 0.74) : color,
        )
      }
    } else {
      const radius = size * (0.18 + 0.23 * Math.max(s.bud, s.autumn))
      dot(x, y - size * 0.57, radius, radius * 1.12, color)
      dot(x - radius * 0.28, y - size * 0.78, radius * 0.68, radius * 0.6, mix(color, p.stone, 0.28))
    }
  } else if (kind === 'crop') {
    for (let j = 0; j < 4; j++) line(x + j * 2, y, x + 5 + j * 2, y - 3, p.ink + '63', 0.75)
  } else {
    for (let j = -2; j <= 2; j++) line(x, y, x + j * k, y - k * r() * 6, kind === 'grass' ? leaf : p.ink, 0.8)
  }
}

export function atlas(g, p, s, bottom) {
  const { line, rect, grad, c } = g
  const map = s.map
  const top = map || s.city !== 'auto' ? horizon : -4
  const aspect = c.getTransform().a / c.getTransform().d
  ridges(g, p, s, top)
  if (s.city === 'rio') landmark(g, p, s.city, aspect)
  if (map?.distant) {
    const { blocks, km } = map.distant
    // A light band of atmospheric perspective separates the distant towers
    // from the roofs at the far edge of the neighborhood.
    const fade = Math.min(1, km / 35)
    const bank = mix(p.horizon, p.foam, p.dark ? 0.12 : 0.26)
    rect(0, top - 29, 400, 30, grad(top - 29, top, bank + '00', bank + '92'))
    const haze = mix(p.ink, bank, 0.21 + 0.51 * fade)
    const light = mix(p.dark ? '#ffcd8c' : p.stone, haze, p.dark ? 0.2 + 0.58 * fade : 0.65)
    const r = random(s.seed + 129)
    for (const { x, w, h } of blocks) {
      const center = aspect > 1.2 ? x - 69 : x
      const rise = h * (1 + Math.min(0.44, km * 0.04))
      const roof = top - rise
      rect(center - w / 2, roof, w, rise, haze)
      rect(center - w / 2, roof, w * 0.27, rise, p.horizon + '51')
      if (rise > 11) {
        rect(center - w / 2, roof, w, 0.65, light)
        if (p.dark)
          for (let y = roof + 2; y < top; y += 2.3)
            if (r() > 0.5) rect(center - 0.23 * w, y, w * 0.45, 0.75, light)
      }
    }
    rect(0, top - 12, 400, 13, grad(top - 12, top, bank + '00', bank + '88'))
  }
  const dry = mix(p.stone, p.mid, 0.39)
  const leaf = mix(
    s.dry ? mix(dry, '#656437', 0.62) : p.leaf,
    p.leaf,
    Math.max(s.water, s.greenWeight * s.green),
  )
  const soil = mix(dry, leaf, s.dry ? 0.14 : 0.52)
  rect(0, top, 400, bottom - top, grad(top, bottom, soil, p.ink))
  if (!map) {
    if (s.city !== 'rio') landmark(g, p, s.city, aspect)
    return
  }
  const tones = {
    0: soil,
    10: leaf,
    20: dry,
    30: mix(leaf, p.stone, 0.43),
    40: mix(leaf, p.stone, 0.67),
    50: mix(p.mid, p.stone, 0.28),
    60: dry,
    70: p.foam,
    80: p.sea,
    90: mix(p.sea, leaf, 0.55),
    95: leaf,
    100: dry,
  }
  for (const [x, y, w, code] of map.runs) rect(x, y, w, 1.12, tones[code])
  rect(0, top, 400, 120, grad(top, 72, p.horizon + '40', p.horizon + '00', p.ink + '4a'))
  for (const [x, y] of map.shore) rect(x, y, 1.3, 1.15, p.foam)
  for (const [x, y, w, f] of map.ripples) line(x, y, x + w, y, f < 3 ? p.foam + '70' : p.ink + '4f', 0.65)
  // Preserve proportions on wide displays, while keeping every footprint
  // anchored to its own projected point on the map.
  let inserted = s.city === 'auto' || s.city === 'rio'
  for (const obj of map.objects) {
    if (!inserted && obj.y > 2) {
      c.globalAlpha = 1
      landmark(g, p, s.city, aspect)
      inserted = true
    }
    c.globalAlpha = 0.48 + 0.52 * Math.min(1, (obj.y - horizon) / 74)
    if (aspect > 1.15 && obj.kind !== 'roof') {
      c.save()
      c.translate(obj.x, 0)
      c.scale(Math.max(0.4, 1 / Math.sqrt(aspect)), 1)
      c.translate(-obj.x, 0)
    }
    if (obj.kind === 'building' || obj.kind === 'roof') facade(g, p, s, obj)
    else woodland(g, p, s, obj, leaf)
    if (aspect > 1.15 && obj.kind !== 'roof') c.restore()
  }
  c.globalAlpha = 1
  if (!inserted) landmark(g, p, s.city, aspect)
  // The near edge frames the print. Only use a canopy in tree-covered areas.
  if (map.trees > 0.065 && !s.dry) {
    c.save()
    c.scale(1 / aspect, 1)
    if (s.tropical) {
      palm(g, 400 * aspect - 9, 85, 107, -0.18 - s.wet * 0.16, p, 122)
      if (map.trees > 0.2) palm(g, -7, 81, 84, 0.25, p, 84)
    } else if (map.urban < 0.68) branches(g, p, s, -28, 81, 0.84, 1, s.seed)
    c.restore()
  }
  c.save()
  rect(
    0,
    42,
    400,
    Math.max(0, bottom - 42),
    grad(42, Math.max(73, bottom), p.ink + '00', p.ink + 'b2', p.ink),
  )
  c.restore()
}
export function glints(g, p, s, t) {
  if (!s.map) return
  for (const [x, y, w, f] of s.map.ripples) {
    const phase = 0.5 + Math.sin(f + t * (1 + s.wind) + x) * 0.5
    g.line(x + w * 0.6 * phase, y, x + w * (0.6 * phase + 0.4), y, p.foam + 'b0', 0.85)
  }
}
