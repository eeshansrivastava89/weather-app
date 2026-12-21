# Weather, Statistically

The Weather Clock draws a year of weather over a landscape of the selected place. Open the [Weather Clock](https://weather.eeshans.com/) by [Eeshan Srivastava](https://eeshans.com/).

## Run locally

For the [shared weather and landscape preview](http://127.0.0.1:8787/?zip=11375), run the local Worker emulator from the repository root. The preview uses the existing Miniflare 5 and esbuild installation in the sibling portfolio checkout. The module path applies to each command only. No Cloudflare account or remote bindings are used.

```sh
node tools/prepare-site.mjs
NODE_PATH=../eeshans-portfolio/node_modules/.pnpm/node_modules node tools/test-landscape.cjs
NODE_PATH=../eeshans-portfolio/node_modules/.pnpm/node_modules node tools/landscape-preview.cjs
```

The restart, concurrency and throttling tests use synthetic weather and map data and disposable local storage. The preview uses public providers and persists local data under `.wrangler/landscape-local/`. Rebuild after browser changes. Restart the emulator after Worker changes.

For the direct browser path without the shared cache, run the loopback-only Python preview.

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Open [the clock](http://127.0.0.1:8765/). Select the city name to search by city or five-digit US ZIP. Drag the dial, use the arrows or play through the year. The date stays selected across locations when available. Today follows the location’s local date.

- Compare [Seattle](http://127.0.0.1:8765/?city=seattle), [Rio](http://127.0.0.1:8765/?city=rio), [Mumbai](http://127.0.0.1:8765/?city=mumbai) and [Albuquerque](http://127.0.0.1:8765/?city=albuquerque).
- Move away from Midtown via [10001](http://127.0.0.1:8765/?zip=10001), [11101](http://127.0.0.1:8765/?zip=11101), [11375](http://127.0.0.1:8765/?zip=11375) and [11021](http://127.0.0.1:8765/?zip=11021).

## Reading the clock

[Each spoke](clock/dial.mjs) spans one daily low and high. Color encodes the daily mean. The line shows a trailing seven-day average, using fewer days at the start. Blue strokes scale with the square root of precipitation relative to the wettest displayed day.

[Open-Meteo](https://open-meteo.com/en/docs) supplies the current interval, today’s full-day estimates and up to 90 earlier days in local civil time. The visible tab checks for fresh data every 15 minutes between interactions. Provider updates can lag. [NASA POWER](https://power.larc.nasa.gov/docs/services/api/temporal/daily/) supplies earlier daily estimates in local solar time. A change in resolution or time convention can produce a discontinuity. Both sources are gridded estimates. Nearby ZIPs may share a weather grid cell.

The [weather loader](clock/weather.mjs) requests up to 30 extra days to initialize the seasonal state. Only contiguous valid days ending today appear. An unavailable archive leaves a gap. The clock marks a previous reading as saved while waiting for a delayed update. Other errors offer a retry. The dial becomes usable as soon as recent records arrive. The older dates and the landscape fill in independently, keeping the selected date. Scrubbing makes no network requests.

## How the scene works

- [Seasonal state](seasons/year.mjs) uses recent temperature, precipitation, cloud, wind and daylight. Today uses the provider’s local day or night flag. Historic days use daylight. Foliage, snow cover and the sun and moon are illustrative.
- [Satellite seasons](seasons/satellite.mjs) use [NASA GIBS](https://worldview.earthdata.nasa.gov/) monthly MODIS Aqua NDVI (vegetation greenness) and Terra snow cover imagery from 2025. These are approximate palette values on a 0.1° grid. The clock takes a median of at least three valid samples in a 3 × 3 neighborhood. It interpolates between mid-month values, reduces the influence of missing months and falls back to weather if fewer than six months have usable greenness. Local greenness, trend and seasonal range modulate color, leaf growth, bloom and autumn. Snow imagery can reinforce weather-driven accumulation. One year's pattern can differ from the selected year. Cloud, mixed urban pixels and snow masks limit interpretation.
- [Live precipitation](seasons/rain.mjs) requires a wet weather code and a rate of at least 1.2 mm/h, equivalent to 0.3 mm per 15 minutes. A forecast for later today cannot start the rain. This threshold is a rendering choice.
- Historical precipitation builds above 1 mm/day. Its intensity follows the approximate percentile among wet land grid-days, capped at the 95th percentile. The fraction of wet days over the last 30 days reduces the effect of light rain in dry spells. Historical snow uses daily weather codes when available and a mean below 1 °C otherwise.
- The [NOAA CPC 2025 sample](https://psl.noaa.gov/data/gridded/data.cpc.globalprecip.html) includes 102,100 wet grid-days of at least 1 mm, taking every eighth point on each axis and weighting by cosine of latitude. Median 4.115 mm, 95th percentile 28.59 mm. This single-year sample supports a common visual scale. It cannot establish local climate normals, storm probabilities or hourly intensity. To reproduce it, save the NetCDF subset at the URL in [the extraction script](tools/rain-reference.py) and run `python3 tools/rain-reference.py FILE`.
- [Shorelines and buildings](seasons/geography.mjs) use [OpenFreeMap](https://openfreemap.org/) © [OpenMapTiles](https://openmaptiles.org/), data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). [Terrain](seasons/terrain.mjs) traces contours in three distance bands from [Mapzen elevation tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). Land cover © [ESA WorldCover project 2021](https://esa-worldcover.org/en/data-access) / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium.
- The [projection](seasons/projection.mjs) groups footprints, estimates heights and uses low roofs for built-up cover without detailed geometry. Map layers can be missing or outdated. Coverage is limited by Web Mercator, and WorldCover colors are approximate. Missing layers are omitted. Sources & methods lists available layers and date ranges.
- [Framing](seasons/view.mjs) favors shorelines in front. Landmark scenes use fixed district views with hand-drawn overlays. Weather always uses the search point. The clock ranks [GeoNames](https://www.geonames.org/) centers (CC BY 4.0, filtered to 75,000+ residents) within 2.6–35 km by population divided by squared distance with a 12 km offset. It favors Midtown near New York. For a large city it can check a second center from [Natural Earth](https://www.naturalearthdata.com/) or the vector map. A distant layer requires at least six 75 m cells with mapped heights of 45 m or more across four 150 m cells, with at least one reaching 75 m. The skyline rotates, shrinks and fades with distance. The projection is illustrative and does not test line of sight. Missing height data or an off-center downtown can leave the skyline out.

## Loading and local data

The clock fetches live weather in parallel with historical data and maps. The ten suggested locations have compressed starter files. Each contains a derived view and 338 days of older NASA POWER records. Starter files never supply current conditions. After 30 days the app bypasses the starter and fetches the same inputs on demand. Other locations request a shared landscape when enabled, with direct map requests as a fallback. The roughly 17 MB satellite atlas stays on the server except for the requested tile.

The tab keeps six locations in memory. When Cache Storage is available the browser also keeps up to eight complete views keyed by latitude and longitude. This reveals previously viewed coordinates to anyone with access to the browser profile. Search labels and ZIPs are omitted from these cache entries. Current readings expire at the next quarter-hour or a local date change. HTTP caching is disabled for weather refreshes. The standalone static preview contacts Open-Meteo directly. The loader checks saved entries on access, reusing them for up to seven days with a 30-day maximum map age. Clear site data to remove them.

### Shared weather

The shared clock starts three independent weather requests. The [current route](worker/current.mjs) serves the current interval and today’s estimates. The [recent route](worker/recent.mjs) serves the previous 90 completed days. The [POWER route](worker/power.mjs) serves older days. The last 365 days drive the dial. Up to 30 earlier days initialize vegetation, precipitation and snow.

For current conditions, the first request for an exact coordinate pair in each quarter-hour fetches six current fields and four daily estimates from Open-Meteo. A Durable Object combines concurrent requests. The Worker replaces a single JSON object in R2 under the existing write budget. There are no scheduled background lookups. A request at 10:14 expires at 10:15. Both the Worker and the browser check the source time, 900-second interval, UTC offset, local time zone, date, units and values. Corrections within an interval can take until the next quarter-hour to appear. A correct device clock is required.

On a delayed reading, the Worker returns a short retry interval. The browser keeps a saved reading labeled and preserves the selected day. A provider rate limit respects Retry-After. If the shared service is unreachable the browser can ask Open-Meteo directly with the same validation. Expired data never counts as a cache hit. A write failure still allows the validated response through.

For each exact coordinate pair, concurrent requests for recent history share one Open-Meteo lookup. The first request after local midnight refreshes the window, including on daylight saving transitions. Revisions during the day may appear the next day. The Worker requests zero forecast days and keeps the original current field selection because removing those fields changed historical precipitation in a comparison. It discards the current interval. Only the point, time zone and 90 validated daily rows enter the compressed object. The browser checks the point, time zone and dates against the live response. A transport failure allows a direct history lookup. A rate limit leaves today visible without a second request.

For NASA POWER, the existing Dataset Durable Object combines concurrent requests for the same coordinates. It requests a fixed 307-day window from 395 to 89 days before the current UTC date. That covers the 304 older days needed on either side of the international date line. It requests six extra historical days so the same file can cover successive visits for up to a week. The Worker checks coordinates, time standard, units, dates, temperature, high, low, precipitation, cloud and wind. A missing extra value shortens reuse. If the required window is incomplete the Worker skips the write.

The gzip payload in R2 contains coordinates and historical rows only. Shared reuse ends after seven days or when the requested dates fall outside the file, whichever comes first. The same write budget covers current conditions, old archive datasets, history and maps. When a write is denied, the visitor still receives validated data.

One named Durable Object limits NASA POWER to five concurrent requests across cities after cache lookup. Up to 40 more wait in order for at most 3.5 seconds. Overload returns HTTP 503 with Retry-After. A NASA rate limit pauses new lookups across cities, including after coordinator restart. Warm objects still work. If the shared service fails, the browser keeps the recent arc and never calls NASA directly while sharing is enabled. The separate static preview and offline starter generation do not use this coordinator. No missing day is filled with synthetic data.

To check sharing locally, open [ZIP 11021](http://127.0.0.1:8787/?zip=11021) in separate browser profiles. Inspect `/v1/current`, `/v1/recent`, `/v1/power` and `/v1/landscape` for the cache headers below. Only the Worker should contact Open-Meteo for weather during normal shared operation. Local emulator storage is independent of browser storage.

### Shared landscapes

For a location without a browser view or a fresh starter, the [client](seasons/local.mjs) requests a compressed landscape by exact latitude and longitude. The [Worker](worker/landscape.mjs) accepts GET requests only. It uses the existing Dataset Durable Object to combine simultaneous requests for the same coordinates. It reads R2 first, then builds missing views from fixed map and satellite sources with the same projection as the browser. The Worker decodes provider PNGs without a browser canvas. Both renderers fill polygons by testing pixel centers to keep height and land type separate.

R2 keys include the rendering version and coordinates. The payload includes the projected geography, camera, satellite profile and generation time. It excludes the search text, ZIP, live conditions and weather history. The clock can redraw as the weather changes. Shared entries expire logically at 30 days. Physical deletion in a deployed bucket depends on its lifecycle policy. Local emulator files can outlive the reuse window.

Check the network response for `/v1/landscape` from two independent browser profiles at the same location. `X-Weather-Cache` reports `MISS` after building and saving, `JOIN` while sharing a request, `HIT` for an existing object, or `BYPASS` when a valid map cannot be stored. If the Worker fails or returns an incomplete scene the browser fetches the underlying maps directly. The ten suggested locations generally skip the Worker while their starter files are current.

### Rebuilding public inputs

The packaged inputs are sufficient to run the prototype. To reproduce them from the repository root, use the source URLs at the top of [city-index.py](tools/city-index.py), a scratch directory for the [GIBS layers](tools/season-atlas.py), and the local server on port 8765. Rebuilding uses Python 3, libpng, curl and an existing Playwright Chromium installation. Point `PLAYWRIGHT_MODULE` and `CHROMIUM_EXECUTABLE` to existing paths if needed. The final command contacts weather and map providers. Regenerate starter files after changing the projection, skyline index or satellite tiles, and before they expire.

```sh
python3 tools/city-index.py /tmp/cities15000.zip /tmp/ne_10m_populated_places_simple.geojson
python3 tools/season-atlas.py /tmp/clock-world-data --download
node tools/prepare-starters.cjs
```

## Data and privacy

Local preview means the app runs on this machine. The browser contacts [Zippopotam.us](https://www.zippopotam.us/) for ZIPs, [GeoNames via Open-Meteo](https://open-meteo.com/en/docs/geocoding-api) for city searches, and weather and map providers for coordinates, geographic bounds or tile IDs. Explicit ZIP links put the ZIP in browser history. Local analytics are disabled. Neither local mode uses the deployed API. In the shared preview, coordinates also reach the local emulator. Its weather and landscape keys persist on disk independently of client data. Anyone with access to the stored keys can identify the requested points. Review provider quotas, licenses, caching and analytics privacy before release.

## Private usage report

Run `node tools/usage.mjs` for today or `node tools/usage.mjs YYYY-MM-DD` for a recent UTC date. Use the Cloudflare CLI signed in to the owning account with Observability read access. No credentials or reports ship to visitors. The [Worker](worker/usage.mjs) emits one structured event per coordinated request. Invocation logging is off. The location identifier is derived locally from the Durable Object namespace and rotates each UTC day. The event omits coordinates, names, ZIPs, IPs and visitor identifiers. Cache keys still contain exact coordinates. PostHog site analytics are separate.

- Hit rate is storage hits divided by all requests for a route, including failures. Joined requests share a lookup and appear separately. Unique points count across routes once each day, including the default location. They do not represent visitors.
- Open-Meteo usage is an estimate from attempted provider calls, including failures. Each current lookup counts as one unit. The 90-day request uses 13 fields and consumes an estimated 13/10 × 90/14 units. The [non-commercial free allowance](https://open-meteo.com/en/pricing) also has shorter burst limits. NASA and map fetches are counted separately. Direct browser lookups, including search, recovery and local cache hits, fall outside this report.
- Worker and Durable Object request counts cover coordinated routes including the NASA and budget calls. R2 reads and PUTs are attempts, bytes are successful writes. These counters exclude invalid requests rejected before coordination, billing adjustments, compute duration and other projects. Use Cloudflare billing for actual charges.
- [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) can lag or sample. If totals differ across queries the report stops. Retry in a minute. Daily counts can be incomplete near midnight, during ingestion delays or when account limits apply. The default [retention window](https://developers.cloudflare.com/observability/pricing/) is seven days.

## Tests and static build

Use recent Node.js and Python 3.10 or newer. No dependency installation is required.

```sh
node --test *.test.mjs clock/*.test.mjs seasons/*.test.mjs
node tools/prepare-site.mjs
python3 -m http.server 8776 --bind 127.0.0.1 --directory dist
```

The [build script](tools/prepare-site.mjs) allows only browser assets. It stops on unexpected entries in an existing dist directory. Preserve an older build elsewhere before rebuilding. Never serve the repository root publicly. Ignored 2025 records are test fixtures only.

Forecasting is deferred. Git history preserves the retired lessons, forecast models and verification code. The [release checklist](docs/release.md) covers the existing GitHub Pages and Cloudflare infrastructure. Pushing to main triggers publication.
