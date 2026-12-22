// Offline only. Supply the first 2,826,752 bytes of the pinned JRC BigTIFF.
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { indexStart, indexCount } from '../seasons/height-grid.mjs'
import { decodeDirectory } from '../worker/height-directory.mjs'

const bytes = readFileSync(process.argv[2])
const deltas = Buffer.alloc(indexCount * 4)
let last = 0
for (let i = 0; i < indexCount; i++) {
  const offset = Number(bytes.readBigUInt64LE(indexStart + i * 8))
  deltas.writeUInt32LE(offset - last, i * 4)
  last = offset
}
const compressed = gzipSync(deltas, { level: 9 })
await decodeDirectory(new Response(compressed))
writeFileSync(new URL('../seasons/height-index.bin', import.meta.url), compressed)
