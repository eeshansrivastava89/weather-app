# How the clock picks a story

The [detector](../seasons/events.mjs) asks what changed enough to see in this place, during the dates we have. Its output is descriptive. Overlapping windows, multiple searches and a single year cannot establish historical rarity, formal statistical significance or causation.

## Tuning the engine

Edit [event-settings.mjs](../seasons/event-settings.mjs). Run `node tools/check-events.mjs --explain` to see the effect on all ten starters. Add a saved year path to test only that place, for example `node tools/check-events.mjs --explain /path/to/year.json`. This uses the current defaults on the saved readings. Run `node tools/prepare-site.mjs` and reload the local preview to see the result.

| To change | Edit |
| --- | --- |
| Number and spacing of markers | `selection.target` (3), `maximum` (4), `gapDays` (45) and `oppositeGapDays` (90). Set the target to zero for strict events alone. Set both counts to three for a three-marker cap. |
| Which signals take precedence | `enabled` switches individual signals on or off. `weatherFirst` reserves the first pass for weather. `priority` scales scores within a pass. |
| The time span | `selection.periodDays` (7–21) sets the length of each period. Check total thresholds in mm and counts in days after changing it. `skipLatestDays` excludes recent readings. |
| Strength of evidence | `contrast`, `persistence`, `coverage` and the per-signal sections control event tests. `comparison` sets separate limits for descriptive markers. |
| The score | `ranking` sets cutoffs and scales. The five `weights` must sum to one. |

The report shows selected dates, sources, ranks, scores and rejection counts. The largest difference can belong to a short segment. Each test records its first failing check. Several methods can examine one date, so counts across methods need not sum to the number of windows.

## Reading a marker

With the default settings, the date ends a 28-day comparison. Blue covers the first 14 days and orange covers the following 14. The change may have started earlier than the marker. Precipitation uses totals and ridge cover counts days. Other signals use averages. Snow is a modeled index. Greenness is a seasonal profile from 2025 MODIS imagery. Noon visibility uses one station or one model throughout a comparison, excluding reports at a station reporting limit.

The detector skips the final seven days, including any current reading. A missing date, invalid reading or change of source breaks the affected series. Temperature also respects a switch in the underlying daily feed. Independent signals such as calculated daylight can still be used. The initial clock and landscape can use provisional readings. Only an unfinished base map or daily record sets `storiesPending: true` and leaves the event list empty. The clock ranks supported events while the separate archive loads. When the archive adds evidence, the clock ranks them again and replay picks up upcoming stops from the current day. Dragging and an open comparison hold their data until released.

Days with NASA POWER temperatures still appear on the dial if the refinement fails. They break temperature and snow comparison windows. If a modeled snowpack carries over from such a day, the detector waits for the town index to reach zero or the ridge model to clear its trace before comparing cover again. Recent Open-Meteo temperatures, precipitation, daylight, greenness and visibility can qualify independently. The initial 30-day warm-up can use older gridded weather. Town and ridge estimates do not measure snow depth.

## Strict events

All places use the same rules. A wet day has at least 1 mm of precipitation including water equivalent. These thresholds are editorial choices in source units.

| Signal | Minimum difference between fortnights | Additional evidence |
| --- | --- | --- |
| Daily mean temperature | 2.5 °C | Sustained change, rapid three-day move or three consecutive departures from the earlier median |
| Precipitation | 14 mm | Change in wet-day count, a run of at least ten days, or a concentrated one- or three-day event |
| Local snow index | 0.28 | A sustained shift can also show a crossing above freezing followed by an index drop of at least 0.35 in six days |
| Noon visibility | 3 km | The lower mean must be at most 10 km |
| Seasonal greenness | 0.065 NDVI | Satellite weight at least 0.9 throughout |
| Daylight | 0.82 hours | Computed from latitude and date, including polar night |

For sustained changes outside precipitation, compare all 196 cross-period pairs. At least 94% must agree with the direction of the mean difference, giving ties half credit. The median must also move and at least 11 later days must clear a margin from the earlier median. For greenness and daylight the rate is the mean difference divided by 14 days between midpoints.

The separate temperature anomaly test needs at least 88% pairwise agreement. Each of the last three days must be at least 4 °C and three robust scale units from the earlier median in the same direction. The scale is 1.4826 times the median absolute deviation with a 1 °C minimum. Rapid moves require a change of 7 °C or more in three days that exceeds the fortnight contrast by at least 25%.

To avoid treating a short streak as a sustained change, **temperature and wet or dry shifts also need four weeks on each side** of the 28-day comparison. Those outer windows must come from the same uninterrupted source and agree in direction. Temperature must retain at least 80% of the central contrast. The wet-day count must differ by at least 15 days. These checks require 84 complete days and exclude shifts close to the ends of a feed.

A concentrated event stands alone. One day must contribute at least 20 mm, 55% of the comparison total and 12% of the available same-feed total. A three-day burst must contribute at least 75 mm, 50% and 8.5% respectively. A single dominant day cannot also qualify as a burst. The thresholds use 56 and 150 minimum reference windows respectively. A grid estimate is never proof of a flood.

## Local comparisons

When weather events leave room, the clock looks for two contrasting periods. The event report identifies these as local comparisons. They describe only those dates. They do not assert a sustained change, a weather record or a shift in climate.

A candidate needs at least 90 continuous days from one source. Its absolute difference must rank at or above the 90th percentile among overlapping windows in that segment. For temperature, visibility, daylight, greenness and local snow, medians must move in the same direction as means and at least 90% of the cross-period pairs must agree, counting ties at half weight. Their minimum differences are 1 °C, 2.5 km, 15 minutes, 0.05 NDVI and 0.20 index points respectively. Smaller absolute floors allow contrasts in steadier climates without assigning seasons by latitude or calendar month.

Precipitation needs a difference of at least 20 mm and five wet days in the same direction. No day may contribute more than half of the wetter period’s total. The [snow model](../seasons/snow.mjs) supplies a separate ridge comparison when the highest visible crest rises at least 500 m above the location. Count days when the cover line falls below that crest. The two counts must differ by at least six. Missing model days break continuity. A zero count for a complete period means the model never reached the cover threshold there. The model cannot confirm snowfall in town.

## Ranking and reuse

Rank each strict candidate against all valid windows for its method, signal and source, including quiet windows. Rarity is the fraction below it plus half the fraction tied. Require at least ten windows and a rank of 0.85, or 0.98 for concentrated precipitation. Weight rank by 30%, magnitude by 25%, support and coverage by 20%, visual contrast by 15% and time separation by 10%. Strict events need 0.58 before spacing. The exported `selectionScore` multiplies the score by signal priority.

First choose strict weather events, then use distinct weather comparisons to reach three. A qualifying strict event such as seasonal greenness can still take a fourth slot. If needed, fill from daylight or greenness comparisons. As a last resort, allow a second temperature or precipitation comparison in the opposite direction at least 90 days later or earlier. Keep all markers at least 45 days apart around the dial. A short or flat record can still have no markers.

```js
import { discoverScene } from './seasons/events.mjs'

const saved = discoverScene(scene) // Use the settings saved with the year.
const trial = discoverScene(scene, { selection: { target: 2 }, enabled: { green: false } })
console.log(trial.events, trial.report)
```

[Year composition](../seasons/year.mjs) stores `scene.eventSettings` and `scene.events`. Each marker includes its tier, dates, values, units, source, aggregation, both periods, evidence, reference counts and scores. Supporting outer periods retain dates and readings. An explicit override starts from the current defaults. Only the geometry in the scene is needed to find visible relief. For daily series without geometry, use `discover(days, overrides)`. Both work offline.

## Writing the story

The [story formatter](../seasons/story.mjs) turns a selected event into one headline and one detail. The accessible description retains the signed change and full supporting detail. The illustration shows the two readings and their dates. All the wording comes from local rules. There are no extra data requests. The clock does not infer a typical season from one year.

- **Temperature.** Name a month only if the full later period fits in it. A warm mean (20°C by default) or at least half the highs reaching the warm threshold can support “heats up”. Cooling below freezing and warming while still below freezing have separate language. Rapid moves keep the detector’s dates.
- **Everyday thresholds.** Count matching daily highs and lows only when the whole window has plausible extremes, dates, means and consistent sources. Prefer a change in days dipping below freezing, then highs reaching 35°C or 26⅔°C. Round each high threshold to a whole degree in the selected units before counting unrounded readings. For example, 80°F and 27°C are slightly different cutoffs, so their counts can differ. Require a change of at least a quarter of the period in the direction of the mean. Otherwise use a dated daily mean from the later period.
- **Precipitation.** A wet day reaches the detector’s threshold (default 1 mm, including melted snow). “Wet every day” requires every day in the later period to qualify. A single dominant day or burst gets its own share of the total.
- **Snow.** “A thaw in town” requires the detector’s above-freezing crossing and subsequent decline in modeled cover. A ridge story counts modeled days with cover at the indicated height above town. Neither establishes when winter ended.
- **Light, greenery and visibility.** Day and night comparisons use local daylight hours. Polar night and midnight sun require the full later period at zero or 24 hours. Greenery refers to the 2025 satellite profile. Noon visibility can describe a clearer view but cannot identify a cause.

Tune the temperature language in the `narrative` section of [event-settings.mjs](../seasons/event-settings.mjs). This changes no rankings or marker dates. A saved year carries its rules. A single exported frame includes the matching temperature extremes only when needed. If they are missing, the formatter uses the evidence already in the event.

## Drawing the story

The [moment renderer](../seasons/moment.mjs) prepares one event with its units, two dated readings and a single series spanning both periods. The clock, film, standalone landscape and postcard call `paintMoment` with elapsed seconds. The daily plot and both period summaries stay fixed. Only the illustration moves. Pause or tap a marker to see an extra detail beneath the readings. Reduced motion and prints include that detail by default.

Read left to right. The dividing line separates equal periods on the same scale. For temperature, the line shows daily means even when the supporting fact counts days with lows below freezing or highs at a threshold. That count needs compatible daily extremes for both periods.

The [illustrations](../seasons/vignette.mjs) depict the change across the two periods. The landscape behind the clock shows the selected date. An illustrated sun, snowflake or skyline cannot establish conditions at a particular hour, snowfall or the cause of low visibility.

| Signal | Illustration | Chart |
| --- | --- | --- |
| Temperature | Warm or cool contours follow the daily means. The disc sits above the warmest sample. | Daily means |
| Precipitation | Streak density and ripples follow the square root of each day’s total relative to the maximum. | Daily amounts on a linear scale from zero |
| Ridge snow | Snow caps follow the fraction of days with modeled cover in each period. | Presence or absence by day |
| Town snow | Model cover changes the snow on roofs and trees. | Local index from zero to one |
| Daylight | The two arc lengths scale with mean daylight. | Calculated daily hours |
| Greenness | The seasonal index shapes the fronds. | 2025 seasonal NDVI profile |
| Visibility | Lower visibility increases the opacity of the mist. | Noon distances |

Blue marks the earlier period and orange the later one. A dashed line divides them. An underline marks the days behind a burst, peak, run, anomaly, rapid move or thaw. Precipitation and ridge cover use bars. The other five signals use lines.

Daily values share one scale across the two periods. Local snow and ridge cover use a fixed 0–1 scale. Precipitation starts at zero. For the other lines, the range follows the daily extremes within physical bounds. To avoid exaggerating small changes, [`chartMinSpan`](../seasons/event-settings.mjs) sets minimum spans of 5 °C, 5 mm of precipitation, one hour of daylight, 5 km of visibility and 0.15 NDVI. These are display choices. They do not affect detection or the readings.

Reduced motion holds the illustration still. The postcard and standalone landscape use the same evidence and [caption logic](../seasons/story.mjs). Printed daily readings refer to the end date.

## Local checks

Run `node tools/check-events.mjs` to recompute and audit the ten bundled histories. Append paths to saved year JSON files to check those too. The script separately runs deterministic synthetic stress tests. The fixtures are never displayed as weather.

With the December 21, 2026 starter histories alone, four of ten yield three markers, five yield two and one yields one. These 338-day files lack refined temperatures and recent weather. The clock combines starter history with recent data before selecting markers. Weather priority can displace a seasonal event. Seattle and Bellevue share a weather grid, and these packs informed tuning. They are not an independent validation sample.

The following counts cover strict events only.

| Synthetic test, 500 years each | Temperature shifts without a planted change | Wet or dry shifts without a planted change | Concentrated events | Planted temperature shifts found | Planted wet shifts found |
| --- | ---: | ---: | ---: | ---: | ---: |
| Independent daily draws | 0 | 0 | 5 | 500 | 500 |
| Day-to-day persistence of 0.65 | 11 | 29 | 12 | 497 | 500 |

Local comparisons also appeared in 478 of 500 independent synthetic years and 500 of 500 persistent years with no planted shift. Looking across a year almost always finds contrasting periods. A high rank here is descriptive and should never be counted as evidence of a lasting change.

The diagnostic uses a synthetic temperature series and a two-state wet-day process. In separate copies it adds a permanent 9 °C jump or changes all days from dry to at least 5 mm. A detection must fall within seven days of the ideal comparison endpoint. A simulated series with unchanged odds can still contain an unusual burst. The test measures sensitivity to large, clean changes and the risk of mistaking runs for shifts. It cannot measure whether residents recognize a season or whether a specific estimate matches local observations.
