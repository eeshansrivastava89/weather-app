import { indexCount } from '../seasons/height-grid.mjs'

// Verify the reconstructed bytes of the TIFF directory for heightTag.
// The asset has no heights. Every raster read still checks the source ETag.
const digest = '7d8a78021e0ce7304a0c04035d103f01223f8bcea1fc26bbbec50d3685143639'
export async function decodeDirectory(response) {
  if (!response.ok) throw Error('Missing height directory')
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  const deltas = new DataView(await new Response(stream).arrayBuffer())
  if (deltas.byteLength !== indexCount * 4) throw Error('Invalid height directory')
  const table = new DataView(new ArrayBuffer(indexCount * 8))
  let offset = 0
  for (let i = 0; i < indexCount; i++) {
    offset += deltas.getUint32(i * 4, true)
    table.setUint32(i * 8, offset, true)
    table.setUint32(i * 8 + 4, Math.floor(offset / 2 ** 32), true)
  }
  const hash = await crypto.subtle.digest('SHA-256', table.buffer)
  const hex = Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('')
  if (hex !== digest) throw Error('Wrong height directory')
  return table
}

let cached
export async function heightDirectory(get, assets, parent) {
  if (cached) return cached
  try {
    const signal = AbortSignal.any([parent, AbortSignal.timeout(1000)])
    const response = await get(assets + 'height-index.bin', { signal, redirect: 'manual' })
    cached = await decodeDirectory(response)
    return cached
  } catch {
    parent.throwIfAborted()
    return null
  }
}
