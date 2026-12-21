// Worker counterpart to the browser's imagePixels. Only accept the fixed-size,
// 8-bit, non-interlaced RGB(A) and indexed PNGs used by the two map services.
function paeth(a, b, c) {
  const p = a + b - c,
    da = Math.abs(p - a),
    db = Math.abs(p - b),
    dc = Math.abs(p - c)
  return da <= db && da <= dc ? a : db <= dc ? b : c
}

export async function pngPixels(response, side) {
  const bytes = new Uint8Array(await response.arrayBuffer())
  const data = new DataView(bytes.buffer)
  if (
    bytes.length > 2e6 ||
    data.getUint32(0) !== 0x89504e47 ||
    data.getUint32(4) !== 0x0d0a1a0a ||
    data.getUint32(12) !== 0x49484452 ||
    data.getUint32(16) !== side ||
    data.getUint32(20) !== side ||
    bytes[24] !== 8 ||
    bytes[26] ||
    bytes[27] ||
    bytes[28]
  )
    throw Error('Unsupported map image')
  const channels = { 2: 3, 3: 1, 6: 4 }[bytes[25]]
  if (!channels) throw Error('Unsupported color type')
  let palette,
    alpha,
    ended = false
  const parts = []
  for (let i = 8; i < bytes.length;) {
    const length = data.getUint32(i)
    if (i + 12 + length > bytes.length) throw Error('Truncated image')
    const content = bytes.subarray(i + 8, i + 8 + length)
    const tag = String.fromCharCode(...bytes.subarray(i + 4, i + 8))
    if (tag === 'PLTE') palette = content
    if (tag === 'tRNS') alpha = content
    if (tag === 'IDAT') parts.push(content)
    if (tag === 'IEND') {
      ended = true
      break
    }
    i += 12 + length
  }
  if (!ended || !parts.length || (alpha && channels !== 1)) throw Error('Invalid map image')
  const stride = side * channels + 1
  const raw = new Uint8Array(side * stride)
  const reader = new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  let length = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if (length + value.length > raw.length) {
      await reader.cancel()
      throw Error('Oversized map image')
    }
    raw.set(value, length)
    length += value.length
  }
  if (length !== raw.length) throw Error('Truncated map pixels')
  const rgba = new Uint8Array(side * side * 4)
  let k = 0
  for (let offset = 0; offset < raw.length; offset += stride) {
    const filter = raw[offset]
    if (filter > 4) throw Error('Invalid PNG filter')
    for (let i = offset + 1; i < offset + stride; i++) {
      const a = i > offset + channels ? raw[i - channels] : 0
      const b = offset ? raw[i - stride] : 0
      const c = offset && i > offset + channels ? raw[i - stride - channels] : 0
      if (filter === 1) raw[i] += a
      if (filter === 2) raw[i] += b
      if (filter === 3) raw[i] += (a + b) >> 1
      if (filter === 4) raw[i] += paeth(a, b, c)
    }
    for (let i = offset + 1; i < offset + stride; i += channels) {
      const index = channels === 1 ? raw[i] * 3 : i
      const colors = channels === 1 ? palette : raw
      if (!colors || index + 2 >= colors.length) throw Error('Invalid PNG palette')
      rgba[k++] = colors[index]
      rgba[k++] = colors[index + 1]
      rgba[k++] = colors[index + 2]
      rgba[k++] = channels === 4 ? raw[i + 3] : (alpha?.[raw[i]] ?? 255)
    }
  }
  return rgba
}
