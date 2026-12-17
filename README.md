# Network Card

A Home Assistant dashboard card for the home network: internet speed, DNS filtering by AdGuard Home and the load of a few servers, drawn as a small colourful scene. Packets ride a fibre cable from the internet through the router into the house, the AdGuard shields bounce the ads into a bin, and a little server per machine spins its fan with its load.

![Network Card](https://raw.githubusercontent.com/BarBaar44/network-card/main/shot.png)

One JavaScript file, no dependencies, no charting library, no card_mod. Read only: the card calls no services.

## What it shows

| Part | Shows |
|---|---|
| Name row | The name, `· busy` while download or upload is above `busy_above` % of `line_speed`. A warning replaces it (amber), with `+N` when there are more: `AdGuard 2 unprotected`, `AdGuard 1 filtering off`, `Internet sensor unavailable`, `AdGuard 2 unavailable`, `AdGuard 2 slow · 1.8 s`, `WAN latency 84 ms` |
| Big number | Download now ↓ and upload ↑ in Mbit/s. Without internet sensors: the blocked share |
| Line 1 | `Peak 936 at 09:14`: the highest 5-minute maximum of the last 24 h (long-term statistics), and `ping 12 ms` (average of the WAN latency sensors). Hidden while there is no history and no latency sensor |
| Line 2 | `3.3 % ads blocked · 24 h`, amber while a server's protection or filtering is off |
| Line 3 | `2,312 of 68,104 queries` |
| Load row | One small server per `loads` entry with its load average. The fan spins faster with the load; above `load_above` (or the entry's `warn_above`) the tile turns amber |

Narrow cards use short forms (`Peak 936`, `3.3 % blocked`, `2,312 of 68k`).

### The picture

| Part | Shows |
|---|---|
| Packets | Blue down, purple up. More and faster on a log scale from 0.01 Mbit/s to the line speed, so a quiet line trickles and a busy one streams |
| Router | The download speed on its screen; the port LED blinks faster with traffic |
| Shields | One per AdGuard server (up to three). Green with a tick when protected; amber, dashed, with a cross when protection or filtering is off (and the ad slips through into the house); grey with `?` when unavailable; a small clock when slow |
| Bin | Fills with the blocked share |
| House | Windows yellow while busy, purple while uploading |
| Sky | Day or night from `sun.sun`; a lightning bolt over the internet while the WAN latency is high |

All animation stops under the system's reduced motion setting.

### Why do the servers' blocked shares differ?

All counts are AdGuard Home's own statistics period (usually the last 24 h), not live rates. Servers with the same blocklists can still show very different shares: a server that also answers lookups that are never blocked (for example a mail server checking spam lists) gets a lower share and a higher average response time. The details pop-up says so. For such a server, give it its own `slow_above`.

## Using it

| Do | Result |
|---|---|
| Tap the picture or the text | `tap_action` (default: the card's details pop-up: download, upload, peak and a 24 h sparkline, latency and router load when available, the DNS totals and per server protection, filtering, queries, blocked share and response time, and each load with a 24 h sparkline; every row opens more-info) |
| Hold | `hold_action` (default: more-info of the download sensor) |
| Tap a server in the load row | more-info of its sensor |

## Install

Home Assistant 2026.11 and newer: Settings → Marketplace → Add from link → `https://github.com/BarBaar44/network-card` (type Dashboard), then Install and reload the browser. The resource is served from `/local/community/network-card/network-card.js`.

Older Home Assistant: HACS → three dots → Custom repositories → the same link, category Dashboard.

## Configuration

```yaml
type: custom:network-card
```

With the UniFi Network and AdGuard Home integrations and their default entity ids, that is all. Everything else is optional, in YAML or the visual editor. `null` switches a part off; a missing entity just hides its part; a misspelled option or role gives an error card.

| Option | Default | |
|---|---|---|
| `name` | `Home network` | |
| `line_speed` | `1000` | Mbit/s, top of the scale |
| `busy_above` | `30` | % of `line_speed` from which the line counts as busy |
| `slow_above` | `1000` | ms average processing time from which a DNS server counts as slow (per server: `slow_above` in its entry) |
| `latency_above` | `50` | ms WAN latency from which the card warns |
| `load_above` | `1` | load average from which a server's tile turns amber (per entry: `warn_above`) |
| `entities` | see below | |
| `servers` | two AdGuard Home servers, see below | up to 3; `[]` or `null`: none |
| `loads` | `[{ name: HA, entity: sensor.load_1m }]` | up to 6; `[]` or `null`: no load row |
| `tap_action` | details pop-up | any Home Assistant action |
| `hold_action` | `more-info` | |
| `colors` | | `down`, `up`, `warn`: any CSS colour |

### Entities

| Role | Default | |
|---|---|---|
| `download` | `sensor.dream_machine_pro_port_9_rx` | Mbit/s, the WAN port's receive rate |
| `upload` | `sensor.dream_machine_pro_port_9_tx` | Mbit/s |
| `latency_google` | `sensor.dream_machine_pro_google_wan_latency` | ms, optional (disabled by default in the integration) |
| `latency_cloudflare` | `sensor.dream_machine_pro_cloudflare_wan_latency` | ms, optional |
| `latency_microsoft` | `sensor.dream_machine_pro_microsoft_wan_latency` | ms, optional |
| `router_cpu` | `sensor.dream_machine_pro_cpu_utilisation_2` | %, optional, pop-up only |
| `router_memory` | `sensor.dream_machine_pro_memory_utilisation_2` | %, optional, pop-up only |
| `dns_queries` | `sensor.adguard_dns_queries` | total over all servers (a template sensor); without it the card adds up the servers |
| `dns_blocked` | `sensor.adguard_dns_queries_blocked` | same |
| `dns_ratio` | `sensor.adguard_dns_blocked` | %, same (else blocked / queries) |
| `sun` | `sun.sun` | day or night picture |

Your WAN port may have another number: look for the `_rx` and `_tx` sensors of your gateway's WAN port.

### Servers

Each entry: `name` and any of these entities, plus an optional `slow_above` (ms).

| Key | AdGuard Home default (first server; the second adds `_2`) |
|---|---|
| `queries` | `sensor.adguard_home_dns_queries` |
| `blocked` | `sensor.adguard_home_dns_queries_blocked` |
| `ratio` | `sensor.adguard_home_dns_queries_blocked_ratio` |
| `speed` | `sensor.adguard_home_average_processing_speed` |
| `protection` | `switch.adguard_home_protection` |
| `filtering` | `switch.adguard_home_filtering` |

### Loads

Each entry: `name`, `entity` (a load average sensor, e.g. from System Monitor or Glances), optional `color` (the server's front) and `warn_above`.

```yaml
type: custom:network-card
line_speed: 1000
servers:
  - name: AdGuard 1
    queries: sensor.adguard_home_dns_queries
    blocked: sensor.adguard_home_dns_queries_blocked
    ratio: sensor.adguard_home_dns_queries_blocked_ratio
    speed: sensor.adguard_home_average_processing_speed
    protection: switch.adguard_home_protection
    filtering: switch.adguard_home_filtering
  - name: AdGuard 2
    slow_above: 3000
    queries: sensor.adguard_home_dns_queries_2
    blocked: sensor.adguard_home_dns_queries_blocked_2
    ratio: sensor.adguard_home_dns_queries_blocked_ratio_2
    speed: sensor.adguard_home_average_processing_speed_2
    protection: switch.adguard_home_protection_2
    filtering: switch.adguard_home_filtering_2
loads:
  - name: HA
    entity: sensor.load_1m
  - name: Server 1
    entity: sensor.server_1_cpu_load
    warn_above: 4
grid_options:
  columns: 12
  rows: 3
```

## History

The peak and the sparklines come from Home Assistant's long-term statistics (`recorder/statistics_during_period`, 5-minute max and mean, last 24 h), refreshed every 5 minutes. Sensors need a `state_class` to have statistics. New sensors have little or no history yet: those parts are simply not drawn until there is some.

## Size

Sections view: 12 columns by 3 rows (184 px) with the load row, 2 rows (120 px) without. Masonry: full width works; below 300 px the picture is hidden.

## Development

`npm install`, then `npm test` (jsdom). The card file is used as is; there is no build step.

MIT licence.
