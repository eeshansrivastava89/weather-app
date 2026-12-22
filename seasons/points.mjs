// Restrict fallback candidates to physical places. A shop, viewpoint or
// bus stop named for a landmark is not the landmark.
const types = new Map(
  Object.entries({
    place_of_worship: 'worship',
    castle: 'palace',
    town_hall: 'civic',
    townhall: 'civic',
    library: 'civic',
    museum: 'culture',
    theatre: 'culture',
    arts_centre: 'culture',
    lighthouse: 'lighthouse',
    monument: 'monument',
    stadium: 'stadium',
    railway_station: 'station',
    tower: 'tower',
    windmill: 'mill',
    watermill: 'mill',
    fort: 'palace',
    monastery: 'worship',
    city_gate: 'gate',
    gatehouse: 'gate',
    clock_tower: 'tower',
    water_tower: 'tower',
    observatory: 'culture',
    memorial: 'memorial',
  }),
)

// Retain narrow structural tags separately from broad discovery categories.
const structures = new Set(['clock_tower', 'windmill', 'water_tower', 'observatory'])

export function addPoint(output, area, tile, props, paths, extent, fid) {
  const tag = types.has(props.subclass) ? props.subclass : props.subclass !== 'books' && props.class
  const kind = types.get(tag)
  const name = (props.name_en || props.name)?.trim?.()
  if (!kind || !name || name.length > 120 || !Number.isSafeInteger(fid) || fid <= 0) return
  const [x, y] = paths[0] || []
  if (!(x >= 0 && x < extent && y >= 0 && y < extent)) return
  const east = Math.round(((tile % 2) - area.x + x / extent) * area.metres)
  const south = Math.round((Math.floor(tile / 2) - area.y + y / extent) * area.metres)
  output.push({ east, south, osm: fid, name, kind, ...(structures.has(tag) && { structure: tag }) })
}

export function contains(rings, x, y) {
  let inside = false
  for (const ring of rings)
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      if (
        ring[i + 1] > y !== ring[j + 1] > y &&
        x < ring[i] + ((ring[j] - ring[i]) * (y - ring[i + 1])) / (ring[j + 1] - ring[i + 1])
      )
        inside = !inside
    }
  return inside
}

// Favor an identified footprint before thinning the plan to one roof per
// screen cell. Bucket by east coordinate to bound work in dense cities.
export function pointLookup(points = []) {
  const bins = new Map()
  for (const p of points) {
    const key = Math.floor(p.east / 50)
    if (!bins.has(key)) bins.set(key, [])
    bins.get(key).push(p)
  }
  return (plan, east, south, width, depth) => {
    for (let i = Math.floor((east - width / 2) / 50); i <= (east + width / 2) / 50; i++) {
      for (const p of bins.get(i) || []) {
        if (
          Math.abs(p.south - south) <= depth / 2 &&
          Math.abs(p.east - east) <= width / 2 &&
          contains(plan.rings, p.east, p.south)
        )
          return true
      }
    }
    return false
  }
}
