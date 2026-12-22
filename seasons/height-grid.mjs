// JRC GHS-BUILT-H, average NET height, 2018. Read only the local blocks of
// the public 3-arcsecond COG. The offsets below are specific to this ETag.
// A changed file, a server ignoring Range or an empty cell means no estimate.
export const heightURL =
  'https://jrc-ghsl.s3.amazonaws.com/ghs-built-h-anbh/r2023a/4326/3asec/2018/GHS_BUILT_H_ANBH_E2018_GLOBE_R2023A_4326_3ss_V1_0.tif'
export const heightTag = '"37f71b11e3910e14f088cb99d41d647f-713"'
const width = 432002,
  height = 213822,
  side = 512
const columns = Math.ceil(width / side)
export const indexStart = 4416
export const indexCount = columns * Math.ceil(height / side)
const cellX = 0.0008333333300325358,
  cellY = 0.0008333333299793211
const left = -180.00041593133002,
  top = 89.09208317767352

async function bytes(first, last, signal, get) {
  const size = last - first + 1
  if (
    !Number.isSafeInteger(first) ||
    first < indexStart ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > 1200000
  )
    throw Error('Invalid height range')
  const res = await get(heightURL, {
    headers: { Range: 'bytes=' + first + '-' + last },
    signal,
    redirect: 'manual',
    referrerPolicy: 'no-referrer',
  })
  if (
    res.status !== 206 ||
    res.headers.get('etag') !== heightTag ||
    Number(res.headers.get('content-length')) !== size
  ) {
    await res.body?.cancel()
    throw Error('Height data unavailable')
  }
  const data = await res.arrayBuffer()
  if (data.byteLength !== size) throw Error('Truncated height range')
  return new DataView(data)
}

async function decode(block) {
  const stream = new Response(block).body.pipeThrough(new DecompressionStream('deflate'))
  const reader = stream.getReader()
  const data = new Uint8Array(side * side * 4)
  let pos = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (pos + value.length > data.length) {
      await reader.cancel()
      throw Error('Invalid height block')
    }
    data.set(value, pos)
    pos += value.length
  }
  if (pos !== data.length) throw Error('Incomplete height block')
  return new DataView(data.buffer)
}

// Samples are local east/south metres. Averages are never evidence of an
// individual tower. Limit the survey to a neighborhood around the map origin.
export async function heightGrid({ latitude, longitude }, parent, get = fetch, blocks = new Map()) {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(9000)])
  const east = 111320 * Math.cos((latitude * Math.PI) / 180)
  const column = (x) => Math.floor((((longitude + x / east + 540) % 360) - 180 - left) / cellX)
  const row = (y) => Math.floor((top - latitude + y / 111320) / cellY)
  const id = (x, y) => Math.floor(y / side) * columns + Math.floor(x / side)
  const radius = Math.min(3500, 0.18 * east)
  const ids = new Set()
  for (const x of [-radius, 0, radius]) for (const y of [-3500, 3500]) ids.add(id(column(x), row(y)))
  try {
    for (const key of ids) if (blocks.has(key)) ids.delete(key)
    // BigTIFF offsets are uint64. Adjacent data blocks are separated by
    // a four-byte GDAL trailer and the following block's four-byte leader.
    let first = 0
    let index = ids.size && await blocks.directory?.(signal)
    if (ids.size && !index) {
      first = Math.min(...ids)
      index = await bytes(indexStart + first * 8, indexStart + Math.max(...ids) * 8 + 15, signal, get)
    }
    await Promise.all(
      [...ids].map(async (key) => {
        const offset = (key - first) * 8
        const start = Number(index.getBigUint64(offset, true))
        const next = Number(index.getBigUint64(offset + 8, true))
        const block = await bytes(start, next - 9, signal, get)
        blocks.set(key, await decode(block))
      }),
    )
  } catch {
    parent.throwIfAborted()
    return null
  }
  return (x, y) => {
    const col = column(x),
      line = row(y)
    if (line < 0 || line >= height || col < 0 || col >= width) return null
    const data = blocks.get(id(col, line))
    const value = data?.getFloat32(((line % side) * side + (col % side)) * 4, true)
    return value > 0 && value < 1000 ? Math.round(value * 10) / 10 || null : null
  }
}
