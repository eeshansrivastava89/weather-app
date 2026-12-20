# Weather, Statistically

[Open the weather app and statistics classroom](https://weather.eeshans.com/) by [Eeshan Srivastava](https://eeshans.com/).

How unusual is today’s high? How often does a forecast range contain the later temperature estimate? Can a fitted model beat yesterday’s temperature? Pick a city or a five-digit US ZIP and explore those questions using the same place across the app.

[Try the Weather Clock](https://weather.eeshans.com/clock/). Drag the rim to explore a year, predict a daily mean, then compare five models over up to 90 past dates. The Python example includes the selected model and data when copied. The clock starts in Bellevue and shares the production archive with the main app.

## Run locally

From the repository root, start a static server with Python 3.

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Open [the local clock](http://127.0.0.1:8765/clock/) or [the local preview](http://127.0.0.1:8765/). The app starts in New York. Select the city name beside the down chevron to search for a city or a five-digit US ZIP. The browser needs internet access for weather data. Static previews call the providers directly, so no Cloudflare setup or API key is needed. Use the offline tests for repeated checks to conserve provider quotas.

## Explore the app

| Page | What to try |
| --- | --- |
| Today | Select a date on the wheel. Compare the daily high with 30 years of nearby calendar dates. Switch between the month and the full year for the daily mean. Search a second place to compare monthly averages. |
| Forecast | Select one of eight days. Read the low and high from Open-Meteo’s blend, then see how much NOAA’s ensemble members disagree about that day’s high. |
| Accuracy | Compare the middle 50%, 80% and 90% of predictions at three lead times. Select a date to inspect all 31 members. The separate daily high check uses a different NOAA product. |
| Learn | Predict a hidden temperature, test a rule over 90 days, resample its errors and explore seasonal correlation. The Python examples follow the controls. JavaScript computes the results. |
| Models | Compare five rules on the same dates. Select a row to see the predictions, errors and interval coverage. Changing the target coverage changes the band around each prediction. |

The footer’s **Sources & methods** page explains each calculation.

## Reading the results

- **Current weather** is a model estimate. A visible tab checks for fresh data about every 15 minutes. Data availability and update times vary by provider.
- **ERA5** reconstructs past weather on a grid using observations and a model. A nearby thermometer can disagree. The app allows eight days for publication.
- **Forecast accuracy** checks two archived NOAA products against ERA5. GEFS is scored at midnight UTC. GFS Global is scored on local daily highs. Neither score verifies the blended outlook or the live ensemble high bands. A single season cannot establish year-round reliability.
- **Learning and model comparisons** use historical data. The lesson ends on the chosen hidden date. Models always tests the latest available archive window. Results can differ when the dates differ.

## Data and privacy

A US ZIP goes to [Zippopotam.us](https://www.zippopotam.us/). A city query goes to [Open-Meteo geocoding](https://open-meteo.com/en/docs/geocoding-api) using [GeoNames](https://www.geonames.org/). The browser sends coordinates to weather providers for current conditions and the outlook. The app keeps up to six places in tab memory until reload. On the live site, a Cloudflare Worker shares historical weather by coordinates, product, time zone and date window. The private R2 bucket holds weather responses and timestamps. Cache keys contain coordinates. They exclude visitor IDs, ZIP codes and search text. The browser may cache a historical response for an hour and climate data for a day.

Production uses the portfolio’s PostHog project through `api-v2.eeshans.com`. It uses browser identifiers and records page views and interactions. Named navigation events include the target, placement and source path. The app excludes the search dialog and location controls from automatic click capture. Local previews have analytics disabled.

Weather data come from [Open-Meteo](https://open-meteo.com/en/licence), including NOAA and ECMWF, and the [NOAA GEFS archive via Dynamical.org](https://dynamical.org/catalog/noaa-gefs-forecast-35-day/). The app converts units, aggregates daily values and calculates statistics. See [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) for the Open-Meteo data license and [API terms](https://open-meteo.com/en/terms) for access conditions.

## How it works

The site uses HTML, CSS, native JavaScript modules and SVG. Each page has a hash route, so opening a lesson or refreshing a chart needs no server-side router.

| File | Responsibility |
| --- | --- |
| [index.html](index.html), [style.css](style.css), [script.js](script.js) | Page structure, navigation, controls and active location |
| [live.mjs](live.mjs) | City and ZIP lookup, current conditions, daily forecasts, reanalysis and archived daily highs |
| [worker/index.mjs](worker/index.mjs) | Validate historical queries, combine simultaneous requests and update the private R2 cache |
| [analysis.mjs](analysis.mjs) | Descriptive statistics, resampling, five prediction rules and rolling tests |
| [charts.mjs](charts.mjs) | Temperature wheel, distribution charts, time series, scatterplots and ensemble ranges |
| [verification.mjs](verification.mjs) | Archive requests, matching dates and scoring NOAA GEFS ranges |
| [notebook.mjs](notebook.mjs) | Lesson sequence and Python examples |

**Today** combines the last 357 days of the 735-day ERA5 history used by Learn and Models with seven recent days of model history and today’s forecast. The archive ends eight local days ago. Seasonal comparisons use 1991–2020 highs within seven calendar days of the selected date. Returning to a place in the same tab reuses the daily archive for the same coordinates, time zone and date window, and the fixed climate reference for those coordinates and time zone. Current conditions still refresh independently.

**The shared archive** at `weather-api.eeshans.com` serves the production site. A Durable Object per dataset combines simultaneous requests. A new day refreshes the 735-day series with the missing days and 60 days of overlap for revisions. It rebuilds the series after 30 days or when grid or time metadata changes. Older corrections can take until the next rebuild to appear. The 1991–2020 series loads as its chart approaches the viewport and expires after 30 days. Opening Forecast alone makes no archive requests. Live conditions and the outlook remain independent of the archive.

**Accuracy** requests 96 midnight UTC forecast starts in ten or eleven fixed calendar batches, up to five at a time. Complete batches can be reused across consecutive UTC dates. The app keeps the original 31 temperatures for each scored lead. The two 90-day reference products use their own exact date windows. A target date counts only if ERA5 and all 31 members are available at 24, 72 and 168 hours. The daily high check uses complete local dates, so the two 90-day periods can differ by one day.

Leaving Accuracy cancels outstanding browser requests. A shared fetch already in progress can finish for other readers. Returning to a recent place reuses completed GEFS batches and the matching ERA5 data for those exact coordinates and UTC date. Reloading clears this in-memory cache. A new UTC day starts a fresh evaluation using overlapping batches from the shared archive. If the archive is busy, the app stops sending queued requests and shows how many dates matched.

## Test and prepare a static site

Use a recent Node.js release and Python 3.10 or newer. The tests compare the Python examples with the JavaScript calculations using deterministic, synthetic inputs. These inputs stay out of the website.

```sh
node --test *.test.mjs clock/*.test.mjs
node tools/prepare-site.mjs
python3 -m http.server 8776 --bind 127.0.0.1 --directory dist
```

Open the [isolated site preview](http://127.0.0.1:8776/). The preparation script copies 16 public files into `dist/` and stops if it encounters unexpected entries. It never deploys. Serve only that directory on a public host. The repository root includes development files and local notes.

A push to `main` runs the [GitHub Actions workflow](.github/workflows/deploy.yml). It tests the app, prepares `dist/` and publishes that directory to GitHub Pages. The Worker has a separate release step. See the [release checklist](docs/release.md) for deployment order, cache diagnostics and browser checks.
