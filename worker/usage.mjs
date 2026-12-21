// One event per valid shared request, emitted inside the coordinator so
// its request URL is internal. A joiner pays for no second read or fetch.
export function usage() {
  return {
    r2Reads: 0,
    r2Puts: 0,
    r2Bytes: 0,
    budgetCalls: 0,
    nasaGate: 0,
    stationGate: 0,
    stationCalls: 0,
    openCalls: 0,
    openUnits: 0,
    nasaCalls: 0,
    mapCalls: 0,
    upstream429: 0,
  }
}

export function recordUsage(env, { kind, point }, counts, started, joined, response) {
  if (env.WEATHER_USAGE !== '1') return
  try {
    const day = new Date(started).toISOString().slice(0, 10)
    // idFromName computes a namespace-specific opaque ID locally. It never
    // creates or invokes an object. Rotate every UTC day across all routes.
    const locationId = env.DATASETS.idFromName(['usage', day, point.latitude, point.longitude].join('/'))
      .toString()
      .slice(0, 24)
    const cache = response?.headers.get('X-Weather-Cache') || 'ERROR'
    console.log({
      event: 'weather_v1',
      day,
      locationId,
      route: kind,
      cache,
      status: response?.status ?? 500,
      ...counts,
      workerCalls: 1,
      objectCalls: 1 + counts.budgetCalls + counts.nasaGate + counts.stationGate,
      hits: Number(cache === 'HIT'),
      joins: Number(joined),
      failures: Number(!response?.ok),
      elapsedMs: Math.max(0, Date.now() - started),
    })
  } catch {
    // Telemetry must not affect weather delivery.
  }
}

export function weatherSource(kind, counts, upstream) {
  return async (...args) => {
    counts.openCalls++
    // Estimated Open-Meteo weight. Daily + current fields both count.
    if (kind === 'air')
      counts.openUnits += Math.max(1, (Number(new URL(args[0]).searchParams.get('past_days')) + 1) / 14)
    else counts.openUnits += kind === 'recent' ? ((13 / 10) * 90) / 14 : 1
    try {
      return await upstream(...args)
    } catch (error) {
      if (error.status === 429) counts.upstream429++
      throw error
    }
  }
}
