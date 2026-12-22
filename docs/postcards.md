# Does a postcard bring someone else to the clock?

The strongest signal is a three-visitor chain. A shares a postcard. B opens it, enters the clock, explores another city and shares a new card for a different city. C opens that card. Count this once per original link and B session, even if several people open B’s card. A opening a reply does not establish third-visitor reach.

## What the clock measures

| Event | Evidence |
| --- | --- |
| `postcard_created` | The visitor opens Postcard from the clock and the artwork is visible. |
| `postcard_download_requested` | The PNG is ready and the browser receives a download request. Saving to disk is unobservable. |
| `postcard_share_requested` | A tap generates a fresh random UUID v4. A native attempt and its clipboard fallback use one ID. |
| `postcard_shared` | The native share promise resolves or the clipboard write succeeds. Cancellations, denied copies and manual selections do not qualify. This cannot prove delivery. |
| `postcard_received` | A tagged link renders a visible card. Require a matching successful share by a different visitor in the report. |
| `postcard_to_clock` | The recipient explicitly leaves that card for the clock. |
| `postcard_city_explored` | After entering the clock, the recipient deliberately selects a different place with at least two usable days. Count once. |
| `postcard_reshared` | After entering the clock, the recipient successfully shares a card made from the clock. Direct forwarding counts only as a share. |

`orientation` and `kind` describe the artwork. `entry` distinguishes clock, link and browser history. `method` records native or copy. The clock compares places locally. Identical points or matching normalized city names within half a degree on both axes count as the same place. This approximates city boundaries. `relation` is same or other.

## Five measures

Filter to `$host = weather.eeshans.com` and exclude test traffic. Use one reporting window for all steps. Match `postcard_shared.share_id` to `postcard_received.share_id` across different PostHog `distinct_id` values. Count one open per link and recipient session. Group follow-ups by that visitor, `$session_id` and incoming ID. A subsequent share carries the incoming ID as `parent_share_id` and its own new `share_id`. A single-person funnel cannot join the two sides.

| Measure | Numerator | Denominator |
| --- | --- | --- |
| Creation rate | Ready sessions that create a card | Sessions with `clock_ready`, including clocks loaded behind postcards |
| Share rate | Creator sessions with a successful share from the clock | Creator sessions |
| Opens per shared link | Matched opens | Unique successful links, including forwards |
| Exploration rate | Matched opens followed by entry and another city | Matched opens |
| Recipient-to-creator rate | Matched opens followed by entry and creation | Matched opens |

Use `sharedNewCard` for onward shares after creation, `sharedDifferentCityCard` for those after exploration with `relation = other`, and `reachedThirdVisitor` for the chain above. Each counts qualifying incoming opens. Downloads are a separate outcome. Do not add legacy `print_viewed` or `export_requested` to these counts.

## Reproduce the report

Run `node tools/test-experience.cjs --postcards /tmp/weather-postcards` after the [local build](../README.md#tests-and-static-build). Isolated profiles exercise the production event filter against a mock SDK and simulated device actions. The two JSON reports contain scripted counts only.

For a separately approved live check, use a private JSON array of PostHog rows for `clock_ready` and the eight events above. Include `event`, `distinct_id` and a `properties` object containing `$host`, `$session_id`, and, where present, `share_id`, `parent_share_id`, `entry` and `relation`. Keep exports outside the repository. Run `node tools/postcard-report.mjs /path/to/events.json`. The [report](../tools/postcard-report.mjs) reads locally and prints aggregates. Missing denominators yield `null`. Opens per link can exceed one. Events can arrive out of order. A share or open outside the window will leave a partial chain.

## Privacy and limits

The random ID identifies one share attempt. It encodes no person or location. The link contains the public place and date needed to redraw the card. Analytics receives the ID, fixed categories and SDK session and visitor fields. The filter replaces the URL with the site root and drops place, coordinates, search text and selected date. Treat event rows as pseudonymous. Different browsers can represent the same person.

The clock removes the ID from the address bar when it renders the card. Incoming attribution lives in memory until another link, a reload, session reset or 30 minutes of inactivity. To suppress recent self-opens the browser keeps up to 32 outgoing IDs and timestamps, pruning entries aged 30 minutes on the next access. Blocked storage limits this check to memory.

Missing IDs, unavailable artwork, blocked analytics and unconfirmed manual copies can leave gaps. Screenshots and separately shared PNGs have no attribution. Count an open as a visible render. It cannot establish that the recipient read or understood the story.
