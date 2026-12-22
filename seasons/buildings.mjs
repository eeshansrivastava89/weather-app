// Vector tile rings use screen axes. A clockwise exterior has positive area.
// Retain detached parts separately, and courtyards with their own exterior.
function signedArea(points) {
  let twice = 0
  for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2)
    twice += points[j] * points[i + 1] - points[i] * points[j + 1]
  return twice / 2
}

// Clip buffered tiles on both sides of a seam. Neighbouring pieces may be
// sampled separately, but the same strip of land never gets counted twice.
function clip(points, axis, limit, sign) {
  const out = []
  for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
    const a = points[j + axis] - limit,
      b = points[i + axis] - limit
    if (a * b < 0) {
      const k = a / (a - b)
      out.push(points[j] + k * (points[i] - points[j]), points[j + 1] + k * (points[i + 1] - points[j + 1]))
    }
    if (b * sign >= 0) out.push(points[i], points[i + 1])
  }
  return out
}

export function addBuildings(output, area, tile, props, paths, extent, fid) {
  if (props.hide_3d || props.location === 'underground') return
  const scale = area.metres / extent
  const east = ((tile % 2) - area.x) * area.metres
  const south = (Math.floor(tile / 2) - area.y) * area.metres
  const h = Number(props.render_height)
  // OpenMapTiles also emits 5 m when neither height nor levels are known.
  const height = h > 0 && h !== 5 && h <= 1000 ? h : null
  const base = Math.max(0, Number(props.render_min_height) || 0)
  if (base && base >= height) return
  let building
  for (let path of paths) {
    const exterior = signedArea(path) > 0
    if (exterior) building = null
    if (!exterior && !building) continue
    if (path.some((v) => v < 0 || v > extent)) {
      for (const axis of [0, 1]) path = clip(clip(path, axis, 0, 1), axis, extent, -1)
    }
    const ring = []
    for (let i = 0; i < path.length; i += 2) {
      const x = Math.round(east + path[i] * scale)
      const y = Math.round(south + path[i + 1] * scale)
      if (x !== ring.at(-2) || y !== ring.at(-1)) ring.push(x, y)
    }
    const size = signedArea(ring)
    if (exterior && size >= 8) {
      building = { rings: [ring], height, base }
      if (Number.isSafeInteger(fid) && fid > 0) building.osm = fid
      if (/^#[\da-f]{6}$/i.test(props.colour)) building.color = props.colour
      output.push(building)
    } else if (!exterior && size < -1) building.rings.push(ring)
  }
}

export function bounds(ring) {
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (let i = 0; i < ring.length; i += 2) {
    left = Math.min(left, ring[i])
    right = Math.max(right, ring[i])
    top = Math.min(top, ring[i + 1])
    bottom = Math.max(bottom, ring[i + 1])
  }
  return { east: (left + right) / 2, south: (top + bottom) / 2, width: right - left, depth: bottom - top }
}

// Height evidence stays in metres. The drawing compresses tall towers and
// limits the influence of a neighbourhood estimate on any one outline.
export function rise({ height, nearby }) {
  return height != null ? Math.min(123, 0.86 * height ** 0.86) : nearby ? 0.68 * Math.min(nearby, 24) : 3
}

// Apply the same monotone curve to the top and base of every tower part.
export function scaledRise(height, projected, units) {
  return height > 0 ? Math.min(projected, 6 + height * units) : projected
}

// Orthographic roof coordinates are relative to the projected center.
// Enlarge small plans around their center to keep both faces visible.
export function projectBuilding(building, bearing, range) {
  const { east, south } = bounds(building.rings[0])
  const angle = (bearing * Math.PI) / 180,
    cos = Math.cos(angle),
    sin = Math.sin(angle)
  const rings = building.rings.map((ring) => {
    const points = []
    for (let i = 0; i < ring.length; i += 2) {
      const x = ring[i] - east,
        y = ring[i + 1] - south
      points.push(((x * cos + y * sin) * 200) / range, ((-x * sin + y * cos) * 48) / range)
    }
    return points
  })
  const { width, depth } = bounds(rings[0])
  const scale = Math.min(3.2, Math.max(1, (building.height > 40 ? 7 : 4.8) / Math.max(width, depth)))
  const faces = []
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) ring[i] *= scale
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      if (ring[j] > ring[i]) faces.push([ring[i], ring[i + 1], ring[j], ring[j + 1]])
    }
  }
  return { rings, faces, base: building.base ? rise({ height: building.base }) : 0 }
}

// Tiles can split a tower into a podium, shaft and cap. Only draw a raised
// section over a retained part directly below it. Match in map space before
// exaggerating widths. A shared elevation by itself is insufficient.
export function supportedParts(candidates) {
  const levels = new Map(),
    parent = new Map()
  const roots = [],
    raised = []
  for (const item of candidates) {
    if (item.building.base) raised.push(item)
    else roots.push(item)
  }
  if (!raised.length) return roots
  const bases = new Set(raised.map((item) => item.building.base))
  function register(item) {
    const h = item.building.height
    if (!bases.has(h)) return
    if (!levels.has(h)) levels.set(h, [])
    levels.get(h).push(item)
  }
  for (const item of roots) register(item)
  for (const part of raised.sort((a, b) => a.building.base - b.building.base)) {
    const below = levels.get(part.building.base)
    if (!below) continue
    let support,
      nearest = Infinity
    for (const item of below) {
      const dx = Math.abs(part.east - item.east),
        dy = Math.abs(part.south - item.south)
      if (dx * 2 > item.width || dy * 2 > item.length || dx * dx + dy * dy >= nearest) continue
      nearest = dx * dx + dy * dy
      support = item
    }
    if (!support) continue
    const root = parent.get(support) || support
    parent.set(part, root)
    root.parts ??= []
    root.parts.push(part)
    root.score = Math.max(root.score, part.score)
    register(part)
  }
  return roots
}
