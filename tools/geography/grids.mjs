// JRC GHSL R2023A, 2020 epoch, EPSG:4326. Immutable TIFF layout only
// for the two ETags below. Unsigned surface m² and volume m³ per cell.
import { inflateSync } from 'node:zlib'
export const grids = {
  S: { bytes: 2, offset: 2896, pointer: 4, length: 1414064, tag: '"4f845aa663f77b5f2a70f194a79d335c-389"' },
  V: { bytes: 4, offset: 3984, pointer: 8, length: 2826320, tag: '"e9eba17a3b659002b6abbe08de506872-547"' },
}
const side = 512,
  columns = 844,
  rows = 213822,
  count = 352792
const left = -180.00041593133002,
  top = 89.09208317767352
const dx = 0.0008333333300325358,
  dy = 0.0008333333299793211
const wrap = (lon) => ((lon + 540) % 360) - 180
export function cell(lat, lon) {
  return [Math.floor((wrap(lon) - left) / dx), Math.floor((top - lat) / dy)]
}
export async function grid(kind, read) {
  const { bytes, pointer, offset, length, tag } = grids[kind]
  const url =
    'https://jrc-ghsl.s3.amazonaws.com/ghs-built-' +
    kind.toLowerCase() +
    '/r2023a/4326/3asec/2020/GHS_BUILT_' +
    kind +
    '_E2020_GLOBE_R2023A_4326_3ss_V1_0.tif'
  const index = await read(url, tag, offset, length + count * 4 - offset)
  async function block(i) {
    const n = i * pointer
    const pos = pointer === 4 ? index.readUInt32LE(n) : Number(index.readBigUInt64LE(n))
    const size = index.readUInt32LE(length - offset + i * 4)
    if (size === 0) return null
    if (!Number.isSafeInteger(pos) || pos < length + count * 4 || size > 1300000)
      throw Error('Invalid raster range')
    const maxOutputLength = bytes * side * side
    const pixels = inflateSync(await read(url, tag, pos, size), { maxOutputLength })
    if (pixels.length !== maxOutputLength) throw Error('Invalid grid')
    return pixels
  }
  return async function patch({ latitude, longitude }, radius = 4800) {
    const [x, y] = cell(latitude, longitude)
    const unitX = 111320 * Math.cos((latitude * Math.PI) / 180),
      unitY = 111132
    if (Math.abs(latitude) > 85) throw Error('Outside map domain')
    const w = Math.ceil(radius / (dx * unitX)),
      h = Math.ceil(radius / (dy * unitY))
    const tiles = new Map(),
      cells = []
    for (let j = y - h; j <= y + h; j++)
      for (let i = x - w; i <= x + w; i++) {
        if (j < 0 || j >= rows) continue
        const col = cell(latitude, left + (i + 0.5) * dx)[0]
        const key = Math.floor(j / side) * columns + Math.floor(col / side)
        if (!tiles.has(key)) tiles.set(key, await block(key))
        const data = tiles.get(key)
        if (!data) throw Error('Missing raster tile')
        const at = ((j % side) * side + (col % side)) * bytes
        cells.push(data.readUIntLE(at, bytes))
      }
    return {
      width: 2 * w + 1,
      x0: wrap(left + (x - w + 0.5) * dx - longitude) * unitX,
      y0: (latitude - top + (y - h + 0.5) * dy) * unitY,
      dx: unitX * dx,
      dy: unitY * dy,
      cells,
    }
  }
}
