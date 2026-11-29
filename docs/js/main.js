// Where is the biggest opportunity to speed up stroke imaging?
// Data comes from pipeline/build_data.py (docs/data/*.json). All charts are hand-built with D3.

const fmtInt = d3.format(",");
const fmt0 = d3.format(".0f");
const fmt1 = d3.format(".1f");
const COLORS = { priority: "#e0662b", other: "#9aa3b2", accent: "#2f6fdd", ink: "#18202f", line: "#e4e7ed" };

const state = {
  hospitals: [], stroke: [], ranked: [], summary: null, meta: null,
  selectedState: "", focus: 20, lift: 30,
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

Promise.all([
  d3.json("data/hospitals.json"),
  d3.json("data/summary.json"),
  d3.json("data/metadata.json"),
  d3.json("data/kpi_dictionary.json"),
]).then(([hospitals, summary, meta, kpis]) => {
  state.hospitals = hospitals;
  state.summary = summary;
  state.meta = meta;
  state.stroke = hospitals
    .filter((d) => d.op23 != null && d.op23_n != null)
    .map((d) => ({ ...d, delayed: d.op23_delayed ?? d.op23_n * (1 - d.op23 / 100) }));
  state.ranked = [...state.stroke].sort((a, b) => b.delayed - a.delayed);
  state.ranked.forEach((d, i) => { d.rank = i + 1; });

  renderHeader();
  renderKpis();
  renderKpiDictionary(kpis);
  setupStateFilter();
  setupScenario();
  renderAll();
  window.addEventListener("resize", debounce(renderAll, 150));
}).catch((err) => {
  console.error(err);
  d3.select("#headline").text("Data is not available yet. The pipeline runs on GitHub Actions.");
});

function renderAll() {
  renderMap();
  renderCurve();
  renderStates();
  renderScenario();
  renderTable();
}

// ---------- header & KPIs ----------
function renderHeader() {
  const p = state.summary.patients;
  d3.select("#headline").html(
    `In one year, <strong>${fmtInt(p.delayed)}</strong> stroke patients in US emergency departments did not get their brain scan read within 45 minutes. ` +
    `Just <strong>20% of hospitals</strong> account for <strong>${fmt0(p.concentration["20"])}%</strong> of those delays.`
  );
  const period = state.meta.measure_periods?.OP_23;
  const periodText = period ? `Reporting period ${period.start_date} to ${period.end_date}` : "";
  d3.select("#data-period").text(`${periodText} · ${fmtInt(p.hospitals)} hospitals reporting · data refreshed ${state.meta.built_at.slice(0, 10)}`);
}

function renderKpis() {
  const p = state.summary.patients;
  const weighted = 100 - p.delayed_share;
  const cards = [
    { label: "Stroke patients in the measure", value: fmtInt(p.stroke_patients), note: `across ${fmtInt(p.hospitals)} hospitals` },
    { label: "Scans not read within 45 min", value: fmtInt(p.delayed), cls: "priority", note: `${fmt1(p.delayed_share)}% of patients · ${fmt1(weighted)}% read in time` },
    { label: "Share of delays at the top 20% of hospitals", value: `${fmt0(p.concentration["20"])}%`, note: `top 30% of hospitals: ${fmt0(p.concentration["30"])}%` },
    { label: "Link to general ED crowding", value: "None", note: `correlation with median ED time: r = ${p.corr_op23_op18b}` },
  ];
  d3.select("#kpis").selectAll(".kpi").data(cards).join("div").attr("class", "kpi")
    .html((d) => `<p class="label">${d.label}</p><p class="value ${d.cls || ""}">${d.value}</p><p class="note">${d.note}</p>`);
}

function renderKpiDictionary(kpis) {
  d3.select("#kpi-dictionary tbody").selectAll("tr").data(kpis).join("tr")
    .html((d) => `<td>${d.name}</td><td>${d.cms_id}</td><td>${d.definition}</td><td>${d.unit}</td><td>${d.better ?? "–"}</td>`);
}

// ---------- state filter ----------
function setupStateFilter() {
  const states = [...new Set(state.stroke.map((d) => d.state))].sort();
  d3.select("#state-filter").selectAll("option.st").data(states).join("option")
    .attr("class", "st").attr("value", (d) => d).text((d) => d);
  d3.select("#state-filter").on("change", (e) => setState(e.target.value));
}
function setState(s) {
  state.selectedState = state.selectedState === s ? "" : s;
  d3.select("#state-filter").property("value", state.selectedState);
  renderMap();
  renderStates();
  renderTable();
}

// ---------- opportunity map ----------
function renderMap() {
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
  const r = d3.scaleSqrt().domain([0, d3.max(data, (d) => d.delayed)]).range([1.5, 16]);
  const isPriority = (d) => d.op23 < medX && d.op23_n > medY;

  const svg = host.append("svg").attr("width", width).attr("height", height);

  // priority corner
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

  // reference lines
  svg.append("line").attr("class", "ref-line").attr("x1", x(medX)).attr("x2", x(medX)).attr("y1", m.top).attr("y2", height - m.bottom);
  svg.append("text").attr("class", "annot").attr("x", x(medX) + 4).attr("y", height - m.bottom - 6).text(`national median ${fmt0(medX)}%`);
  svg.append("line").attr("class", "ref-line").attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(medY)).attr("y2", y(medY));
  svg.append("text").attr("class", "annot").attr("x", width - m.right).attr("y", y(medY) - 4).attr("text-anchor", "end").text(`median volume ${fmt0(medY)} patients`);

  const sel = state.selectedState;
  const dots = [...data].sort((a, b) => b.delayed - a.delayed);
  svg.append("g").selectAll("circle").data(dots).join("circle")
    .attr("cx", (d) => x(d.op23)).attr("cy", (d) => y(d.op23_n)).attr("r", (d) => r(d.delayed))
    .attr("fill", (d) => (isPriority(d) ? COLORS.priority : COLORS.other))
    .attr("fill-opacity", (d) => (sel && d.state !== sel ? 0.06 : isPriority(d) ? 0.6 : 0.35))
    .attr("stroke", (d) => (sel && d.state === sel ? COLORS.ink : "#fff"))
    .attr("stroke-width", (d) => (sel && d.state === sel ? 1 : 0.5))
    .on("mousemove", (e, d) => showTip(e, hospitalTip(d)))
    .on("mouseleave", hideTip);

  // label the three largest opportunities (or the top 3 in the selected state)
  const labelled = (sel ? dots.filter((d) => d.state === sel) : dots).slice(0, 3);
  svg.append("g").selectAll("text").data(labelled).join("text").attr("class", "annot")
    .attr("x", (d) => x(d.op23) + r(d.delayed) + 4).attr("y", (d) => y(d.op23_n) + 4)
    .text((d) => `${titleCase(d.name)} (${d.state})`);
}

function hospitalTip(d) {
  return `<strong>${titleCase(d.name)}</strong><br>${titleCase(d.city)}, ${d.state}<br>` +
    `${fmt0(d.op23)}% read within 45 min · ${fmtInt(d.op23_n)} patients<br>` +
    `≈${fmt0(d.delayed)} delayed reads · rank #${d.rank}` +
    (d.op18b != null ? `<br>Median ED time ${fmt0(d.op18b)} min` : "");
}

// ---------- concentration curve ----------
function renderCurve() {
  const host = d3.select("#chart-curve");
  host.selectAll("*").remove();
  const width = host.node().clientWidth;
  const height = 300;
  const m = { top: 16, right: 20, bottom: 40, left: 48 };
  const total = d3.sum(state.ranked, (d) => d.delayed);
  const n = state.ranked.length;
  let cum = 0;
  const pts = [{ px: 0, py: 0 }].concat(state.ranked.map((d, i) => { cum += d.delayed; return { px: ((i + 1) / n) * 100, py: (cum / total) * 100 }; }));

  const x = d3.scaleLinear().domain([0, 100]).range([m.left, width - m.right]);
  const y = d3.scaleLinear().domain([0, 100]).range([height - m.bottom, m.top]);
  const svg = host.append("svg").attr("width", width).attr("height", height);

  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.bottom})`).call(d3.axisBottom(x).ticks(5).tickFormat((d) => `${d}%`));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((d) => `${d}%`));
  svg.append("text").attr("class", "axis-title").attr("x", width - m.right).attr("y", height - 6).attr("text-anchor", "end").text("Share of hospitals, ranked →");
  svg.append("text").attr("class", "axis-title").attr("transform", `translate(12,${m.top}) rotate(-90)`).attr("text-anchor", "end").text("Share of delayed reads →");

  // equal-share reference
  svg.append("line").attr("class", "ref-line").attr("x1", x(0)).attr("y1", y(0)).attr("x2", x(100)).attr("y2", y(100));

  svg.append("path").datum(pts).attr("fill", "#fdf0e8")
    .attr("d", d3.area().x((d) => x(d.px)).y0(y(0)).y1((d) => y(d.py)));
  svg.append("path").datum(pts).attr("fill", "none").attr("stroke", COLORS.priority).attr("stroke-width", 2)
    .attr("d", d3.line().x((d) => x(d.px)).y((d) => y(d.py)));

  // marker at the scenario focus
  const f = state.focus;
  const fy = pts[Math.max(1, Math.round((f / 100) * n))].py;
  svg.append("line").attr("stroke", COLORS.ink).attr("stroke-dasharray", "2 2").attr("x1", x(f)).attr("x2", x(f)).attr("y1", y(0)).attr("y2", y(fy));
  svg.append("line").attr("stroke", COLORS.ink).attr("stroke-dasharray", "2 2").attr("x1", x(0)).attr("x2", x(f)).attr("y1", y(fy)).attr("y2", y(fy));
  svg.append("circle").attr("cx", x(f)).attr("cy", y(fy)).attr("r", 4).attr("fill", COLORS.priority);
  svg.append("text").attr("class", "annot priority").attr("x", x(f) + 8).attr("y", y(fy) + 14)
    .text(`Top ${f}% of hospitals → ${fmt0(fy)}% of delays`);
}

// ---------- states ----------
function renderStates() {
  const host = d3.select("#chart-states");
  host.selectAll("*").remove();
  const width = host.node().clientWidth;
  const rows = state.summary.by_state.slice(0, 12);
  const m = { top: 8, right: 80, bottom: 24, left: 36 };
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
    .on("mousemove", (e, d) => showTip(e, `<strong>${d.state}</strong><br>${fmtInt(Math.round(d.delayed))} delayed reads of ${fmtInt(d.patients)} patients (${fmt1(d.delayed_share)}%)<br>${d.hospitals} hospitals · median ${fmt0(d.op23_median)}% read in time<br><em>Click to highlight</em>`))
    .on("mouseleave", hideTip);
  svg.append("g").selectAll("text").data(rows).join("text").attr("class", "annot")
    .attr("x", (d) => x(d.delayed) + 6).attr("y", (d) => y(d.state) + y.bandwidth() / 2 + 4)
    .text((d) => `${fmtInt(Math.round(d.delayed))} · ${fmt0(d.delayed_share)}%`);
}

// ---------- scenario ----------
function setupScenario() {
  d3.select("#sc-focus").on("input", (e) => { state.focus = +e.target.value; renderScenario(); renderCurve(); });
  d3.select("#sc-lift").on("input", (e) => { state.lift = +e.target.value; renderScenario(); });
}

function renderScenario() {
  const p = state.summary.patients;
  const k = Math.max(1, Math.round((state.focus / 100) * state.ranked.length));
  const focusDelayed = d3.sum(state.ranked.slice(0, k), (d) => d.delayed);
  const recovered = focusDelayed * (state.lift / 100);
  const before = p.delayed;
  const after = before - recovered;
  const inTimeBefore = 100 - (before / p.stroke_patients) * 100;
  const inTimeAfter = 100 - (after / p.stroke_patients) * 100;

  d3.select("#sc-focus-value").text(`${state.focus}%`);
  d3.select("#sc-lift-value").text(`${state.lift}%`);
  d3.select("#sc-out").html(
    `<strong>≈${fmtInt(Math.round(recovered))}</strong> more stroke patients a year would get their scan read within 45 minutes, ` +
    `by working with ${fmtInt(k)} hospitals. National share read in time: ${fmt1(inTimeBefore)}% → ${fmt1(inTimeAfter)}%.`
  );

  const host = d3.select("#chart-scenario");
  host.selectAll("*").remove();
  const width = host.node().clientWidth;
  const height = 200;
  const m = { top: 20, right: 90, bottom: 24, left: 120 };
  const rows = [
    { label: "Delayed reads now", value: before, color: COLORS.other },
    { label: "After scenario", value: after, color: COLORS.priority },
  ];
  const x = d3.scaleLinear().domain([0, before]).range([m.left, width - m.right]);
  const y = d3.scaleBand().domain(rows.map((d) => d.label)).range([m.top, height - m.bottom]).padding(0.35);
  const svg = host.append("svg").attr("width", width).attr("height", height);
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`).call(d3.axisLeft(y).tickSize(0)).select(".domain").remove();
  svg.append("g").selectAll("rect").data(rows).join("rect")
    .attr("x", m.left).attr("y", (d) => y(d.label)).attr("height", y.bandwidth()).attr("rx", 4)
    .attr("width", (d) => x(d.value) - m.left).attr("fill", (d) => d.color);
  svg.append("g").selectAll("text").data(rows).join("text").attr("class", "annot")
    .attr("x", (d) => x(d.value) + 6).attr("y", (d) => y(d.label) + y.bandwidth() / 2 + 4)
    .text((d) => fmtInt(Math.round(d.value)));
  // recovered segment, outlined
  svg.append("rect").attr("x", x(after)).attr("y", y("After scenario")).attr("height", y.bandwidth())
    .attr("width", x(before) - x(after)).attr("fill", "none").attr("stroke", COLORS.priority).attr("stroke-dasharray", "3 2").attr("rx", 4);
}

// ---------- table ----------
function renderTable() {
  const sel = state.selectedState;
  const rows = (sel ? state.ranked.filter((d) => d.state === sel) : state.ranked).slice(0, 25);
  const maxD = d3.max(rows, (d) => d.delayed) || 1;
  d3.select("#table-sub").text(sel ? `Top ${rows.length} in ${sel}. Clear the state filter to see all states.` : "Top 25 nationally. Pick a state above, or click a state bar, to filter.");
  d3.select("#hospital-table tbody").selectAll("tr").data(rows).join("tr").html((d) =>
    `<td>${d.rank}</td><td class="name">${titleCase(d.name)}<br><span style="color:#5b6475">${titleCase(d.city)}</span></td><td>${d.state}</td>` +
    `<td class="num">${fmtInt(d.op23_n)}</td><td class="num">${fmt0(d.op23)}%</td>` +
    `<td class="num">${fmt0(d.delayed)}<span class="bar-cell" style="width:${(d.delayed / maxD) * 60}px"></span></td>` +
    `<td class="num">${d.op18b != null ? `${fmt0(d.op18b)} min` : "–"}</td>`);
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
