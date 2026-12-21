// Synthetic provider responses for offline tests only.
import { deflateSync, crc32 } from 'node:zlib'

function chunk(tag, data) {
  const result = Buffer.alloc(12 + data.length)
  result.writeUInt32BE(data.length)
  result.write(tag, 4)
  data.copy(result, 8)
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4)
  return result
}

export function png(side, kind, bytes, palette) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(side)
  header.writeUInt32BE(side, 4)
  header[8] = 8
  header[9] = kind
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    ...(palette ? [chunk('PLTE', Buffer.from(palette))] : []),
    chunk('IDAT', deflateSync(bytes)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
const tree = png(512, 3, Buffer.alloc(513 * 512), [0, 100, 0])
const height = Buffer.alloc(769 * 256)
for (let row = 0; row < 256; row++) for (let x = 0; x < 256; x++) height[row * 769 + 1 + 3 * x] = 128
const seaLevel = png(256, 2, height)
// One 10 x 10 square in a 32-unit tile with a smaller hole. Height 30 m.
const field = (id, bytes) => [id * 8 + 2, bytes.length, ...bytes]
const coords = [9, 0, 0, 26, 20, 0, 0, 20, 19, 0, 15, 9, 4, 15, 26, 0, 12, 12, 0, 0, 11, 15]
const feature = [...field(2, [0, 0]), 24, 3, ...field(4, coords)]
const polygon = Buffer.from(
  field(3, [
    ...field(1, Buffer.from('building')),
    ...field(2, feature),
    ...field(3, Buffer.from('render_height')),
    ...field(4, [40, 30]),
    40,
    32,
    120,
    2,
  ]),
)
export function sample(url) {
  if (url === 'https://tiles.openfreemap.org/planet')
    return JSON.stringify({ tiles: ['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'] })
  if (url.startsWith('https://jrc-ghsl.s3.amazonaws.com/')) return null // Optional height grid offline.
  if (url.endsWith('.pbf')) return polygon
  if (url.includes('terrascope.be/')) return tree
  if (url.includes('elevation-tiles-prod/')) return seaLevel
  throw Error('Unexpected request ' + url)
}

// A synthetic BigTIFF index followed by equal-sized DEFLATE blocks. Keep
// offsets above 4 GiB to detect accidental truncation to unsigned 32 bits.
export function gridSample(value) {
  const raw = Buffer.alloc(512 * 512 * 4)
  for (let i = 0; i < raw.length; i += 4) raw.writeFloatLE(value, i)
  const payload = deflateSync(raw)
  const start = 2 ** 33
  return (range) => {
    const [a, b] = range.slice(6).split('-').map(Number)
    if (a >= start) return payload
    const table = Buffer.alloc(b - a + 1)
    for (let i = 0; i < table.length; i += 8)
      table.writeBigUInt64LE(BigInt(start + (i / 8) * (payload.length + 8)), i)
    return table
  }
}
