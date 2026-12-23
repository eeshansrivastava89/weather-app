# Weather Clock

The Weather Clock draws a year of weather over a landscape of the selected place. Open the [Weather Clock](https://weather.eeshans.com/) by [Eeshan Srivastava](https://eeshans.com/).

## Run locally

For the [shared weather and landscape preview](http://127.0.0.1:8787/?zip=11375), run the local Worker emulator from the repository root. The preview uses the existing Miniflare 5 and esbuild installation in the sibling portfolio checkout. The module path applies to each command only. No Cloudflare account or remote bindings are used.

```sh
node tools/prepare-site.mjs
NODE_PATH=../eeshans-portfolio/node_modules/.pnpm/node_modules node tools/test-landscape.cjs
NODE_PATH=../eeshans-portfolio/node_modules/.pnpm/node_modules node tools/landscape-preview.cjs
```

The restart, concurrency and throttling tests use synthetic weather and map data and disposable local storage. The preview uses public providers and persists local data under `.wrangler/landscape-local/`. Rebuild after browser changes. Restart the emulator after Worker changes.

Open [the clock](http://127.0.0.1:8787/). Select the city name to search by city or five-digit US ZIP. The red triangle marks today. Weather symbols around the rim mark up to four changes in the selected place. Tap one to compare two weeks with the previous two. Tap the same marker, use × or press Escape to keep the date and close the comparison. Choose **Play year** to move from the oldest available day to today. A shorter history offers **Play days**. Drag the dial or use the arrows to pick a date, then choose Continue to play from there. The date stays selected across locations when available. Today follows the location’s local date. “Now” uses the device clock in the selected place’s time zone, even during replay. “As of” gives the weather sample’s local time.

- Compare [Seattle](http://127.0.0.1:8787/?city=seattle), [Rio](http://127.0.0.1:8787/?city=rio), [Mumbai](http://127.0.0.1:8787/?city=mumbai) and [Albuquerque](http://127.0.0.1:8787/?city=albuquerque).
- Move away from Midtown via [10001](http://127.0.0.1:8787/?zip=10001), [11101](http://127.0.0.1:8787/?zip=11101), [11375](http://127.0.0.1:8787/?zip=11375) and [11021](http://127.0.0.1:8787/?zip=11021).

### Finding a place

Tap the city name. **Recent** shows previous choices above **Explore**, which lists starter landscapes. The current location is omitted from the empty picker. Type a city, add a region to narrow it down (for example, `Paris, TX`), or enter a five-digit US ZIP. Choose a result by tapping it or using the arrow keys and Enter. No city is selected automatically.

The [picker](clock/picker.mjs) loads a compressed [GeoNames](https://www.geonames.org/) index on first open. Its 31,735 populated places come from [cities15000](https://download.geonames.org/export/dump/cities15000.zip) and [first-level administrative regions](https://download.geonames.org/export/dump/admin1CodesASCII.txt), filtered and repacked with selected aliases under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [matcher](clock/search.mjs) normalizes punctuation and Latin accents. Exact names and prefixes take priority. Longer names allow one or two edits, including transposed letters. Recency and population break ties. Smaller places and additional spellings depend on the online geocoder. ZIPs always require an exact lookup. Points represent places, not street addresses.

### Opening and travel

The first direct visit opens with a silent, automatic [Weather Clock film](clock/film.mjs) in Interlaken. **Demo** in the header replays it in Seattle. The film runs for 30.5 seconds after the opening question and loading. It pauses on the dial to show how each spoke represents one day. Skip, Escape or leaving the tab ends it early. Reduced motion shows still scenes. City, ZIP and postcard links bypass the film. A local storage flag remembers the first visit.

The [weather moment renderer](seasons/moment.mjs) draws one illustrated chart across both periods for the film, clock, postcards and standalone landscape. The film shows the low and high together for a single date when the record cannot support a comparison. The dial becomes the postcard stamp, then the live clock opens on today. No narration service, video download or extra weather requests are required. Playback leaves recent places unchanged and never counts as a deliberate story visit, postcard creation or share.

The [loading dial](clock/welcome.mjs) covers the previous scene until the weather record and landscape have settled. Change city remains available. During a switch, the [globe](clock/globe.mjs) traces one great-circle route. The dotted section lies ahead of the moving point. The distance uses a spherical Earth of radius 6,371 km and follows the selected unit system. Weather loads in parallel. The full journey takes 1.55 to 2.95 seconds even on a cache hit. If the city takes longer, both endpoints stay in view until the scene is ready. Reduced motion shows the completed route without movement. Trips under 550 km use a local bearing grid because the global coastlines lack street-level detail. Under 100 m the dial stays in place. Local dates are preserved where possible. The source and destination are search coordinates, which may differ from a district used in the artwork. Once the cover or film clears, the landscape assembles over 2.15 seconds and the dial finishes at 2.45 seconds. The hand stays on the selected day. A tap or keypress finishes the entrance immediately. Automatic updates, shared postcards and reduced motion skip the entrance.

The 20 KB [land outlines](clock/land.bin) are bundled locally. The input is [Natural Earth 1:110m land](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_land.geojson) in the [public domain](https://www.naturalearthdata.com/about/terms-of-use/). For each polygon ring in file order, store its vertex count as an unsigned 16-bit integer, then longitude and latitude rounded to hundredths of a degree as signed 16-bit pairs. All values are little-endian. No map service is required for the globe.

### Playing the year

[Playback](clock/replay.mjs) uses the loaded scene without additional data requests. A full year takes about 12 seconds without stops and about 31 seconds with three stops or 36 seconds with four. The hand moves continuously while the illustration blends between dated samples. With reduced motion, playback steps through stills. Pause or drag for the exact reading under the hand. Continue moves forward from that day.

Each stop lasts seven seconds. The dial shows what changed, the daily chart and both dated readings together. Blue marks the earlier period and orange marks the later one. Each period lasts 14 days by default. The progress arc shows when the hand will move again.

Press **Pause** or tap a marker to hold the chart and see one supporting detail, such as how often the high reached 80°F. Reduced motion shows the detail immediately. Close the chart to see the day's readings. A postcard includes the complete comparison.

The accessible description includes the difference between the two displayed values. Precipitation compares totals. Ridge snow counts days with modeled cover on the highest visible crest. Temperature, daylight, local snow index, seasonal greenness and noon visibility compare means. Missing or incompatible observations disqualify a comparison. The selection rules help pace the illustration and do not establish statistical significance or official season dates.

The [event detector](seasons/events.mjs) checks the surrounding weeks before reporting a sustained temperature or wet-day change. It aims for three markers, prioritizing weather. A **Local comparison** describes two contrasting periods without claiming a lasting shift. Short or steady histories can show fewer markers. The dial, replay and exported year share the same evidence and settings.

Edit [event-settings.mjs](seasons/event-settings.mjs) to tune counts, signal priorities, periods, thresholds and weights. Run `node tools/check-events.mjs --explain` for a selection report, then rebuild the preview with `node tools/prepare-site.mjs`. See [selection rules and checks](docs/events.md).

## Reading the clock

[Each spoke](clock/dial.mjs) spans one daily low and high. Color encodes the daily mean. The line shows a trailing seven-day average, using fewer days at the start. Blue strokes scale with the square root of precipitation relative to the wettest displayed day.

[Open-Meteo](https://open-meteo.com/en/docs) supplies the current interval, today’s full-day estimates and up to 90 earlier days in local civil time. The visible tab checks for fresh data every 15 minutes between interactions. Provider updates can lag. [NASA POWER](https://power.larc.nasa.gov/docs/services/api/temporal/daily/) supplies earlier daily estimates in local solar time. A change in resolution or time convention can produce a discontinuity. Both sources are gridded estimates. Nearby ZIPs may share a weather grid cell.

The [weather loader](clock/weather.mjs) requests up to 30 extra days to initialize the seasonal state. The live dial uses contiguous valid days ending today. If the live request fails, a dated Interlaken starter can supply a labeled archive. An unavailable archive leaves a gap. The clock marks a previous reading as saved while waiting for a delayed update. Other errors offer a retry. Scrubbing makes no network requests.

## How the scene works

- [Seasonal state](seasons/year.mjs) uses recent temperature, precipitation, cloud, wind and daylight. Today uses the provider’s local day or night flag. Historical light uses local civil noon, including the offset on that date. The [solar calculation](seasons/scene.mjs) follows [NOAA’s approximation](https://gml.noaa.gov/grad/solcalc/solareqns.PDF). Elevation and camera-relative direction influence the sky, mountain shading and shadows. The dial reserves a clear area for the sun and moon. The sun’s height varies with elevation while the side stays fixed. The painter compresses angles and shadow lengths for composition. Foliage, snow and the moon are illustrative.
- [Satellite seasons](seasons/satellite.mjs) use [NASA GIBS](https://worldview.earthdata.nasa.gov/) monthly MODIS Aqua NDVI (vegetation greenness) and Terra snow cover imagery from 2025. These are approximate palette values on a 0.1° grid. The clock takes a median of at least three valid samples in a 3 × 3 neighborhood. It interpolates between mid-month values, reduces the influence of missing months and falls back to weather if fewer than six months have usable greenness. Local greenness, trend and seasonal range modulate color, leaf growth, bloom and autumn. Snow imagery can reinforce weather-driven accumulation. One year's pattern can differ from the selected year. Cloud, mixed urban pixels and snow masks limit interpretation.
- [Live precipitation](seasons/rain.mjs) requires a wet weather code and a rate of at least 1.2 mm/h, equivalent to 0.3 mm per 15 minutes. A forecast for later today cannot start the rain. This threshold is a rendering choice. Lighter events have fewer, smaller, fainter drops or flakes.
- For past days the drawing uses the hour ending at local noon if precipitation and weather code are available. It applies the same 1.2 mm/h threshold. Otherwise historical precipitation builds above 1 mm/day. Its intensity follows the approximate percentile among wet land grid-days, capped at the 95th percentile. The fraction of wet days over the last 30 days reduces the effect of light rain in dry spells. Historical snow uses daily weather codes when available and a mean below 1 °C otherwise.
- The [NOAA CPC 2025 sample](https://psl.noaa.gov/data/gridded/data.cpc.globalprecip.html) includes 102,100 wet grid-days of at least 1 mm, taking every eighth point on each axis and weighting by cosine of latitude. Median 4.115 mm, 95th percentile 28.59 mm. This single-year sample supports a common visual scale. It cannot establish local climate normals, storm probabilities or hourly intensity. To reproduce it, save the NetCDF subset at the URL in [the extraction script](tools/rain-reference.py) and run `python3 tools/rain-reference.py FILE`.
- [Shorelines and buildings](seasons/geography.mjs) use [OpenFreeMap](https://openfreemap.org/) © [OpenMapTiles](https://openmaptiles.org/), data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). [Terrain](seasons/terrain.mjs) traces contours in three distance bands from [Mapzen elevation tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). All three ridges share a vertically exaggerated scale. Shading is illustrative. Each of 145 sightlines stores both angle and height above the viewpoint for the winning sample in each distance band. Land cover © [ESA WorldCover project 2021](https://esa-worldcover.org/en/data-access) / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium.
- The [ground plan](seasons/ground.mjs) stores simplified streets, railways, bridges and surface waterways in metres east and south of the scene origin. It clips overlapping tile buffers and omits short minor streets, tunnels and flagged intermittent streams. The same four zoom-14 tiles supply open space and land-use boundaries. Zone colors apply only to built-up cells. Parks can still contain mapped buildings. Detail drops outside these tiles.
- The [projection](seasons/projection.mjs) reserves major corridors and selects representative [building outlines](seasons/buildings.mjs) from the detailed tiles. Ground plan v2 retains metre coordinates, courtyard rings, base and top heights, land use and mapped colors where available. Detached and clipped parts can count separately. The painter widens small roofs, compresses tall towers and stylizes windows, lighting and materials. Sources & methods reports the evidence behind the visible sample. This is an illustration, not a building inventory.
- [OpenMapTiles](https://github.com/openmaptiles/openmaptiles/blob/master/layers/building/building.sql) rendering heights may come from levels. The clock treats 5 m as unknown because that value is also the default. The [height reader](seasons/height-grid.mjs) samples net average building height from [GHS-BUILT-H ANBH](https://registry.opendata.aws/ghs-built-h/) (European Commission JRC, 2018, R2023A, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). The grid has 3 arcsecond cells, about 93 m north to south. It can be out of date. The drawing limits the influence of an average to 24 m and never uses it to infer a distant tower. Missing estimates leave a low silhouette. Built cover without detailed outlines gets roof texture.
- [Camera selection](seasons/geography.mjs) surveys 72 directions across the same elevation grid. It scores 24 headings in 15° increments. It favors broad, elevated ridges near the center of the 96° view, changes in slope and substantial water in the foreground. These are composition heuristics. If neither relief nor shoreline wins, the clock checks for water across the foreground at two scales. A long waterway can then guide the view. Otherwise it faces east.
- [Mountain snow](seasons/snow.mjs) uses a simplified [temperature index method](https://www.hec.usace.army.mil/confluence/hmsdocs/hmstrm/snow-accumulation-and-melt/temperature-index-method). Every 100 m above the viewpoint, the daily mean drops by an assumed 0.65°C. Each band starts bare, receives the town's precipitation, partitions snow linearly between 0°C and 2°C and loses 3 mm of water per positive degree-day. Interpolated thresholds at 2 and 15 mm of retained water give two shades of snow. The live day holds the latest completed state. These are illustrative parameters without local calibration. A single valley series cannot capture inversions, orographic precipitation, glaciers, wind or slope exposure. Early dates can miss older accumulation.
- The historical ridge comparison uses the highest unobstructed crest in the sampled view when it rises at least 500 m above the selected location. Temperatures use unrounded inputs. The plotted face between the crest and valley is interpolated. A nearby skyline's distance takes priority over the comparison. The 30-day precipitation total remains in Sources & methods on ridge views.
- [Landscape composition](seasons/identity.mjs) ranks mapped roofs by prominence, footprint span and courtyards. Water reflections follow mapped banks. The engine draws any available [portraits](seasons/landmarks.mjs) from [geographic anchors](seasons/sites.mjs) in the same projection. Distant portraits have a coarse terrain check. All sizes, light, decorative clock faces and visibility are illustrative. Sources & methods lists the selected portraits. A matching Wikidata identity or structure type can also select a [silhouette](seasons/profiles.mjs).
- [Architectural detail](docs/fidelity.md#architectural-detail) uses OpenStreetMap records in [Overture building tiles](https://docs.overturemaps.org/attribution/) where the same outline can be identified. The landscape Worker and starter generator can add roof geometry, materials, colors, floor counts and heights. The browser reuses the saved result for the clock, landscape and postcard. [Estimated outlines](seasons/infill.mjs) from Google Open Buildings and Microsoft ML Buildings in the same tiles can fill gaps where other data supports development. These outlines never identify landmarks or provide building heights. Coverage varies by block.
- [Framing](seasons/view.mjs) preserves the three fixed districts in Seattle, Rio and Mumbai. A nearby skyline candidate comes from [GeoNames](https://www.geonames.org/) centers (CC BY 4.0, 75,000+ residents) within 2.6–35 km, ranked by population divided by squared distance with a 12 km offset. New York favors Midtown. A distant cluster needs six 75 m cells reaching 45 m, at least one reaching 75 m and four distinct 150 m cells. A prominent landmark can guide a second skyline survey. The projection compresses distances and heights. It does not establish a clear line of sight.
- [City framing settings](seasons/district.mjs) let an exact city point with sparse buildings or few mapped towers try one other district. The engine tests a prominent landmark, a [Natural Earth](https://www.naturalearthdata.com/) alternate or a matching OpenStreetMap city label in that order. A successful comparison moves the illustration. Weather and satellite data stay at the search coordinates. Nearby points retain their own foreground. See [selection rules and limitations](docs/fidelity.md#city-views).

## Render the same day outside the clock

Choose a date, then tap **Postcard** in the top right. Selecting a marker first includes its comparison. **Weather Clock** returns to the dial. The title on the dial returns to today.

**Share link** opens the device share sheet where supported. Other browsers offer **Copy link**. The link redraws the city and date with the sender’s palette and units. It uses the latest available data, so today’s reading can change. A comparison appears only if the same kind of story still ends on that date. A day outside the rolling archive shows an unavailable message.

**Save image** keeps the exact 1,800 × 2,250 PNG, including the readings, credits and missing inputs. Attach it to a social post for the artwork. There is no image upload or custom social preview service. Local links point to the local preview.

The URL fragment carries a preset key or the selected place label and public map coordinates, including the point returned for a ZIP search. It omits the raw ZIP and search query. Opening the card uses the clock’s normal data providers. Each share adds a random ID to the link. The [postcard report](docs/postcards.md) uses that ID to match opens and later exploration across sessions. PostHog receives no raw fragment, selected date or place. The standalone landscape renderer remains available below.

The postcard stamp draws the selected day’s hand over the same year as the dial. For a local layout comparison, open [the portrait clock](http://127.0.0.1:8787/) or [the landscape test](http://127.0.0.1:8787/?postcard=landscape) and select Postcard. The landscape test exports 2,700 × 1,800 and keeps its layout in shared links.

### A saved year

Choose **Sources & methods → Download scene data (JSON)**. The file contains the location name, exact coordinates, one shared map and up to 365 daily states. Each state retains the accumulated effects of earlier weather. Treat the file as private. The PNG displays coordinates rounded to two decimals. Review coordinates, provider licensing and credits before sharing either file.

To make two standalone HTML files, use a trusted scene downloaded from this version and choose a date in its `days` array. The [local builder](tools/edition.cjs) uses the same existing esbuild installation as the preview. For example, after naming a matching scene file `scene.json` in the working directory, run

```sh
NODE_PATH=../eeshans-portfolio/node_modules/.pnpm/node_modules node tools/edition.cjs scene.json 2026-01-14 .wrangler/edition
```

Open `landscape.html` or `print.html` in the output directory. Each file embeds a single dated frame, including the exact coordinates and the supporting comparison if that date ends a story. Both work offline without the clock, analytics or API credentials. The standalone print defaults to metric and the light palette. The builder refuses to overwrite existing files. Use a new directory for a different edition.

### Reuse in another page

[composeYear](seasons/year.mjs) builds version 1 scene data. [frameAt](seasons/scene.mjs) reads an exact date without interpolating a gap. The map contains a ground plan in metres and a projected view in 400 horizontal drawing units. Each host chooses the output size, pixel ratio, style and reserved space. The [painter](seasons/print.mjs) accepts elapsed seconds. The [browser helpers](seasons/artwork.mjs) manage canvases.

```js
import { frameAt } from './seasons/scene.mjs'
import { mountLandscape, makePrint } from './seasons/artwork.mjs'

// The host provides parsed scene data and a sized, positioned container.
const date = year.events?.[0]?.date ?? year.days[0].date
const frame = frameAt(year, date, { story: true })
const player = mountLandscape(container, frame, {
  paused: matchMedia('(prefers-reduced-motion: reduce)').matches,
})
const printCanvas = makePrint(frame)
```

A frame only carries a story when explicitly requested for an exact marker date. The [story text](seasons/story.mjs) and [weather moments](seasons/moment.mjs) use the saved evidence. The host sets units with `metric`. The [daily chart and illustrated scenes](docs/events.md#drawing-the-story) share one drawing function across all three formats.

Call `player.pause()` to freeze, `player.pause(false)` to resume and `player.destroy()` before removing the container. Each instance handles resize independently. The clock reserves space for its dial and controls. The landscape and print use the full canvas. For comparisons pass identical layout, dimensions, palette, device scale and animation time. Rasterization and system fonts can differ across devices.

## Historical detail and visibility

The deployed Worker and local emulator share the `/v1/air` route. The clock loads it separately from live weather. If it fails, the landscape keeps its base colors. Changing dates needs no additional requests. Open Sources & methods to see where the selected reading came from.

- For older NASA days, the clock accepts a complete low, mean and high from the elevation-adjusted Open-Meteo archive at matching coordinates, date and time zone. NASA still supplies the daily precipitation. Missing or invalid triplets leave the original temperatures intact. The clock, landscape and supported markers appear together. The optional archive shares the first ten seconds of foreground loading. If it takes longer, it can refine the displayed record and markers later. The ten seconds do not cap the base requests. Shared postcard links can show artwork while a story is verified. A replay in progress picks up upcoming markers without rewinding. A drag or a held comparison keeps its readings until released. Unrefined NASA temperatures cannot supply a temperature or snow comparison. The current interval and recent temperatures remain unchanged. See the [station comparison](docs/fidelity.md).
- [The Worker](worker/air.mjs) checks up to two nearby [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/request/download.phtml) stations, nearest first, within 20 km and 150 m of the grid elevation. Past days use routine reports within 30 minutes of local noon. Today uses reports from the same local day up to 75 minutes old. To rebuild the directory, run the two commands in [tools/stations.mjs](tools/stations.mjs) with a fresh IEM directory.
- [Open-Meteo’s forecast archive](https://open-meteo.com/en/docs/historical-forecast-api) provides modeled visibility at noon or the current local hour. It fills gaps and can extend the view beyond possible station reporting limits of 10 mi or 6.21 mi. Modeled values are labeled. [Global CAMS via Open-Meteo](https://open-meteo.com/en/docs/air-quality-api) supplies regional PM₂.₅, dust and optical depth for color and light. Its roughly 45 km grid cannot resolve individual streets.
- [The reusable air calculation](seasons/air.mjs) uses visibility and distance in metres. Distant features lose contrast first. [Atmosphere settings](seasons/air.mjs) tune nearby contrast, cloud shading and the influence of a remote station. [What the drawing estimates](docs/fidelity.md#atmosphere-and-light). Modeled mixing height can keep high peaks clearer. Wind and humidity influence motion and color. These drawings cannot diagnose inversions, determine what caused pollution or estimate exposure.
- One compressed object per coordinate pair lasts up to an hour or the next local midnight. The first load requests two 365-day series, an estimated 52.1 [weighted Open-Meteo units](https://open-meteo.com/en/pricing) in addition to normal weather. Refreshes usually cost an estimated two units by retaining completed noons and fetching yesterday, today and any intervening dates. The Worker groups station lookups into one separate request and spaces requests across locations. Concurrent visitors share the result. Provider metering may differ.
- A first year of weather can take up to 38 seconds to transfer in the background. A transport error pauses repeat requests for that location’s air archive for two minutes. Provider cooldowns take precedence. If a refresh fails, the browser can reuse completed noons from a matching archive less than seven days old. It excludes the original current day and live station report. A dated postcard opens without waiting. If a matching visibility reading arrives later, the open card updates its artwork, visibility and credits while keeping the selected date and comparison. If no reading matches, visibility stays unavailable. A saved PNG keeps the version visible when you saved it. For a missing story, the artwork appears while the clock checks the archive before enabling share and download.

## Loading and local data

The clock fetches live weather in parallel with historical data and maps. The ten suggested locations have compressed starter files. Each contains a derived view and 338 days of older NASA POWER records. Starter files never supply current conditions. After 30 days the app bypasses the starter and fetches the same inputs on demand. Other locations request a shared landscape when enabled, with direct map requests as a fallback. The roughly 17 MB satellite atlas stays on the server except for the requested tile.

The build lists the required JavaScript modules in the first HTML response so the browser can fetch them together. Search still loads its place index on first use. The clock reuses building paths and updates the small postcard preview after 90 ms without a new step. Opening Postcard renders the selected day directly.

The tab keeps its latest atmospheric archive in session storage. It includes coordinates, weather and station data. Reuse requires the same endpoint, coordinates and local day, with less than one hour since the original fetch. Unavailable storage falls back to the shared service. This does not extend current conditions. After validating the weather and station elevation, the Worker can fetch station reports while the aerosol request finishes.

The tab keeps six locations in memory. When Cache Storage is available the browser also keeps up to eight complete views keyed by latitude and longitude. This reveals previously viewed coordinates to anyone with access to the browser profile. Search labels and ZIPs are omitted from these cache entries. Local storage holds the last destination and up to five successful picker choices. Each name and coordinate pair expires on access after seven days. Automatic refreshes do not extend that period. These entries exclude raw queries and ZIPs. Clear in the picker removes the saved choices and last destination. Weather caches and browser history are separate. Current readings expire at the next quarter-hour or a local date change. HTTP caching is disabled for weather refreshes. The standalone static preview contacts Open-Meteo directly. The loader checks saved entries on access, reusing them for up to seven days with a 30-day maximum map age. Clear site data to remove them.

### Shared weather

The shared clock starts three base weather requests plus the independent [historical detail request](#historical-detail-and-visibility). The [current route](worker/current.mjs) serves the current interval and today’s estimates. The [recent route](worker/recent.mjs) serves the previous 90 completed days. The [POWER route](worker/power.mjs) serves older days. The last 365 days drive the dial. Up to 30 earlier days initialize vegetation, precipitation and snow.

For current conditions, the first request for an exact coordinate pair in each quarter-hour fetches six current fields and four daily estimates from Open-Meteo. A Durable Object combines concurrent requests. The Worker replaces a single JSON object in R2 under the existing write budget. There are no scheduled background lookups. A request at 10:14 expires at 10:15. Both the Worker and the browser check the source time, 900-second interval, UTC offset, local time zone, date, units and values. Corrections within an interval can take until the next quarter-hour to appear. A correct device clock is required.

On a delayed reading, the Worker returns a short retry interval. The browser keeps a saved reading labeled and preserves the selected day. A provider rate limit respects Retry-After. If the shared service is unreachable the browser can ask Open-Meteo directly with the same validation. Expired data never counts as a cache hit. A write failure still allows the validated response through.

For each exact coordinate pair, concurrent requests for recent history share one Open-Meteo lookup. The first request after local midnight refreshes the window, including on daylight saving transitions. Revisions during the day may appear the next day. The Worker requests zero forecast days and keeps the original current field selection because removing those fields changed historical precipitation in a comparison. It discards the current interval. Only the point, time zone and 90 validated daily rows enter the compressed object. The browser checks the point, time zone and dates against the live response. A transport failure allows a direct history lookup. A rate limit leaves today visible without a second request.

For NASA POWER, the existing Dataset Durable Object combines concurrent requests for the same coordinates. It requests a fixed 307-day window from 395 to 89 days before the current UTC date. That covers the 304 older days needed on either side of the international date line. It requests six extra historical days so the same file can cover successive visits for up to a week. The Worker checks coordinates, time standard, units, dates, temperature, high, low, precipitation, cloud and wind. A missing extra value shortens reuse. If the required window is incomplete the Worker skips the write.

The gzip payload in R2 contains coordinates and historical rows only. Shared reuse ends after seven days or when the requested dates fall outside the file, whichever comes first. The same write budget covers current conditions, old archive datasets, history and maps. When a write is denied, the visitor still receives validated data.

One named Durable Object limits NASA POWER to five concurrent requests across cities after cache lookup. Up to 40 more wait in order for at most 3.5 seconds. Overload returns HTTP 503 with Retry-After. A NASA rate limit pauses new lookups across cities, including after coordinator restart. Warm objects still work. For a temporary transport or gateway failure the browser can retry the shared archive once while showing recent days. It honors Retry-After, skips waits over five seconds and never retries a 429 without a valid delay. Changing cities cancels the wait. If recovery fails, the browser keeps the recent arc and never calls NASA directly while sharing is enabled. The separate static preview and offline starter generation do not use this coordinator. No missing day is filled with synthetic data.

To check sharing locally, open [ZIP 11021](http://127.0.0.1:8787/?zip=11021) in separate browser profiles. Inspect `/v1/current`, `/v1/recent`, `/v1/power`, `/v1/air` and `/v1/landscape` for the cache headers below. Only the Worker should contact Open-Meteo for weather during normal shared operation. Local emulator storage is independent of browser storage.

### Shared landscapes

For a location without a browser view or a fresh starter, the [client](seasons/local.mjs) requests a compressed landscape by exact latitude and longitude. The [Worker](worker/landscape.mjs) accepts GET requests only. It uses the existing Dataset Durable Object to combine simultaneous requests for the same coordinates. It reads R2 first, then builds missing views from fixed map and satellite sources with the same projection as the browser. The Worker decodes provider PNGs without a browser canvas. Both renderers fill polygons by testing pixel centers to keep height and land type separate.

On a cold map, the browser or Worker reads a small index range and nearby compressed blocks of a fixed public GeoTIFF in parallel with the existing providers. The byte ranges reveal an approximate area to the provider. Requests must return partial content and match the pinned file version and length. A timeout or rejected file leaves the height layer unavailable. Without the height layer the map is reusable for an hour. A later visit retries the layer. Recheck the metadata, ETag and block format before changing the source. Replay uses the saved scene without requesting height data again.

R2 keys include the rendering version and coordinates. The payload includes the versioned ground plan, projected geography, camera, elevation angles and rises, satellite profile and generation time. A new landscape version incurs cold misses when locations are first requested again. It excludes the search text, ZIP, live conditions and weather history. The clock can redraw as the weather changes. Shared maps with the height layer expire logically at 30 days. Physical deletion in a deployed bucket depends on its lifecycle policy. Local emulator files can outlive the reuse window.

Check the network response for `/v1/landscape` from two independent browser profiles at the same location. `X-Weather-Cache` reports `MISS` after building and saving, `JOIN` while sharing a request, `HIT` for an existing object, or `BYPASS` when a valid map cannot be stored. If the Worker fails or returns an incomplete scene the browser fetches the underlying maps directly. The ten suggested locations generally skip the Worker while their starter files are current.

### Rebuilding public inputs

The packaged inputs are sufficient to run the clock. To reproduce them from the repository root, use the source URLs at the top of [city-index.py](tools/city-index.py), a scratch directory for the [GIBS layers](tools/season-atlas.py), and the same local preview on port 8787. Rebuilding uses Python 3, libpng, curl and an existing Playwright Chromium installation. Point `PLAYWRIGHT_MODULE` and `CHROMIUM_EXECUTABLE` to existing paths if needed. The final command contacts weather and map providers. Regenerate starter files after changing the projection, skyline index or satellite tiles, and before they expire.

```sh
python3 tools/search-index.py /tmp/cities15000.zip /tmp/admin1CodesASCII.txt
python3 tools/city-index.py /tmp/cities15000.zip /tmp/ne_10m_populated_places_simple.geojson
python3 tools/season-atlas.py /tmp/clock-world-data --download
node tools/prepare-site.mjs
node tools/prepare-starters.cjs
node tools/prepare-site.mjs
```

## Data and privacy

Local preview means the app runs on this machine. The browser contacts [Zippopotam.us](https://www.zippopotam.us/) for five-digit ZIPs, [GeoNames via Open-Meteo](https://open-meteo.com/en/docs/geocoding-api) for city text after three characters and a 220 ms pause or an explicit two-character submission, and weather and map providers for coordinates, geographic bounds or tile IDs. Explicit ZIP links put the ZIP in browser history. Local analytics are disabled. Neither local mode uses the deployed API. In the shared preview, coordinates also reach the local emulator. Its weather and landscape keys persist on disk independently of client data. Anyone with access to the stored keys can identify the requested points. Review provider quotas, licenses, caching and analytics privacy before release.

The [clock events](clock/metrics.mjs) measure deliberate comparison, artwork requests and postcard sharing only when the [production loader](tools/analytics.js) is active. Two historical dates in a chosen place must each stay visible for two seconds and be at least 90 days apart. Automatic replay does not count. The loader keeps visitor and session IDs, removes search terms, locations and selected dates from event properties, and disables autocapture and recording. Export events indicate a request. Standalone art has no tracker.

Use `search_started` once per edited picker opening and subsequent `location_explored` with search or ZIP input to estimate typed search success by session. `story_opened` requires tapping a marker or explicitly pausing on a story. It records the signal, evidence tier and action. `story_dismissed` counts explicit closes by button, marker or Escape. `story_transferred` marks the next distinct place with usable history after a deliberate story visit within that session. `place_resumed` means a saved place loaded automatically and can include reloads. Use separate sessions with the existing anonymous ID for return visits. None of these signals establish understanding.

## Private usage report

Run `node tools/usage.mjs` for today or `node tools/usage.mjs YYYY-MM-DD` for a recent UTC date. Use the Cloudflare CLI signed in to the owning account with Observability read access. No credentials or reports ship to visitors. The [Worker](worker/usage.mjs) emits one structured event per coordinated request. Invocation logging is off. The location identifier is derived locally from the Durable Object namespace and rotates each UTC day. The event omits coordinates, names, ZIPs, IPs and visitor identifiers. Cache keys still contain exact coordinates. PostHog site analytics are separate.

- Hit rate is storage hits divided by all requests for a route, including failures. Joined requests share a lookup and appear separately. Unique points count across routes once each day, including the default location. They do not represent visitors.
- Open-Meteo usage is an estimate from attempted provider calls, including failures. Each current lookup counts as one unit. The 90-day request uses 13 fields and consumes an estimated 13/10 × 90/14 units. The [non-commercial free allowance](https://open-meteo.com/en/pricing) also has shorter burst limits. NASA, station and map fetches are counted separately. Direct browser lookups, including search, recovery and local cache hits, fall outside this report.
- Worker and Durable Object request counts cover coordinated routes including the NASA and budget calls. R2 reads and PUTs are attempts, bytes are successful writes. These counters exclude invalid requests rejected before coordination, billing adjustments, compute duration and other projects. Use Cloudflare billing for actual charges.
- [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) can lag or sample. If totals differ across queries the report stops. Retry in a minute. Daily counts can be incomplete near midnight, during ingestion delays or when account limits apply. The default [retention window](https://developers.cloudflare.com/observability/pricing/) is seven days.

## Tests and static build

Use recent Node.js. Rebuilding geographic inputs also needs Python 3.10 or newer. No dependency installation is required.

```sh
node --test *.test.mjs clock/*.test.mjs seasons/*.test.mjs
node tools/prepare-site.mjs
```

For the [browser checks](tools/test-experience.cjs), use an existing Playwright Core installation with matching Chromium and WebKit binaries. Run `node tools/test-experience.cjs` after the local build. If needed, set `NODE_PATH` for this command to the directory containing `playwright-core`. An output directory argument saves screenshots. Run `node tools/test-experience.cjs --journey /tmp/weather-journey` to check an interrupted trip, delayed weather, viewport changes and a cached return. Run `node tools/test-experience.cjs --demo /tmp/weather-demo` to check automatic playback, date comparisons, one-day records, repeat visits, skip, keyboard and layouts. Run `node tools/test-experience.cjs --postcards /tmp/weather-postcards` for the isolated three-visitor journey and synthetic reports only. The runner intercepts requests in isolated headless browsers, uses local starter packs and synthetic weather fixtures, and replaces PostHog with a mock. It compares the clock, animation and print offline and logs phone-sized timing samples. Treat those timings as diagnostics.

The [build script](tools/prepare-site.mjs) allows only browser assets. It stops on unexpected entries in an existing dist directory. Preserve an older build elsewhere before rebuilding. Never serve the repository root publicly. Ignored 2025 records are test fixtures only.

Forecasting is deferred. Git history preserves the retired lessons, forecast models and verification code. The [release checklist](docs/release.md) covers the existing GitHub Pages and Cloudflare infrastructure. Pushing to main triggers publication.
