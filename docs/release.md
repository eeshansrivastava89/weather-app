# Static site release checklist

[Weather, Statistically](../README.md) can run on a static HTTPS host. No backend, scheduled collector, deployment credentials or package installation is needed to prepare the files locally.

## Before publishing

1. Review the source changes, including new modules. Run the following commands from the repository root.

   ```sh
   git status --short --untracked-files=all
   git diff --check
   git diff --cached --name-only
   git ls-files --cached --ignored --exclude-standard
   node --test *.test.mjs
   node tools/prepare-site.mjs
   ```

2. Check that the source revision includes every file named in [the preparation script](../tools/prepare-site.mjs), the script itself, tests and documentation. Keep private notes, agent instructions, settings and generated output out of Git. Ignore rules do not untrack files already committed.
3. Confirm that the planned traffic and use fit [Open-Meteo’s free API terms](https://open-meteo.com/en/terms). The free endpoints are for non-commercial use and have request limits. Review the [data credits](https://open-meteo.com/en/licence) and [Meteostat sample attribution](https://meteostat.net/docs/license) before changing the data or presentation.
4. Select a hosting destination and confirm approval to publish. Use **only the contents of `dist/`** as the site. Publishing the repository root could expose local notes, notebooks, tests or settings. Versioning the source and publishing a website are separate actions.

## Check the isolated preview

```sh
python3 -m http.server 8776 --bind 127.0.0.1 --directory dist
```

Open [the release preview](http://127.0.0.1:8776/). Rebuild after any source change. The output has ten files including the linked sample CSV. The preparation script refuses unexpected files instead of removing them.

| Check | Expected behavior |
| --- | --- |
| Navigation | Open all five pages and Sources & methods. Reload a hash route. The author links in the header and footer open [Eeshan’s portfolio](https://eeshans.com/). |
| Location | Open the city selector by its name and chevron on each page. Check keyboard focus after Escape. Try a city outside the US and a leading-zero US ZIP. Change places during loading. Old responses must never replace the new place. |
| Today and Forecast | Use the wheel with the arrow keys. Change units. Select a forecast day and verify that the date, highlighted median and daily details agree. |
| Accuracy | Time a fresh visit separately from a repeat visit. Check both NOAA products and the matched count. Leave partway through and return to verify that only unfinished batches resume. Switch cities and return on the same UTC day. A completed GEFS check should need no new GEFS requests. Reload to verify a fresh lookup. Provider latency varies. |
| Learn and Models | Make a guess, select the seven-day rule, change the sample size, adjust the correlation and continue to Models. Verify that the selected model follows the lesson. |
| Small screens | Check light and dark themes, keyboard focus, the search dialog, and long place names on a phone. Test Safari, Firefox and Chromium. |
| Missing data | A failed source must show an unavailable state or partial count. The sample CSV must never replace live data. |

## On the chosen host

- Serve `.mjs` and `.js` with a JavaScript MIME type. Keep the relative directory structure intact. Hash navigation needs no path rewrite.
- If the host restricts outgoing browser requests, allow the HTTPS origins used by [live.mjs](../live.mjs) and [verification.mjs](../verification.mjs). The [Dynamical.org point API](https://dynamical.org/api/) needs cross-origin JSON POST and preflight requests. On rate limits, respect the provider’s retry interval.
- Revalidate HTML and unversioned modules together to avoid mixing releases. Check the live site for blocked modules, missing assets and failed API requests. Verify that private repository paths return no files.
- For a new release, retain the previous tested site output until the new one passes these checks.
