# Local geographic evaluation

This suite is separate from the served site and live weather. It compares 36 fixed views in 24 countries. The panel is purposive and includes familiar examples from development. Do not extrapolate its results to all cities.

## Repeat a run

Use a private directory outside the repository. Start with version 1 packs from a saved run. The renderer needs the existing Playwright Core installation and both browser engines. The comparison step uses the installed ImageMagick CLI.

```sh
node tools/geography/prepare.mjs "$STUDY"
node tools/geography/render.cjs "$STUDY"
node tools/geography/report.mjs "$STUDY" "$REPORT"
node --test geography.test.mjs
```

For a paired review, pass the previous report directory as a third argument after the output directory to `report.mjs`. It checks place order and camera coordinates and copies the prior wide and mobile views beside the current ones. Keep the viewport, camera bearing, range, weather and light fixed. The prior view button affects the images and selection summary. Charts and table always describe the current run.

The first command verifies existing packs. For a new capture use an empty directory and add `--fetch` to that command only. This explicitly requests the public map sources and reference raster ranges. The JRC and Overture byte budget is 90 MB per invocation, separate from ordinary map reads. No production Worker, R2, weather, analytics or paid credentials are needed. Public map data changes. Keep old snapshots for repeatable comparisons. Use a new directory after a change to the camera or landmark selection to re-evaluate those choices.

Each gzip JSON pack stores the panel point, base snapshot hash, selected frame, landmark index edition, optional architectural release, source grid identifiers and reference cells. The report records each pack's SHA-256. Keep the raw maps private. Review upstream licensing and production resource use before distributing derived geography. Nothing under this folder or the study output is required for page load.

## What each check measures

- **Scale.** Compare the full footprint raster, including accepted satellite estimates where available, against estimated built surface divided by local cell area. Use the same square centered at the ground origin, including water. Its half-width is the smaller of 1 km and 48% of a detailed tile's side. Include reference cells by center. The signed gap is map minus reference in percentage points. The graphic retains a sample of those outlines.
- **Height.** In each reference cell with at least 5% surface and positive volume, compare the median of mapped outline heights to volume divided by surface. Exclude the app's neighborhood estimates. Report median absolute differences for views with at least ten paired cells. The models have different dates, definitions and spatial support. Map heights can derive from floor counts. A large gap in a tower district cannot establish a height error for an individual building.
- **Skyline.** Divide that square into 12 strips along the camera's horizontal axis. Compare 90th percentile heights with Spearman correlation, using average ranks for ties. Require two values per source per strip and six paired strips. Missing and constant profiles have no score. This is a profile of heights before artistic compression, without perspective or occlusion. The profile is not a match against photographs.
- **Placement.** Reverse the drawing transform and compare each retained center with its ground bounding box. This catches projection drift only. Also compare the ten challenge points with selected anchors. A direct coordinate match can reuse the same coordinate, so zero separation cannot verify ground truth.
- **Secondary centers.** Within 1.5–4 km of the camera, find a local maximum in roughly 1 km square windows with a 500 m neighborhood. Flag at least 1.5× central volume for review. Exclude zero denominators. The heuristic can favor another municipality, an industrial zone or a nearby resort. A peak is never authority to move the camera.
- **Recognition.** Fifteen reference portraits exercise familiar cases. In a test-only browser module, skip one drawing without moving the other layers. Count device pixels in the land canvas where a channel changed by more than 20 levels and divide by four for CSS area. This checks visibility of the drawing before UI overlays. The separate ten-place challenge checks exact Wikidata IDs in the top four. A different institution in the same building, an alias without a linked ID or a class missing from the index can miss. No reference entry contributes to ranking.
- **Visual similarity.** Crop each 960 × 540 rendering to the lower 300 pixels, reduce it to 48 × 15 grayscale samples and subtract its mean intensity. Show the other view with the lowest root mean square difference. Small landmarks and colors can disappear. Visually review pairs before drawing conclusions.
- **Performance.** Each engine runs the same simulated daylight sequence with the real saved map. A fresh pair of canvases avoids carrying a pixel readback into the next timing. Record first landscape paint, skip two warm-up date changes and time 14 more per place at 390 × 844, DPR 2. Synchronous paint time can exclude deferred drawing. Intervals between animation frame callbacks include browser scheduling. These are desktop headless runs with no network or dial rendering in the timed section. Engine comparisons depend on the host. Test physical phones and deployed cold-load latency separately.

## Resident protocol

Open `study.html` directly for a shuffled sequence or use the report's link for a particular first place. Hide the report from the participant. Record a guess or unsure before revealing the answer, then familiarity, a 1–5 accuracy rating for residents and visitors, and one optional detail. No login, storage, analytics or automatic submission. Save the JSON locally with permission before closing the tab. Avoid names and contact information.

Keep one first response per person and place. Count unsure in the denominator. Accept equivalent names and translations using the same rule for every response. Report correct guesses over attempts, resident ratings and sample sizes separately from visitor ratings. Do not mix moderator-selected first views with randomized trials or synthetic test data. Avoid showing the answer in a prior comparison. The field study requires actual people.

## Sources

- European Commission, Joint Research Centre, GHSL R2023A. [GHS-BUILT-S](https://registry.opendata.aws/ghs-built-s/) and [GHS-BUILT-V](https://registry.opendata.aws/ghs-built-v/), 2020, 3 arcseconds, accessed December 21, 2026 Pacific. Modified by cropping, aggregating and deriving neighborhood heights and peak ratios. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). These are comparison estimates. GHSL products share inputs.
- [Geography, credits and index generation](../../docs/fidelity.md). OpenFreeMap, OpenMapTiles, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [Overture Maps Foundation](https://docs.overturemaps.org/attribution/), Mapzen, ESA WorldCover, Wikimedia, Wikidata and QRank. Challenge coordinates use the same Wikimedia snapshot as the index. The challenge list is separate from ranking code but informed the choice of additional building classes in Phase 22. Treat it as a regression check. New evaluation places and human responses are needed to estimate performance elsewhere.
