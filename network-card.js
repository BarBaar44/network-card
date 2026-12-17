/*
 * Network Card
 * A Lovelace card for the home network: internet throughput, DNS filtering by
 * one or more AdGuard Home servers, and the load of a few servers. A small
 * colourful drawing shows the line: packets ride a fibre cable from the
 * internet through the router into the house, the AdGuard shields bounce the
 * ads into a bin, and a little server per machine spins its fan with its load.
 * Text: speed now, peak of the last 24 h, blocked share and counts, warnings.
 * Tap opens a details pop-up with per-server numbers and short history.
 *
 * Read only: the card calls no services. Tap and hold go through Home
 * Assistant's own action handler (hass-action); history comes from the
 * recorder's long-term statistics (recorder/statistics_during_period).
 *
 * https://github.com/BarBaar44/network-card  (MIT)
 */

// Everything sits in one block so the top-level names cannot clash with the
// sister cards when the files are loaded as classic scripts.
{
const VERSION = "0.1.0";

const NC_HOLD_MS = 500;
const NC_MOVE_PX = 8;
const NC_STATS_MS = 5 * 60000; // statistics refresh
const NC_DAY_MS = 24 * 3600000;
const NC_LOW = 0.01; // Mbit/s, bottom of the log scale
const NC_MAX_SERVERS = 3;
const NC_MAX_LOADS = 6;

const NC_SERVER_ROLES = ["queries", "blocked", "ratio", "speed", "protection", "filtering"];

/* Defaults: the entity ids the UniFi Network and AdGuard Home integrations
   create, so an empty config works for most setups. */
const NC_DEFAULTS = {
  name: "Home network",
  line_speed: 1000, // Mbit/s
  busy_above: 30, // % of line_speed
  slow_above: 1000, // ms, average DNS processing time
  latency_above: 50, // ms, WAN latency
  load_above: 1, // load average
  entities: {
    download: "sensor.dream_machine_pro_port_9_rx",
    upload: "sensor.dream_machine_pro_port_9_tx",
    latency_google: "sensor.dream_machine_pro_google_wan_latency",
    latency_cloudflare: "sensor.dream_machine_pro_cloudflare_wan_latency",
    latency_microsoft: "sensor.dream_machine_pro_microsoft_wan_latency",
    router_cpu: "sensor.dream_machine_pro_cpu_utilisation_2",
    router_memory: "sensor.dream_machine_pro_memory_utilisation_2",
    dns_queries: "sensor.adguard_dns_queries",
    dns_blocked: "sensor.adguard_dns_queries_blocked",
    dns_ratio: "sensor.adguard_dns_blocked",
    sun: "sun.sun",
  },
  servers: [
    {
      name: "AdGuard 1",
      queries: "sensor.adguard_home_dns_queries",
      blocked: "sensor.adguard_home_dns_queries_blocked",
      ratio: "sensor.adguard_home_dns_queries_blocked_ratio",
      speed: "sensor.adguard_home_average_processing_speed",
      protection: "switch.adguard_home_protection",
      filtering: "switch.adguard_home_filtering",
    },
    {
      name: "AdGuard 2",
      queries: "sensor.adguard_home_dns_queries_2",
      blocked: "sensor.adguard_home_dns_queries_blocked_2",
      ratio: "sensor.adguard_home_dns_queries_blocked_ratio_2",
      speed: "sensor.adguard_home_average_processing_speed_2",
      protection: "switch.adguard_home_protection_2",
      filtering: "switch.adguard_home_filtering_2",
    },
  ],
  loads: [{ name: "HA", entity: "sensor.load_1m" }],
};

/* colors key -> CSS variable and default. */
const NC_COLORS = {
  down: ["--nc-down", "var(--blue-color, #2196f3)"],
  up: ["--nc-up", "var(--purple-color, #9c27b0)"],
  warn: ["--nc-warn", "var(--amber-color, #ffc107)"],
};
const NC_LOAD_PALETTE = ["#4fc3f7", "#81c784", "#ffb74d", "#ba68c8", "#f06292", "#4db6ac"];

const NC_BAD = ["unknown", "unavailable", "none", ""];
const NC_ENTITY_RE = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const ncNum = (v) => (v === undefined || v === null || v === "" || isNaN(Number(v)) ? null : Number(v));
const ncKey = (v) => String(v == null ? "" : v).trim().toLowerCase();
const ncF = (n) => (Math.round(n * 100) / 100).toString();
const ncEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ncClamp = (v, a, b) => Math.max(a, Math.min(b, v));
/* Position 0..1 on the log scale from 0.01 Mbit/s to the line speed. */
const ncLog = (v, line) => (v == null ? 0 : ncClamp(Math.log10(Math.max(v, NC_LOW) / NC_LOW) / Math.log10(line / NC_LOW), 0, 1));
const ncRate = (v) => (v == null ? "–" : v >= 10 ? String(Math.round(v)) : v >= 1 ? v.toFixed(1) : v.toFixed(2));
const ncMs = (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const ncSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let ncUid = 0;

/* ------------------------------------------------------------------------ */
/* The drawing                                                              */
/* ------------------------------------------------------------------------ */

const NC_W = 212;
const NC_CABLE = "M38 42 C 38 66, 44 70, 58 70 L 160 70";
const NC_CABLE_UP = "M160 70 L 58 70 C 44 70, 38 66, 38 42";

/*
 * The picture as SVG markup for one state, 212 x 112:
 * { uid, night, wire, live, k, busy, upk, upActive, lat, servers: [{ off, slow, na }], dns, fill, still }
 * k and upk: download and upload on the log scale (0..1). still: no animation.
 * Line art like the sister cards (#111 outlines) in colour: sky, grass, a yellow
 * fibre cable, the router, one AdGuard-green shield per server, a bin for the
 * blocked ads and a brick house.
 */
function ncScene(o) {
  const W = NC_W;
  const u = o.uid;
  const night = o.night;
  let p = "";
  // sky and grass, clipped to a rounded picture
  p += `<defs><linearGradient id="${u}-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${night ? "#1a2a4a" : "#bfe3fb"}"/><stop offset="1" stop-color="${night ? "#2c3e63" : "#e8f5fe"}"/></linearGradient>`;
  p += `<clipPath id="${u}-c"><rect width="${W}" height="112" rx="10"/></clipPath><clipPath id="${u}-b"><path d="M124 84 L127 102 L145 102 L148 84Z"/></clipPath></defs>`;
  p += `<g clip-path="url(#${u}-c)"><rect width="${W}" height="112" fill="url(#${u}-sky)"/>`;
  if (night) {
    for (const [x, y] of [[70, 10], [96, 20], [120, 8], [150, 16], [176, 9]]) p += `<circle cx="${x}" cy="${y}" r=".9" fill="#fff"/>`;
    p += `<path d="M${W - 18} 10 a8 8 0 1 0 7 11 a6 6 0 1 1 -7 -11Z" fill="#e8eef2" stroke="#111" stroke-width=".8"/>`;
  } else {
    p += `<circle cx="${W - 18}" cy="16" r="7" fill="#ffd54f" stroke="#111" stroke-width=".8"/>`;
  }
  p += `<path d="M0 96 Q 60 90 110 95 T ${W} 93 V112 H0Z" fill="${night ? "#2e5d34" : "#8bc34a"}" stroke="#111" stroke-width="1"/></g>`;

  // the internet
  p += `<path d="M14 40 a10 10 0 0 1 4 -19 a13 13 0 0 1 24 -6 a10 10 0 0 1 16 10 a8 8 0 0 1 -2 15Z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/>`;
  p += `<text x="35" y="34" font-size="7" font-family="Roboto,sans-serif" font-weight="700" text-anchor="middle" fill="#1e88e5">WWW</text>`;
  if (o.lat) p += `<path class="zap" d="M50 13 l3 -6 l2 4 l3 -6" fill="none" stroke="#ffc107" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;

  // fibre cable: yellow jacket, grey when the line has no data
  p += `<path d="${NC_CABLE}" fill="none" stroke="#111" stroke-width="5.4" stroke-linecap="round"/>`;
  p += `<path d="${NC_CABLE}" fill="none" stroke="${!o.live ? "#bdbdbd" : o.busy ? "#ffeb3b" : "#fdd835"}" stroke-width="3" stroke-linecap="round"/>`;

  // packets: blue down to the house, purple up; more and faster on a log scale
  if (o.live) {
    const n = Math.round(1 + o.k * 6);
    const dur = 3.4 - o.k * 2.4;
    const upN = Math.max(1, Math.round(1 + o.upk * 3));
    const upDur = 4.4 - o.upk * 3;
    const down = ["#29b6f6", "#42a5f5", "#26c6da"];
    const up = ["#ab47bc", "#ec407a"];
    const pk = (col, r, path, d, i, count) => (o.still
      ? ""
      : `<circle class="pk" r="${r}" fill="${col}" stroke="#111" stroke-width=".6"><animateMotion dur="${ncF(d)}s" begin="${ncF(-d * i / count)}s" repeatCount="indefinite" path="${path}"/></circle>`);
    for (let i = 0; i < n; i++) p += pk(down[i % 3], 2.6, NC_CABLE, dur, i, n);
    for (let i = 0; i < upN; i++) p += pk(up[i % 2], 2, NC_CABLE_UP, upDur, i, upN);
    if (o.still) {
      // reduced motion: packets parked on the wire
      [118, 138, 152].slice(0, Math.min(3, n)).forEach((x, i) => { p += `<circle class="pk" cx="${x}" cy="70" r="2.6" fill="${down[i % 3]}" stroke="#111" stroke-width=".6"/>`; });
      p += `<circle class="pk" cx="50" cy="70" r="2" fill="${up[0]}" stroke="#111" stroke-width=".6"/>`;
    }
  }

  // router: 1U box, screen with the speed, port LEDs (port blinks with traffic)
  if (o.wire) {
    p += `<path d="M60 62 L66 57 L112 57 L106 62Z" fill="#eceff1" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/>`;
    p += `<path d="M106 62 L112 57 L112 73 L106 78Z" fill="#90a4ae" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/>`;
    p += `<rect x="60" y="62" width="46" height="16" fill="#cfd8dc" stroke="#111" stroke-width="1.3"/>`;
    p += `<rect x="63" y="65" width="9" height="10" rx="1" fill="#0d1b2a"/>`;
    p += `<text class="scr" x="67.5" y="72.5" font-size="5" font-family="Roboto,sans-serif" text-anchor="middle" fill="#4fc3f7"></text>`;
    const led = ["#66bb6a", "#29b6f6", "#66bb6a", "#ffa726", "#66bb6a", "#29b6f6", "#ab47bc", "#66bb6a"];
    for (let i = 0; i < 8; i++) {
      const x = 75 + i * 3.6;
      const port = i === 7;
      p += `<rect x="${ncF(x)}" y="67" width="2.8" height="3" fill="#37474f"/>`;
      p += `<rect${port && o.live && !o.still ? ` class="blink" style="--nc-bs:${ncF(1.2 - o.k)}s"` : ""} x="${ncF(x)}" y="71.5" width="2.8" height="1.4" fill="${port && !o.live ? "#757575" : led[i]}"/>`;
    }
  }

  // AdGuard shields on posts, the bin underneath
  const svs = o.servers.slice(0, NC_MAX_SERVERS);
  const xs = svs.length === 1 ? [139] : svs.length === 2 ? [128, 150] : [116, 134, 152];
  if (o.dns) {
    const fill = ncClamp((o.fill || 0) / 6, 0, 1);
    p += `<path d="M124 84 L127 102 L145 102 L148 84Z" fill="#4db6ac" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/>`;
    const top = 102 - 18 * fill;
    const ads = [[127, 97, "#e53935"], [133, 99, "#ff9800"], [139, 96, "#ec407a"], [130, 93, "#ab47bc"], [137, 92, "#fdd835"], [142, 90, "#e53935"], [128, 88, "#ff9800"], [136, 86, "#ec407a"]];
    for (const [x, y, c] of ads) if (y > top - 2) p += `<rect class="ad" clip-path="url(#${u}-b)" x="${x}" y="${y}" width="6" height="4.5" rx=".8" fill="${c}" stroke="#111" stroke-width=".5"/>`;
    for (const x of [130, 136, 142]) p += `<line x1="${x}" y1="88" x2="${x - 0.4}" y2="100" stroke="#00796b" stroke-width=".7" opacity=".6"/>`;
    p += `<rect x="122" y="81" width="28" height="3.5" rx="1" fill="#26a69a" stroke="#111" stroke-width="1.2"/>`;
  }
  svs.forEach((sv, i) => {
    const x = xs[i];
    const off = sv.off;
    p += `<line x1="${x}" y1="60" x2="${x}" y2="67" stroke="#111" stroke-width="1.3"/>`;
    p += `<g class="shield${off ? " off" : ""}${sv.na ? " na" : ""}" transform="translate(${x} 46)">`;
    p += `<path d="M0 -12 L10 -8 V1 C10 8 5 12 0 14 C-5 12 -10 8 -10 1 V-8Z" fill="${sv.na ? "#bdbdbd" : off ? "#ffe082" : "#68bc71"}" stroke="#111" stroke-width="1.3" stroke-linejoin="round"${off || sv.na ? ' stroke-dasharray="3 2"' : ""}/>`;
    p += `<path d="M0 -12 L10 -8 V1 C10 8 5 12 0 14Z" fill="#000" opacity=".12"/>`;
    if (sv.na) p += `<text y="4" font-size="10" font-family="Roboto,sans-serif" font-weight="700" text-anchor="middle" fill="#fff">?</text>`;
    else if (off) p += `<path d="M-4 -3 L4 5 M4 -3 L-4 5" stroke="#e65100" stroke-width="2.4" stroke-linecap="round"/>`;
    else p += `<path d="M-4.5 1 L-1 4.5 L5 -2.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`;
    if (sv.slow) p += `<g class="slow" transform="translate(9 -11)"><circle r="4.3" fill="#ffc107" stroke="#111" stroke-width=".8"/><path d="M0 -2.2 V0 L1.4 1" fill="none" stroke="#111" stroke-width="1" stroke-linecap="round"/></g>`;
    p += `</g>`;
  });
  // an ad on the wire: bounces off the first shield into the bin, or slips into the house when a shield is down
  if (o.dns && svs.length && o.live && !o.still) {
    const leak = svs.some((sv) => sv.off);
    const x0 = xs[0] - 4;
    const path = leak ? NC_CABLE : `M38 42 C 38 66, 44 70, 58 70 L ${x0} 70 Q ${x0 + 3} 58 132 72 L 136 90`;
    p += `<g class="adfly${leak ? " leak" : ""}"><rect x="-2.5" y="-2" width="5" height="4" rx=".8" fill="#e53935" stroke="#111" stroke-width=".6"/><animateMotion dur="${ncF((3.4 - o.k * 2.4) * 1.6)}s" begin="-0.4s" repeatCount="indefinite" path="${path}"/></g>`;
  }

  // the house: brick, terracotta roof; windows yellow while busy, purple while uploading
  const lit = o.busy ? "#ffd54f" : night ? "#ffcc80" : "#b3e5fc";
  p += `<path d="M162 58 L182 40 L202 58 V97 H162Z" fill="#d9907f" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/>`;
  for (let y = 62; y < 97; y += 5) p += `<line x1="162.6" y1="${y}" x2="201.4" y2="${y}" stroke="#ecc0b5" stroke-width=".5"/>`;
  p += `<path d="M157 61 L182 37 L207 61 L202 61 L182 43 L162 61Z" fill="#e2683c" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/>`;
  p += `<rect x="187" y="40" width="5" height="9" fill="#a1887f" stroke="#111" stroke-width="1"/>`;
  p += `<rect class="win" x="167" y="64" width="13" height="11" fill="${lit}" stroke="#111" stroke-width="1.3"/><line x1="173.5" y1="64" x2="173.5" y2="75" stroke="#111" stroke-width=".8"/>`;
  p += `<rect class="win" x="185" y="64" width="12" height="11" fill="${o.upActive ? "#ce93d8" : lit}" stroke="#111" stroke-width="1.3"/><line x1="191" y1="64" x2="191" y2="75" stroke="#111" stroke-width=".8"/>`;
  p += `<rect x="175" y="80" width="12" height="17" fill="#1e88e5" stroke="#111" stroke-width="1.2"/><circle cx="184.5" cy="89" r=".9" fill="#ffd54f"/>`;
  p += `<path d="M170 97 Q168 90 172 88 Q175 92 173 97Z M196 97 Q194 91 198 89 Q200 93 199 97Z" fill="#43a047" stroke="#111" stroke-width=".7"/>`;
  p += `<rect x=".5" y=".5" width="${W - 1}" height="111" rx="10" fill="none" stroke="#000" stroke-opacity=".15"/>`;
  return `<svg viewBox="0 0 ${W} 112" xmlns="http://www.w3.org/2000/svg">${p}</svg>`;
}

/* A small server: coloured front, a fan that spins with the load, a status LED. */
function ncServer(color) {
  return `<svg viewBox="0 0 34 40" xmlns="http://www.w3.org/2000/svg">
    <path d="M4 6 L9 2 L31 2 L26 6Z" style="fill:${ncEsc(color)}" stroke="#111" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="M26 6 L31 2 L31 34 L26 38Z" style="fill:${ncEsc(color)}" stroke="#111" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="M26 6 L31 2 L31 34 L26 38Z" fill="#000" fill-opacity=".25"/>
    <rect x="4" y="6" width="22" height="32" style="fill:${ncEsc(color)}" stroke="#111" stroke-width="1.2"/>
    <circle cx="15" cy="17" r="7" fill="#fff" stroke="#111" stroke-width="1"/>
    <g class="fan"><path d="M15 17 l0 -6 a3 3 0 0 1 2 4Z M15 17 l6 0 a3 3 0 0 1 -4 2Z M15 17 l0 6 a3 3 0 0 1 -2 -4Z M15 17 l-6 0 a3 3 0 0 1 4 -2Z" fill="#37474f"/></g>
    <circle cx="15" cy="17" r="1.3" fill="#111"/>
    <line x1="8" y1="29" x2="22" y2="29" stroke="#111" stroke-width=".8"/><line x1="8" y1="32" x2="22" y2="32" stroke="#111" stroke-width=".8"/>
    <circle class="led" cx="22" cy="10" r="1.4" fill="#66bb6a" stroke="#111" stroke-width=".4"/>
  </svg>`;
}

/* A sparkline of [{ t, v }] in a 100 x h box; log: on the line's log scale. */
function ncSpark(points, o) {
  const pts = points.filter((x) => x.v != null);
  if (pts.length < 3) return "";
  const h = 32;
  const t0 = pts[0].t;
  const span = Math.max(1, pts[pts.length - 1].t - t0);
  const max = o.log ? 1 : Math.max(o.min || 0, ...pts.map((x) => x.v));
  const y = (v) => h - 1.5 - (o.log ? ncLog(v, o.line) : max ? v / max : 0) * (h - 4);
  const xy = pts.map((x) => `${ncF((x.t - t0) / span * 100)},${ncF(y(x.v))}`);
  return `<svg class="spark" viewBox="0 0 100 ${h}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">`
    + `<path d="M0,${h} L${xy.join(" L")} L100,${h}Z" style="fill:${o.color}" opacity=".18"/>`
    + `<path d="M${xy.join(" L")}" fill="none" style="stroke:${o.color}" stroke-width="1.4" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
}

/* ------------------------------------------------------------------------ */
/* The card                                                                 */
/* ------------------------------------------------------------------------ */

const NC_STYLE = `
  :host {
${Object.values(NC_COLORS).map(([v, d]) => `    ${v}: ${d};`).join("\n")}
  }
  ha-card {
    height: 100%; box-sizing: border-box; overflow: hidden; container-type: inline-size;
    display: flex; flex-direction: column;
    user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent;
  }
  .top { flex: none; height: 120px; box-sizing: border-box; padding: 4px 12px 4px 4px; display: flex; align-items: center; gap: 8px; }
  .pic { flex: none; height: 112px; width: 212px; cursor: pointer; outline: none; }
  .pic svg { width: 100%; height: 100%; display: block; }
  @container (max-width: 299px) { .pic { display: none; } .top { padding-left: 12px; } }

  .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; container-type: inline-size; cursor: pointer; outline: none; }
  .txt:focus-visible, .pic:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; border-radius: 8px; }
  .name { font-size: 12px; line-height: 16px; color: var(--secondary-text-color); white-space: nowrap; display: flex; gap: 4px; min-width: 0; }
  .name .w { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .name .more { flex: none; }
  .name.busy { color: var(--nc-down); }
  .name.warn { color: var(--nc-warn); }
  .big { font-size: 28px; font-weight: 500; letter-spacing: -.5px; line-height: 32px; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
  .big small { font-size: 14px; font-weight: 400; letter-spacing: 0; color: var(--secondary-text-color); margin-left: 3px; }
  .big .up { font-size: 18px; letter-spacing: -.3px; margin-left: 6px; }
  .big .up small { font-size: 12px; margin-left: 1px; }
  .big.word { font-size: 21px; }
  .line { font-size: 12px; line-height: 16px; min-height: 16px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
  .line b { font-weight: 500; color: var(--primary-text-color); }
  .line.warn, .line.warn b { color: var(--nc-warn); }
  .line[hidden], .load[hidden] { display: none; }
  .sh { display: none; }
  @container (max-width: 150px) {
    .big { font-size: 26px; } .big .up { font-size: 16px; } .big .unit { display: none; } .big.word { font-size: 18px; }
    .lg { display: none; } .sh { display: inline; }
  }

  .load { flex: 1; min-height: 0; box-sizing: border-box; padding: 0 8px 8px; display: grid; grid-auto-columns: 1fr; grid-auto-flow: column; gap: 6px; }
  .ld { border-radius: 10px; min-width: 0; background: rgba(var(--rgb-primary-text-color, 127, 127, 127), .04); display: flex; align-items: center; gap: 6px; padding: 0 8px 0 5px; cursor: pointer; outline: none; }
  .ld:focus-visible { box-shadow: inset 0 0 0 2px var(--primary-color, #03a9f4); }
  .ld.hot { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--nc-warn) 55%, transparent); background: color-mix(in srgb, var(--nc-warn) 8%, transparent); }
  .ld.na { opacity: .5; }
  .ld svg { flex: none; width: 34px; height: 40px; overflow: visible; }
  .ld .t { min-width: 0; display: flex; flex-direction: column; }
  .ld .n { font-size: 12px; line-height: 16px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ld .v { font-size: 14px; line-height: 18px; font-weight: 500; color: var(--primary-text-color); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ld.hot .v { color: var(--nc-warn); }
  @container (max-width: 419px) { .ld { padding: 0 5px 0 3px; gap: 3px; } .ld svg { width: 20px; } }

  .fan { transform-box: fill-box; transform-origin: 50% 50%; animation: nc-spin var(--nc-fs, 2s) linear infinite; }
  @keyframes nc-spin { to { transform: rotate(360deg); } }
  .blink { animation: nc-blink var(--nc-bs, 1s) steps(2) infinite; }
  @keyframes nc-blink { 50% { opacity: .2; } }
  .zap { animation: nc-zap 1.4s ease-in-out infinite; }
  @keyframes nc-zap { 50% { opacity: .35; } }
  .ld.na .fan, .ld.idle .fan { animation: none; }

  dialog {
    border: none; padding: 0; width: min(440px, calc(100vw - 32px)); max-height: calc(100vh - 64px); box-sizing: border-box;
    border-radius: var(--ha-card-border-radius, 12px); background: var(--card-background-color, #fff); color: var(--primary-text-color);
    font-family: var(--paper-font-body1_-_font-family, inherit); overflow: auto; box-shadow: 0 8px 32px rgba(0,0,0,.35);
  }
  dialog:focus { outline: none; }
  dialog::backdrop { background: rgba(0,0,0,.5); }
  .dh { display: flex; align-items: center; gap: 8px; padding: 12px 8px 4px 16px; }
  .dh .t { flex: 1; font-size: 18px; font-weight: 500; }
  .dh button { width: 32px; height: 32px; padding: 0; border: none; border-radius: 10px; cursor: pointer; display: flex; align-items: center; justify-content: center; background: none; color: var(--primary-text-color); }
  .dh button ha-icon { --mdc-icon-size: 18px; width: 18px; height: 18px; display: flex; }
  .ds { padding: 0 8px 12px; }
  .ds h3 { font-size: 12px; font-weight: 500; color: var(--secondary-text-color); margin: 12px 8px 2px; display: flex; justify-content: space-between; gap: 8px; }
  .ds h3.warn { color: var(--nc-warn); }
  .row { display: flex; justify-content: space-between; gap: 12px; align-items: center; min-height: 36px; padding: 0 8px; border-radius: 8px; font-size: 14px; }
  .row[data-entity] { cursor: pointer; }
  .row[data-entity]:hover { background: var(--secondary-background-color, rgba(127,127,127,.1)); }
  .row span:first-child { color: var(--secondary-text-color); }
  .row span:last-child { color: var(--primary-text-color); font-variant-numeric: tabular-nums; text-align: right; }
  .row.warn span:last-child { color: var(--nc-warn); }
  .spark { display: block; width: calc(100% - 16px); height: 32px; margin: 2px 8px 4px; }
  .lrow .spark { flex: 1; width: auto; max-width: 160px; height: 24px; margin: 0 0 0 auto; }
  .note { font-size: 12px; line-height: 16px; color: var(--secondary-text-color); padding: 4px 8px 0; }

  @media (prefers-reduced-motion: reduce) {
    .fan, .blink, .zap { animation: none !important; }
  }
`;

class NetworkCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._uid = `nc${++ncUid}`;
    this._seen = Object.create(null);
    this._ids = [];
    this._stats = Object.create(null); // statistic id -> [{ t, max, mean }]
    this._statsTimer = null;
    this._statsBusy = false;
  }

  static getConfigElement() {
    return document.createElement("network-card-editor");
  }

  static getStubConfig() {
    return {};
  }

  getCardSize() {
    return this._config && this._config.loads.length ? 4 : 3;
  }

  getGridOptions() {
    const rows = this._config && this._config.loads.length ? 3 : 2;
    return { columns: 12, rows, min_columns: 6, min_rows: rows };
  }

  setConfig(config) {
    this._config = NetworkCard.parseConfig(config);
    this._applyColors(this._config.colors);
    const c = this._config;
    this._ids = [
      ...Object.values(c.entities),
      ...c.servers.flatMap((s) => NC_SERVER_ROLES.map((r) => s[r])),
      ...c.loads.map((l) => l.entity),
    ].filter(Boolean);
    this._seen = Object.create(null);
    this._stats = Object.create(null);
    this._statsKey = null;
    this._build();
    if (this._hass) {
      this._update();
      this._loadStats();
    }
  }

  /* Checks a config and fills in the defaults; throws on mistakes. */
  static parseConfig(config) {
    const c = config || {};
    const known = ["type", "name", "line_speed", "busy_above", "slow_above", "latency_above", "load_above", "entities", "servers", "loads",
      "tap_action", "hold_action", "colors", "grid_options", "layout_options", "view_layout", "visibility", "card_mod"];
    for (const k of Object.keys(c)) {
      if (!known.includes(k)) throw new Error(`Unknown option '${k}'. Known: ${known.slice(1, 13).join(", ")}`);
    }
    const isId = (v) => typeof v === "string" && NC_ENTITY_RE.test(v);
    const ent = c.entities == null ? {} : c.entities;
    if (typeof ent !== "object" || Array.isArray(ent)) throw new Error("entities must be a map, e.g. download: sensor.my_wan_rx");
    for (const [k, v] of Object.entries(ent)) {
      if (!(k in NC_DEFAULTS.entities)) throw new Error(`entities: unknown role '${k}'. Known: ${Object.keys(NC_DEFAULTS.entities).join(", ")}`);
      if (v !== null && !isId(v)) throw new Error(`entities.${k}: '${v}' is not an entity id (null switches it off)`);
    }
    const number = (k, min, max) => {
      const v = c[k] === undefined || c[k] === null ? NC_DEFAULTS[k] : ncNum(c[k]);
      if (v === null || v < min || v > max) throw new Error(`${k} must be a number from ${min} to ${max}`);
      return v;
    };
    const list = (key, max) => {
      const v = c[key] === undefined ? NC_DEFAULTS[key] : c[key] === null ? [] : c[key];
      if (!Array.isArray(v)) throw new Error(`${key} must be a list`);
      if (v.length > max) throw new Error(`${key}: at most ${max} entries`);
      return v;
    };
    const servers = list("servers", NC_MAX_SERVERS).map((s, i) => {
      if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error(`servers[${i}] must be a map with a name and entities`);
      for (const [k, v] of Object.entries(s)) {
        if (k === "name") continue;
        if (k === "slow_above") {
          if (v !== null && (ncNum(v) === null || ncNum(v) <= 0)) throw new Error(`servers[${i}].slow_above must be a number of ms`);
          continue;
        }
        if (!NC_SERVER_ROLES.includes(k)) throw new Error(`servers[${i}]: unknown key '${k}'. Known: name, slow_above, ${NC_SERVER_ROLES.join(", ")}`);
        if (v !== null && !isId(v)) throw new Error(`servers[${i}].${k}: '${v}' is not an entity id`);
      }
      const out = { name: s.name == null ? `Server ${i + 1}` : String(s.name), slow: ncNum(s.slow_above) };
      for (const r of NC_SERVER_ROLES) out[r] = s[r] || null;
      return out;
    });
    const loads = list("loads", NC_MAX_LOADS).map((l, i) => {
      if (!l || typeof l !== "object" || Array.isArray(l)) throw new Error(`loads[${i}] must be a map with a name and an entity`);
      for (const k of Object.keys(l)) {
        if (!["name", "entity", "color", "warn_above"].includes(k)) throw new Error(`loads[${i}]: unknown key '${k}'. Known: name, entity, color, warn_above`);
      }
      if (!isId(l.entity)) throw new Error(`loads[${i}].entity: '${l.entity}' is not an entity id`);
      if (l.warn_above != null && ncNum(l.warn_above) === null) throw new Error(`loads[${i}].warn_above must be a number`);
      return {
        name: l.name == null ? `Server ${i + 1}` : String(l.name),
        entity: l.entity,
        color: typeof l.color === "string" && l.color.trim() ? l.color.trim() : NC_LOAD_PALETTE[i % NC_LOAD_PALETTE.length],
        warn: ncNum(l.warn_above),
      };
    });
    if (c.colors != null && (typeof c.colors !== "object" || Array.isArray(c.colors))) throw new Error("colors must be a map, e.g. down: dodgerblue");
    for (const k of ["tap_action", "hold_action"]) {
      if (c[k] != null && (typeof c[k] !== "object" || Array.isArray(c[k]) || !c[k].action)) throw new Error(`${k} must be an action, e.g. action: more-info`);
    }
    return {
      name: c.name == null ? NC_DEFAULTS.name : String(c.name),
      line: number("line_speed", 1, 100000),
      busy: number("busy_above", 1, 100),
      slow: number("slow_above", 1, 600000),
      latency: number("latency_above", 1, 10000),
      loadWarn: number("load_above", 0.01, 1000),
      entities: { ...NC_DEFAULTS.entities, ...ent },
      servers,
      loads,
      tap_action: c.tap_action || null, // null: the card's own details pop-up
      hold_action: c.hold_action || { action: "more-info" },
      colors: c.colors || {},
    };
  }

  _applyColors(colors) {
    Object.keys(colors).forEach((k) => {
      if (!NC_COLORS[k]) console.warn(`network-card: unknown colors key "${k}". Known: ${Object.keys(NC_COLORS).join(", ")}`);
    });
    Object.entries(NC_COLORS).forEach(([k, [v]]) => {
      const val = typeof colors[k] === "string" && colors[k].trim() ? colors[k].trim() : null;
      if (val) this.style.setProperty(v, val);
      else this.style.removeProperty(v);
    });
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!this._config) return;
    let changed = first;
    for (const id of this._ids) {
      const s = hass.states[id];
      if (s !== this._seen[id]) {
        this._seen[id] = s;
        changed = true;
      }
    }
    if (changed) this._update();
    if (first) this._loadStats();
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    clearInterval(this._statsTimer);
    this._statsTimer = setInterval(() => this._loadStats(), NC_STATS_MS);
    if (this._hass && this._config) {
      this._update();
      this._loadStats();
    }
  }

  disconnectedCallback() {
    clearInterval(this._statsTimer);
    this._statsTimer = null;
  }

  _now() {
    return Date.now();
  }

  _still() {
    try {
      return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (_) {
      return false;
    }
  }

  /* ---- DOM, built once per config ---------------------------------------- */

  _build() {
    const c = this._config;
    this.shadowRoot.innerHTML = `
      <style>${NC_STYLE}</style>
      <ha-card>
        <div class="top">
          <div class="pic" role="button" tabindex="0"></div>
          <div class="txt" role="button" tabindex="0">
            <div class="name"></div>
            <div class="big"></div>
            <div class="line l1"></div>
            <div class="line l2"></div>
            <div class="line l3"></div>
          </div>
        </div>
        <div class="load"${c.loads.length ? "" : " hidden"}>
          ${c.loads.map((l, i) => `<div class="ld" data-i="${i}" role="button" tabindex="0">${ncServer(l.color)}<div class="t"><span class="n">${ncEsc(l.name)}</span><span class="v"></span></div></div>`).join("")}
        </div>
        <dialog tabindex="-1"></dialog>
      </ha-card>`;
    const $ = (s) => this.shadowRoot.querySelector(s);
    this._el = {
      card: $("ha-card"), pic: $(".pic"), txt: $(".txt"), name: $(".name"), big: $(".big"),
      l1: $(".l1"), l2: $(".l2"), l3: $(".l3"), load: $(".load"),
      loads: [...this.shadowRoot.querySelectorAll(".ld")], dialog: $("dialog"),
    };
    this._sceneKey = null;
    const e = this._el;
    this._bindPress(e.txt);
    this._bindPress(e.pic);
    e.loads.forEach((el, i) => {
      const open = () => this._run({ action: "more-info" }, "tap", c.loads[i].entity);
      el.addEventListener("click", open);
      el.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(); } });
    });
    e.dialog.addEventListener("click", (ev) => {
      if (ev.target === e.dialog) { this._closeDetails(); return; } // backdrop
      if (ev.target.closest && ev.target.closest(".close")) { this._closeDetails(); return; }
      const row = ev.target.closest && ev.target.closest("[data-entity]");
      if (row) {
        const id = row.getAttribute("data-entity");
        this._closeDetails();
        this._run({ action: "more-info" }, "tap", id);
      }
    });
    e.dialog.addEventListener("close", () => { this._detailsOpen = false; });
  }

  /* Tap and hold on the picture and text. */
  _bindPress(el) {
    let timer = null;
    let start = null;
    let held = false;
    const cancel = () => { clearTimeout(timer); timer = null; start = null; };
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== undefined && ev.button !== 0) return;
      held = false;
      start = { x: ev.clientX, y: ev.clientY };
      timer = setTimeout(() => { timer = null; held = true; this._run(this._config.hold_action, "hold"); }, NC_HOLD_MS);
    });
    el.addEventListener("pointermove", (ev) => {
      if (start && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > NC_MOVE_PX) cancel();
    });
    el.addEventListener("pointerup", () => {
      if (!start) return;
      const wasHeld = held;
      cancel();
      if (!wasHeld) this._tap();
    });
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("pointerleave", cancel);
    el.addEventListener("contextmenu", (ev) => ev.preventDefault());
    el.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      ev.preventDefault();
      this._tap();
    });
  }

  _tap() {
    if (this._config.tap_action) this._run(this._config.tap_action, "tap");
    else this._openDetails();
  }

  /* Hands an action to Home Assistant's own handler, like built-in cards do. */
  _run(conf, kind, entity) {
    if (!conf || conf.action === "none") return;
    window.dispatchEvent(new CustomEvent("haptic", { detail: kind === "hold" ? "medium" : "light" }));
    const en = this._config.entities;
    const fallback = en.download || en.dns_ratio || (this._config.servers[0] || {}).protection;
    const config = { entity: entity || conf.entity || fallback };
    config[kind === "hold" ? "hold_action" : "tap_action"] = conf;
    this.dispatchEvent(new CustomEvent("hass-action", { bubbles: true, composed: true, detail: { config, action: kind } }));
  }

  /* ---- statistics -------------------------------------------------------- */

  /* 24 h of 5-minute statistics for the download and the loads. Empty or short
     history is fine: the parts that need it are simply not drawn. */
  async _loadStats() {
    const h = this._hass;
    if (!h || typeof h.callWS !== "function" || !this._config || this._statsBusy) return;
    const c = this._config;
    const ids = [c.entities.download, c.entities.upload, ...c.loads.map((l) => l.entity)].filter((id) => id && h.states[id]);
    if (!ids.length) return;
    const now = this._now();
    this._statsBusy = true;
    try {
      const res = await h.callWS({
        type: "recorder/statistics_during_period",
        start_time: new Date(now - NC_DAY_MS).toISOString(),
        end_time: new Date(now).toISOString(),
        statistic_ids: ids,
        period: "5minute",
        types: ["max", "mean"],
        units: { data_rate: "Mbit/s" },
      });
      const stats = Object.create(null);
      for (const id of ids) {
        const rows = (res && Array.isArray(res[id])) ? res[id] : [];
        stats[id] = rows.map((r) => ({
          t: typeof r.start === "number" ? r.start : Date.parse(r.start),
          max: ncNum(r.max),
          mean: ncNum(r.mean),
        })).filter((r) => !isNaN(r.t));
      }
      this._stats = stats;
    } catch (_) {
      /* no statistics (yet): keep what we had */
    } finally {
      this._statsBusy = false;
    }
    this._update();
  }

  /* Highest 5-minute maximum of the last 24 h. */
  _peak(id) {
    const rows = this._stats[id] || [];
    let best = null;
    for (const r of rows) {
      const v = r.max != null ? r.max : r.mean;
      if (v != null && (!best || v > best.v)) best = { v, t: r.t };
    }
    return best;
  }

  /* ---- state ------------------------------------------------------------- */

  _st(id) {
    return id && this._hass ? this._hass.states[id] : undefined;
  }

  _bad(id) {
    const s = this._st(id);
    return !!s && NC_BAD.includes(ncKey(s.state));
  }

  _val(id) {
    const s = this._st(id);
    return s && !NC_BAD.includes(ncKey(s.state)) ? ncNum(s.state) : null;
  }

  /* Everything the card shows, worked out from the states. */
  _state() {
    const c = this._config;
    const en = c.entities;
    const st = {};

    // internet
    const net = { shown: !!(this._st(en.download) || this._st(en.upload)) };
    net.down = this._val(en.download);
    net.up = this._val(en.upload);
    net.na = net.shown && (this._bad(en.download) || this._bad(en.upload));
    net.live = net.down != null || net.up != null;
    net.busy = (net.down != null && net.down / c.line * 100 >= c.busy) || (net.up != null && net.up / c.line * 100 >= c.busy);
    net.upActive = net.up != null && net.up >= c.line * 0.02;
    const lats = ["latency_google", "latency_cloudflare", "latency_microsoft"].map((r) => this._val(en[r])).filter((v) => v != null);
    net.lat = lats.length ? lats.reduce((a, b) => a + b, 0) / lats.length : null;
    net.latMax = lats.length ? Math.max(...lats) : null;
    net.latHigh = net.latMax != null && net.latMax > c.latency;
    net.peak = this._peak(en.download);
    st.net = net;

    // DNS
    const servers = c.servers.map((s) => {
      const shown = NC_SERVER_ROLES.some((r) => this._st(s[r]));
      const q = this._val(s.queries);
      const b = this._val(s.blocked);
      let ratio = this._val(s.ratio);
      if (ratio == null && q) ratio = b != null ? b / q * 100 : null;
      const prot = this._st(s.protection) ? ncKey(this._st(s.protection).state) : null;
      const filt = this._st(s.filtering) ? ncKey(this._st(s.filtering).state) : null;
      const speed = this._val(s.speed);
      const slowAbove = s.slow != null ? s.slow : c.slow;
      return {
        cfg: s, name: s.name, shown, queries: q, blocked: b, ratio, speed,
        protOff: prot === "off", filtOff: filt === "off",
        na: shown && ["queries", "protection"].some((r) => this._bad(s[r])) && q == null,
        slow: speed != null && speed > slowAbove, slowAbove,
      };
    }).filter((s) => s.shown);
    const sum = (k) => (servers.some((s) => s[k] != null) ? servers.reduce((a, s) => a + (s[k] || 0), 0) : null);
    const dns = { servers };
    dns.queries = this._val(en.dns_queries);
    if (dns.queries == null) dns.queries = sum("queries");
    dns.blocked = this._val(en.dns_blocked);
    if (dns.blocked == null) dns.blocked = sum("blocked");
    dns.ratio = this._val(en.dns_ratio);
    if (dns.ratio == null && dns.queries) dns.ratio = dns.blocked != null ? dns.blocked / dns.queries * 100 : null;
    dns.shown = servers.length > 0 || dns.queries != null || dns.ratio != null;
    dns.leak = servers.some((s) => s.protOff || s.filtOff);
    st.dns = dns;

    // load
    st.loads = c.loads.map((l) => {
      const v = this._val(l.entity);
      const warn = l.warn != null ? l.warn : c.loadWarn;
      return { ...l, shown: !!this._st(l.entity), na: this._bad(l.entity), v, hot: v != null && v > warn };
    });

    // warnings, most important first
    const w = [];
    for (const s of servers) if (s.protOff) w.push(`${s.name} unprotected`);
    for (const s of servers) if (!s.protOff && s.filtOff) w.push(`${s.name} filtering off`);
    if (net.na) w.push("Internet sensor unavailable");
    for (const s of servers) if (s.na) w.push(`${s.name} unavailable`);
    for (const s of servers) if (s.slow) w.push(`${s.name} slow · ${ncMs(s.speed)}`);
    if (net.latHigh) w.push(`WAN latency ${Math.round(net.latMax)} ms`);
    st.warnings = w;

    const sun = this._st(en.sun);
    st.night = !!sun && sun.state === "below_horizon";
    return st;
  }

  _fmtInt(n) {
    if (n == null) return "–";
    try {
      return new Intl.NumberFormat(this._lang()).format(Math.round(n));
    } catch (_) {
      return String(Math.round(n));
    }
  }

  _fmtK(n) {
    if (n == null) return "–";
    return n >= 10000 ? `${Math.round(n / 1000)}k` : this._fmtInt(n);
  }

  _fmtPct(n) {
    if (n == null) return "–";
    return `${(Math.round(n * 10) / 10).toFixed(1)} %`;
  }

  _lang() {
    const h = this._hass || {};
    return (h.locale && h.locale.language) || h.language || "en";
  }

  _time(t) {
    const h = this._hass || {};
    const opts = { hour: "2-digit", minute: "2-digit", hour12: false };
    try {
      if (h.config && h.config.time_zone && !(h.locale && h.locale.time_zone === "local")) opts.timeZone = h.config.time_zone;
      return new Date(t).toLocaleTimeString(this._lang(), opts);
    } catch (_) {
      const d = new Date(t);
      return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    }
  }

  /* ---- render ------------------------------------------------------------ */

  _update() {
    if (!this._hass || !this._config || !this._el) return;
    const c = this._config;
    const e = this._el;
    const st = this._state();
    const { net, dns } = st;

    // picture: rebuilt only when what it shows changes; the router screen updates in place
    const still = this._still();
    const scene = {
      uid: this._uid,
      night: st.night,
      wire: net.shown,
      live: net.live,
      k: Math.round(ncLog(net.down, c.line) * 12) / 12,
      upk: Math.round(ncLog(net.up, c.line) * 6) / 6,
      busy: net.busy,
      upActive: net.upActive,
      lat: net.latHigh,
      dns: dns.shown,
      fill: dns.ratio == null ? 0 : Math.round(dns.ratio * 2) / 2,
      servers: dns.servers.map((s) => ({ off: s.protOff || s.filtOff, slow: s.slow, na: s.na })),
      still,
    };
    const key = JSON.stringify(scene);
    if (key !== this._sceneKey) {
      this._sceneKey = key;
      e.pic.innerHTML = ncScene(scene);
    }
    const scr = e.pic.querySelector(".scr");
    if (scr) scr.textContent = net.down == null ? "" : ncRate(net.down);

    // name row: the first warning (and how many more), else the name and busy
    e.name.classList.toggle("warn", st.warnings.length > 0);
    e.name.classList.toggle("busy", !st.warnings.length && net.busy);
    const nameText = st.warnings.length ? st.warnings[0] : c.name + (net.busy ? " · busy" : "");
    e.name.innerHTML = `<span class="w">${ncEsc(nameText)}</span>${st.warnings.length > 1 ? `<span class="more">+${st.warnings.length - 1}</span>` : ""}`;
    e.name.title = st.warnings.join("\n");

    // big: speed now; without internet sensors the blocked share
    let big;
    let word = false;
    if (net.shown) {
      if (!net.live) { big = "Unavailable"; word = true; }
      else big = `${ncRate(net.down)}<small>↓<span class="unit"> Mbit/s</span></small><span class="up">${ncRate(net.up)}<small>↑</small></span>`;
    } else if (dns.shown) {
      big = `${dns.ratio == null ? "–" : (Math.round(dns.ratio * 10) / 10).toFixed(1)}<small>% blocked</small>`;
    } else {
      big = "No data";
      word = true;
    }
    e.big.innerHTML = big;
    e.big.classList.toggle("word", word);

    // line 1: peak of the last 24 h, ping
    const l1 = [];
    const l1s = [];
    if (net.shown && net.peak) {
      l1.push(`Peak ${ncRate(net.peak.v)} at ${this._time(net.peak.t)}`);
      l1s.push(`Peak ${ncRate(net.peak.v)}`);
    }
    if (net.lat != null) {
      l1.push(`ping ${Math.round(net.lat)} ms`);
      if (!l1s.length) l1s.push(`ping ${Math.round(net.lat)} ms`);
    }
    this._line(e.l1, l1.join(" · "), l1s.join(" · "));

    // lines 2 and 3: DNS
    if (dns.shown && net.shown) {
      const r = `<b>${this._fmtPct(dns.ratio)}</b>`;
      this._line(e.l2, `${r} ads blocked · 24 h`, `${r} blocked`, true);
    } else this._line(e.l2, "");
    e.l2.classList.toggle("warn", dns.leak);
    if (dns.shown && dns.queries != null) {
      this._line(e.l3, `${this._fmtInt(dns.blocked)} of ${this._fmtInt(dns.queries)} queries`, `${this._fmtK(dns.blocked)} of ${this._fmtK(dns.queries)}`);
    } else this._line(e.l3, "");

    // load row
    st.loads.forEach((l, i) => {
      const el = e.loads[i];
      if (!el) return;
      el.style.display = l.shown ? "" : "none";
      el.classList.toggle("hot", l.hot);
      el.classList.toggle("na", l.na);
      el.classList.toggle("idle", l.v != null && l.v < 0.005);
      el.querySelector(".v").textContent = l.v == null ? (l.na ? "–" : "") : l.v.toFixed(2);
      const fan = el.querySelector(".fan");
      if (fan) fan.style.setProperty("--nc-fs", `${ncF(Math.max(0.25, 2.4 - Math.min(l.v || 0, 2) * 1.1))}s`);
      const led = el.querySelector(".led");
      if (led) {
        led.setAttribute("fill", l.na ? "#9e9e9e" : l.hot ? "#ffc107" : "#66bb6a");
        led.classList.toggle("blink", !!l.v && !still);
        led.style.setProperty("--nc-bs", `${ncF(Math.max(0.2, 1.4 - Math.min(l.v || 0, 1.2)))}s`);
      }
      el.setAttribute("aria-label", `${l.name} load ${l.v == null ? "unavailable" : l.v}`);
    });
    e.load.hidden = !st.loads.some((l) => l.shown);

    e.pic.setAttribute("aria-label", `${c.name}: ${e.name.textContent}`);
    if (this._detailsOpen) this._fillDetails(st);
  }

  /* A text line with a long and a short form; empty hides it. */
  _line(el, long, short, html) {
    el.hidden = !long;
    if (!long) { el.innerHTML = ""; return; }
    const esc = (s) => (html ? s : ncEsc(s));
    el.innerHTML = short && short !== long
      ? `<span class="lg">${esc(long)}</span><span class="sh">${esc(short)}</span>`
      : esc(long);
  }

  /* ---- details pop-up ----------------------------------------------------- */

  _openDetails() {
    const d = this._el.dialog;
    this._detailsOpen = true;
    this._fillDetails(this._state());
    if (typeof d.showModal === "function") { try { d.showModal(); } catch (_) { d.setAttribute("open", ""); } }
    else d.setAttribute("open", "");
    try { d.focus(); } catch (_) { /* no focus here */ }
  }

  _closeDetails() {
    const d = this._el.dialog;
    this._detailsOpen = false;
    if (typeof d.close === "function") { try { d.close(); } catch (_) { /* not open */ } }
    d.removeAttribute("open");
  }

  _fillDetails(st) {
    const c = this._config;
    const en = c.entities;
    const { net, dns } = st;
    const row = (label, value, id, warn) => `<div class="row${warn ? " warn" : ""}"${id ? ` data-entity="${ncEsc(id)}"` : ""}><span>${ncEsc(label)}</span><span>${ncEsc(value)}</span></div>`;
    let h = `<div class="dh"><div class="t">${ncEsc(c.name)}</div><button class="close" aria-label="Close"><ha-icon icon="mdi:close"></ha-icon></button></div><div class="ds">`;

    if (net.shown) {
      h += `<h3>Internet</h3>`;
      if (this._st(en.download)) h += row("Download", net.down == null ? "Unavailable" : `${ncRate(net.down)} Mbit/s`, en.download, this._bad(en.download));
      if (this._st(en.upload)) h += row("Upload", net.up == null ? "Unavailable" : `${ncRate(net.up)} Mbit/s`, en.upload, this._bad(en.upload));
      if (net.peak) h += row("Peak, last 24 h", `${ncRate(net.peak.v)} Mbit/s at ${this._time(net.peak.t)}`, en.download);
      const hist = (this._stats[en.download] || []).map((r) => ({ t: r.t, v: r.max != null ? r.max : r.mean }));
      h += ncSpark(hist, { log: true, line: c.line, color: "var(--nc-down)" });
      for (const [r, label] of [["latency_google", "Latency Google"], ["latency_cloudflare", "Latency Cloudflare"], ["latency_microsoft", "Latency Microsoft"]]) {
        const v = this._val(en[r]);
        if (v != null) h += row(label, `${Math.round(v)} ms`, en[r], v > c.latency);
      }
      for (const [r, label] of [["router_cpu", "Router CPU"], ["router_memory", "Router memory"]]) {
        const v = this._val(en[r]);
        if (v != null) h += row(label, `${Math.round(v)} %`, en[r]);
      }
    }

    if (dns.shown) {
      h += `<h3>DNS filtering, last 24 h</h3>`;
      if (dns.ratio != null) h += row("Blocked", this._fmtPct(dns.ratio), this._st(en.dns_ratio) ? en.dns_ratio : null);
      if (dns.queries != null) h += row("Queries", this._fmtInt(dns.queries), this._st(en.dns_queries) ? en.dns_queries : null);
      if (dns.blocked != null) h += row("Blocked queries", this._fmtInt(dns.blocked), this._st(en.dns_blocked) ? en.dns_blocked : null);
      for (const s of dns.servers) {
        const sc = s.cfg;
        const warn = s.protOff || s.filtOff || s.na;
        h += `<h3 class="${warn ? "warn" : ""}"><span>${ncEsc(s.name)}</span><span>${s.protOff ? "Protection off" : s.filtOff ? "Filtering off" : s.na ? "Unavailable" : ""}</span></h3>`;
        if (this._st(sc.protection)) h += row("Protection", s.protOff ? "Off" : this._bad(sc.protection) ? "Unavailable" : "On", sc.protection, s.protOff || this._bad(sc.protection));
        if (this._st(sc.filtering)) h += row("Filtering", s.filtOff ? "Off" : this._bad(sc.filtering) ? "Unavailable" : "On", sc.filtering, s.filtOff);
        if (s.queries != null) h += row("Queries", this._fmtInt(s.queries), sc.queries);
        if (s.ratio != null) h += row("Blocked", `${this._fmtPct(s.ratio)}${s.blocked != null ? ` · ${this._fmtInt(s.blocked)}` : ""}`, sc.ratio || sc.blocked);
        if (s.speed != null) h += row("Response time", ncMs(s.speed), sc.speed, s.slow);
      }
      if (dns.servers.length > 1) {
        h += `<div class="note">The servers use the same blocklists. Their blocked share differs because of what each one is asked: lookups that are never blocked (for example a mail server checking spam lists) lower a server's share and raise its response time.</div>`;
      }
    }

    const loads = st.loads.filter((l) => l.shown);
    if (loads.length) {
      h += `<h3>Server load</h3>`;
      for (const l of loads) {
        const sp = ncSpark((this._stats[l.entity] || []).map((r) => ({ t: r.t, v: r.mean != null ? r.mean : r.max })), { min: 1, color: l.color });
        h += `<div class="row lrow${l.hot ? " warn" : ""}" data-entity="${ncEsc(l.entity)}"><span>${ncEsc(l.name)}</span>${sp}<span>${l.v == null ? "Unavailable" : l.v.toFixed(2)}</span></div>`;
      }
    }
    h += `</div>`;
    this._el.dialog.innerHTML = h;
  }
}

/* ------------------------------------------------------------------------ */
/* Visual editor                                                            */
/* ------------------------------------------------------------------------ */

const NC_ENTITY_FIELDS = [
  ["download", "Download (Mbit/s)", ["sensor"]],
  ["upload", "Upload (Mbit/s)", ["sensor"]],
  ["latency_google", "WAN latency Google", ["sensor"]],
  ["latency_cloudflare", "WAN latency Cloudflare", ["sensor"]],
  ["latency_microsoft", "WAN latency Microsoft", ["sensor"]],
  ["router_cpu", "Router CPU", ["sensor"]],
  ["router_memory", "Router memory", ["sensor"]],
  ["dns_queries", "DNS queries, all servers", ["sensor"]],
  ["dns_blocked", "DNS blocked, all servers", ["sensor"]],
  ["dns_ratio", "DNS blocked %, all servers", ["sensor"]],
  ["sun", "Sun (day or night picture)", ["sun"]],
];

const NC_SERVER_FIELDS = [
  ["queries", "DNS queries", ["sensor"]],
  ["blocked", "Blocked queries", ["sensor"]],
  ["ratio", "Blocked %", ["sensor"]],
  ["speed", "Average processing speed", ["sensor"]],
  ["protection", "Protection switch", ["switch"]],
  ["filtering", "Filtering switch", ["switch"]],
];

const NC_NUMBER_FIELDS = [
  ["line_speed", "Line speed", 1, 100000, "Mbit/s", 1],
  ["busy_above", "Busy above", 1, 100, "% of line", 1],
  ["slow_above", "DNS slow above", 1, 600000, "ms", 1],
  ["latency_above", "WAN latency high above", 1, 10000, "ms", 1],
  ["load_above", "Load high above", 0.01, 1000, "", 0.01],
];

const NC_ACTION_KEYS = ["tap_action", "hold_action"];
const ncServerKey = (i) => `server_${i + 1}`;
const ncLoadKey = (i) => `load_${i + 1}`;

const NC_EDITOR_SCHEMA = [
  { name: "name", selector: { text: {} } },
  {
    type: "expandable", name: "", title: "Thresholds", icon: "mdi:speedometer",
    schema: [{
      type: "grid", name: "",
      schema: NC_NUMBER_FIELDS.map(([k, , min, max, unit, step]) => ({
        name: k, selector: { number: { min, max, step, mode: "box", ...(unit ? { unit_of_measurement: unit } : {}) } },
      })),
    }],
  },
  {
    type: "expandable", name: "entities", title: "Internet and DNS totals", icon: "mdi:router-network",
    schema: NC_ENTITY_FIELDS.map(([role, , domains]) => ({ name: role, selector: { entity: { filter: { domain: domains } } } })),
  },
  ...Array.from({ length: NC_MAX_SERVERS }, (_, i) => ({
    type: "expandable", name: ncServerKey(i), title: `DNS server ${i + 1}`, icon: "mdi:shield-check-outline",
    schema: [
      { type: "grid", name: "", schema: [
        { name: "name", selector: { text: {} } },
        { name: "slow_above", selector: { number: { min: 1, max: 600000, step: 1, mode: "box", unit_of_measurement: "ms" } } },
      ] },
      ...NC_SERVER_FIELDS.map(([role, , domains]) => ({ name: role, selector: { entity: { filter: { domain: domains } } } })),
    ],
  })),
  {
    type: "expandable", name: "", title: "Server load", icon: "mdi:server",
    schema: Array.from({ length: NC_MAX_LOADS }, (_, i) => ({
      type: "grid", name: ncLoadKey(i),
      schema: [
        { name: "name", selector: { text: {} } },
        { name: "entity", selector: { entity: { filter: { domain: ["sensor"] } } } },
        { name: "color", selector: { text: {} } },
        { name: "warn_above", selector: { number: { min: 0.01, max: 1000, step: 0.01, mode: "box" } } },
      ],
    })),
  },
  {
    type: "expandable", name: "", title: "Actions", icon: "mdi:gesture-tap",
    schema: [
      { name: "tap_action", selector: { ui_action: {} } },
      { name: "hold_action", selector: { ui_action: { default_action: "more-info" } } },
    ],
  },
  {
    type: "expandable", name: "colors", title: "Colours", icon: "mdi:palette",
    schema: [{ type: "grid", name: "", schema: Object.keys(NC_COLORS).map((k) => ({ name: k, selector: { text: {} } })) }],
  },
];

const NC_EDITOR_LABELS = {
  name: "Name",
  tap_action: "Tap action (empty: details pop-up)",
  hold_action: "Hold action",
  slow_above: "Slow above (empty: the card's)",
  entity: "Load sensor",
  color: "Colour",
  warn_above: "High above (empty: the card's)",
  down: "download",
  up: "upload",
  warn: "warnings",
  ...Object.fromEntries(NC_ENTITY_FIELDS.map(([k, label]) => [k, label])),
  ...Object.fromEntries(NC_SERVER_FIELDS.map(([k, label]) => [k, label])),
  ...Object.fromEntries(NC_NUMBER_FIELDS.map(([k, label]) => [k, label])),
};

class NetworkCardEditor extends HTMLElement {
  /* config -> form data: defaults filled in, null shown as empty, lists as slots. */
  static toData(config) {
    const ent = config.entities || {};
    const entities = {};
    for (const role of Object.keys(NC_DEFAULTS.entities)) {
      const v = role in ent ? ent[role] : NC_DEFAULTS.entities[role];
      entities[role] = v || "";
    }
    const data = { name: config.name == null ? NC_DEFAULTS.name : config.name, entities, colors: { ...(config.colors || {}) } };
    for (const [k] of NC_NUMBER_FIELDS) {
      const v = ncNum(config[k]);
      data[k] = v == null ? NC_DEFAULTS[k] : v;
    }
    const servers = config.servers === undefined ? NC_DEFAULTS.servers : (config.servers || []);
    for (let i = 0; i < NC_MAX_SERVERS; i++) {
      const s = servers[i];
      const slot = { name: s ? (s.name == null ? `Server ${i + 1}` : s.name) : "" };
      if (s && ncNum(s.slow_above) != null) slot.slow_above = ncNum(s.slow_above);
      for (const r of NC_SERVER_ROLES) slot[r] = (s && s[r]) || "";
      data[ncServerKey(i)] = slot;
    }
    const loads = config.loads === undefined ? NC_DEFAULTS.loads : (config.loads || []);
    for (let i = 0; i < NC_MAX_LOADS; i++) {
      const l = loads[i];
      const slot = { name: l ? (l.name == null ? `Server ${i + 1}` : l.name) : "", entity: (l && l.entity) || "", color: (l && l.color) || "" };
      if (l && ncNum(l.warn_above) != null) slot.warn_above = ncNum(l.warn_above);
      data[ncLoadKey(i)] = slot;
    }
    for (const k of NC_ACTION_KEYS) data[k] = config[k];
    return data;
  }

  /* form data -> config: only what differs from the defaults. */
  static toConfig(data, previous) {
    const config = { type: "custom:network-card" };
    const handled = ["type", "name", "entities", "servers", "loads", "colors", ...NC_ACTION_KEYS, ...NC_NUMBER_FIELDS.map(([k]) => k)];
    for (const [k, v] of Object.entries(previous || {})) if (!handled.includes(k)) config[k] = v;
    if (data.name != null && data.name !== "" && data.name !== NC_DEFAULTS.name) config.name = data.name;
    for (const [k] of NC_NUMBER_FIELDS) {
      const v = ncNum(data[k]);
      if (v != null && v !== NC_DEFAULTS[k]) config[k] = v;
    }
    const entities = {};
    for (const [role, def] of Object.entries(NC_DEFAULTS.entities)) {
      const v = (data.entities || {})[role];
      if (!v) { if (def) entities[role] = null; } else if (v !== def) entities[role] = v;
    }
    if (Object.keys(entities).length) config.entities = entities;

    // servers: a slot with at least one entity is a server
    const servers = [];
    for (let i = 0; i < NC_MAX_SERVERS; i++) {
      const s = data[ncServerKey(i)] || {};
      if (!NC_SERVER_ROLES.some((r) => s[r])) continue;
      const out = { name: s.name ? String(s.name) : `Server ${servers.length + 1}` };
      if (ncNum(s.slow_above) != null) out.slow_above = ncNum(s.slow_above);
      for (const r of NC_SERVER_ROLES) if (s[r]) out[r] = s[r];
      servers.push(out);
    }
    if (!ncSame(servers, NC_DEFAULTS.servers)) config.servers = servers;

    // loads: a slot with an entity is a load
    const loads = [];
    for (let i = 0; i < NC_MAX_LOADS; i++) {
      const l = data[ncLoadKey(i)] || {};
      if (!l.entity) continue;
      const out = { name: l.name ? String(l.name) : `Server ${loads.length + 1}`, entity: l.entity };
      if (typeof l.color === "string" && l.color.trim()) out.color = l.color.trim();
      if (ncNum(l.warn_above) != null) out.warn_above = ncNum(l.warn_above);
      loads.push(out);
    }
    if (!ncSame(loads, NC_DEFAULTS.loads)) config.loads = loads;

    for (const k of NC_ACTION_KEYS) if (data[k] && Object.keys(data[k]).length) config[k] = data[k];
    const colors = {};
    for (const [k, v] of Object.entries(data.colors || {})) if (typeof v === "string" && v.trim()) colors[k] = v.trim();
    if (Object.keys(colors).length) config.colors = colors;
    return config;
  }

  setConfig(config) {
    this._config = config;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  connectedCallback() {
    this._loadForm().then(() => this._render());
  }

  /* ha-form is lazy loaded by HA; load it through a built-in card's editor. */
  async _loadForm() {
    if (customElements.get("ha-form")) return;
    try {
      const helpers = await window.loadCardHelpers();
      const card = await helpers.createCardElement({ type: "entities", entities: [] });
      if (card.constructor.getConfigElement) await card.constructor.getConfigElement();
    } catch (_) {
      /* rendered as soon as HA has loaded it */
    }
    await customElements.whenDefined("ha-form");
  }

  _render() {
    if (!this._config || !customElements.get("ha-form")) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.schema = NC_EDITOR_SCHEMA;
      this._form.computeLabel = (s) => NC_EDITOR_LABELS[s.name] || s.name.replace(/_/g, " ");
      this._form.addEventListener("value-changed", (e) => {
        e.stopPropagation();
        const config = NetworkCardEditor.toConfig(e.detail.value, this._config);
        this._config = config;
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
      });
      this.appendChild(this._form);
    }
    this._form.hass = this._hass;
    this._form.data = NetworkCardEditor.toData(this._config);
  }
}

if (!customElements.get("network-card")) customElements.define("network-card", NetworkCard);
if (!customElements.get("network-card-editor")) customElements.define("network-card-editor", NetworkCardEditor);

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "network-card")) {
  window.customCards.push({
    type: "network-card",
    name: "Network Card",
    description: "Home network at a glance: internet speed, DNS filtering by AdGuard Home and server load, drawn as a small colourful scene.",
    preview: true,
    documentationURL: "https://github.com/BarBaar44/network-card",
  });
}

console.info(`%c NETWORK-CARD %c ${VERSION} `, "background:#1e88e5;color:#fff", "");
}
