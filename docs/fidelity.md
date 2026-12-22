# How closely do the drawings follow the weather?

Seattle and Bellevue share all 338 older regional readings in the original starter files. A detailed street map says little about weather resolution. We compared three temperature estimates against routine station reports for 1–28 January and 1–28 July 2026. The clock uses the last column when available.

| Mean absolute difference from station samples | NASA POWER | Open-Meteo grid | Open-Meteo with elevation adjustment |
| --- | ---: | ---: | ---: |
| Daily mean, 610 pairs | 2.205°C | 0.850°C | 0.772°C |
| Lowest hourly mean | 2.711°C | 1.326°C | 1.308°C |
| Highest hourly mean | 2.526°C | 1.076°C | 1.036°C |

Most of the difference comes from changing the weather product. The extra elevation adjustment helped on average but increased the difference at six of the eleven stations. No station-specific tuning was applied. The selected stations cover several climates but omit many regions and seasons. Stations can be 20 km away, airport surroundings can differ from downtown, and weather models can incorporate station reports. These numbers describe this sample only.

We averaged reports within each local hour, then weighted each observed hour equally. A day needs at least 20 distinct hours. The high and low comparisons use the extremes of those hourly averages, which can miss brief peaks. NASA uses local solar dates. The other series use civil dates. The comparison includes that difference.

**The noon sky.** In 489 pairs the mean absolute cloud fraction difference was 0.277 for the original daily blend and 0.273 for the noon model. This is weak evidence of improvement. A station's reported layers can miss higher clouds. The practical benefit is timing. On 25 August in Interlaken, the regional daily total was 22.25 mm while the modeled hour ending at noon had 0 mm. The dial keeps the total and the drawing shows a dry noon. Neither establishes conditions on a particular street.

**Reproduce the comparison.** Run `node tools/verify-weather.mjs DIRECTORY` from this revision with these saved inputs. The tool runs offline. It omits missing pairs. Provider revisions can change the results.

- The script uses nine starter files plus `salt-power.json` (40.76078, −111.89105) and `delhi-power.json` (28.65195, 77.23149) in the decompressed [POWER route format](../worker/power.mjs), covering both months. Use the location order from the script for each batch.
- For each month MM save `MM-station.csv` from the [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/request/download.phtml). Use routine reports (type 3), UTC midnight on day 1 through UTC midnight on day 30, onlycomma, missing M, latitude, longitude and elevation enabled. Request tmpf, skyc1, skyc2 and skyc3. Require the station within 20 km and 150 m elevation. For the closest report within 30 minutes of local noon use the largest reported layer fraction, with CLR/SKC 0, FEW 0.1875, SCT 0.4375, BKN 0.75 and OVC 1.
- Save `MM-combined.json` from [Open-Meteo historical forecasts](https://open-meteo.com/en/docs/historical-forecast-api) for days 1–28 with timezone auto and the [archive fields](../worker/air.mjs). Save `MM-grid.json` for the same points and dates using the three daily temperature fields, hourly cloud cover and elevation nan for every point. [Elevation downscaling](https://open-meteo.com/en/docs) adjusts the temperature estimate. It does not resolve individual buildings.

**Rendering check.** With 40 warm paints per place at 390 × 844 and device scale 2, grouping repeated land-cover shapes and reusing color calculations reduced median Chromium canvas submission time from 31.2 to 6.2 ms in New York and from 26.8 to 6.0 ms in Bellevue. WebKit went from 11 to 10 ms and 9 to 7 ms. Frame intervals in Chromium stayed near 33 ms. This isolated canvas measurement excludes the dial, compositing and input delay. Real phones and resident recognition need separate validation.

## Atmosphere and light

The clock, standalone landscape and postcard use the same drawing rules. The underlying visibility reading still comes from a qualifying station or the hourly grid. The dial, postcard values and story comparisons use that reading. A station label identifies where it was reported.

[Atmosphere settings](../seasons/air.mjs) control how much distant reports change the picture. Within the existing eligibility limits, the station's influence falls with distance, height difference, time offset and disagreement with the grid. Strong relief in the visible landscape adds caution for distant stations. The renderer does not know whether a particular hill blocks the path to the airport. The weight is an artistic choice, not a measured probability.

For each depth the renderer blends how much light would pass through each source's air. If the model is missing, the remaining weight keeps the base drawing. Near roofs and streets retain more contrast than the far edge of the map. Landmarks keep a minimum contrast multiplier of 0.35 before their own shading. Soft banks pass between rows of buildings. Warm glows on lit windows are illustrative. Humidity and particles affect the tint. Particles alone never establish poor visibility or its cause.

Cloud cover changes the balance of diffuse and direct light. The continuous cloud layer fades in from 55% to 96% total cover. At the upper threshold direct shadows and the solar disc disappear. These thresholds describe a visual transition. Total cover cannot tell us cloud height or thickness. Past skies may use a smoothed daily estimate when hourly data is missing. A winter day can still be clear in any city.

For a controlled check, keep the date, map, theme and viewing direction fixed. Compare a distant airport reporting 966 m visibility against local model ranges of 970 m and 20 km. The station caption should stay identical while the distant skyline changes. Repeat at full and zero cloud cover. Verify that rendering changes leave the selected dates and story values untouched. Use resident feedback or matched photographs to judge local resemblance separately.

## City views

The clock, landscape and postcard share a geographic frame. The scene records the selected location in `place` and the camera in `geometry.frame.point`. When the camera moves to a denser district, `geometry.frame.district` records the source, separation in kilometers and landmark name if applicable. Sources & methods shows the separation. Weather, local time, solar calculations and satellite vegetation use the selected place. The ground, buildings, terrain and modeled ridge comparisons follow the illustrated view.

1. Preserve fixed district and neighboring skyline views. Only exact matches to indexed city coordinates with at least 300,000 residents can request a different district. The cache receives coordinates alone. A ZIP and a city that resolve to identical coordinates share the same illustration.
2. Measure the union of mapped footprints inside a common circle of up to 1 km. Count distinct 150 m blocks with mapped roofs at least 45 m tall within 1.4 km. Inferred neighborhood heights do not qualify. A complete view with under 12% cover or fewer than six qualifying blocks can try one other district, with a four-second limit.
3. Require all four candidate tiles, at least 15% cover and six qualifying blocks. For a sparse origin, require a gain of eight percentage points. A low-rise district can also move to a cluster of at least 24 qualifying blocks if it loses at most three percentage points of cover. Missing evidence leaves the foreground local. These [thresholds](../seasons/district.mjs) are design choices. They do not establish municipal boundaries or identify a historic downtown.
4. In a flat view without a strong water or landmark direction, compare 24 headings. Favor separated towers behind an open foreground and give extra weight to peaks left of the desktop dial. For a prominent local tower, scale the surrounding buildings using its illustrated height and mapped height. Building proportions, window patterns and landmark silhouettes remain stylized.

For validation, compare the same saved map and weather across screen sizes, test a neighboring point and check the frame origin against the ground plan. Sparse height tags, outdated maps and missing center alternatives can all leave the view less representative. A higher footprint fraction alone does not establish that residents recognize the result.

## Landmark discovery

A place name never selects a landmark. The clock searches around the camera’s ground origin, which can differ from the weather point. Discovery works independently of the district population rule. The existing hand drawings still have their own anchors. Only a subset of the world’s landmarks has a custom silhouette.

1. Read named physical features from the same OpenFreeMap tiles as the buildings. A mapped point can help retain a footprint when several compete for one drawing cell. Shops, viewpoints and bus stops cannot supply an identity.
2. Look up the camera area in the [Wikimedia linked dataset](https://huggingface.co/datasets/wikimedia/linked-openstreetmap-wikidata-wikipedia-wikivoyage/tree/52211cd980c87e42273913627f92d080f54d492f). The local index uses only the three CC0 tables below. Accept direct OSM links, excluding namesakes, subjects and ambiguous IDs. Join by typed ID with a distance check, or by normalized name, class and proximity. A map feature can qualify on its own even without a Wikidata item or [QRank](https://qrank.toolforge.org/).
3. Match a retained outline by geographically consistent ID or a point in exactly one footprint, excluding holes. For Wikidata coordinates alone, containment requires declared precision of 0.0001° or finer. Precision describes coordinate granularity and cannot guarantee positional accuracy. A coarser point can still appear in the list. A lone pin never supplies a building outline. A linked way or relation can anchor an illustration as described below.
4. Rank candidates in the projected view by local size, category rarity, position, match evidence and relative QRank. With at least 12 roofs, a point without a linked record or exact ID needs a footprint above the local 75th percentile for size. For such a point, reject repeated names and require a site within 85% of the camera range if the roof lacks a mapped height. Size combines the square root of bounding area and available mapped height. Missing height adds zero. Adjust weights and cutoffs in [discovery.mjs](../seasons/discovery.mjs). Scores rank candidates within a view. They are not probabilities.
5. Keep up to four distinct results. The renderer accents matched roofs and keeps existing illustrated landmarks separate. See **Sources & methods** for local names and download a scene to inspect `geometry.map.landmarks`, including the five score components, match type and optional building index. Old starter maps can lack feature IDs and local names. Rendering a saved scene never requires another lookup.

**Limits.** OpenStreetMap coverage, translation and Wikidata tagging vary. English descriptions screen out some demolished or proposed sites. A current building at the same location, a tenant inside another building or a complex with multiple structures can still be confused with the landmark. Geometry can be merged, sampled out, or hidden behind another building. Visibility in an illustration and recognition by residents require separate checks.

**Local structures.** The third index edition includes market halls, wats, kasbahs, gates, mills, watchtowers and other structures. Named map features such as a village watermill can also qualify without an encyclopedia entry. Several coordinates for one item qualify only if the bounding diagonal of usable coordinates is at most 60 m. Retain one original pair with the finest reported precision and use the coarsest precision for roof matching. Missing precision prevents a coordinates-only match. For generic hotel entries require a direct OSM way or relation and QRank of at least 9,000, roughly the upper tenth in this snapshot. A hotel business cannot claim a roof through containment. The hotel restriction does not apply to structures separately classified as historic buildings.

### Refresh the index offline

Use a Python environment with DuckDB (tested with 1.4.5). Download `links.parquet`, `wikidata.parquet` and `wikidata_locations.parquet` from the revision linked above into a private scratch directory. For a new release, review the schema, license and class list, update the pinned revision in the generator and regenerate from a clean working copy. Keep bulk tables outside the site.

```sh
python tools/prepare-landmarks.py /path/to/tables
node --test seasons/discovery.test.mjs
node tools/prepare-site.mjs
```

The generator writes gzip JSON files under `seasons/landmark-data` and a list of active sectors in `seasons/landmark-index.mjs`. Each row stores longitude and latitude in hundred-thousandths of a degree, numeric Wikidata ID, label, class, QRank (zero if absent), typed tile IDs, a coordinate precision flag and the numeric Wikidata type used for classification. Compare files against the generated manifest when changing editions. The site build copies only listed sectors and embeds matches into the ten starter views. Other views fetch local sectors on demand. Missing sectors fall back to map evidence and leave the match eligible for a retry. No visitor query goes to Wikimedia.


## Architectural detail

The [landscape Worker](../worker/landscape.mjs) and offline starter generator can read the [Overture Maps Foundation building tiles](https://docs.overturemaps.org/examples/overture-tiles/). Roof details use OpenStreetMap geometry. The same tiles can supply estimated footprints from [Google Open Buildings](https://sites.research.google/gr/open-buildings/) and [Microsoft ML Buildings](https://github.com/microsoft/GlobalMLBuildingFootprints) with ODbL 1.0 metadata. [Attribution](https://docs.overturemaps.org/attribution/) and [OpenStreetMap copyright](https://www.openstreetmap.org/copyright) apply. The camera determines which four zoom 14 tiles to try. Visitors make no separate requests to Overture.

- [Archive reader](../seasons/overture.mjs) pins release `2026-12-16.0` and its ETag. It reads a PMTiles header, up to four leaf directories and up to four tiles. The total range budget is 2,400,000 bytes with at most 1,200,000 per block. Closer tiles get priority. The fetch timeout is 2.6 seconds, with at most one second of network wait after the main view is ready. Decoding and matching also take CPU time. A missing or changed archive leaves the primary map usable. Check the URL, ETag, tile fields, source attribution and captured examples together before changing releases. Bump the camera cache version when changing the data contract.
- [Footprint matching](../seasons/architecture.mjs) compares ground coordinates and base elevations. A shared ID still needs bounding box intersection over union of at least 0.64. Otherwise require 0.88 and matching vertices in both directions within two metres on each axis. Reject ambiguous matches. An elevated part must match a retained elevated part. Missing building parts are never reconstructed from a point.
- Inspect `geometry.map.ground.architecture` for the release and match count. Each enriched `buildings[i].detail` records match method and available attributes. Keep primary map heights first, then use only heights explicitly sourced to OpenStreetMap. These can include derived values. Neighborhood estimates and low default forms remain separate. Floor counts influence window spacing. They never become measured heights.
- [Roof drawing](../seasons/roofs.mjs) uses [mapped roof tags](https://wiki.openstreetmap.org/wiki/Simple_3D_Buildings), camera bearing, light and snow. Pitch and ridge placement are approximations when dimensions are missing. Tiny or multi-ring outlines keep a simple cap. A counted tag can describe a flat roof. [GlobalBuildingAtlas](https://essd.copernicus.org/articles/17/6647/2025/) was evaluated as a source of block heights. It does not supply the detailed roof profiles this pass needs.
- [Illustrations](../seasons/profiles.mjs) use a specific Wikidata type with an identified outline, or an individual Wikidata identity with an outline or linked map way or relation. Examples include [Sydney’s shells](https://www.sydneyoperahouse.com/our-story/the-spherical-solution), [Galata Tower](https://muze.gen.tr/muze-detay/galatakulesi) and [Meiji Jingū](https://www.meijijingu.or.jp/en/map/). Portraits may shrink or drop out to avoid overlap. They keep the original anchor. Heights, fine details, perspective and lighting are artistic choices. Existing geographic portraits keep priority.

For a repeatable local comparison, keep the same map, camera, date, light and viewport on each side. Check the matches separately from the rendered result. The 19 saved views used in development included two Dubai-area views. Of 11,465 sampled outlines, 4,307 received at least one attribute, 556 had a supported roof tag and 668 gained a height. These categories overlap. No match passed in Bhopal. This convenience sample measures coverage of the selected outlines. It cannot establish accuracy or resident recognition worldwide.

### How small places get a silhouette

The renderer uses evidence at three levels. A reviewed identity gets an original illustration. A footprint with a specific structural type can get a shared profile. The renderer also recognizes explicit map tags for clock towers, water towers, windmills and observatories. A generic tower, mill or place of worship alone does not tell us the shape. Older saved map packs may lack these tags.

Without a nearby portrait, the renderer can emphasize up to two separated, matched footprints. It scales the whole building around its anchor by at most 3.6×, preserving roof direction, openings and courtyards. This changes visual prominence only. Stored dimensions, camera selection and geographic comparisons stay unchanged. Raised parts, their supporting roofs and inferred outlines are excluded. On a narrow screen, profiles fit inside the rim of the artwork and decorative branches can switch sides.

These references guided the shapes. The drawings are interpretations, not surveys.

- [Provo City Library](https://www.provolibrary.gov/libraryhistory) and the [Utah survey](https://ushpo.utah.gov/wp-content/uploads/2026/03/PRES-UT_Utah-County_Provo-East-Central-HDADBI_form_compressed.pdf#page=41) informed the gables, brickwork and tower.
- [Snoqualmie Depot](https://trainmuseum.org/artifacts/historic-snoqualmie-depot/) informed the long eaves and conical bay. The map identifies the museum site, which includes the depot.
- [St Peter’s in Queenstown](https://whakatipuanglican.nz/about/st-peters-church/) informed the low stone church and steep gable.
- [Cusco Cathedral](https://centrohistorico.cusco.gob.pe/media/inmuebles_religiosos/FICHA_ARQUITECTONICA_CATEDRAL.pdf) informed the paired bell towers and stepped façade.
- [Wat Xieng Thong](https://tourismluangprabang.org/things-to-do/buddhism/wat-xiengthong/) in Luang Prabang informed the sweeping tiers and gold roof edges.
- [Aloha Tower](https://dlnr.hawaii.gov/shpd/files/2020/08/Aloha-Tower.pdf#page=4) in Honolulu informed the observation deck and lantern. Drawn clock faces are decorative.

### Estimated outlines

[Gap filling](../seasons/infill.mjs) runs after camera selection. It requires all four primary tiles and uses available Overture tiles within the existing byte and time limits. No city list controls eligibility. The initial preview and browser-only fallback can still use the primary map alone.

- Accept a single, above-ground exterior with known provenance. Reject clipped outlines, multi-part buildings, very small or very large shapes and low scores. Google requires a score of at least 0.75. Microsoft can omit the score. An available score below 0.75 disqualifies either source. These are conservative display thresholds, not calibrated probabilities.
- Require built cover, urban land use or support from the neighborhood height grid. Check the footprint against sampled water, tree cover, parks, mapped buildings and routes. A two-metre grid reserves bounding boxes including courtyards. Gaps between adjacent roofs can disappear in this conservative screen. Imagery dates, alignment, classification errors and fine features between samples can still produce mistakes.
- Keep at most 12,000 candidates per source tile. Use at most 480 additional outlines in empty drawing cells, replacing generic roof texture. Preserve primary indices. Estimated outlines can use neighborhood height or a low silhouette. They supply no measured height, architectural tags or landmark matches.
- Inspect `ground.infill` for release and drawn counts, and each plan's `inferred` and nullable `confidence`. When supplemented, `mappedDensity` preserves the original survey. `density` includes accepted estimates sampled on the same 240 × 240 grid before thinning for display. The reference comparison is an area check. Individual footprints and human recognition require separate evaluation.

## Geographic evaluation

The [offline study](../tools/geography/README.md) measures map coverage, height profiles, selected landmarks and rendering time on a fixed panel. The JRC surface and volume comparisons run only in the study. They do not change any live location, weather value or camera. The separate blind test records guesses before revealing place names.

### Building-height directory

The Worker uses [a compressed directory](../seasons/height-index.bin) derived from the European Commission JRC [GHS-BUILT-H ANBH 2018 R2023A](https://registry.opendata.aws/ghs-built-h/) BigTIFF under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It contains byte offsets only. Each height sample still comes from the original raster. The Worker verifies the reconstructed directory before reusing it and falls back to the provider's directory on failure.

To reproduce it, save bytes 0 through 2826751 inclusive from the [pinned source](../seasons/height-grid.mjs) with its matching ETag. Run `node tools/prepare-height-index.mjs /path/to/prefix`, then `node tools/prepare-site.mjs`. The generator checks the original offset bytes before writing the asset. A new source release requires reviewing the layout, extent, ETag and directory checksum together.
