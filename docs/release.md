# Weather release checklist

[Weather, Statistically](https://weather.eeshans.com/) publishes from `main` through [GitHub Actions](../.github/workflows/deploy.yml). Each push runs the tests, prepares 11 public files in `dist/` and uploads that directory to GitHub Pages. A failed build leaves the current deployment in place.

GitHub Pages uses the GitHub Actions source and the custom domain `weather.eeshans.com`. Cloudflare hosts a DNS-only CNAME for `weather` pointing to `eeshansrivastava89.github.io`. GitHub handles the TLS certificate. DNS credentials stay out of the workflow.

## Shared archive

GitHub Actions deploys the browser files only. The archive uses the standalone `weather-archive` Worker at `weather-api.eeshans.com`. Its bindings, custom domain and SQLite Durable Object migrations are in [wrangler.jsonc](../wrangler.jsonc). The private Standard R2 bucket is `weather-eeshans-cache`. The analytics proxy is separate.

1. Run the tests below. For changes to the Worker or its imports, run `wrangler deploy --dry-run --config wrangler.jsonc` from the repository root using an installed Wrangler CLI. Review the two Durable Objects, bucket binding and domain. Never upload the repository as static assets.
2. Verify the bucket's [30-day expiration rule](../worker/lifecycle.json) with `cloudflare r2 buckets lifecycle get weather-eeshans-cache`. The write coordinator reserves up to 200 MB and 20,000 writes per UTC day. A full write budget still returns fresh data. These limits cover this app's writes only. Check [R2 usage and pricing](https://developers.cloudflare.com/r2/pricing/) and [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/pricing/) at the account level.
3. Deploy a compatible API first with `wrangler deploy --config wrangler.jsonc` using an authenticated account. Keep prior routes working during browser rollout. Version cache keys when data semantics change. Record the Worker version for rollback. No Cloudflare credential belongs in the browser or Git.
4. Test from the production origin. The clock uses history only. For Worker changes, inspect the five GET routes under `/v1/` for `history`, `climate`, `gefs`, `reference` and `previous`. The Worker accepts exact date windows and a fixed product per route. The Origin check restricts browser access but is not authentication. A new location still consumes upstream quota. Cached reads remain available during provider throttling.
5. Check `X-Weather-Cache` and `X-Weather-Fetched` with browser caching disabled. Expect MISS for a new dataset, JOIN for concurrent readers, HIT on reuse, UPDATE for an incremental history refresh and BYPASS for uncached results. Compare responses across independent browser contexts. A partial result should show the matched count. Retry-After applies to that dataset.
6. Publish the client through main after the Worker passes. If the API fails, use Wrangler's deployment history to roll back to a compatible version. Keep the bucket and bindings intact.

## Analytics

The workflow reads `PUBLIC_POSTHOG_KEY` and `PUBLIC_POSTHOG_HOST` from repository secrets during the build. These are public browser values and will be visible in production HTML. Never use a personal API key. The proxy is `https://api-v2.eeshans.com`. Repository variables set `PUBLIC_ENABLE_ANALYTICS=true`, `PUBLIC_POSTHOG_UI_HOST=https://us.posthog.com` and `PUBLIC_ANALYTICS_ALLOWED_HOSTS=weather.eeshans.com`. The build rejects unexpected hosts or missing project keys when enabled.

Verify that the production browser loads `/static/array.js` from the proxy and that tagged links produce a `nav_clicked` event. Only the root HTML includes the production loader. The bookmark redirect and local previews send no analytics. The other 10 files match the local output byte for byte.

## Before publishing

1. Review the source changes, including new modules. Run the following commands from the repository root.

   ```sh
   git status --short --untracked-files=all
   git diff --check
   git diff --cached --name-only
   git ls-files --cached --ignored --exclude-standard
   node --test *.test.mjs clock/*.test.mjs
   node tools/prepare-site.mjs
   ```

2. Check that the source revision includes every file named in [the preparation script](../tools/prepare-site.mjs), the script itself, tests and documentation. Keep private notes, agent instructions, settings and generated output out of Git. Ignore rules do not untrack files already committed.
3. Confirm that the planned traffic and use fit [Open-Meteo’s free API terms](https://open-meteo.com/en/terms). The free endpoints are for non-commercial use and have request limits. Review the [data credits](https://open-meteo.com/en/licence) before changing the data or presentation.
4. Review the isolated site before pushing to `main`. Keep the publication path set to `dist/` to exclude tests, documentation and local files.

## Check the isolated preview

```sh
python3 -m http.server 8776 --bind 127.0.0.1 --directory dist
```

Open [the release preview](http://127.0.0.1:8776/). Rebuild after any source change. The output has 11 files. The preparation script refuses unexpected files instead of removing them.

| Check | Expected behavior |
| --- | --- |
| Homepage | Open / directly. Check that the clock loads, the city name opens search and the author links point to [the portfolio](https://eeshans.com/). |
| Bookmarks | Visit /clock/?test=1#experiment. Verify the URL becomes /?test=1#experiment and the five models are visible. |
| Lesson | Drag the rim, make a prediction, change models and horizons, inspect a day and open the matching Python. |
| Location | Check a city outside the US and a leading-zero ZIP. Close the dialog with Escape. |
| Small screens | Check light and dark themes, keyboard focus, the search dialog, and long place names on a phone. Test Safari, Firefox and Chromium. |
| Missing data | A failed source must show an unavailable state or partial count. Check that the location selector and retry action still work. |

## After publishing

- Serve `.mjs` and `.js` with a JavaScript MIME type. Keep the relative directory structure intact. Hash navigation needs no path rewrite.
- Verify HTTPS access to the weather and location providers in [live.mjs](../live.mjs) and to `weather-api.eeshans.com/v1/history`. Confirm that the site loads without /clock/data/ snapshots.
- Request the retired /script.js, /style.css, /charts.mjs, /notebook.mjs and /verification.mjs and expect 404 responses. The Worker still imports verification.mjs independently.
- Revalidate HTML and unversioned modules together to avoid mixing releases. Check the live site for blocked modules, missing assets and failed API requests. Verify that private repository paths return no files.
- Check the [workflow run](https://github.com/eeshansrivastava89/weather-app/actions/workflows/deploy.yml), HTTPS redirect and browser console. To roll back a faulty change, revert it on `main` and let the same workflow test and publish the fix.
