// One immutable Overture release. Never read the full PMTiles archive.
// https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md
export const release = '2026-12-16.0'
export const archiveURL =
  'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/' + release + '/buildings.pmtiles'
export const archiveTag = '"60ff31903c6212ae87cb4e9c6608fc45-677"'
const blockLimit = 1200000
const budget = 2400000

export function tileId(x, y, z = 14) {
  const size = 2 ** z
  let id = (size * size - 1) / 3
  // Hilbert scan, with all lower zooms preceding this level.
  for (let step = size / 2; step >= 1; step /= 2) {
    const right = x & step ? 1 : 0,
      down = y & step ? 1 : 0
    id += step * step * ((3 * right) ^ down)
    if (!down) {
      if (right) {
        x = step - 1 - x
        y = step - 1 - y
      }
      ;[x, y] = [y, x]
    }
  }
  return id
}

async function decompress(bytes, limit) {
  const reader = new Response(bytes).body.pipeThrough(new DecompressionStream('gzip')).getReader()
  const chunks = []
  let length = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    length += value.length
    if (length > limit) {
      await reader.cancel()
      throw Error('Oversized building block')
    }
    chunks.push(value)
  }
  const all = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    all.set(chunk, offset)
    offset += chunk.length
  }
  return all
}

export function directory(bytes) {
  let pos = 0
  function read() {
    let value = 0
    for (let shift = 0; shift < 53; shift += 7) {
      const byte = bytes[pos++]
      if (byte === undefined) break
      value += (byte & 127) * 2 ** shift
      if (byte < 128 && Number.isSafeInteger(value)) return value
    }
    throw Error('Invalid directory')
  }
  const n = read()
  if (!n || n > bytes.length / 4) throw Error('Invalid entry count')
  let id = 0,
    end = 0
  const entries = Array.from({ length: n }, () => ({ id: (id += read()) }))
  for (const entry of entries) entry.run = read()
  for (const entry of entries) entry.size = read()
  for (const entry of entries) {
    const offset = read()
    entry.start = offset ? offset - 1 : end
    end = entry.start + entry.size
  }
  return (id) => {
    const index = entries.findLastIndex((e) => e.id <= id)
    const e = entries[index]
    return e && (!e.run || id < e.id + e.run) ? e : null
  }
}

export async function readTiles(paths, signal, get, visit) {
  let remaining = budget
  async function range(start, size) {
    signal.throwIfAborted()
    if (!Number.isSafeInteger(start) || start < 0 || size <= 0 || size > blockLimit || size > remaining)
      throw Error('Invalid range or budget reached')
    remaining -= size
    const res = await get(archiveURL, {
      headers: { Range: 'bytes=' + start + '-' + (start + size - 1) },
      signal,
      redirect: 'manual',
    })
    if (
      res.status !== 206 ||
      res.headers.get('etag') !== archiveTag ||
      Number(res.headers.get('content-length')) !== size
    ) {
      await res.body?.cancel()
      throw Error('Building archive unavailable')
    }
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length !== size) throw Error('Short read')
    return bytes
  }
  const header = await range(0, 16384)
  const offset = (i) => Number(new DataView(header.buffer).getBigUint64(i, true))
  if (
    new TextDecoder().decode(header.slice(0, 7)) !== 'PMTiles' ||
    header[7] !== 3 ||
    header[97] !== 2 ||
    header[98] !== 2 ||
    header[99] !== 1
  )
    throw Error('Unexpected archive')
  const root = directory(await decompress(header.slice(offset(8), offset(8) + offset(16)), 524288))
  const leaves = new Map()
  // Reserve the tile budget in camera order even if the network returns
  // an outer directory first. Never let response races choose the city.
  const entries = await Promise.allSettled(
    paths.map(async (path) => {
      const [z, x, y] = path.split('/').map(Number)
      if (z !== 14 || x < 0 || y < 0 || x >= 16384 || y >= 16384) return false
      const id = tileId(x, y, z)
      let entry = root(id)
      if (entry && !entry.run) {
        if (!leaves.has(entry.start))
          leaves.set(
            entry.start,
            range(offset(40) + entry.start, entry.size)
              .then((b) => decompress(b, 524288))
              .then(directory),
          )
        entry = (await leaves.get(entry.start))(id)
      }
      return entry
    }),
  )
  const results = await Promise.allSettled(
    entries.map(async ({ value: entry }, index) => {
      if (!entry?.run) return false
      const bytes = await range(offset(56) + entry.start, entry.size)
      const tile = await decompress(bytes, 6000000)
      signal.throwIfAborted()
      visit(tile, index)
      return true
    }),
  )
  return results.filter((r) => r.value).length
}
