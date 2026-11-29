// Where is the biggest opportunity to speed up stroke imaging?
// Data comes from pipeline/build_data.py (docs/data/*.json). All charts are hand-built with D3.
// Key metric: patients who missed the 45-minute window = stroke patients × (1 − share read within 45 min).

const fmtInt = d3.format(",");
const fmt0 = d3.format(".0f");
const fmt1 = d3.format(".1f");
const COLORS = { priority: "#e0662b", other: "#9aa3b2", accent: "#2f6fdd", ink: "#18202f", line: "#e4e7ed" };

const state = {
  stroke: [], ranked: [], summary: null, meta: null,
  selectedState: "", focus: 20, effect: 25, mode: "effect", benchmark: "median", rate: 40, view: "states", mapMetric: "share", us: null,
};

const isPhone = () => window.innerWidth <= 600;

const tip = d3.select("#tooltip");
const showTip = (e, html) => tip.style("opacity", 1).style("left", `${e.clientX + 14}px`).style("top", `${e.clientY - 12}px`).html(html);
const hideTip = () => tip.style("opacity", 0);

// CMS names are upper case. Title-case them, but keep short acronyms (UNM, OSF) as they are.
const KEEP_LOWER = new Set(["THE", "OF", "AND", "AT", "ST", "MT", "FT", "DR", "INC", "LLC", "IN", "ON", "FOR", "BAY", "LEE", "ANN", "AVE", "SAN", "LOS", "LAS", "DEL", "VAN", "OAK", "ELK", "WAY", "NEW"]);
const titleCase = (s) => (s || "").split(/(\s+|-|\/)/).map((w) => {
  if (/^[A-Z]{2,3}$/.test(w) && !KEEP_LOWER.has(w)) return w;
  return w.toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}).join("");

// FIPS code → postal abbreviation, to join us-atlas shapes with CMS states
const FIPS = { "01": "AL", "02": "AK", "04": "AZ", "05": "AR", "06": "CA", "08": "CO", "09": "CT", "10": "DE", "11": "DC", "12": "FL", "13": "GA", "15": "HI", "16": "ID", "17": "IL", "18": "IN", "19": "IA", "20": "KS", "21": "KY", "22": "LA", "23": "ME", "24": "MD", "25": "MA", "26": "MI", "27": "MN", "28": "MS", "29": "MO", "30": "MT", "31": "NE", "32": "NV", "33": "NH", "34": "NJ", "35": "NM", "36": "NY", "37": "NC", "38": "ND", "39": "OH", "40": "OK", "41": "OR", "42": "PA", "44": "RI", "45": "SC", "46": "SD", "47": "TN", "48": "TX", "49": "UT", "50": "VT", "51": "VA", "53": "WA", "54": "WV", "55": "WI", "56": "WY", "72": "PR" };

Promise.all([
  d3.json("data/hospitals.json"),
  d3.json("data/summary.json"),
  d3.json("data/metadata.json"),
  d3.json("data/kpi_dictionary.json"),
]).then(([hospitals, summary, meta, kpis]) => {
  state.summary = summary;
  state.meta = meta;
  state.stroke = hospitals
    .filter((d) => d.op23 != null && d.op23_n != null)
    .map((d) => ({ ...d, missed: d.op23_delayed ?? d.op23_n * (1 - d.op23 / 100) }));
  state.ranked = [...state.stroke].sort((a, b) => b.missed - a.missed);
  state.ranked.forEach((d, i) => { d.rank = i + 1; });
  state.byState = new Map(summary.by_state.map((d) => [d.state, d]));

  renderHeader();
  renderKpis();
  renderKpiDictionary(kpis);
  setupControls();
  renderAll();
  window.addEventListener("resize", debounce(renderAll, 150));
}).catch((err) => {
  console.error(err);
  d3.select("#headline").text("Data is not available yet. The pipeline runs on GitHub Actions.");
});

function renderAll() {
  renderMap();
  renderSizing();
  renderRollout();
  renderStates();
  renderTable();
}

// ---------- header & KPIs ----------
function renderHeader() {
  const p = state.summary.patients;
  d3.select("#headline").html(
    `In one year, <strong>${fmtInt(p.delayed)}</strong> stroke patients in US emergency departments missed the 45-minute window for a brain scan read. ` +
    `Just <strong>20% of hospitals</strong> account for <strong>${fmt0(p.concentration["20"])}%</strong> of them. ` +
    `<span class="why-line">Guidelines call for the scan to be read within 45 minutes because treatment can't start until it is (<a href="#why">why it matters</a>).</span>`
  );
  const period = state.meta.measure_periods?.OP_23;
  const periodText = period ? `Reporting period ${period.start_date} to ${period.end_date}` : "";
  d3.select("#data-period").text(`${periodText} · ${fmtInt(p.hospitals)} hospitals reporting · data refreshed ${state.meta.built_at.slice(0, 10)}`);
}

function focusArea() {
  const medX = state.summary.op23.median;
  const medY = d3.median(state.stroke, (d) => d.op23_n);
  const rows = state.stroke.filter((d) => d.op23 < medX && d.op23_n > medY);
  return { n: rows.length, share: (d3.sum(rows, (d) => d.missed) / state.summary.patients.delayed) * 100 };
}

function renderKpis() {
  const p = state.summary.patients;
  const focus = focusArea();
  const cards = [
    { label: "Stroke patients in the measure", value: fmtInt(p.stroke_patients), note: `across ${fmtInt(p.hospitals)} hospitals` },
    { label: "Missed the 45-minute window", value: fmtInt(p.delayed), cls: "priority", note: `${fmt1(p.delayed_share)}% of stroke patients` },
    { label: "Held by the top 20% of hospitals", value: `${fmt0(p.concentration["20"])}%`, note: `top 30%: ${fmt0(p.concentration["30"])}% · top 50%: ${fmt0(p.concentration["50"])}%` },
    { label: "Hospitals in the focus area", value: fmtInt(focus.n), note: `high volume, below-median timeliness · ${fmt0(focus.share)}% of missed windows` },
  ];
  d3.select("#kpis").selectAll(".kpi").data(cards).join("div").attr("class", "kpi")
    .html((d) => `<p class="label">${d.label}</p><p class="value ${d.cls || ""}">${d.value}</p><p class="note">${d.note}</p>`);
}

function renderKpiDictionary(kpis) {
  d3.select("#kpi-dictionary tbody").selectAll("tr").data(kpis).join("tr")
    .html((d) => `<td>${d.name}</td><td>${d.cms_id}</td><td>${d.definition}</td><td>${d.unit}</td><td>${d.better ?? "–"}</td>`);
}

// ---------- controls ----------
function setupControls() {
  const states = [...new Set(state.stroke.map((d) => d.state))].sort();
  d3.select("#state-filter").selectAll("option.st").data(states).join("option")
    .attr("class", "st").attr("value", (d) => d).text((d) => d);
  d3.select("#state-filter").on("change", (e) => setState(e.target.value, true));

  d3.selectAll("#view-toggle button").on("click", (e) => {
    state.view = e.currentTarget.dataset.view;
    d3.selectAll("#view-toggle button").classed("active", function () { return this.dataset.view === state.view; });
    renderMap();
  });
  d3.selectAll("#mode-toggle button").on("click", (e) => {
    state.mode = e.currentTarget.dataset.mode;
    d3.selectAll("#mode-toggle button").classed("active", function () { return this.dataset.mode === state.mode; });
    renderSizing();
  });
  const bms = [
    { key: "median", label: `National median · ${fmt0(state.summary.op23.median)}%` },
    { key: "p75", label: `Top quartile · ${fmt0(state.summary.op23.p75)}%` },
  ];
  d3.select("#benchmarks").selectAll("button").data(bms).join("button")
    .attr("data-bm", (d) => d.key).classed("active", (d) => d.key === state.benchmark).text((d) => d.label)
    .on("click", (e, d) => {
      state.benchmark = d.key;
      d3.selectAll("#benchmarks button").classed("active", (b) => b.key === state.benchmark);
      renderSizing();
    });
  d3.select("#ro-rate").on("input", (e) => { state.rate = +e.target.value; renderRollout(); });
  // charts inside collapsed sections have no width until opened
  d3.select("#rollout").on("toggle", (e) => { if (e.target.open) renderRollout(); });
  d3.select("#map-metric").on("change", (e) => { state.mapMetric = e.target.value; renderMap(); });
  d3.select("#sc-focus").on("input", (e) => { state.focus = +e.target.value; renderSizing(); });
  d3.selectAll(".marks span").on("click", (e) => setEffect(+e.currentTarget.dataset.effect))
    .classed("active", function () { return +this.dataset.effect === state.effect; });
  d3.select("#sc-effect").on("input", (e) => setEffect(+e.target.value));
}

function setEffect(v) {
  state.effect = v;
  d3.select("#sc-effect").property("value", v);
  d3.selectAll(".marks span").classed("active", function () { return +this.dataset.effect === v; });
  renderSizing();
  renderRollout();
}

function setState(s, fromSelect = false) {
  state.selectedState = fromSelect ? s : (state.selectedState === s ? "" : s);
  d3.select("#state-filter").property("value", state.selectedState);
  renderMap();
  renderStates();
  renderTable();
}

// ---------- opportunity map (two views) ----------
function renderMap() {
  d3.select("#chart-map").node().parentNode.setAttribute("data-view-active", state.view);
  if (state.view === "states") return renderUsMap();
  renderScatter();
}

function renderScatter() {
  d3.select("#map-sub").text(`Each circle is a hospital. Right = more stroke scans read within 45 minutes. Up = more stroke patients. Circle size = patients who missed the window. The shaded focus area holds high-volume hospitals below the national median. Read timeliness barely tracks overall ED crowding (r = ${state.summary.patients.corr_op23_op18b} with median ED time), so busy EDs are not automatically the slow ones.`);
  const host = d3.select("#chart-map");
  host.selectAll("*").remove();
  const width = host.node().clientWidth;
  const phone = isPhone();
  const height = phone ? 380 : 460;
  const m = phone ? { top: 16, right: 22, bottom: 44, left: 44 } : { top: 16, right: 24, bottom: 44, left: 56 };
  const data = state.stroke;
  const medX = state.summary.op23.median;
  const medY = d3.median(data, (d) => d.op23_n);

  const x = d3.scaleLinear().domain([0, 100]).range([m.left, width - m.right]);
  const y = d3.scaleLog().domain([d3.min(data, (d) => d.op23_n) * 0.92, d3.max(data, (d) => d.op23_n) * 1.15]).range([height - m.bottom, m.top]);
  const yTicks = [10, 20, 50, 100, 200, 500].filter((t) => t >= y.domain()[0] && t <= y.domain()[1]);
  const r = d3.scaleSqrt().domain([0, d3.max(data, (d) => d.missed)]).range([1.5, phone ? 12 : 16]);
  const isPriority = (d) => d.op23 < medX && d.op23_n > medY;

  const svg = host.append("svg").attr("width", width).attr("height", height);

  svg.append("rect").attr("x", x(0)).attr("y", y.range()[1]).attr("width", x(medX) - x(0)).attr("height", y(medY) - y.range()[1])
    .attr("fill", "#fdf0e8");
  svg.append("text").attr("class", "annot priority").attr("x", x(0) + 8).attr("y", m.top + 16)
    .text(phone ? "High volume, below median" : "High volume, below-median timeliness");

  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.bottom})`)
    .call(d3.axisBottom(x).ticks(phone ? 5 : 10).tickFormat((d) => `${d}%`));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`)
    .call(d3.axisLeft(y).tickValues(yTicks).tickFormat(d3.format("d")));
  svg.append("text").attr("class", "axis-title").attr("x", width - m.right).attr("y", height - 8).attr("text-anchor", "end")
    .text("Stroke scans read within 45 minutes →");
  svg.append("text").attr("class", "axis-title").attr("transform", `translate(14,${m.top}) rotate(-90)`).attr("text-anchor", "end")
    .text("Stroke patients per year (log scale) →");

  svg.append("line").attr("class", "ref-line").attr("x1", x(medX)).attr("x2", x(medX)).attr("y1", m.top).attr("y2", height - m.bottom);
  svg.append("text").attr("class", "annot").attr("x", phone ? x(medX) - 4 : x(medX) + 4).attr("y", m.top + 32)
    .attr("text-anchor", phone ? "end" : "start").text(`${phone ? "median" : "national median"}: ${fmt0(medX)}%`);
  svg.append("line").attr("class", "ref-line").attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(medY)).attr("y2", y(medY));
  svg.append("text").attr("class", "annot").attr("x", m.left + 4).attr("y", y(medY) + 14).text(`median volume: ${fmt0(medY)} patients`);

  const sel = state.selectedState;
  const dots = [...data].sort((a, b) => b.missed - a.missed);
  svg.append("g").selectAll("circle").data(dots).join("circle")
    .attr("cx", (d) => x(d.op23)).attr("cy", (d) => y(d.op23_n)).attr("r", (d) => r(d.missed))
    .attr("fill", (d) => (isPriority(d) ? COLORS.priority : COLORS.other))
    .attr("fill-opacity", (d) => (sel && d.state !== sel ? 0.06 : isPriority(d) ? 0.6 : 0.35))
    .attr("stroke", (d) => (sel && d.state === sel ? COLORS.ink : "#fff"))
    .attr("stroke-width", (d) => (sel && d.state === sel ? 1 : 0.5))
    .on("mousemove", (e, d) => showTip(e, hospitalTip(d)))
    .on("mouseleave", hideTip);

  // On phones names don't fit beside the circles; tap a circle for its details instead.
  const labelled = phone ? [] : (sel ? dots.filter((d) => d.state === sel) : dots).slice(0, 3);
  svg.append("g").selectAll("text").data(labelled).join("text").attr("class", "annot")
    .attr("x", (d) => x(d.op23) + r(d.missed) + 4).attr("y", (d) => y(d.op23_n) + 4)
    .text((d) => `${titleCase(d.name)} (${d.state})`);
}

async function renderUsMap() {
  const byShare = state.mapMetric === "share";
  d3.select("#map-sub").text(byShare
    ? "Share of each state's stroke patients who missed the 45-minute window. Darker = worse timeliness. Click a state to filter."
    : "Stroke patients who missed the 45-minute window, by state. Darker = bigger opportunity. Click a state to filter.");
  if (!state.us) {
    state.us = await d3.json("https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json");
  }
  if (state.view !== "states") return;
  const host = d3.select("#chart-map");
  host.selectAll("*").remove();
  const width = host.node().clientWidth;
  const height = Math.min(520, Math.max(320, width * 0.6));
  const geo = topojson.feature(state.us, state.us.objects.states);
  const features = geo.features.filter((f) => FIPS[f.id] && FIPS[f.id] !== "PR");
  const projection = d3.geoAlbersUsa().fitExtent([[8, 28], [width - 8, height - 8]], { type: "FeatureCollection", features });
  const path = d3.geoPath(projection);

  const value = (abbr) => {
    const s = state.byState.get(abbr);
    if (!s) return null;
    return byShare ? s.delayed_share : s.delayed;
  };
  const vals = features.map((f) => value(FIPS[f.id])).filter((v) => v != null);
  const color = d3.scaleSequential(d3.interpolateOranges).domain(byShare ? d3.extent(vals) : [0, d3.max(vals)]);

  const svg = host.append("svg").attr("width", width).attr("height", height);
  const sel = state.selectedState;
  svg.append("g").selectAll("path").data(features).join("path")
    .attr("class", (f) => `state-shape${sel === FIPS[f.id] ? " selected" : ""}`)
    .attr("d", path)
    .attr("fill", (f) => { const v = value(FIPS[f.id]); return v == null ? "#eef0f3" : color(v); })
    .attr("fill-opacity", (f) => (sel && sel !== FIPS[f.id] ? 0.35 : 1))
    .on("click", (e, f) => setState(FIPS[f.id]))
    .on("mousemove", (e, f) => {
      const s = state.byState.get(FIPS[f.id]);
      showTip(e, s
        ? `<strong>${FIPS[f.id]}</strong><br>${fmtInt(Math.round(s.delayed))} of ${fmtInt(s.patients)} stroke patients missed the window (${fmt1(s.delayed_share)}%)<br>${s.hospitals} hospitals reporting · median hospital ${fmt0(s.op23_median)}% read in time<br><em>Click to filter</em>`
        : `<strong>${FIPS[f.id]}</strong><br>No hospitals reporting`);
    })
    .on("mouseleave", hideTip);

  // state labels where they fit
  svg.append("g").selectAll("text").data(features.filter((f) => path.area(f) > 900)).join("text")
    .attr("class", "state-label")
    .attr("transform", (f) => `translate(${path.centroid(f)})`)
    .text((f) => FIPS[f.id]);

  // legend
  const lw = Math.min(260, width * 0.4);
  const lx = width - lw - 16;
  const defs = svg.append("defs");
  const grad = defs.append("linearGradient").attr("id", "legend-grad");
  d3.range(0, 1.01, 0.1).forEach((t) => grad.append("stop").attr("offset", `${t * 100}%`).attr("stop-color", color(color.domain()[0] + t * (color.domain()[1] - color.domain()[0]))));
  svg.append("rect").attr("x", lx).attr("y", 8).attr("width", lw).attr("height", 10).attr("rx", 3).attr("fill", "url(#legend-grad)");
  const lscale = d3.scaleLinear().domain(color.domain()).range([lx, lx + lw]);
  svg.append("g").attr("class", "axis").attr("transform", "translate(0,18)")
    .call(d3.axisBottom(lscale).ticks(4).tickFormat((d) => (byShare ? `${fmt0(d)}%` : fmtInt(d))).tickSize(4))
    .select(".domain").remove();
}

function hospitalTip(d) {
  return `<strong>${titleCase(d.name)}</strong><br>${titleCase(d.city)}, ${d.state}<br>` +
    `${fmt0(d.op23)}% read within 45 min · ${fmtInt(d.op23_n)} stroke patients<br>` +
    `≈${fmt0(d.missed)} missed the window · rank #${d.rank}` +
    (d.op18b != null ? `<br>Median ED time ${fmt0(d.op18b)} min` : "");
}

// ---------- where improvement reaches the most patients ----------
function renderSizing() {
  const p = state.summary.patients;
  const n = state.ranked.length;
  const k = Math.max(1, Math.round((state.focus / 100) * n));
  const focus = state.ranked.slice(0, k);
  const rest = state.ranked.slice(k);
  const pool = d3.sum(focus, (d) => d.missed);
  const coverage = (pool / p.delayed) * 100;
  const avgFocus = pool / k;
  const avgRest = rest.length ? d3.sum(rest, (d) => d.missed) / rest.length : 0;

  d3.select("#sc-focus-value").text(`${state.focus}%`);
  renderRibbon({ k, n, pool, total: p.delayed, coverage });
  d3.select("#ribbon-note").html(rest.length
    ? `These ${fmtInt(k)} hospitals average <strong>${fmt1(avgFocus)}</strong> missed-window patients a year each, about <strong>${fmt1(avgFocus / avgRest)}×</strong> the ${fmt1(avgRest)} at the other hospitals.`
    : `All ${fmtInt(k)} hospitals are included.`);

  // scenario
  document.getElementById("sizing").setAttribute("data-mode", state.mode);
  const inTimeBefore = 100 - p.delayed_share;
  let gained, calc, cards;
  if (state.mode === "effect") {
    gained = pool * (state.effect / 100);
    d3.select("#sc-effect-value").text(`${state.effect}%`);
    calc = `The ${fmtInt(k)} focus hospitals had ${fmtInt(Math.round(pool))} of the ${fmtInt(p.delayed)} missed-window patients nationally. ` +
      `${fmtInt(Math.round(pool))} × ${state.effect}% = ${fmtInt(Math.round(gained))}.`;
    cards = [
      { label: "More patients read within 45 minutes", value: `≈${fmtInt(Math.round(gained))} a year`, cls: "priority", sub: `about ${fmt1(gained / k)} per focus hospital` },
    ];
  } else {
    const bmValue = state.benchmark === "median" ? state.summary.op23.median : state.summary.op23.p75;
    const below = focus.filter((d) => d.op23 < bmValue);
    gained = d3.sum(below, (d) => d.op23_n * (bmValue - d.op23) / 100);
    calc = `${fmtInt(below.length)} of the ${fmtInt(k)} focus hospitals read fewer than ${fmt0(bmValue)}% of stroke scans in time. ` +
      `For each: patients × (benchmark − current share), summed = ${fmtInt(Math.round(gained))}. Hospitals already above the benchmark add nothing.`;
    cards = [
      { label: "More patients read within 45 minutes", value: `≈${fmtInt(Math.round(gained))} a year`, cls: "priority", sub: `${fmtInt(below.length)} of ${fmtInt(k)} focus hospitals are below ${fmt0(bmValue)}%` },
    ];
  }
  const inTimeAfter = 100 - ((p.delayed - gained) / p.stroke_patients) * 100;
  cards.push({ label: "Stroke patients read in time, nationally", value: `${fmt1(inTimeBefore)}% → ${fmt1(inTimeAfter)}%`, sub: "share of all stroke patients" });
  d3.select("#scenario-cards").selectAll(".mini").data(cards).join("div").attr("class", "mini")
    .html((d) => `<p class="label">${d.label}</p><p class="value ${d.cls || ""}">${d.value}</p><p class="sub">${d.sub}</p>`);
  d3.select("#calc-note").text(calc);
}

// ---------- rollout over time ----------
function renderRollout() {
  if (!document.getElementById("rollout").open) return;
  const Q = 8;
  const n = state.ranked.length;
  const eff = state.effect / 100;
  const perHospitalQ = state.ranked.map((d) => (d.missed * eff) / 4);
  const prefix = [0];
  perHospitalQ.forEach((v, i) => prefix.push(prefix[i] + v));
  let cum = 0;
  const rows = d3.range(1, Q + 1).map((q) => {
    const onboard = Math.min(q * state.rate, n);
    const reached = prefix[onboard];
    cum += reached;
    return { q: `Q${q}`, onboard, reached, cum };
  });

  d3.select("#ro-rate-value").text(state.rate);
  d3.select("#ro-effect-note").text(`Assumes each hospital avoids ${state.effect}% of its delays (set in the scenario above), starting from the quarter it begins.`);
  const y1 = rows[3].cum;
  const y2 = rows[7].cum;
  d3.select("#rollout-cards").selectAll(".mini").data([
    { label: "Hospitals started after 2 years", value: fmtInt(rows[7].onboard) },
    { label: "Patients reached in year 1", value: `≈${fmtInt(Math.round(y1))}` },
    { label: "Patients reached over 2 years", value: `≈${fmtInt(Math.round(y2))}`, cls: "priority" },
    { label: "Run rate by Q8", value: `≈${fmtInt(Math.round(rows[7].reached * 4))}`, sub: "patients a year" },
  ]).join("div").attr("class", "mini")
    .html((d) => `<p class="label">${d.label}</p><p class="value ${d.cls || ""}">${d.value}</p>${d.sub ? `<p class="sub">${d.sub}</p>` : ""}`);

  const host = d3.select("#chart-rollout");
  host.selectAll("*").remove();
  const width = host.node().clientWidth;
  const phone = isPhone();
  const height = phone ? 260 : 300;
  const m = phone ? { top: 24, right: 40, bottom: 32, left: 36 } : { top: 24, right: 52, bottom: 32, left: 48 };
  const x = d3.scaleBand().domain(rows.map((d) => d.q)).range([m.left, width - m.right]).padding(0.3);
  const yBar = d3.scaleLinear().domain([0, d3.max(rows, (d) => d.reached) * 1.15 || 1]).range([height - m.bottom, m.top]).nice();
  const yCum = d3.scaleLinear().domain([0, d3.max(rows, (d) => d.cum) * 1.1 || 1]).range([height - m.bottom, m.top]).nice();
  const svg = host.append("svg").attr("width", width).attr("height", height);

  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.bottom})`).call(d3.axisBottom(x).tickSize(0));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`).call(d3.axisLeft(yBar).ticks(4).tickFormat(d3.format("~s")));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${width - m.right},0)`).call(d3.axisRight(yCum).ticks(4).tickFormat(d3.format("~s")));
  svg.append("text").attr("class", "axis-title").attr("x", m.left).attr("y", 12).text(phone ? "Each quarter (bars)" : "Patients reached in the quarter (bars)");
  svg.append("text").attr("class", "axis-title").attr("x", width - m.right).attr("y", 12).attr("text-anchor", "end").text("Cumulative (line)");

  svg.append("g").selectAll("rect").data(rows).join("rect").attr("class", "bar-q")
    .attr("x", (d) => x(d.q)).attr("width", x.bandwidth())
    .attr("y", (d) => yBar(d.reached)).attr("height", (d) => yBar(0) - yBar(d.reached)).attr("rx", 3)
    .on("mousemove", (e, d) => showTip(e, `<strong>${d.q}</strong><br>${fmtInt(d.onboard)} hospitals started so far<br>≈${fmtInt(Math.round(d.reached))} patients reached this quarter<br>≈${fmtInt(Math.round(d.cum))} cumulative`))
    .on("mouseleave", hideTip);
  const line = d3.line().x((d) => x(d.q) + x.bandwidth() / 2).y((d) => yCum(d.cum));
  svg.append("path").datum(rows).attr("class", "line-cum").attr("d", line);
  svg.append("g").selectAll("circle").data(rows).join("circle").attr("class", "dot-cum")
    .attr("cx", (d) => x(d.q) + x.bandwidth() / 2).attr("cy", (d) => yCum(d.cum)).attr("r", 3);
  const last = rows[rows.length - 1];
  svg.append("text").attr("class", "annot").attr("x", x(last.q) + x.bandwidth() / 2).attr("y", yCum(last.cum) - 8).attr("text-anchor", "end")
    .text(`≈${fmtInt(Math.round(last.cum))} over 2 years`);
}

// Two 100% bars: share of hospitals vs share of missed-window patients, joined by a ribbon.
function renderRibbon({ k, n, pool, total, coverage }) {
  const host = d3.select("#chart-ribbon");
  host.selectAll("*").remove();
  const width = host.node().clientWidth;
  const narrow = width < 560;
  const m = { top: 8, right: 8, bottom: 8, left: narrow ? 8 : 230 };
  const barH = 36;
  const gap = 58;
  const height = m.top + (narrow ? 18 : 0) + barH * 2 + gap + m.bottom + (narrow ? 18 : 0);
  const x = d3.scaleLinear().domain([0, 100]).range([m.left, width - m.right]);
  const svg = host.append("svg").attr("width", width).attr("height", height);

  const fh = (k / n) * 100;
  const rows = [
    { key: "h", label: "Hospitals", y: m.top + (narrow ? 18 : 0), split: fh,
      inLabel: `${fmtInt(k)} hospitals · ${fmt0(fh)}%`, outLabel: `${fmtInt(n - k)} · ${fmt0(100 - fh)}%` },
    { key: "p", label: "Patients who missed the window", y: m.top + (narrow ? 36 : 0) + barH + gap, split: coverage,
      inLabel: `${fmtInt(Math.round(pool))} patients · ${fmt0(coverage)}%`, outLabel: `${fmtInt(Math.round(total - pool))} · ${fmt0(100 - coverage)}%` },
  ];
  const [top, bot] = rows;

  // ribbons
  svg.append("path").attr("fill", "#9aa3b2").attr("fill-opacity", 0.15)
    .attr("d", `M${x(top.split)},${top.y + barH} L${x(100)},${top.y + barH} L${x(100)},${bot.y} L${x(bot.split)},${bot.y} Z`);
  svg.append("path").attr("fill", COLORS.priority).attr("fill-opacity", 0.22)
    .attr("d", `M${x(0)},${top.y + barH} L${x(top.split)},${top.y + barH} L${x(bot.split)},${bot.y} L${x(0)},${bot.y} Z`);

  rows.forEach((r) => {
    const g = svg.append("g");
    if (narrow) g.append("text").attr("class", "ribbon-row").attr("x", m.left).attr("y", r.y - 6).text(r.label);
    else g.append("text").attr("class", "ribbon-row").attr("x", m.left - 12).attr("y", r.y + barH / 2 + 4).attr("text-anchor", "end").text(r.label);
    g.append("rect").attr("x", x(0)).attr("y", r.y).attr("width", x(r.split) - x(0)).attr("height", barH).attr("fill", COLORS.priority).attr("rx", 3);
    g.append("rect").attr("x", x(r.split)).attr("y", r.y).attr("width", x(100) - x(r.split)).attr("height", barH).attr("fill", "#d5d9e0").attr("rx", 3);
    const inFits = x(r.split) - x(0) > r.inLabel.length * 7 + 16;
    g.append("text").attr("class", `ribbon-label${inFits ? "" : " dark"}`)
      .attr("x", inFits ? x(0) + 10 : x(r.split) + 8).attr("y", r.y + barH / 2 + 4).text(r.inLabel);
    if (x(100) - x(r.split) > r.outLabel.length * 7 + 16 + (inFits ? 0 : r.inLabel.length * 7 + 16)) {
      g.append("text").attr("class", "ribbon-label dark").attr("x", x(100) - 10).attr("y", r.y + barH / 2 + 4).attr("text-anchor", "end").text(r.outLabel);
    }
  });
}

// ---------- states ----------
function renderStates() {
  const host = d3.select("#chart-states");
  host.selectAll("*").remove();
  const width = host.node().clientWidth;
  const rows = state.summary.by_state.slice(0, 12);
  const m = { top: 8, right: 84, bottom: 24, left: 36 };
  const height = m.top + m.bottom + rows.length * 22;
  const x = d3.scaleLinear().domain([0, d3.max(rows, (d) => d.delayed)]).range([m.left, width - m.right]);
  const y = d3.scaleBand().domain(rows.map((d) => d.state)).range([m.top, height - m.bottom]).padding(0.25);
  const svg = host.append("svg").attr("width", width).attr("height", height);
  const sel = state.selectedState;

  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`).call(d3.axisLeft(y).tickSize(0)).select(".domain").remove();
  svg.append("g").selectAll("rect").data(rows).join("rect")
    .attr("x", m.left).attr("y", (d) => y(d.state)).attr("height", y.bandwidth())
    .attr("width", (d) => x(d.delayed) - m.left).attr("rx", 3)
    .attr("fill", (d) => (sel && d.state !== sel ? COLORS.other : COLORS.priority))
    .attr("fill-opacity", (d) => (sel && d.state !== sel ? 0.35 : 0.85))
    .style("cursor", "pointer")
    .on("click", (e, d) => setState(d.state))
    .on("mousemove", (e, d) => showTip(e, `<strong>${d.state}</strong><br>${fmtInt(Math.round(d.delayed))} of ${fmtInt(d.patients)} stroke patients missed the window (${fmt1(d.delayed_share)}%)<br>${d.hospitals} hospitals · median hospital ${fmt0(d.op23_median)}% read in time<br><em>Click to filter</em>`))
    .on("mouseleave", hideTip);
  svg.append("g").selectAll("text").data(rows).join("text").attr("class", "annot")
    .attr("x", (d) => x(d.delayed) + 6).attr("y", (d) => y(d.state) + y.bandwidth() / 2 + 4)
    .text((d) => `${fmtInt(Math.round(d.delayed))} · ${fmt0(d.delayed_share)}%`);
}

// ---------- table ----------
function renderTable() {
  const sel = state.selectedState;
  const rows = (sel ? state.ranked.filter((d) => d.state === sel) : state.ranked).slice(0, 25);
  const maxM = d3.max(rows, (d) => d.missed) || 1;
  d3.select("#table-sub").text(sel ? `Top ${rows.length} in ${sel}. Choose "All states" above to clear.` : "Top 25 nationally. Pick a state above, or click one on the map or bars, to filter.");
  d3.select("#hospital-table tbody").selectAll("tr").data(rows).join("tr").html((d) =>
    `<td>${d.rank}</td><td>${titleCase(d.name)}<br><span style="color:#5b6475">${titleCase(d.city)}</span></td><td>${d.state}</td>` +
    `<td class="num">${fmtInt(d.op23_n)}</td><td class="num">${fmt0(d.op23)}%</td>` +
    `<td class="num">${fmt0(d.missed)}<span class="bar-cell" style="width:${(d.missed / maxM) * 60}px"></span></td>` +
    `<td class="num">${d.op18b != null ? `${fmt0(d.op18b)} min` : "–"}</td>`);
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
