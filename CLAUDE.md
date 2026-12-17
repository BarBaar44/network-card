# Network Card: notes for working on this repo

Marketplace (formerly HACS) dashboard card (Lovelace) for the home network: internet throughput, DNS filtering by AdGuard Home, server load. Owner: BarBaar44 (Bb). Sister repos with the same conventions: [gardenview-house](https://github.com/BarBaar44/gardenview-house), [irrigation-card](https://github.com/BarBaar44/irrigation-card), [tesla-model3-card](https://github.com/BarBaar44/tesla-model3-card), [streetview-house](https://github.com/BarBaar44/streetview-house), [room-card](https://github.com/BarBaar44/room-card).

## Files

| File | Purpose |
|---|---|
| `network-card.js` | The whole card: plain custom element, no build step, no dependencies. `NC_DEFAULTS` holds the integration default entities and thresholds, `NC_COLORS` the colour variables, `ncScene` the drawing, `ncServer` a load tile's server, `ncSpark` the pop-up sparklines, `NetworkCardEditor` the visual editor. |
| `tests/network-card.test.js` | jsdom tests: texts, busy, warnings, missing and unavailable entities, picture states, redraws, reduced motion, statistics, actions, pop-up, config errors, editor round trips, nothing personal in defaults. `npm test`. |
| `hacs.json` | Manifest for the Home Assistant Marketplace. |
| `README.md` | User docs, also the Marketplace info page. Keep the option and role tables in sync with the code. |
| `CHANGELOG.md` | One `## vX.Y.Z` section per release; the Release workflow uses it as the release notes. |
| `shot.png` | README image (generic names and values), linked by absolute raw URL. |
| `network-card.yaml` | Minimal and full example configs (generic). |

## Rules to keep

* **Public repo: nothing personal.** No IP addresses, hostnames, domain names, household names or real entity ids beyond the integrations' own defaults in code, tests, docs or screenshots. Glances entity ids contain the host's IP, so they never go into defaults; the default load is only `sensor.load_1m`. Bb's real config stays in his Home Assistant.
* Read only: the card never calls services (a test checks it). Tap, hold and rows go through `hass-action` (more-info by default).
* Throughput uses a log scale from `NC_LOW` (0.01 Mbit/s) to `line_speed`: idle is 0.01 to 1 Mbit/s, a gigabit line peaks near 940. Never a linear scale.
* AdGuard counts are the integration's statistics period (rolling 24 h), not rates. Per-server blocked shares differ because of what each server is asked (Bb's second server also answers a mail server's spam-list lookups: slow and never blocked), not because filtering differs. The pop-up says so; `slow_above` is per server for that reason.
* Protection or filtering off is the one thing that must stand out: amber name row, amber line 2, dashed amber shield, the ad leaks into the house.
* Optional sensors (WAN latency, router CPU and memory) are disabled by default in the integration: show them only when they exist and have a value; unavailable just hides them. Missing entities hide their part; only configured-and-present entities that are unavailable warn (download, upload, a server's queries or protection).
* History: `recorder/statistics_during_period`, 5-minute `max` and `mean`, last 24 h, `units: { data_rate: "Mbit/s" }`, refreshed every 5 minutes. Empty or failing history must never break the card: the peak line and sparklines are simply not drawn.
* The picture is rebuilt only when its scene key changes (speed bucketed to 12 steps so the SMIL packet animations are not restarted every few seconds); the router screen text updates in place. Re-render only when one of the card's own entities changes.
* Reduced motion: no `animateMotion` (packets parked on the wire), no fan, blink or zap animation.
* Layout: 12 x 3 (184 px) with loads, 12 x 2 (120 px) without; picture 212 x 112; text in a container query with short forms below 150 px (at 360 px the text column is 124 px). Measure in a real browser (Playwright) at 360 and 520 px after any text or layout change. A stub `ha-card` must not set `display` inline.
* Visual editor (`ha-form`): fields show the defaults; only non-defaults are written; a cleared default entity is `null`; servers and loads are slots (`server_1..3`, `load_1..6`): a server slot with any entity and a load slot with an entity count; lists equal to the defaults are not written; unknown keys are kept.
* The whole file sits in one block scope so its top-level names cannot clash with sister cards loaded as classic scripts; `const VERSION` stays on its own line for the Release workflow.

## Releasing

1. Changes go through a pull request; Bb merges.
2. Bump `VERSION`, add the CHANGELOG section in the PR that is meant to become a release.
3. The owner pushes the `vX.Y.Z` tag. **Never tag or release without the owner's explicit go.** Claude sessions cannot push tags or create releases anyway.
