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
