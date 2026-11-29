// Where is the biggest opportunity to speed up stroke imaging?
// Data comes from pipeline/build_data.py (docs/data/*.json). All charts are hand-built with D3.
// Key metric: patients who missed the 45-minute window = stroke patients × (1 − share read within 45 min).

const fmtInt = d3.format(",");
const fmt0 = d3.format(".0f");
const fmt1 = d3.format(".1f");
const COLORS = { priority: "#e0662b", other: "#9aa3b2", accent: "#2f6fdd", ink: "#18202f", line: "#e4e7ed" };
const EFFECTS = [10, 25, 50]; // assumed share of missed-window patients moved inside the window

const state = {
  stroke: [], ranked: [], summary: null, meta: null,
  selectedState: "", focus: 20, view: "hospitals", mapMetric: "missed", us: null,
};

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
  renderStates();
  renderTable();
}

// ---------- header & KPIs ----------
function renderHeader() {
  const p = state.summary.patients;
  d3.select("#headline").html(
    `In one year, <strong>${fmtInt(p.delayed)}</strong> stroke patients in US emergency departments missed the 45-minute window for a brain scan read. ` +
    `Just <strong>20% of hospitals</strong> account for <strong>${fmt0(p.concentration["20"])}%</strong> of them.`
  );
  const period = state.meta.measure_periods?.OP_23;
  const periodText = period ? `Reporting period ${period.start_date} to ${period.end_date}` : "";
  d3.select("#data-period").text(`${periodText} · ${fmtInt(p.hospitals)} hospitals reporting · data refreshed ${state.meta.built_at.slice(0, 10)}`);
}

function renderKpis() {
  const p = state.summary.patients;
  const cards = [
    { label: "Stroke patients in the measure", value: fmtInt(p.stroke_patients), note: `across ${fmtInt(p.hospitals)} hospitals` },
    { label: "Missed the 45-minute window", value: fmtInt(p.delayed), cls: "priority", note: `${fmt1(p.delayed_share)}% of stroke patients` },
    { label: "Held by the top 20% of hospitals", value: `${fmt0(p.concentration["20"])}%`, note: `top 30%: ${fmt0(p.concentration["30"])}% · top 50%: ${fmt0(p.concentration["50"])}%` },
    { label: "Link to general ED crowding", value: "None", note: `correlation with median ED time: r = ${p.corr_op23_op18b}` },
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

  d3.selectAll(".toggle button").on("click", (e) => {
    state.view = e.currentTarget.dataset.view;
    d3.selectAll(".toggle button").classed("active", function () { return this.dataset.view === state.view; });
    renderMap();
  });
  d3.select("#map-metric").on("change", (e) => { state.mapMetric = e.target.value; renderMap(); });
  d3.select("#sc-focus").on("input", (e) => { state.focus = +e.target.value; renderSizing(); });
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
  d3.select("#map-sub").text("Each circle is a hospital. Right = more stroke scans read within 45 minutes. Up = more stroke patients. Circle size = patients who missed the window. The shaded corner holds high-volume hospitals below the national median.");
  const host = d3.select("#chart-map");
  host.selectAll("*").remove();
  const width = host.node().clientWidth;
  const height = 460;
  const m = { top: 16, right: 24, bottom: 44, left: 56 };
  const data = state.stroke;
  const medX = state.summary.op23.median;
  const medY = d3.median(data, (d) => d.op23_n);

  const x = d3.scaleLinear().domain([0, 100]).range([m.left, width - m.right]);
  const y = d3.scaleLog().domain([d3.min(data, (d) => d.op23_n) * 0.92, d3.max(data, (d) => d.op23_n) * 1.15]).range([height - m.bottom, m.top]);
  const yTicks = [10, 20, 50, 100, 200, 500].filter((t) => t >= y.domain()[0] && t <= y.domain()[1]);
  const r = d3.scaleSqrt().domain([0, d3.max(data, (d) => d.missed)]).range([1.5, 16]);
  const isPriority = (d) => d.op23 < medX && d.op23_n > medY;

  const svg = host.append("svg").attr("width", width).attr("height", height);

  svg.append("rect").attr("x", x(0)).attr("y", y.range()[1]).attr("width", x(medX) - x(0)).attr("height", y(medY) - y.range()[1])
    .attr("fill", "#fdf0e8");
  svg.append("text").attr("class", "annot priority").attr("x", x(0) + 8).attr("y", m.top + 16)
    .text("High volume, below-median timeliness");

  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.bottom})`)
    .call(d3.axisBottom(x).ticks(10).tickFormat((d) => `${d}%`));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`)
    .call(d3.axisLeft(y).tickValues(yTicks).tickFormat(d3.format("d")));
  svg.append("text").attr("class", "axis-title").attr("x", width - m.right).attr("y", height - 8).attr("text-anchor", "end")
    .text("Stroke scans read within 45 minutes →");
  svg.append("text").attr("class", "axis-title").attr("transform", `translate(14,${m.top}) rotate(-90)`).attr("text-anchor", "end")
    .text("Stroke patients per year (log scale) →");

  svg.append("line").attr("class", "ref-line").attr("x1", x(medX)).attr("x2", x(medX)).attr("y1", m.top).attr("y2", height - m.bottom);
  svg.append("text").attr("class", "annot").attr("x", x(medX) + 4).attr("y", height - m.bottom - 6).text(`national median ${fmt0(medX)}%`);
  svg.append("line").attr("class", "ref-line").attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(medY)).attr("y2", y(medY));
  svg.append("text").attr("class", "annot").attr("x", width - m.right).attr("y", y(medY) - 4).attr("text-anchor", "end").text(`median volume ${fmt0(medY)} patients`);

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

  const labelled = (sel ? dots.filter((d) => d.state === sel) : dots).slice(0, 3);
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

// ---------- sizing the opportunity ----------
function renderSizing() {
  const p = state.summary.patients;
  const k = Math.max(1, Math.round((state.focus / 100) * state.ranked.length));
  const target = state.ranked.slice(0, k);
  const pool = d3.sum(target, (d) => d.missed);
  const patients = d3.sum(target, (d) => d.op23_n);
  const shareOfNational = (pool / p.delayed) * 100;

  d3.select("#sc-focus-value").text(`${state.focus}%`);
  const cards = [
    { label: "Target hospitals", value: fmtInt(k) },
    { label: "Stroke patients a year there", value: fmtInt(Math.round(patients)) },
    { label: "Missed the window (addressable)", value: fmtInt(Math.round(pool)), cls: "priority" },
    { label: "Share of the national total", value: `${fmt0(shareOfNational)}%` },
  ];
  d3.select("#sizing-cards").selectAll(".mini").data(cards).join("div").attr("class", "mini")
    .html((d) => `<p class="label">${d.label}</p><p class="value ${d.cls || ""}">${d.value}</p>`);

  d3.select("#sens-table tbody").selectAll("tr").data(EFFECTS).join("tr").html((e) => {
    const gained = pool * (e / 100);
    return `<td>${e}% of them moved inside the window</td><td class="num"><strong>${fmtInt(Math.round(gained))}</strong></td><td class="num">${fmt1(gained / k)}</td>`;
  });
  d3.select("#calc-note").text(
    `How it's calculated: the ${fmtInt(k)} hospitals with the most missed-window patients hold ${fmtInt(Math.round(pool))} of the ${fmtInt(p.delayed)} nationally. ` +
    `Each row multiplies that pool by the assumed effect.`
  );
  renderCurve(k);
}

function renderCurve(k) {
  const host = d3.select("#chart-curve");
  host.selectAll("*").remove();
  const width = host.node().clientWidth;
  const height = 340;
  const m = { top: 16, right: 20, bottom: 40, left: 48 };
  const total = d3.sum(state.ranked, (d) => d.missed);
  const n = state.ranked.length;
  let cum = 0;
  const pts = [{ px: 0, py: 0 }].concat(state.ranked.map((d, i) => { cum += d.missed; return { px: ((i + 1) / n) * 100, py: (cum / total) * 100 }; }));

  const x = d3.scaleLinear().domain([0, 100]).range([m.left, width - m.right]);
  const y = d3.scaleLinear().domain([0, 100]).range([height - m.bottom, m.top]);
  const svg = host.append("svg").attr("width", width).attr("height", height);

  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.bottom})`).call(d3.axisBottom(x).ticks(5).tickFormat((d) => `${d}%`));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((d) => `${d}%`));
  svg.append("text").attr("class", "axis-title").attr("x", width - m.right).attr("y", height - 6).attr("text-anchor", "end").text("Share of hospitals targeted, largest first →");
  svg.append("text").attr("class", "axis-title").attr("transform", `translate(12,${m.top}) rotate(-90)`).attr("text-anchor", "end").text("Share of missed-window patients covered →");

  svg.append("line").attr("class", "ref-line").attr("x1", x(0)).attr("y1", y(0)).attr("x2", x(100)).attr("y2", y(100));
  svg.append("text").attr("class", "annot").attr("x", x(62)).attr("y", y(55)).attr("fill", "#9aa3b2").text("if delays were spread evenly");

  // shade the targeted part of the curve
  const targeted = pts.filter((d) => d.px <= (k / n) * 100 + 1e-9);
  svg.append("path").datum(pts).attr("fill", "#f6f7f9")
    .attr("d", d3.area().x((d) => x(d.px)).y0(y(0)).y1((d) => y(d.py)));
  svg.append("path").datum(targeted).attr("fill", "#fdf0e8")
    .attr("d", d3.area().x((d) => x(d.px)).y0(y(0)).y1((d) => y(d.py)));
  svg.append("path").datum(pts).attr("fill", "none").attr("stroke", COLORS.priority).attr("stroke-width", 2)
    .attr("d", d3.line().x((d) => x(d.px)).y((d) => y(d.py)));

  const fx = (k / n) * 100;
  const fy = pts[k].py;
  svg.append("line").attr("stroke", COLORS.ink).attr("stroke-dasharray", "2 2").attr("x1", x(fx)).attr("x2", x(fx)).attr("y1", y(0)).attr("y2", y(fy));
  svg.append("line").attr("stroke", COLORS.ink).attr("stroke-dasharray", "2 2").attr("x1", x(0)).attr("x2", x(fx)).attr("y1", y(fy)).attr("y2", y(fy));
  svg.append("circle").attr("cx", x(fx)).attr("cy", y(fy)).attr("r", 5).attr("fill", COLORS.priority);
  const right = x(fx) > width * 0.6;
  svg.append("text").attr("class", "annot priority")
    .attr("x", x(fx) + (right ? -10 : 10)).attr("y", y(fy) + 18).attr("text-anchor", right ? "end" : "start")
    .text(`${fmt0(fx)}% of hospitals → ${fmt0(fy)}% of missed-window patients`);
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
