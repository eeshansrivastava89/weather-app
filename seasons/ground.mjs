// Portable plan view. Paths are alternating east/south metres relative to
// the selected district. No screen coordinates, browser objects or clock state.
export const landscapeVersion = 'v5-rays'
export const groundVersion = 2
// Keep the mapped silhouettes available during an outage, but retry missing
// neighborhood heights on the next visit after an hour.
export const mapLifetime = (heights) => (heights ? 30 * 24 : 1) * 3600000
export function groundPlan({ latitude, longitude }) {
  return {
    version: groundVersion,
    origin: [latitude, longitude],
    units: 'm',
    axes: ['east', 'south'],
    source: 'OpenFreeMap © OpenMapTiles © OpenStreetMap contributors',
    paths: {},
    buildings: [],
  }
}

function route(layer, props) {
  if (props.brunnel === 'tunnel' || props.brunnel === 'covered' || props.location === 'underground') return
  const kind = props.class
  if (layer === 'waterway') {
    if (Number(props.intermittent) === 1 || props.intermittent === 'yes' || props.brunnel === 'culvert')
      return
    if (kind === 'river' || kind === 'canal') return 'river'
    if (kind === 'stream') return 'stream'
  }
  if (layer !== 'transportation') return
  if (kind === 'rail' || (kind === 'transit' && props.subclass === 'light_rail')) return 'rail'
  if (['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'].includes(kind)) {
    if (props.brunnel === 'bridge') return 'bridge'
    if (kind === 'minor') return 'street'
    return kind === 'tertiary' ? 'road' : 'avenue'
  }
}

// Tile buffers overlap. Clip segments at the actual tile edge and break
// paths that leave and re-enter, so a bend never becomes a phantom shortcut.
export function addRoutes(plan, area, tile, layer, props, paths, extent) {
  const kind = route(layer, props)
  if (!kind) return
  const scale = area.metres / extent
  const east = ((tile % 2) - area.x) * area.metres
  const south = (Math.floor(tile / 2) - area.y) * area.metres
  const output = (plan.paths[kind] ??= [])
  for (const coords of paths) {
    let line
    for (let i = 2; i < coords.length; i += 2) {
      const x = coords[i - 2],
        y = coords[i - 1]
      const dx = coords[i] - x,
        dy = coords[i + 1] - y
      let start = 0,
        end = 1
      if (dx) {
        start = Math.max(start, ((dx > 0 ? 0 : extent) - x) / dx)
        end = Math.min(end, ((dx > 0 ? extent : 0) - x) / dx)
      } else if (x < 0 || x >= extent) continue
      if (dy) {
        start = Math.max(start, ((dy > 0 ? 0 : extent) - y) / dy)
        end = Math.min(end, ((dy > 0 ? extent : 0) - y) / dy)
      } else if (y < 0 || y >= extent) continue
      if (start >= end) continue
      const a = Math.round(east + (x + start * dx) * scale)
      const b = Math.round(south + (y + start * dy) * scale)
      const c = Math.round(east + (x + end * dx) * scale)
      const d = Math.round(south + (y + end * dy) * scale)
      if (a === c && b === d) continue
      if (!line || line.at(-2) !== a || line.at(-1) !== b) {
        line = [a, b]
        output.push(line)
      }
      line.push(c, d)
    }
  }
}

// Generalize local streets more aggressively than main roads at this scale.
// Keep both ends of each retained segment in the original metric coordinates.
export function simplify(plan, range) {
  const paths = {}
  for (const [kind, lines] of Object.entries(plan.paths)) {
    const detail = kind === 'street' ? range / 120 : range / 360
    const output = []
    for (const points of lines) {
      const line = points.slice(0, 2)
      let length = 0
      for (let i = 2; i < points.length; i += 2) {
        const x = points[i],
          y = points[i + 1]
        const distance = Math.hypot(x - line.at(-2), y - line.at(-1))
        if (distance < detail && i + 2 < points.length) continue
        line.push(x, y)
        length += distance
      }
      if (length >= (kind === 'street' ? range / 40 : 1)) output.push(line)
    }
    if (output.length) paths[kind] = output
  }
  return { ...plan, paths }
}

// Common orthographic transform for both the drawing and the occupancy mask.
export function traceGround({ ground, bearing, range }, begin, point) {
  if (!ground) return
  const angle = (bearing * Math.PI) / 180
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  for (const [kind, lines] of Object.entries(ground.paths)) {
    begin(kind)
    for (const line of lines) {
      for (let i = 0; i < line.length; i += 2) {
        const east = line[i],
          south = line[i + 1]
        point(
          200 + ((east * cos + south * sin) * 200) / range,
          -2 + ((-east * sin + south * cos) * 48) / range,
          i === 0,
        )
      }
    }
  }
}
