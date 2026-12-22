import { atmosphereSettings, streetContrast, transmission } from './air.mjs'
import { finish, roofProfile, drawRoof } from './roofs.mjs'
import { projectBuilding, scaledRise } from './buildings.mjs'
import { traceGround } from './ground.mjs'
import { identity } from './identity.mjs'
import { landmark } from './landmarks.mjs'
import { mix, random, emerge } from './studio.mjs'
import { horizon } from './projection.mjs'
import { palm, branches } from './vegetation.mjs'

export const ridgeLimit = 134

// One vertical scale for the whole view. Compress steep scenes as a unit so
// a distant peak never loses its prominence relative to a nearer saddle.
export function projectRidges(terrain, limit) {
  let peak = 0
  for (const band of terrain) peak = Math.max(peak, ...band)
  const scale = Math.min(1120, limit / Math.max(peak, 0.001))
  return terrain.map((band) => band.map((angle) => Math.max(0, angle) * scale))
}

// The optical model is linear in light. Lift midtones for the small print,
// keeping the distance ordering and the source reading unchanged.
function contrast(air, distance, rise) {
  return air ? Math.pow(transmission(air, distance, rise), rise == null ? 0.27 : 0.4) : 1
}

// Attenuate the completed artwork including snow, with the distance of the
// winning terrain sample in each sightline. Blend adjacent samples to avoid
// seams at steep cliffs. A separate valley wash stays below the high slopes.
function mountainAir({ c, rect, grad }, p, s, band, high, top) {
  const distances = s.distances?.[band]
  if (!s.air || !distances) return
  const veil = c.createLinearGradient(0, 0, 400, 0)
  const opacity = distances.map((d, i) => (d ? 1 - contrast(s.air, d, s.rises[band][i]) : null))
  let valley = 0,
    n = 0
  for (let i = 0; i < distances.length; i++) {
    if (!distances[i]) continue
    valley += 1 - contrast(s.air, distances[i])
    n++
    if (i % 4 !== 0 && distances[i - 1] && distances[i + 1]) continue
    const near = opacity.slice(Math.max(0, i - 3), i + 4).filter((x) => x != null)
    const a = near.reduce((sum, x) => sum + x, 0) / near.length
    veil.addColorStop(
      i / (distances.length - 1),
      p.air +
        Math.round(228 * a)
          .toString(16)
          .padStart(2, '0'),
    )
  }
  if (!n) return
  c.globalAlpha = 1
  rect(0, top - high - 1, 400, high + 2, veil)
  c.globalAlpha = (valley / n) * 0.6
  rect(0, top - high, 400, high + 1, grad(top - high, top, p.air + '00', p.air))
}

function ridges(g, p, s, top, limit, assembly) {
  if (!s.terrain) return
  const { c, polygon, rect, grad } = g
  const bands = projectRidges(s.terrain, limit)
  const haze = p.air ?? mix(p.horizon, p.foam, p.dark ? 0.17 : 0.35)
  const rock = mix(p.mid, p.ink, 0.52)
  for (let j = bands.length - 1; j >= 0; j--) {
    const heights = bands[j]
    const high = Math.max(...heights)
    if (high < 0.5) continue
    c.save()
    const lift = emerge(assembly, (bands.length - 1 - j) * 0.09, 0.62)
    // The opposite edge stays anchored so the ridge always spans the view.
    const anchor = j % 2 ? 0 : 400
    c.translate(anchor, top)
    c.scale(1 + (1 - lift) ** 2 * 0.36, Math.max(0.001, lift))
    c.translate(-anchor, -top)
    const dx = 400 / (heights.length - 1)
    const col = mix(rock, p.far, 0.09 + 0.32 * j)
    const crest = []
    for (let i = 0; i < heights.length; i++) crest.push(i * dx, top - heights[i])
    polygon([...crest, 400, top + 1, 0, top + 1], grad(top - high, top, col, mix(col, haze, 0.42)))
    c.save()
    c.clip()
    const r = random(s.seed + j)
    // Compare the model to metres above town, never to pixel height.
    // Interpolate down each face and clip the wash to the measured crest.
    const snow = s.mountainSnow
    if (snow?.trace != null) {
      const white = p.dark ? '#acbdd9' : '#fffdf4'
      for (const level of [snow.trace, snow.cover]) {
        if (level == null) continue
        const cap = [...crest]
        for (let i = heights.length - 1; i >= 0; i--) {
          const rise = s.rises[j][i]
          const fraction = rise > level ? 1 - level / rise : 0
          cap.push(i * dx, top - heights[i] * (1 - fraction))
        }
        polygon(cap, white + 'a0')
      }
    }
    const light = mix(p.dark ? '#b9bdd9' : p.stone, '#ffffff', s.snow)
    const side = p.right > 0 ? -1 : 1
    for (let pass = 0; pass < 4; pass++) {
      const wash = [0, top]
      const depth = high * (0.04 + pass * 0.135)
      for (let i = 0; i < heights.length; i++) {
        const shift = Math.min(heights.length - 1, i - side * (2 + pass * 2))
        const h = heights[Math.max(0, shift)]
        const fold = Math.sin(i * 0.53 + pass) * 3 + Math.cos(i * 0.24) * 4 + r() * 4
        wash.push(i * dx, top - h + depth + fold)
      }
      polygon([...wash, 400, top], p.ink + '28')
    }
    // A narrowing face descends from each sun-facing slope.
    for (let i = 1; i < heights.length; i++) {
      const rise = side * (heights[i] - heights[i - 1])
      if (rise <= 0) continue
      const summit = side > 0 ? i : i - 1
      const x = summit * dx,
        y = top - heights[summit]
      const drop = heights[summit] * (0.12 + r() * 0.31)
      const lean = side * drop * (0.53 + 0.28 * Math.sin(i * 0.22))
      c.globalAlpha = Math.min(0.4, rise * 0.07) * (0.3 + 0.7 * p.direct)
      polygon([x - side * dx, y + rise, x, y, x - lean * 0.3, y + drop * 0.45, x - lean, y + drop], light)
    }
    mountainAir(g, p, s, j, high, top)
    c.restore()
    c.restore()
  }
  // Valley haze separates the buildings from the foot of the mountains.
  const depth = Math.min(38, Math.max(...bands.flat()) * 0.55)
  if (depth > 1) rect(0, top - depth, 400, depth, grad(top - depth, top, haze + '00', haze + '80'))
}

// Reuse geometry on every date. Canvas paths stay outside the saved scene.
const outlines = new WeakMap()
function building(g, p, s, obj, map, focal, units) {
  const { c, line } = g
  const { x, y, index, seed } = obj
  const plan = map.ground.buildings[index]
  const detail = plan.detail
  const height = plan.height ?? detail?.height
  const top = scaledRise(height, obj.h, units)
  let shape = outlines.get(plan)
  if (!shape) {
    shape = projectBuilding(plan, map.bearing, map.range)
    const roof = new Path2D()
    for (const ring of shape.rings) {
      roof.moveTo(ring[0], ring[1])
      for (let i = 2; i < ring.length; i += 2) roof.lineTo(ring[i], ring[i + 1])
      roof.closePath()
    }
    shape.roof = roof
    shape.profile = roofProfile(shape.rings, detail, map.bearing, height, top - scaledRise(plan.base, shape.base, units))
    outlines.set(plan, shape)
  }
  const h = top - (shape.profile?.h || 0)
  const r = random(seed)
  const tall = top > 16,
    industrial = plan.zone === 53
  const cool = tall || industrial || plan.zone === 52
  const material = detail && finish(detail.color, detail.wall)
  const tint = material || plan.color || (cool ? p.foam : plan.zone === 54 ? '#d8a15e' : '#cc7044')
  const stone = mix(p.stone, tint, material ? (p.dark ? 0.22 : 0.63) : p.dark ? 0.08 : 0.12 + r() * 0.32)
  const lit = mix(stone, p.mid, (focal ? 0.02 : (p.dark ? 0.42 : 0.09) + r() * 0.4) + 0.13 * p.deck)
  const shade = mix(p.mid, p.ink, focal ? 0.87 : 0.32 + r() * 0.56)
  const tile = !cool && !p.dark ? mix(lit, tint, 0.52 * r()) : lit
  const surface = detail && finish(detail.roofColor, detail.tile)
  const base = surface ? mix(p.mid, surface, p.dark ? 0.24 : 0.81) : mix(tile, p.stone, r() * 0.68)
  const cap = mix(base, p.dark ? '#a5afd1' : '#fff9ed', s.snow)
  const wall = h - scaledRise(plan.base, shape.base, units)
  c.save()
  c.translate(x, y - h)
  if (!plan.base && p.direct > 0) {
    c.save()
    const reach = Math.min(h, 14)
    c.globalAlpha *= p.direct
    c.translate(p.shadow.x * reach, h + p.shadow.y * reach)
    c.fillStyle = p.ink + '57'
    c.fill(shape.roof, 'evenodd')
    c.restore()
  }
  // Batch panes per facade. Their positions and the seeded night pattern
  // survive date changes. Colors and light direction still follow the frame.
  const key = p.dark ? 'nightFaces' : 'dayFaces'
  shape[key] ??= shape.faces.map(([a, b, right, e]) => {
    const span = right - a
    const facade = new Path2D()
    facade.moveTo(a, b)
    facade.lineTo(right, e)
    facade.lineTo(right, e + wall)
    facade.lineTo(a, b + wall)
    facade.closePath()
    const face = { a, b, e, facade }
    if (span < 1.25 || wall < 2) return face
    const cols = industrial || (cool && span < 5) ? 1 : Math.min(8, Math.ceil(span / 2.6))
    const step = detail?.floors ? Math.max(1.75, wall / detail.floors) : tall ? 2.4 : 3
    for (let j = step * 0.5; j < wall - 0.5; j += step) {
      const group = p.dark && r() > 0.63 ? 'lit' : 'unlit'
      const panes = (face[group] ??= new Path2D())
      for (let k = 0; k < cols; k++) {
        const from = (k + 0.15) / cols,
          to = (k + 0.82) / cols
        panes.moveTo(a + span * from, b + j + (e - b) * from)
        panes.lineTo(a + span * to, b + j + (e - b) * to)
      }
    }
    return face
  })
  for (const face of shape[key]) {
    const { a, b, e } = face
    const light = p.right > 0 ? e < b : e >= b
    c.fillStyle = light ? lit : shade
    c.fill(face.facade)
    if (!face.unlit && !face.lit) continue
    c.lineWidth = tall ? 0.84 : 0.74
    if (face.unlit) {
      c.strokeStyle = light ? p.ink + '90' : p.stone + '78'
      c.stroke(face.unlit)
    }
    if (face.lit) {
      // Let moisture scatter the window light just beyond the pane.
      if (p.mist > 0.3 && (tall || focal)) {
        c.strokeStyle = '#ffc57342'
        c.lineWidth = 2.6
        c.stroke(face.lit)
        c.lineWidth = tall ? 0.84 : 0.74
      }
      c.strokeStyle = '#ffda92'
      c.stroke(face.lit)
    }
    if (tall) line(a, b, a, b + wall, p.stone + '96', 0.45)
  }
  c.fillStyle = cap
  c.fill(shape.roof, 'evenodd')
  c.strokeStyle = focal ? (p.dark ? '#ffce83' : p.foam) : p.stone + 'bf'
  c.lineWidth = focal ? 0.92 : 0.34
  c.stroke(shape.roof)
  if (shape.profile) drawRoof(g,p,shape.profile,cap,lit,shade)
  c.restore()
}

// Unmapped built land is a quieter band of roof texture. It carries no
// invented footprint, floor count or architectural detail.
function roofs(g, p, s, obj) {
  const { rect, polygon } = g
  const { x, y, w, h, seed } = obj
  const r = random(seed)
  const side = mix(p.mid, p.ink, 0.34 + r() * 0.42)
  const stone = mix(p.stone, p.mid, (p.dark ? 0.53 : 0.2) + r() * 0.32)
  const cap = mix(stone, p.dark ? '#a5afd1' : '#fff9ed', s.snow)
  const l = x - w / 2,
    top = y - h
  const width = w * (0.5 + r() * 0.33)
  rect(l, top, w, h, side)
  rect(l, top, width, h, stone)
  if (h > 3.6) rect(l, top + h * 0.46, width, 0.7, p.dark && r() > 0.67 ? '#ffdba3' : side + '87')
  polygon([l, top, l + w * 0.22, top - 0.85, l + w, top - 0.85, l + width, top + 0.45], cap)
}

function woodland(g, p, s, obj, leaf) {
  const { line, polygon, dot } = g
  const { x, y, h, seed, kind } = obj
  const r = random(seed),
    k = 0.65 + (y - horizon) / 195
  if (kind === 'tree') {
    const color = mix(mix(leaf, p.ink, r() * 0.7), p.foam, s.snow * 0.4)
    const size = h * k
    if (p.direct > 0.15) line(x, y, x + p.shadow.x * size, y + p.shadow.y * size, p.ink + '45', size * 0.21)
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
      dot(x + radius * p.right * 0.4, y - size * 0.78, radius * 0.68, radius * 0.6, mix(color, p.stone, 0.28))
    }
  } else if (kind === 'crop') {
    for (let j = 0; j < 4; j++) line(x + j * 2, y, x + 5 + j * 2, y - 3, p.ink + '63', 0.75)
  } else {
    for (let j = -2; j <= 2; j++) line(x, y, x + j * k, y - k * r() * 6, kind === 'grass' ? leaf : p.ink, 0.8)
  }
}

// Compile the saved metre paths once per view. Color and light vary by date.
const pathsFor = new WeakMap()
function streets(g, p, map, sea) {
  if (!map.ground) return
  let paths = pathsFor.get(map)
  if (!paths) {
    paths = {}
    // Rank corridors by their length inside the print. Dense side streets
    // should never outweigh a river or viaduct by sheer segment count.
    let path, prevX, prevY, current
    const lengths = {}
    traceGround(
      map,
      (kind) => {
        current = kind
        lengths[kind] = 0
        path = paths[kind] = new Path2D()
      },
      (x, y, first) => {
        if (first) path.moveTo(x, y)
        else {
          path.lineTo(x, y)
          if (x >= 0 && x <= 400 && y >= horizon && y <= 72)
            lengths[current] += Math.min(80, Math.hypot(x - prevX, y - prevY))
        }
        prevX = x
        prevY = y
      },
    )
    const weights = { river: 3, bridge: 4, rail: 1, avenue: 0.24 }
    paths.primary = Object.keys(weights)
      .filter((k) => lengths[k] > 45)
      .sort((a, b) => weights[b] * lengths[b] - weights[a] * lengths[a])[0]
    pathsFor.set(map, paths)
  }
  const { c } = g
  c.save()
  c.beginPath()
  c.rect(0, horizon, 400, 120)
  c.clip()
  c.lineJoin = c.lineCap = 'round'
  function stroke(kind, width, color) {
    if (!paths[kind]) return
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke(paths[kind])
  }
  const light = p.dark ? '#ffbe6a' : mix(p.stone, p.mid, 0.27)
  if (paths.primary) stroke(paths.primary, paths.primary === 'river' ? 5 : 3.2, p.ink + '98')
  stroke('street', 0.64, p.ink + '75')
  stroke('road', 1.45, p.ink + 'a0')
  stroke('avenue', 2.1, p.ink + 'b5')
  stroke('road', 0.75, light + 'c9')
  stroke('avenue', paths.primary === 'avenue' ? 1.65 : 1.1, light)
  stroke('stream', 1.1, sea)
  stroke('river', paths.primary === 'river' ? 4 : 2.5, sea)
  stroke('river', 0.65, p.foam + '91')
  stroke('rail', 1.45, p.ink + 'da')
  c.setLineDash([0.5, 1.45])
  stroke('rail', 1.7, p.stone + 'a0')
  c.setLineDash([])
  stroke('bridge', 2.65, p.ink)
  stroke('bridge', 1.35, light)
  c.setLineDash([0.5, 4])
  stroke('bridge', 1.8, p.dark ? '#ffe6ad' : p.foam)
  c.restore()
}

// The surface geometry never changes as the hand moves. Paint each land
// class once per frame instead of changing fillStyle on every scanline run.
const surfaces = new WeakMap()
function groundCover(c, map, tones) {
  let paths = surfaces.get(map)
  if (!paths) {
    const byCode = new Map()
    for (const [x, y, w, code] of map.runs) {
      if (!byCode.has(code)) byCode.set(code, new Path2D())
      byCode.get(code).rect(x, y, w, 1.12)
    }
    // Canal-heavy scenes can contain thousands of shore samples.
    // Batch the two passes while retaining every original coordinate.
    const water = new Path2D(), foam = new Path2D()
    for (const [x, y] of map.shore) {
      water.rect(x - 0.2, y - 0.75, 1.4, 2.5)
      foam.rect(x, y - 0.75, 1, 0.42)
    }
    paths = { cover: [...byCode], water, foam }
    surfaces.set(map, paths)
  }
  for (const [code, path] of paths.cover) {
    c.fillStyle = tones[code] ?? tones[0]
    c.fill(path)
  }
  return paths
}

export function atlas(g, p, s, bottom, headroom, assembly = 1) {
  const { line, rect, grad, c } = g
  const map = s.map
  const top = map || s.city !== 'auto' ? horizon : -4
  const aspect = c.getTransform().a / c.getTransform().d
  // Keep the central peaks below the dial on phones. All distances
  // still use the same scale, including the foothills.
  const limit = headroom == null ? ridgeLimit : Math.max(52, Math.min(105, headroom + top))
  ridges(g, p, s, top, limit, assembly)
  if (map?.distant) {
    const { blocks, km } = map.distant
    c.save()
    c.globalAlpha = contrast(s.air, km * 1000)
    // A light band of atmospheric perspective separates the distant towers
    // from the roofs at the far edge of the neighborhood.
    const fade = Math.min(1, km / 35)
    const bank = mix(p.horizon, p.foam, p.dark ? 0.12 : 0.26)
    rect(0, top - 29, 400, 30, grad(top - 29, top, bank + '00', bank + '92'))
    const haze = mix(p.ink, bank, 0.21 + 0.51 * fade)
    const light = mix(p.dark ? '#ffcd8c' : p.stone, haze, p.dark ? 0.2 + 0.58 * fade : 0.65)
    const r = random(s.seed + 129)
    for (const { x, w, h } of blocks) {
      const center = x
      const rise = h * (1 + Math.min(0.44, km * 0.04)) * emerge(assembly, 0.14 + x / 1800, 0.51)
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
    c.restore()
  }
  const dry = mix(p.stone, p.mid, 0.39)
  const leaf = mix(
    s.dry ? mix(dry, '#656437', 0.62) : p.leaf,
    p.leaf,
    Math.max(s.water, s.greenWeight * s.green),
  )
  const soil = mix(dry, leaf, s.dry ? 0.14 : 0.52)
  rect(0, top, 400, bottom - top, grad(top, bottom, soil, p.ink))
  if (!map) return
  const { sites, peaks, accents, replaced, reflections, units } = identity(s)
  // Keep dark water distinct from unlit roofs and the banks beside them.
  const sea = p.dark ? mix(p.sea, '#348aa4', 0.34) : p.sea
  const tones = {
    0: soil,
    10: leaf,
    20: dry,
    30: mix(leaf, p.stone, 0.43),
    31: mix(leaf, p.stone, 0.26),
    40: mix(leaf, p.stone, 0.67),
    50: mix(p.mid, p.stone, 0.28),
    51: mix(p.mid, p.stone, 0.36),
    52: mix(p.mid, p.sun, 0.3),
    53: mix(p.mid, p.ink, 0.35),
    54: mix(p.stone, p.leaf, 0.55),
    60: dry,
    70: p.foam,
    80: sea,
    90: mix(p.sea, leaf, 0.55),
    95: leaf,
    100: dry,
  }
  // Open fields follow the local vegetation cycle. Estimated snow is
  // patchier under trees and never paints across a river or street.
  const field = mix(dry, leaf, s.bud * (1 - s.greenWeight) + s.greenWeight * s.green)
  tones[40] = mix(tones[40], field, 0.72)
  if (s.snow > 0) {
    const frost = p.dark ? '#9fabcc' : '#faf9f4'
    for (const code of [10, 20, 30, 31, 40, 60, 100])
      tones[code] = mix(tones[code], frost, s.snow * (code === 10 ? 0.32 : 0.82))
  }
  const shore = groundCover(c, map, tones)
  rect(0, top, 400, 120, grad(top, 72, p.horizon + '40', p.horizon + '00', p.ink + '4a'))
  // A slim painted bank keeps water legible at phone resolution. This
  // outline never contributes to mapped water area or camera scores.
  c.fillStyle = sea
  c.fill(shore.water)
  c.fillStyle = p.foam + 'b0'
  c.fill(shore.foam)
  for (const [x, y, w, f] of map.ripples) line(x, y, x + w, y, f < 3 ? p.foam + '70' : p.ink + '4f', 0.65)
  if (reflections.length) {
    c.save()
    const light = p.dark ? '#ffbf69' : p.ink
    const appear = emerge(assembly, 0.42, 0.58)
    for (const [x, y, strength] of reflections) {
      c.globalAlpha = appear * strength * (p.dark ? 0.74 : 0.42)
      rect(x, y, 2, 0.9, light)
    }
    c.restore()
  }
  streets(g, p, map, sea)
  // The camera looks across the projected ground towards the horizon.
  // Apply the same depth to paths, texture and objects occupying that row.
  if (s.air) {
    const wash = c.createLinearGradient(0, top, 0, 72)
    for (let i = 0; i <= 24; i++) {
      const lost = 1 - streetContrast(s.air, map, top + 5 * i)
      wash.addColorStop(
        i / 24,
        p.air +
          Math.round(255 * lost)
            .toString(16)
            .padStart(2, '0'),
      )
    }
    rect(0, top, 400, 120, wash)
  }
  // Preserve proportions on wide displays, while keeping every footprint
  // anchored to its own projected point on the map.
  let next = 0
  function monumentsTo(row) {
    while (next < sites.length && sites[next].y <= row) {
      const site = sites[next++]
      c.save()
      c.globalAlpha = Math.max(atmosphereSettings.landmark,
        site.far ? contrast(s.air, site.distance) : streetContrast(s.air, map, site.y))
      landmark(g, p, site, aspect, headroom, assembly)
      c.restore()
    }
  }
  // Slip mist behind nearer roofs as the painter advances through the
  // sorted map. The gaps let the street pattern show through the bank.
  const banks = [-27, 3, 29]
  let bank = 0
  const mist = random(s.seed + 340)
  for (const obj of map.objects) {
    const row = obj.order ?? obj.y
    if (p.mist > 0.08) {
      while (bank < banks.length && row >= banks[bank]) {
        const y = banks[bank++]
        monumentsTo(y)
        c.save()
        c.globalAlpha = p.mist * (0.54 - 0.1 * bank)
        for (let j = 0; j < 6; j++) {
          const x = 72 * j + mist() * 40
          const height = 5 + 10 * mist()
          c.save()
          c.translate(x, y - 8 + mist() * 10)
          c.scale((40 + mist() * 74) / height, 1)
          const veil = c.createRadialGradient(0, 0, 0, 0, 0, height)
          veil.addColorStop(0, p.air)
          veil.addColorStop(1, p.air + '00')
          rect(-height, -height, 2 * height, 2 * height, veil)
          c.restore()
        }
        c.restore()
      }
    }
    monumentsTo(row)
    // A simplified tower and its portrait must not compete at the same address.
    if (replaced.has(obj)) continue
    if (assembly < 1) {
      // Two waves roll in from the edges, with nearer rows arriving last.
      const side = obj.x < 200 ? -1 : 1
      const center = 1 - Math.min(1, Math.abs(obj.x - 200) / 200)
      const depth = Math.min(1, Math.max(0, (obj.y - top) / 100))
      const lift = emerge(assembly, 0.16 + 0.21 * center + 0.18 * depth, 0.45)
      if (!lift) continue
      c.save()
      c.translate(obj.x + side * 64 * (1 - lift), obj.y + 12 * (1 - lift))
      c.scale(0.74 + 0.26 * lift, lift)
      c.translate(-obj.x, -obj.y)
    }
    const opacity = streetContrast(s.air, map, obj.y)
    const focal = peaks.has(obj)
    c.globalAlpha = focal
      ? Math.max(atmosphereSettings.landmark, opacity)
      : (0.48 + 0.52 * Math.min(1, (obj.y - horizon) / 74)) * opacity
    if (aspect > 1.15 && obj.kind !== 'roof') {
      c.save()
      c.translate(obj.x, 0)
      c.scale(Math.max(0.4, 1 / Math.sqrt(aspect)), 1)
      c.translate(-obj.x, 0)
    }
    if (obj.kind === 'roof') c.globalAlpha *= 0.6
    if (obj.kind === 'building') {
      const scale = focal && accents.get(obj)
      if (scale) {
        c.save()
        c.translate(obj.x, obj.y)
        c.scale(scale, scale)
        c.translate(-obj.x, -obj.y)
      }
      building(g, p, s, obj, map, focal, units)
      if (scale) c.restore()
    } else if (obj.kind === 'roof') roofs(g, p, s, obj)
    else woodland(g, p, s, obj, leaf)
    if (aspect > 1.15 && obj.kind !== 'roof') c.restore()
    if (assembly < 1) c.restore()
  }
  c.globalAlpha = 1
  monumentsTo(Infinity)
  const bankColor = p.air ? mix(p.horizon, p.air, s.air.strength) : p.horizon
  rect(0, top - 12, 400, 55, grad(top - 12, top + 43, bankColor + '00', bankColor + '40', bankColor + '00'))
  // The near edge frames the print. Only use a canopy in tree-covered areas.
  if (map.trees > 0.065 && !s.dry) {
    c.save()
    const growth = emerge(assembly, 0.47, 0.53)
    c.translate(200, 86)
    c.scale(1 + (1 - growth) * 0.35, growth)
    c.translate(-200, -86)
    c.scale(1 / aspect, 1)
    // Decorative foliage can switch sides. A landmark must stay put.
    const clearLeft = !sites.some((site) => site.x * aspect < 110)
    const clearRight = !sites.some((site) => (400 - site.x) * aspect < 110)
    if (s.tropical && map.ocean > 0.01) {
      if (clearRight) palm(g, 400 * aspect - 9, 85, 107, -0.18 - s.wet * 0.16, p, 122)
      if (clearLeft && (map.trees > 0.2 || !clearRight)) palm(g, -7, 81, 84, 0.25, p, 84)
    } else if (!s.tropical && map.urban < 0.68) {
      if (clearLeft) branches(g, p, s, -28, 81, 0.84, 1, s.seed)
      else if (clearRight) branches(g, p, s, 400 * aspect + 28, 81, 0.84, -1, s.seed)
    }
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
// Ripples are projected in row order. Share the depth calculation and
// one stroke across every reflection on that row, including during replay.
export function glints({ c }, p, s, t) {
  if (!s.map?.ripples.length) return
  let row
  c.lineWidth = 0.85
  c.strokeStyle = p.foam + 'b0'
  for (const [x, y, w, f] of s.map.ripples) {
    if (row !== y) {
      if (row != null) c.stroke()
      row = y
      c.beginPath()
      c.globalAlpha = (1 - 0.64 * p.deck) * streetContrast(s.air, s.map, y)
    }
    const phase = 0.5 + Math.sin(f + t * (1 + s.wind) + x) * 0.5
    c.moveTo(x + w * 0.6 * phase, y)
    c.lineTo(x + w * (0.6 * phase + 0.4), y)
  }
  c.stroke()
}
