export function coordinates(url, latitudeLimit = 90) {
  const q = new URL(url).searchParams
  if (q.size !== 2) throw Error('Expected only coordinates')
  const point = {}
  for (const [key, limit] of [
    ['latitude', latitudeLimit],
    ['longitude', 180],
  ]) {
    const value = q.get(key)
    const n = Number(value)
    if (
      !Number.isFinite(n) ||
      String(n) !== value ||
      Math.abs(n) > limit ||
      !/^-?\d+(\.\d{1,7})?$/.test(value)
    )
      throw Error('Invalid coordinates')
    point[key] = n
  }
  return point
}
