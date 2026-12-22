// Read the point, line and polygon subsets of Mapbox Vector Tiles v2. Coordinates are tile-local,
// delta encoded and zigzag signed. Keep holes and clipped rings together.
const decoder = new TextDecoder()
function int(reader) {
  let value = 0
  for (let shift = 0; shift < 70; shift += 7) {
    const b = reader.data[reader.pos++]
    if (b === undefined) throw Error('Truncated tile')
    value += (b & 127) * 2 ** shift
    if (b < 128) return value
  }
  throw Error('Invalid tile integer')
}
function fields(data, visit) {
  const r = { data, pos: 0 }
  while (r.pos < data.length) {
    const key = int(r),
      tag = key >>> 3,
      wire = key & 7
    if (wire === 0) visit(tag, int(r))
    else if (wire === 2) {
      const length = int(r)
      if (length > data.length - r.pos) throw Error('Truncated tile field')
      visit(tag, data.subarray(r.pos, r.pos + length))
      r.pos += length
    } else if (wire === 1 || wire === 5) {
      const view = new DataView(data.buffer, data.byteOffset + r.pos, wire === 1 ? 8 : 4)
      visit(tag, wire === 1 ? view.getFloat64(0, true) : view.getFloat32(0, true))
      r.pos += view.byteLength
    } else throw Error('Unsupported tile wire type')
  }
}
const signed = (n) => (n >>> 1) ^ -(n & 1)
function decodePaths(data) {
  let x = 0,
    y = 0,
    ring
  const r = { data, pos: 0 },
    paths = []
  while (r.pos < data.length) {
    const command = int(r),
      type = command & 7,
      count = command >>> 3
    if (type === 7) continue
    if (type !== 1 && type !== 2) throw Error('Invalid tile path')
    for (let i = 0; i < count; i++) {
      if (type === 1) {
        ring = []
        paths.push(ring)
      }
      x += signed(int(r))
      y += signed(int(r))
      ring.push(x, y)
    }
  }
  return paths
}
export function polygons(bytes, draw, lines, poi) {
  features(bytes, draw, false, lines, poi)
}
export function cityPoints(bytes, draw) {
  features(bytes, draw, true)
}
export function buildingDetails(bytes, draw) {
  features(bytes, draw, false, null, null, true)
}
function features(bytes, draw, points, lines, poi, details) {
  fields(bytes, (tag, data) => {
    if (tag !== 3) return
    let name,
      extent = 4096
    const keys = [],
      values = [],
      features = []
    fields(data, (id, v) => {
      if (id === 1) name = decoder.decode(v)
      else if (id === 2) features.push(v)
      else if (id === 3) keys.push(v)
      else if (id === 4) values.push(v)
      else if (id === 5) extent = v
    })
    if (extent <= 0) return
    const linear = name === 'transportation' || name === 'waterway'
    const polygon = ['building', 'water', 'landcover', 'landuse', 'park'].includes(name)
    const interest = name === 'poi' && poi
    if (details ? !['building','building_part'].includes(name) :
          points ? name !== 'place' : !(polygon || (linear && lines) || interest)) return
    const emit = interest || (linear ? lines : draw)
    const columns = keys.map((k) => decoder.decode(k))
    const attrs = values.map((bytes) => {
      let a
      fields(bytes, (k, v) => {
        a = k === 1 ? decoder.decode(v) : k === 6 ? signed(v) : v
      })
      return a
    })
    for (const feature of features) {
      let geometry, tags, type, fid
      fields(feature, (id, v) => {
        if (id === 1) fid = v
        if (id === 2) tags = v
        if (id === 3) type = v
        if (id === 4) geometry = v
      })
      if (type !== (points || interest ? 1 : linear ? 2 : 3) || !geometry) continue
      const props = Object.create(null)
      if (tags) {
        const reader = { data: tags, pos: 0 }
        while (reader.pos < tags.length) {
          const key = columns[int(reader)],
            value = attrs[int(reader)]
          if (!interest || ['class', 'subclass', 'name', 'name_en'].includes(key)) props[key] = value
        }
      }
      emit(name, props, decodePaths(geometry), extent, fid)
    }
  })
}
