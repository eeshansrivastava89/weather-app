# Weather, Statistically

[Open the Weather Clock](https://weather.eeshans.com/) by [Eeshan Srivastava](https://eeshans.com/).

Drag the rim to explore a year of daily temperatures and precipitation. Scroll down to predict the next day’s mean temperature, compare five forecasting models and see the Python behind the results. Select the city name to search by city or five-digit US ZIP. The default location is Bellevue, Washington.

## Run locally

From the repository root, start a static server with Python 3.

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Open [the local clock](http://127.0.0.1:8765/). The browser needs internet access for weather data. Local previews use the providers directly. The loopback preview on port 8765 can also read optional, gitignored records in `clock/data/`. These stay out of the release.

## Reading the clock

- Each spoke spans a day’s low and high. Its color follows the mean. The line averages up to seven daily means. The blue inner strokes show precipitation. The scenery illustrates changes in temperature and daylight.
- Open-Meteo supplies current conditions and recent daily estimates. ERA5 reconstructs earlier weather on a grid. A nearby thermometer can disagree. The 735-day archive ends eight local days ago. Recent model estimates complete the dial.
- The [prediction](https://weather.eeshans.com/#predict) hides the next daily mean. For recent dates it uses the latest complete historical target. If the archive is unavailable, only available dates appear and the lesson uses recent model history.
- The [model comparison](https://weather.eeshans.com/#experiment) tests persistence, a moving average, exponential smoothing, linear regression and nearest neighbors. Each fit uses up to 180 days ending 1, 3 or 7 days before its target. All five predict the same set of up to 90 historical dates. Drag across the chart to inspect one date.
- Average miss is the mean absolute error. The replay assumes daily means were available at the end of each day. It cannot account for publication delays or subsequent revisions. Tuning on the test dates can overstate future performance. A separate forecast uses data through yesterday when recent coverage is available.
- The [Python example](https://weather.eeshans.com/#notebook) reflects the selected model and date. Copying includes the daily means in Celsius. JavaScript runs the calculations on the page.

## Data and privacy

A US ZIP goes to [Zippopotam.us](https://www.zippopotam.us/). A city query goes to [Open-Meteo geocoding](https://open-meteo.com/en/docs/geocoding-api) using [GeoNames](https://www.geonames.org/). The browser sends coordinates to weather providers for current conditions and the outlook. The app keeps up to six places in tab memory until reload. On the live site, a Cloudflare Worker shares historical weather by coordinates, product, time zone and date window. The private R2 bucket holds weather responses and timestamps. Cache keys contain coordinates. They exclude visitor IDs, ZIP codes and search text. The browser may cache a historical response for an hour.

Production uses the portfolio’s PostHog project through `api-v2.eeshans.com`. It uses browser identifiers and records page views and interactions. Named navigation events include the target, placement and source path. The app excludes the search dialog and location controls from automatic click capture. Local previews have analytics disabled.

Weather data come from [Open-Meteo](https://open-meteo.com/en/licence), including ECMWF’s ERA5. The app converts units, aggregates daily values and calculates statistics. See [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) for the Open-Meteo data license and [API terms](https://open-meteo.com/en/terms) for access conditions.

## How it works

The site uses HTML, CSS, native JavaScript modules and Canvas. The root is the only application entry point. Saved links under `/clock/` forward to the root with their query and section intact.

| File | Responsibility |
| --- | --- |
| [index.html](index.html), [clock/clock.css](clock/clock.css), [clock/app.mjs](clock/app.mjs) | Single-page layout, gestures, controls and lesson |
| [clock/dial.mjs](clock/dial.mjs), [clock/landscape.mjs](clock/landscape.mjs) | Weather dial, chart transitions and seasonal illustration |
| [clock/weather.mjs](clock/weather.mjs), [live.mjs](live.mjs) | Location search, current conditions, historical records and lesson dates |
| [clock/forecast.mjs](clock/forecast.mjs), [analysis.mjs](analysis.mjs) | Five models, rolling tests and Python examples |
| [worker/index.mjs](worker/index.mjs) | Validate weather requests, combine simultaneous reads and refresh the private R2 cache |

On the live site the clock requests history from `weather-api.eeshans.com/v1/history`. A Durable Object per dataset combines simultaneous requests. New dates refresh the series with 60 days of overlap. The Worker rebuilds after 30 days or when grid or time metadata changes. Older corrections may take until the next rebuild to appear.

## Test and prepare a static site

Use a recent Node.js release and Python 3.10 or newer. The tests compare the Python examples with the JavaScript calculations using deterministic, synthetic inputs. These inputs stay out of the website.

```sh
node --test *.test.mjs clock/*.test.mjs
node tools/prepare-site.mjs
python3 -m http.server 8776 --bind 127.0.0.1 --directory dist
```

Open the [isolated site preview](http://127.0.0.1:8776/). The preparation script copies 11 public files into `dist/` and stops if it encounters unexpected entries. It never deploys. Serve only that directory on a public host. The repository root includes development files and local notes.

A push to `main` runs the [GitHub Actions workflow](.github/workflows/deploy.yml). It tests the app, prepares `dist/` and publishes that directory to GitHub Pages. The Worker has a separate release step. See the [release checklist](docs/release.md) for deployment order, cache diagnostics and browser checks.
