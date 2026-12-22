// Exact, public source tiles only. Never share a request, an abort signal,
// a camera, a projected building or a visitor's weather between lookups.
// An isolate can disappear at any time. A miss always uses the same feed.
export function tileStore(limit = 8 * 1024 * 1024, lifetime = 3600000) {
  const items = new Map()
  let used = 0
  function remove(key) {
    used -= items.get(key).data.byteLength
    items.delete(key)
  }
  function find(key) {
    const entry = items.get(key)
    if (!entry) return
    if (Date.now() >= entry.expires) {
      remove(key)
      return
    }
    items.delete(key)
    items.set(key, entry)
    return entry.data
  }
  function keep(key, data) {
    if (!(data?.byteLength > 0 && data.byteLength <= limit)) return
    if (items.has(key)) remove(key)
    while (used + data.byteLength > limit) remove(items.keys().next().value)
    items.set(key, { data, expires: Date.now() + lifetime })
    used += data.byteLength
  }
  // Pin each input for the duration of this build, including a second
  // district survey. Evicting a shared tile must not change a live sampler.
  function layer(prefix) {
    const local = new Map()
    const ready = new Map()
    function get(id) {
      if (!local.has(id)) {
        const hit = find(prefix + id)
        if (hit) {
          local.set(id, hit)
          ready.set(id, hit)
        }
      }
      return local.get(id)
    }
    return {
      get, ready,
      has: (id) => get(id) !== undefined,
      set(id, value) {
        local.set(id, value)
        // Terrain shares in-flight decoding within this request only.
        function retain(data) {
          ready.set(id, data)
          keep(prefix + id, data)
        }
        if (value instanceof Promise) value.then(retain, () => {})
        else retain(value)
      },
    }
  }
  // Terrain keys include zoom. Height offsets belong to one pinned TIFF.
  // Vector keys contain the provider's revision and full tile path.
  return () => ({
    masks: new Map(),
    terrain: layer('t:'),
    blocks: layer('h:'),
    tileBytes: layer('v:'),
    cooldowns: new Set(),
  })
}

// If the full view fails, let the browser finish from validated public
// inputs. Never write the packet to R2. Large datasets use normal fallback.
export async function recoveryBody(point, layers, version) {
  const entries = []
  const parts = []
  let size = 0
  for (const kind of ['masks', 'terrain', 'blocks', 'tileBytes']) {
    for (const [id, value] of layers[kind].ready ?? layers[kind]) {
      if (size + value.byteLength > 8 * 1024 * 1024) continue
      entries.push([kind, id, value.byteLength])
      parts.push(value)
      size += value.byteLength
    }
  }
  const cooldowns = [...layers.cooldowns]
  if (!parts.length && !cooldowns.length) return null
  const header = JSON.stringify({ point, version, entries, cooldowns }) + '\n'
  const stream = new Blob([header, ...parts]).stream().pipeThrough(new CompressionStream('gzip'))
  const body = await new Response(stream).arrayBuffer()
  return body.byteLength <= 1536 * 1024 ? body : null
}
