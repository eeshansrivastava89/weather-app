export async function unpack(response) {
  if (!response.ok) throw Error('Missing data')
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip')))
}

// The production build and local emulator supply these endpoints. The resources can
// fail independently. No search label, ZIP, credentials or referrer is sent.
export function endpoint(kind) {
  return globalThis.document?.querySelector?.('meta[name="' + kind + '-api"]')?.content
}

export function sharedRequest(api, place, signal, timeout) {
  const url = new URL(api, location.href)
  url.search = new URLSearchParams({ latitude: place.latitude, longitude: place.longitude })
  return fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  })
}
