# Weather release checklist

[Weather, Statistically](https://weather.eeshans.com/) publishes from `main` through [GitHub Actions](../.github/workflows/deploy.yml). Each push runs the tests, prepares the allowed public files in `dist/` and uploads that directory to GitHub Pages. A failed build leaves the current deployment in place.

GitHub Pages uses the GitHub Actions source and the custom domain `weather.eeshans.com`. Cloudflare hosts a DNS-only CNAME for `weather` pointing to `eeshansrivastava89.github.io`. GitHub handles the TLS certificate. DNS credentials stay out of the workflow.

## Local validation

The local preview emulates all four production routes. Run the [local checks](../README.md#run-locally) before deploying. Use isolated browser profiles and verify a real city and ZIP.

Verify the [public input files](../README.md#rebuilding-public-inputs) include the center index, 72 regional satellite tiles and 10 starter files. Review redistribution terms before release. Check pack age, renew before 30 days and test a location outside the suggestions. Measure the first usable dial, the full year and the last map layer separately with fresh and returning profiles. Check expiry over local midnight. Clear site data when checking the uncached path.

## Shared weather and landscape release gates

The Worker config enables the four weather and landscape routes plus structured usage events. GitHub Actions builds with `WEATHER_SHARED_API=true`. The [local emulator](../tools/landscape-preview.cjs) points the same four meta tags at loopback. Leave the variable unset in local previews.

- Before release, review usage, provider redistribution terms, protection against arbitrary coordinate requests and the privacy implications of exact coordinates in URLs, object keys and logs. Confirm CPU and request limits with a representative range of map densities. The existing budget caps combined R2 writes at 200 MB and 20,000 writes per UTC day. It does not cap reads, CPU, requests, or total cost. Obtain approval before incurring charges.
- Verify the public site serves the new center index and all satellite tiles. The Worker reads them under `https://weather.eeshans.com/seasons/`. Bump the landscape key version on rendering or source changes. Verify the bucket lifecycle covers that prefix. No new bucket or Durable Object migration is needed.
- Verify the enabled Worker route at `/v1/landscape?latitude=40.75&longitude=-73.94` with the site Origin, including cold, concurrent, repeat and fallback behavior. Check a second browser profile for a hit.
- Independently verify `/v1/power?latitude=40.75&longitude=-73.94` with a fresh profile, after a restart and on the next UTC date. Compare all six fields to the matching direct NASA POWER response. The existing `/v1/history` route serves a different dataset and must remain compatible. Review the seven-day reuse limit separately from the bucket’s physical deletion policy. Only enable the `power-api` meta tag for an authorized release after the Worker is ready. Removing that tag bypasses the shared NASA limit.
- Check that 15 cold cities reach at most five simultaneous NASA requests in the emulator. Test overload, restart after throttling and cached reads during cooldown with simulated upstream responses. Never load-test the public provider.
- Verify `/v1/recent?latitude=40.75&longitude=-73.94` before enabling `recent-api`. Compare 90 rows with the original Open-Meteo feed. Check local midnight, daylight saving changes and a live refresh. The archive request retains the original current field list for parity. The recent object must contain only historical rows, point and time zone.
- Check `/v1/current?latitude=40.75&longitude=-73.94` against Open-Meteo in the same quarter-hour. Enable `current-api` only with `recent-api`. Confirm HTTP no-store, same-interval sharing, a new lookup on the next boundary, local midnight, daylight saving transitions, saved status on delay, throttling and storage write denial. Removing `current-api` returns live requests to the browser. Budget for the extra Worker and Durable Object requests, shared Open-Meteo usage and one current write per visited point per active interval.

## Weather Worker

GitHub Actions deploys the browser files only. The shared service uses the standalone `weather-archive` Worker at `weather-api.eeshans.com`. Its bindings, custom domain and SQLite Durable Object migrations are in [wrangler.jsonc](../wrangler.jsonc). The private Standard R2 bucket is `weather-eeshans-cache`. The analytics proxy is separate.

1. Run the tests below. For changes to the Worker or its imports, run `wrangler deploy --dry-run --config wrangler.jsonc` from the repository root using an installed Wrangler CLI. Review the two Durable Objects, bucket binding and domain. Never upload the repository as static assets.
2. Verify the bucket's [30-day expiration rule](../worker/lifecycle.json) with `cloudflare r2 buckets lifecycle get weather-eeshans-cache`. The write coordinator reserves up to 200 MB and 20,000 writes per UTC day. A full write budget still returns fresh data. These limits cover this app's writes only. Check [R2 usage and pricing](https://developers.cloudflare.com/r2/pricing/) and [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/pricing/) at the account level.
3. Deploy a compatible API first with `wrangler deploy --config wrangler.jsonc` using an authenticated account. Keep prior routes working during browser rollout. Version cache keys when data semantics change. Record the Worker version for rollback. No Cloudflare credential belongs in the browser or Git.
4. Test from the production origin. The previously released clock uses history only. For Worker changes, inspect the five GET routes under `/v1/` for `history`, `climate`, `gefs`, `reference` and `previous`. The Worker accepts exact date windows and a fixed product per route. The Origin check restricts browser access but is not authentication. A new location still consumes upstream quota. Cached reads remain available during provider throttling.
5. Check `X-Weather-Cache` and `X-Weather-Fetched` with browser caching disabled. Expect MISS for a new dataset, JOIN for concurrent readers, HIT on reuse, UPDATE for an incremental history refresh and BYPASS for uncached results. Compare responses across independent browser contexts. A partial result should show the matched count. Retry-After applies to that dataset.
6. Publish the client through main after the Worker passes. If the API fails, use Wrangler's deployment history to roll back to a compatible version. Keep the bucket and bindings intact.

## Operational checks

Run `node tools/usage.mjs` after the smoke test. Confirm the four route names, request counts, upstream attempts and storage operations. Check for joins or hits after repeated loads and verify a location counts once across routes. The [usage guide](../README.md#private-usage-report) explains scope, estimation and retention.

## Analytics

The workflow reads `PUBLIC_POSTHOG_KEY` and `PUBLIC_POSTHOG_HOST` from repository secrets during the build. These are public browser values and will be visible in production HTML. Never use a personal API key. The proxy is `https://api-v2.eeshans.com`. Repository variables set `PUBLIC_ENABLE_ANALYTICS=true`, `PUBLIC_POSTHOG_UI_HOST=https://us.posthog.com` and `PUBLIC_ANALYTICS_ALLOWED_HOSTS=weather.eeshans.com`. The build rejects unexpected hosts or missing project keys when enabled.

Verify that the production browser loads `/static/array.js` from the proxy and that tagged links produce a `nav_clicked` event. Only the root HTML includes the production loader. The bookmark redirect and local previews send no analytics. All other assets match the local output byte for byte.

## Before publishing

1. Review the source changes, including new modules. Run the following commands from the repository root.

   ```sh
   git status --short --untracked-files=all
   git diff --check
   git diff --cached --name-only
   git ls-files --cached --ignored --exclude-standard
   node --test *.test.mjs clock/*.test.mjs seasons/*.test.mjs
   node tools/prepare-site.mjs
   ```

2. Check that the source revision includes every file named in [the preparation script](../tools/prepare-site.mjs), the script itself, tests and documentation. Keep private notes, agent instructions, settings and generated output out of Git. Ignore rules do not untrack files already committed.
3. Confirm that the planned traffic and use fit [Open-Meteo’s free API terms](https://open-meteo.com/en/terms). The free endpoints are for non-commercial use and have request limits. Review the [data credits](https://open-meteo.com/en/licence) before changing the data or presentation.
4. Review the isolated site before pushing to `main`. Keep the publication path set to `dist/` to exclude tests, documentation and local files.

## Check the isolated preview

```sh
python3 -m http.server 8776 --bind 127.0.0.1 --directory dist
```

Open [the release preview](http://127.0.0.1:8776/). Rebuild after any source change. Compare the output with the asset list. The preparation script refuses unexpected files instead of removing them.

| Check | Expected behavior |
| --- | --- |
| Homepage | Open / directly. Check that the clock loads, the city name opens search and the author links point to [the portfolio](https://eeshans.com/). |
| Bookmarks | Visit /clock/?city=seattle. Verify the redirect opens Seattle at the root. |
| Clock | Drag the rim, play through the year and return to today. Check the three landmarks and the Midtown distance comparison. Confirm no lesson or model modules load. |
| Location | Check a city outside the US and a leading-zero ZIP. Close the dialog with Escape. |
| Small screens | Check light and dark themes, keyboard focus, the search dialog, and long place names on a phone. Test Safari, Firefox and Chromium. |
| Missing data | A failed source must show an unavailable state or partial count. Check that the location selector and retry action still work. |

## After publishing

- Serve `.mjs` and `.js` with a JavaScript MIME type. Keep the relative directory structure intact. Hash navigation needs no path rewrite.
- Verify HTTPS access to the [weather and map providers](../README.md). Confirm that the site loads without snapshots or access to the repository root.
- Request the retired /script.js, /style.css, /charts.mjs, /notebook.mjs and /verification.mjs and expect 404 responses. The Worker still imports verification.mjs independently.
- Revalidate HTML and unversioned modules together to avoid mixing releases. Check the live site for blocked modules, missing assets and failed API requests. Verify that private repository paths return no files.
- Check the [workflow run](https://github.com/eeshansrivastava89/weather-app/actions/workflows/deploy.yml), HTTPS redirect and browser console. To roll back a faulty change, revert it on `main` and let the same workflow test and publish the fix.
