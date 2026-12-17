// Tests for network-card.js in a simulated browser. Run: npm test
const { JSDOM } = require("jsdom");
const fs = require("fs");
const path = require("path");
const assert = require("assert");
// values made inside the simulated window come from another realm: compare them as plain data
const plain = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const deepEqual = assert.deepStrictEqual;
assert.deepStrictEqual = (a, b, m) => deepEqual(plain(a), plain(b), m);

const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
const src = fs.readFileSync(path.join(__dirname, "..", "network-card.js"), "utf8");
w.eval(src);
w.eval(src); // loading twice as a classic script must not throw (no top-level name clashes)
const Card = w.customElements.get("network-card");
const Editor = w.customElements.get("network-card-editor");
assert(Card && Editor, "registered");
assert(w.customCards.filter((c) => c.type === "network-card").length === 1, "one picker entry");

const NOW = Date.parse("2026-07-01T14:00:00Z");
const st = (state, attributes = {}) => ({ state: String(state), attributes, last_changed: "", last_updated: "" });

/* The default entities with generic values; o overrides parts. */
const states = (o = {}) => {
  const s = {
    "sensor.dream_machine_pro_port_9_rx": st(o.down ?? 3.4),
    "sensor.dream_machine_pro_port_9_tx": st(o.up ?? 0.82),
    "sensor.adguard_dns_queries": st(68104),
    "sensor.adguard_dns_queries_blocked": st(2312),
    "sensor.adguard_dns_blocked": st(3.3),
    "sensor.adguard_home_dns_queries": st(40000),
    "sensor.adguard_home_dns_queries_blocked": st(1920),
    "sensor.adguard_home_dns_queries_blocked_ratio": st(4.8),
    "sensor.adguard_home_average_processing_speed": st(o.speed1 ?? 190),
    "switch.adguard_home_protection": st(o.prot1 ?? "on"),
    "switch.adguard_home_filtering": st(o.filt1 ?? "on"),
    "sensor.adguard_home_dns_queries_2": st(28104),
    "sensor.adguard_home_dns_queries_blocked_2": st(392),
    "sensor.adguard_home_dns_queries_blocked_ratio_2": st(0.8),
    "sensor.adguard_home_average_processing_speed_2": st(o.speed2 ?? 800),
    "switch.adguard_home_protection_2": st(o.prot2 ?? "on"),
    "switch.adguard_home_filtering_2": st("on"),
    "sensor.load_1m": st(o.load ?? 0.42),
    "sun.sun": st(o.sun || "above_horizon"),
  };
  for (const k of o.drop || []) delete s[k];
  return { ...s, ...(o.extra || {}) };
};
const hass = (s, callWS) => ({ states: s, language: "en", locale: { language: "en" }, config: { time_zone: "UTC" }, ...(callWS ? { callWS } : {}) });

function render(s, config = {}, callWS) {
  const c = new Card();
  c._now = () => NOW;
  w.document.body.appendChild(c);
  c.setConfig(config);
  c.hass = hass(s, callWS);
  return c;
}
function read(c) {
  const e = c._el;
  const line = (el) => (el.hidden ? null : (el.querySelector(".lg") || el).textContent);
  const short = (el) => (el.hidden ? null : (el.querySelector(".sh") || el).textContent);
  return {
    name: e.name.textContent, warn: e.name.classList.contains("warn"), busy: e.name.classList.contains("busy"),
    big: e.big.textContent, word: e.big.classList.contains("word"),
    l1: line(e.l1), l2: line(e.l2), l3: line(e.l3), s1: short(e.l1), s2: short(e.l2), s3: short(e.l3),
    l2warn: e.l2.classList.contains("warn"),
    pic: e.pic.innerHTML, loadHidden: e.load.hidden,
    loads: e.loads.map((el) => ({ shown: el.style.display !== "none", v: el.querySelector(".v").textContent, hot: el.classList.contains("hot") })),
  };
}
function actions(c) {
  const got = [];
  c.addEventListener("hass-action", (ev) => got.push(JSON.parse(JSON.stringify(ev.detail))));
  return got;
}
const tick = () => new Promise((r) => setTimeout(r, 0));
let n = 0;
const test = async (name, fn) => { await fn(); n++; };

(async () => {
  await test("empty config works with the integration defaults", () => {
    const r = read(render(states()));
    assert.strictEqual(r.name, "Home network");
    assert.strictEqual(r.big, "3.4↓ Mbit/s0.82↑");
    assert.strictEqual(r.l1, null, "no peak without statistics, no ping without latency sensors");
    assert.strictEqual(r.l2, "3.3 % ads blocked · 24 h");
    assert.strictEqual(r.s2, "3.3 % blocked");
    assert.strictEqual(r.l3, "2,312 of 68,104 queries");
    assert.strictEqual(r.s3, "2,312 of 68k");
    assert(!r.warn && !r.busy);
    assert.deepStrictEqual(r.loads, [{ shown: true, v: "0.42", hot: false }]);
    assert.strictEqual(new Card().getGridOptions().rows, 2, "before config");
  });

  await test("grid rows follow the load row", () => {
    const c = render(states());
    assert.deepStrictEqual(c.getGridOptions(), { columns: 12, rows: 3, min_columns: 6, min_rows: 3 });
    const d = render(states(), { loads: null });
    assert.strictEqual(d.getGridOptions().rows, 2);
    assert(read(d).loadHidden);
  });

  await test("busy: above busy_above % of the line, in the name row and the picture", () => {
    const r = read(render(states({ down: 612, up: 41 })));
    assert.strictEqual(r.name, "Home network · busy");
    assert(r.busy);
    assert.strictEqual(r.big, "612↓ Mbit/s41↑");
    assert(r.pic.includes("#ffd54f"), "windows lit");
    assert(r.pic.includes("#ce93d8"), "upload window purple");
    const q = read(render(states({ down: 250 })));
    assert(!q.busy, "25 % is not busy");
    assert(read(render(states({ down: 250 }), { busy_above: 20 })).busy);
    assert(read(render(states({ down: 60 }), { line_speed: 100 })).busy, "line_speed scales it");
  });

  await test("rates are rounded by size", () => {
    assert.strictEqual(read(render(states({ down: 0.0123, up: 12.6 }))).big, "0.01↓ Mbit/s13↑");
    assert.strictEqual(read(render(states({ down: 9.96, up: 1.04 }))).big, "10.0↓ Mbit/s1.0↑");
  });

  await test("more packets and faster on the log scale", () => {
    const count = (html) => (html.match(/<circle class="pk"/g) || []).length;
    const idle = read(render(states({ down: 0.01, up: 0.01 }))).pic;
    const busy = read(render(states({ down: 940, up: 0.01 }))).pic;
    assert(count(busy) > count(idle));
    const dur = (html) => Number(/animateMotion dur="([\d.]+)s"/.exec(html)[1]);
    assert(dur(busy) < dur(idle));
  });

  await test("protection off: warning, amber shield, the ad leaks, blocked line amber", () => {
    const r = read(render(states({ prot2: "off" })));
    assert.strictEqual(r.name, "AdGuard 2 unprotected");
    assert(r.warn && r.l2warn);
    assert(r.pic.includes('class="shield off"'));
    assert(r.pic.includes('class="adfly leak"'));
    const ok = read(render(states()));
    assert(ok.pic.includes('class="adfly"') && !ok.pic.includes("shield off"));
  });

  await test("filtering off warns too", () => {
    const r = read(render(states({ filt1: "off" })));
    assert.strictEqual(r.name, "AdGuard 1 filtering off");
    assert(r.pic.includes("shield off"));
  });

  await test("slow DNS: card threshold, per-server override", () => {
    const r = read(render(states({ speed2: 1800 })));
    assert.strictEqual(r.name, "AdGuard 2 slow · 1.8 s");
    assert(r.pic.includes('class="slow"'));
    const cfg = { servers: [{ name: "A", speed: "sensor.adguard_home_average_processing_speed" }, { name: "B", speed: "sensor.adguard_home_average_processing_speed_2", slow_above: 3000 }] };
    assert(!read(render(states({ speed2: 1800 }), cfg)).warn, "override keeps B quiet");
    assert.strictEqual(read(render(states({ speed1: 1200 }), cfg)).name, "A slow · 1.2 s");
    assert(!read(render(states({ speed1: 1200 }), { ...cfg, slow_above: 1500 })).warn, "card slow_above");
  });

  await test("several warnings: the first and how many more", () => {
    const r = read(render(states({ prot2: "off", speed1: 2000 })));
    assert.strictEqual(r.name, "AdGuard 2 unprotected+1");
    assert.strictEqual(render(states({ prot2: "off", speed1: 2000 }))._el.name.title, "AdGuard 2 unprotected\nAdGuard 1 slow · 2.0 s");
  });

  await test("WAN latency: ping in line 1 when the sensors exist, warning when high", () => {
    const lat = (g, c2) => ({ extra: { "sensor.dream_machine_pro_google_wan_latency": st(g), "sensor.dream_machine_pro_cloudflare_wan_latency": st(c2) } });
    const r = read(render(states(lat(12, 14))));
    assert.strictEqual(r.l1, "ping 13 ms");
    assert(!r.warn);
    const h = read(render(states(lat(84, 12))));
    assert.strictEqual(h.name, "WAN latency 84 ms");
    assert(h.pic.includes('class="zap"'));
    const u = read(render(states({ extra: { "sensor.dream_machine_pro_google_wan_latency": st("unavailable") } })));
    assert.strictEqual(u.l1, null, "unavailable optional sensors just hide");
    assert(!u.warn);
  });

  await test("unavailable internet sensor: word, warning, grey cable, no packets", () => {
    const r = read(render(states({ down: "unavailable", up: "unavailable" })));
    assert.strictEqual(r.big, "Unavailable");
    assert(r.word);
    assert.strictEqual(r.name, "Internet sensor unavailable");
    assert(r.pic.includes("#bdbdbd") && !r.pic.includes('class="pk"'));
  });

  await test("unavailable AdGuard server", () => {
    const r = read(render(states({ prot2: "unavailable", extra: { "sensor.adguard_home_dns_queries_2": st("unavailable") } })));
    assert.strictEqual(r.name, "AdGuard 2 unavailable");
    assert(r.pic.includes("shield na") || r.pic.includes('class="shield na"'));
  });

  await test("missing entities just hide their part", () => {
    const noNet = read(render(states({ drop: ["sensor.dream_machine_pro_port_9_rx", "sensor.dream_machine_pro_port_9_tx"] })));
    assert.strictEqual(noNet.big, "3.3% blocked", "blocked share takes the big number");
    assert.strictEqual(noNet.l2, null);
    assert(!noNet.pic.includes('class="scr"'), "no router without internet sensors");
    assert(!noNet.warn);
    const noDns = read(render({ "sensor.dream_machine_pro_port_9_rx": st(5), "sensor.dream_machine_pro_port_9_tx": st(1) }));
    assert.strictEqual(noDns.l2, null);
    assert.strictEqual(noDns.l3, null);
    assert(!noDns.pic.includes("shield"));
    assert(noDns.loadHidden, "no load sensor: no load row");
    const nothing = read(render({}));
    assert.strictEqual(nothing.big, "No data");
  });

  await test("combined numbers fall back to the sum of the servers", () => {
    const r = read(render(states({ drop: ["sensor.adguard_dns_queries", "sensor.adguard_dns_queries_blocked", "sensor.adguard_dns_blocked"] })));
    assert.strictEqual(r.l3, "2,312 of 68,104 queries");
    assert.strictEqual(r.l2, "3.4 % ads blocked · 24 h");
  });

  await test("one shield per server, up to three", () => {
    const one = read(render(states(), { servers: [{ name: "Only", protection: "switch.adguard_home_protection" }] })).pic;
    assert.strictEqual((one.match(/class="shield/g) || []).length, 1);
    const none = read(render(states(), { servers: [] })).pic;
    assert.strictEqual((none.match(/class="shield/g) || []).length, 0);
    assert(none.includes("#4db6ac"), "the bin stays for the combined numbers");
  });

  await test("night picture follows sun.sun", () => {
    assert(read(render(states({ sun: "below_horizon" }))).pic.includes("#1a2a4a"));
    assert(read(render(states())).pic.includes("#bfe3fb"));
    assert(read(render(states({ sun: "below_horizon" }), { entities: { sun: null } })).pic.includes("#bfe3fb"));
  });

  await test("loads: value, hot above load_above or warn_above, missing hidden", () => {
    const cfg = { loads: [{ name: "A", entity: "sensor.load_1m" }, { name: "B", entity: "sensor.b_load", warn_above: 4 }, { name: "C", entity: "sensor.c_load" }] };
    const r = read(render(states({ load: 1.62, extra: { "sensor.b_load": st(2.5) } }), cfg));
    assert.deepStrictEqual(r.loads, [{ shown: true, v: "1.62", hot: true }, { shown: true, v: "2.50", hot: false }, { shown: false, v: "", hot: false }]);
    assert(!read(render(states({ load: 1.62 }), { ...cfg, load_above: 2 })).loads[0].hot);
  });

  await test("redraw only when the card's own entities change; router screen updates in place", () => {
    const c = render(states());
    const pic = c._el.pic.firstChild;
    c.hass = hass({ ...states(), "sensor.other": st(1) });
    assert.strictEqual(c._el.pic.firstChild, pic, "unrelated entity");
    c.hass = hass(states({ down: 3.5 }));
    assert.strictEqual(c._el.pic.firstChild, pic, "same scene bucket keeps the picture (animations keep running)");
    assert.strictEqual(c._el.pic.querySelector(".scr").textContent, "3.5");
    c.hass = hass(states({ down: 600 }));
    assert.notStrictEqual(c._el.pic.firstChild, pic);
  });

  await test("reduced motion: no animateMotion, packets parked", () => {
    w.matchMedia = () => ({ matches: true });
    const r = read(render(states({ down: 300 })));
    delete w.matchMedia;
    assert(!r.pic.includes("animateMotion"));
    assert(r.pic.includes('<circle class="pk" cx='));
  });

  await test("statistics: peak of the last 24 h, the right request, empty history is fine", async () => {
    const calls = [];
    const t = (min) => NOW - min * 60000;
    const res = {
      "sensor.dream_machine_pro_port_9_rx": [{ start: t(300), max: 12, mean: 3 }, { start: t(200), max: 936.4, mean: 410 }, { start: t(100), max: 40, mean: 9 }],
      "sensor.load_1m": [],
    };
    const c = render(states(), {}, async (msg) => { calls.push(msg); return res; });
    await tick(); await tick();
    assert.strictEqual(calls.length, 1);
    const m = calls[0];
    assert.strictEqual(m.type, "recorder/statistics_during_period");
    assert.strictEqual(m.period, "5minute");
    assert.deepStrictEqual(m.types, ["max", "mean"]);
    assert.deepStrictEqual(m.statistic_ids, ["sensor.dream_machine_pro_port_9_rx", "sensor.dream_machine_pro_port_9_tx", "sensor.load_1m"]);
    assert.strictEqual(Date.parse(m.end_time) - Date.parse(m.start_time), 24 * 3600000);
    const r = read(c);
    assert.strictEqual(r.l1, `Peak 936 at ${new Date(t(200)).toISOString().slice(11, 16)}`);
    assert.strictEqual(r.s1, "Peak 936");
    // a failing call keeps the card working
    const d = render(states(), {}, async () => { throw new Error("no recorder"); });
    await tick(); await tick();
    assert.strictEqual(read(d).l1, null);
    // ISO start times work too
    const e = render(states(), {}, async () => ({ "sensor.dream_machine_pro_port_9_rx": [{ start: new Date(t(60)).toISOString(), max: 88 }] }));
    await tick(); await tick();
    assert(read(e).l1.startsWith("Peak 88 at "));
  });

  await test("tap opens the details pop-up, rows open more-info; hold and tap_action go to HA", () => {
    const c = render(states({ prot2: "off" }));
    const got = actions(c);
    c._tap();
    const d = c._el.dialog;
    assert(c._detailsOpen && d.hasAttribute("open"));
    const text = d.textContent;
    assert(text.includes("AdGuard 2") && text.includes("Protection off") && text.includes("Response time") && text.includes("same blocklists"));
    const row = d.querySelector('[data-entity="switch.adguard_home_protection_2"]');
    assert(row && row.classList.contains("warn"));
    row.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    assert(!c._detailsOpen);
    assert.deepStrictEqual(got.pop(), { config: { entity: "switch.adguard_home_protection_2", tap_action: { action: "more-info" } }, action: "tap" });
    c._run(c._config.hold_action, "hold");
    assert.deepStrictEqual(got.pop(), { config: { entity: "sensor.dream_machine_pro_port_9_rx", hold_action: { action: "more-info" } }, action: "hold" });
    const t = render(states(), { tap_action: { action: "navigate", navigation_path: "/network" } });
    const got2 = actions(t);
    t._tap();
    assert(!t._detailsOpen);
    assert.strictEqual(got2[0].config.tap_action.navigation_path, "/network");
    // a load tile opens its own more-info
    const got3 = actions(c);
    c._el.loads[0].dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    assert.strictEqual(got3[0].config.entity, "sensor.load_1m");
  });

  await test("the card never calls services", () => {
    assert(!/callService/.test(src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")));
    assert(!/perform-action|perform_action/.test(src));
  });

  await test("config errors", () => {
    const bad = (cfg, re) => assert.throws(() => new Card().setConfig(cfg), re);
    bad({ foo: 1 }, /Unknown option 'foo'/);
    bad({ entities: { nope: "sensor.x" } }, /unknown role 'nope'/);
    bad({ entities: { download: "not an id" } }, /not an entity id/);
    bad({ line_speed: 0 }, /line_speed must be a number/);
    bad({ busy_above: 150 }, /busy_above/);
    bad({ servers: {} }, /servers must be a list/);
    bad({ servers: [1] }, /servers\[0\] must be a map/);
    bad({ servers: [{ name: "x", cpu: "sensor.x" }] }, /unknown key 'cpu'/);
    bad({ servers: [{}, {}, {}, {}] }, /at most 3/);
    bad({ loads: [{ name: "x" }] }, /loads\[0\].entity/);
    bad({ loads: [{ entity: "sensor.x", size: 2 }] }, /unknown key 'size'/);
    bad({ colors: "red" }, /colors must be a map/);
    bad({ tap_action: "more-info" }, /tap_action must be an action/);
    new Card().setConfig({ grid_options: { columns: 12 }, entities: { upload: null }, visibility: [] });
  });

  await test("colors set CSS variables; load colours reach the drawing", () => {
    const c = render(states(), { colors: { down: "red" }, loads: [{ name: "X", entity: "sensor.load_1m", color: "teal" }] });
    assert.strictEqual(c.style.getPropertyValue("--nc-down"), "red");
    assert(c._el.loads[0].innerHTML.includes("fill:teal"));
  });

  await test("names are escaped", () => {
    const c = render(states(), { name: "<b>x</b>", loads: [{ name: "<i>", entity: "sensor.load_1m" }] });
    assert(!c.shadowRoot.querySelector(".ld .n i"));
    c._tap();
    assert(!c._el.dialog.querySelector(".dh b"));
  });

  await test("the defaults hold nothing personal", () => {
    const defaults = src.slice(src.indexOf("const NC_DEFAULTS"), src.indexOf("/* colors key"));
    assert(!/\d+_\d+_\d+_\d+/.test(defaults), "no IP-like entity ids");
    assert(!/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/.test(src), "no IP addresses");
  });

  /* ---- editor ---- */

  await test("editor: empty config shows the defaults and writes nothing back", () => {
    const data = Editor.toData({ type: "custom:network-card" });
    assert.strictEqual(data.name, "Home network");
    assert.strictEqual(data.line_speed, 1000);
    assert.strictEqual(data.entities.download, "sensor.dream_machine_pro_port_9_rx");
    assert.strictEqual(data.server_2.protection, "switch.adguard_home_protection_2");
    assert.strictEqual(data.server_3.name, "");
    assert.strictEqual(data.load_1.entity, "sensor.load_1m");
    assert.deepStrictEqual(Editor.toConfig(data, { type: "custom:network-card" }), { type: "custom:network-card" });
  });

  await test("editor: changes, cleared entities, slots, unknown keys", () => {
    const prev = { type: "custom:network-card", grid_options: { columns: 12, rows: 3 } };
    const data = Editor.toData(prev);
    data.name = "Net";
    data.busy_above = 40;
    data.entities.upload = "";
    data.server_2.slow_above = 3000;
    data.load_2 = { name: "Server 1", entity: "sensor.server_1_load", color: "" };
    const cfg = Editor.toConfig(data, prev);
    assert.deepStrictEqual(cfg.grid_options, { columns: 12, rows: 3 });
    assert.strictEqual(cfg.name, "Net");
    assert.strictEqual(cfg.busy_above, 40);
    assert.deepStrictEqual(cfg.entities, { upload: null });
    assert.strictEqual(cfg.servers.length, 2);
    assert.strictEqual(cfg.servers[1].slow_above, 3000);
    assert.deepStrictEqual(cfg.loads, [{ name: "HA", entity: "sensor.load_1m" }, { name: "Server 1", entity: "sensor.server_1_load" }]);
    new Card().setConfig(cfg);
    // and back
    const again = Editor.toConfig(Editor.toData(cfg), cfg);
    assert.deepStrictEqual(again, cfg);
  });

  await test("editor: removing all servers and loads writes empty lists", () => {
    const data = Editor.toData({});
    for (const k of ["server_1", "server_2"]) data[k] = { name: "", queries: "", blocked: "", ratio: "", speed: "", protection: "", filtering: "" };
    data.load_1 = { name: "", entity: "", color: "" };
    const cfg = Editor.toConfig(data, {});
    assert.deepStrictEqual(cfg.servers, []);
    assert.deepStrictEqual(cfg.loads, []);
    const c = new Card();
    c.setConfig(cfg);
    assert.strictEqual(c.getGridOptions().rows, 2);
    assert.deepStrictEqual(Editor.toConfig(Editor.toData(cfg), cfg), cfg);
  });

  await test("editor: actions and colours round trip", () => {
    const cfg = { type: "custom:network-card", tap_action: { action: "navigate", navigation_path: "/x" }, colors: { warn: "orange" } };
    assert.deepStrictEqual(Editor.toConfig(Editor.toData(cfg), cfg), cfg);
  });

  console.log(`network-card: ${n} tests passed`);
  process.exit(0); // the cards keep their statistics timers running
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
