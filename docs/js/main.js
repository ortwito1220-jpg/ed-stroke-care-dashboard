// Stroke imaging & ED timeliness dashboard
// Data is prepared by pipeline/build_data.py into docs/data/*.json

const fmtPct = d3.format(".0f");
const fmtInt = d3.format(",");

const state = { hospitals: [], summary: null, meta: null, threshold: 75 };

Promise.all([
  d3.json("data/hospitals.json"),
  d3.json("data/summary.json"),
  d3.json("data/metadata.json"),
  d3.json("data/kpi_dictionary.json"),
]).then(([hospitals, summary, meta, kpis]) => {
  state.hospitals = hospitals;
  state.summary = summary;
  state.meta = meta;
  renderHeader();
  renderKpis();
  renderKpiDictionary(kpis);
  renderDistribution();
  d3.select("#threshold").on("input", (e) => {
    state.threshold = +e.target.value;
    renderDistribution();
  });
  window.addEventListener("resize", debounce(renderDistribution, 150));
}).catch((err) => {
  console.error(err);
  d3.select("#headline").text("Data is not available yet. The pipeline runs on GitHub Actions.");
});

function renderHeader() {
  const s = state.summary.op23;
  d3.select("#headline").text(
    `In the typical US hospital, ${fmtPct(s.median)}% of suspected-stroke patients get their head scan read within 45 minutes of arriving — but a quarter of hospitals stay at or below ${fmtPct(s.p25)}%.`
  );
  const p = state.meta.measure_periods?.OP_23;
  const period = p ? `Measure period ${Object.values(p).join(" to ")}` : "";
  d3.select("#data-period").text(`${period} · ${fmtInt(state.meta.hospitals)} hospitals · data refreshed ${state.meta.built_at.slice(0, 10)}`);
}

function renderKpis() {
  const s = state.summary;
  const cards = [
    { label: "Hospitals reporting stroke imaging", value: fmtInt(s.op23.n), note: "CMS OP-23" },
    { label: "Median share read within 45 min", value: `${fmtPct(s.op23.median)}%`, note: `middle half: ${fmtPct(s.op23.p25)}–${fmtPct(s.op23.p75)}%` },
    { label: "Median time in the ED", value: `${fmtInt(Math.round(s.op18b.median))} min`, note: "discharged patients, OP-18b" },
    { label: "Median left without being seen", value: `${s.op22.median.toFixed(1)}%`, note: "CMS OP-22" },
  ];
  const sel = d3.select("#kpis").selectAll(".kpi").data(cards).join("div").attr("class", "kpi");
  sel.html((d) => `<p class="label">${d.label}</p><p class="value">${d.value}</p><p class="note">${d.note}</p>`);
}

function renderKpiDictionary(kpis) {
  d3.select("#kpi-dictionary tbody").selectAll("tr").data(kpis).join("tr")
    .html((d) => `<td>${d.name}</td><td>${d.cms_id}</td><td>${d.definition}</td><td>${d.unit}</td><td>${d.better ?? "–"}</td>`);
}

// One dot per hospital along the OP-23 axis, stacked into a simple beeswarm.
function renderDistribution() {
  const host = d3.select("#chart-distribution");
  host.selectAll("*").remove();
  const data = state.hospitals.filter((d) => d.op23 != null);
  const width = host.node().clientWidth;
  const height = 320;
  const margin = { top: 24, right: 16, bottom: 36, left: 16 };

  const x = d3.scaleLinear().domain([0, 100]).range([margin.left, width - margin.right]);
  const svg = host.append("svg").attr("width", width).attr("height", height);

  svg.append("g").attr("class", "axis")
    .attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).ticks(10).tickFormat((d) => `${d}%`));

  // bin into 1-point columns and stack dots vertically
  const r = 2.2;
  const bins = d3.group(data, (d) => Math.round(d.op23));
  const dots = [];
  for (const [v, arr] of bins) {
    arr.forEach((d, i) => dots.push({ ...d, cx: x(v), cy: height - margin.bottom - 6 - i * (r * 2 + 0.6) }));
  }

  const tip = d3.select("body").selectAll(".tooltip").data([0]).join("div").attr("class", "tooltip");

  svg.append("g").selectAll("circle").data(dots).join("circle")
    .attr("class", (d) => (d.op23 >= state.threshold ? "dot" : "dot below"))
    .attr("cx", (d) => d.cx).attr("cy", (d) => Math.max(margin.top, d.cy)).attr("r", r)
    .on("mousemove", (e, d) => tip.style("opacity", 1).style("left", `${e.clientX + 12}px`).style("top", `${e.clientY - 10}px`)
      .html(`<strong>${d.name}</strong><br>${d.city}, ${d.state}<br>${fmtPct(d.op23)}% within 45 min${d.op23_n ? ` (n=${d.op23_n})` : ""}`))
    .on("mouseleave", () => tip.style("opacity", 0));

  const tx = x(state.threshold);
  svg.append("line").attr("class", "threshold-line").attr("x1", tx).attr("x2", tx).attr("y1", margin.top - 8).attr("y2", height - margin.bottom);
  svg.append("text").attr("class", "threshold-label").attr("x", tx + 6).attr("y", margin.top).text(`${state.threshold}% benchmark`);

  const above = data.filter((d) => d.op23 >= state.threshold).length;
  d3.select("#threshold-value").text(`${state.threshold}%`);
  d3.select("#threshold-count").text(`${fmtInt(above)} of ${fmtInt(data.length)} hospitals at or above (${fmtPct((above / data.length) * 100)}%)`);
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
