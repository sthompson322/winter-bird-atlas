import {
  loadBase,
  loadSpecies,
  poolCells,
  summarizeWinters,
  cellCounts,
  pooledCounts,
  seasonLabel,
  seasonRange,
  seasonPhrase,
  cellLabel,
  formatPercent,
  formatTemp,
} from "./data.js";
import { MapView, REGIONS, regionCells } from "./map.js";
import { TrendChart, TempChart } from "./charts.js";
import { AnomalyChart, computeAnomalies, describeStrength } from "./anomaly.js";
import { tooltip } from "./tooltip.js";
import { setupSpeciesSearch } from "./speciesSearch.js";

const $ = (selector) => document.querySelector(selector);
const formatCount = d3.format(",");

const palette = window.FW_PALETTE;
const rateColors = () => d3.interpolateRgbBasis(palette.seq);
const trendColors = () => d3.piecewise(d3.interpolateRgb, [...palette.divLow, palette.zero, ...palette.divHigh]);

const TREND_LINEAR_ZONE = 0.005;
const TREND_LIMIT = 0.25;
const PLAY_WINDOW = 10;
const PLAY_STEP_MS = 700;

const state = {
  species: "norcar",
  startYear: 1989,
  endYear: 2024,
  metric: "rate",
  minChecklists: 10,
  cell: null,
  regionKey: "all",
};

let base;
let speciesData;
let plates;
let map;
let trendChart;
let tempChart;
let anomalyChart;
let cellValues = null;
let regionSummary = null;
let playTimer = null;

function formatPoints(value) {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value * 100).toFixed(1)}`;
}

function selectedRange() {
  return seasonRange(state.startYear, state.endYear);
}

function yearIndexes() {
  return {
    startIndex: state.startYear - base.years[0],
    endIndex: state.endYear - base.years[0],
  };
}

function currentSpecies() {
  return base.species.find((species) => species.code === state.species);
}

init().catch((error) => {
  console.error(error);
  $("#map-sub").textContent = "Failed to load data. Serve this folder over http (see README).";
});

async function init() {
  readHash();
  base = await loadBase();

  plates = await d3.json("data/plates.json").catch(() => null);
  if (plates) base.species = base.species.filter((species) => species.code in plates);

  state.startYear = Math.max(state.startYear, base.years[0]);
  state.endYear = Math.min(state.endYear, base.years.at(-1));
  if (!base.species.some((species) => species.code === state.species)) {
    state.species = base.species[0].code;
  }

  map = new MapView($("#map"), base, {
    onCellClick: (cell) => selectCell(state.cell === cell.i ? null : cell.i),
    onCellHover: showCellTooltip,
  });
  map.drawBasemap();
  trendChart = new TrendChart($("#trend-chart"), base.years, { tooltip });
  tempChart = new TempChart($("#temp-chart"), base.years, { tooltip });
  anomalyChart = new AnomalyChart($("#anomaly-chart"), { tooltip });

  setupControls();
  await setSpecies(state.species);
}

function setupControls() {
  for (const id of ["#year-from", "#year-to"]) {
    const select = $(id);
    for (const year of base.years) select.add(new Option(seasonLabel(year), year));
  }

  $("#year-from").addEventListener("change", (event) => {
    const start = +event.target.value;
    setRange(start, Math.max(start, state.endYear));
  });
  $("#year-to").addEventListener("change", (event) => {
    const end = +event.target.value;
    setRange(Math.min(state.startYear, end), end);
  });

  onSegmentedChoice($("#metric"), (metric) => {
    stopPlay();
    state.metric = metric;
    updatePlayTitle();
    refreshMap();
    writeHash();
  });

  $("#min-n").addEventListener("change", (event) => {
    state.minChecklists = +event.target.value;
    refreshAll();
  });

  $("#region").value = state.regionKey;
  $("#region").addEventListener("change", (event) => {
    state.regionKey = event.target.value;
    updateRegion();
    writeHash();
  });

  $("#play").addEventListener("click", togglePlay);
  updatePlayTitle();

  $("#trend-table-btn").addEventListener("click", (event) => {
    const button = event.currentTarget;
    const showTable = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", showTable);
    $("#trend-table").hidden = !showTable;
    $("#trend-chart").hidden = showTable;
    if (showTable) renderTrendTable();
  });

  setupSpeciesSearch(base.species, {
    currentName: () => currentSpecies().name,
    onChoose: setSpecies,
  });
  syncControls();
}

function onSegmentedChoice(container, onChoose) {
  container.addEventListener("click", (event) => {
    const clicked = event.target.closest("button");
    if (!clicked) return;
    container.querySelectorAll("button").forEach((button) => {
      button.setAttribute("aria-pressed", button === clicked);
    });
    onChoose(clicked.dataset.v);
  });
}

function syncControls() {
  $("#year-from").value = state.startYear;
  $("#year-to").value = state.endYear;
  $("#metric").querySelectorAll("button").forEach((button) => {
    button.setAttribute("aria-pressed", button.dataset.v === state.metric);
  });
  $("#min-n").value = state.minChecklists;
}

async function setSpecies(code) {
  state.species = code;
  $("#species-input").value = currentSpecies().name;
  $("#app").classList.add("is-loading");

  const loaded = await loadSpecies(code, base);
  if (state.species !== code) return;

  speciesData = loaded;
  $("#app").classList.remove("is-loading");
  refreshAll();
  writeHash();
}

function setRange(startYear, endYear) {
  state.startYear = startYear;
  state.endYear = endYear;
  syncControls();
  refreshAll();
  writeHash();
}

function selectCell(cellIndex) {
  state.cell = cellIndex;
  map.select(cellIndex);
  updateRegion();
}

function refreshAll() {
  refreshMap();
  updateRegion();
}

function computeCellValues() {
  const { cellCount } = base;
  const { startIndex, endIndex } = yearIndexes();

  const rate = new Float64Array(cellCount).fill(NaN);
  const birdsPerChecklist = new Float64Array(cellCount).fill(NaN);
  const trend = new Float64Array(cellCount).fill(NaN);
  const totalChecklists = new Float64Array(cellCount);

  for (let cell = 0; cell < cellCount; cell++) {
    const counts = cellCounts(base, speciesData, cell);
    const summary = summarizeWinters(base, counts, startIndex, endIndex, state.minChecklists);

    totalChecklists[cell] = summary.checklists;
    trend[cell] = summary.trend;
    if (summary.checklists >= state.minChecklists) {
      rate[cell] = summary.reporting / summary.checklists;
      birdsPerChecklist[cell] = summary.birds / summary.checklists;
    }
  }

  return { rate, birdsPerChecklist, trend, totalChecklists };
}

function refreshMap() {
  if (!speciesData) return;
  cellValues = computeCellValues();

  let colorForCell;
  let legend;

  if (state.metric === "rate") {
    const rates = cellValues.rate;
    const scale = d3.scaleSequential(rateColors()).domain([0, 1]).clamp(true);
    colorForCell = (cell) => {
      if (!Number.isFinite(rates[cell])) return null;
      return rates[cell] === 0 ? palette.zero : scale(rates[cell]);
    };
    legend = { type: "rate", colorAt: scale, label: "Share of checklists reporting species" };
  } else {
    const trends = cellValues.trend;
    const scale = d3.scaleDivergingSymlog(trendColors())
      .constant(TREND_LINEAR_ZONE)
      .domain([-TREND_LIMIT, 0, TREND_LIMIT])
      .clamp(true);
    colorForCell = (cell) => (Number.isFinite(trends[cell]) ? scale(trends[cell]) : null);
    legend = {
      type: "trend",
      colorAt: trendColors(),
      label: "Change in observation rate, percentage points per decade (needs ≥5 winters). Same scale for every species.",
    };
  }

  map.setFill(colorForCell);
  renderLegend(legend);

  const metricName = state.metric === "rate" ? "observation rate" : "trend";
  $("#map-title").textContent = `${currentSpecies().name}: ${metricName}`;
  $("#map-sub").textContent = `${selectedRange()}, 1° grid cells with ≥${state.minChecklists} checklists`;
}

function renderLegend({ type, colorAt, label }) {
  const isTrend = type === "trend";
  const container = d3.select("#legend").html("");
  container.append("div").attr("class", "ramp-label").text(label);

  const barWidth = isTrend ? 340 : 260;
  const barHeight = 10;
  const barLeft = 16;
  const gradientId = "lg-grad";

  const svg = container.append("svg")
    .attr("width", barWidth + 40)
    .attr("height", barHeight + 18);

  const gradient = svg.append("defs").append("linearGradient").attr("id", gradientId);
  d3.range(0, 1.0001, 0.05).forEach((offset) => {
    gradient.append("stop").attr("offset", offset).attr("stop-color", colorAt(offset));
  });

  svg.append("rect")
    .attr("x", barLeft)
    .attr("width", barWidth)
    .attr("height", barHeight)
    .attr("rx", 2)
    .attr("fill", `url(#${gradientId})`);

  const x = isTrend
    ? d3.scaleSymlog().constant(TREND_LINEAR_ZONE).domain([-TREND_LIMIT, TREND_LIMIT])
    : d3.scaleLinear().domain([0, 1]);
  x.range([barLeft, barLeft + barWidth]);

  const ticks = isTrend
    ? [-0.25, -0.1, -0.02, -0.005, 0, 0.005, 0.02, 0.1, 0.25]
    : [0, 0.25, 0.5, 0.75, 1];

  const formatTick = (value) => {
    if (!isTrend) return formatPercent(value);
    if (value === 0) return "0";
    const sign = value > 0 ? "+" : "−";
    const atLimit = Math.abs(value) === TREND_LIMIT ? "+" : "";
    return `${sign}${+(Math.abs(value) * 100).toFixed(1)}${atLimit}`;
  };

  svg.append("g")
    .attr("class", "axis")
    .attr("transform", `translate(0,${barHeight})`)
    .call(d3.axisBottom(x).tickValues(ticks).tickSize(4).tickFormat(formatTick))
    .call((g) => g.select(".domain").remove());

  if (isTrend) {
    container.append("div")
      .attr("class", "keyrow muted")
      .style("margin-top", "2px")
      .text("Red = declining, blue = increasing");
  }
}

function showCellTooltip(cell, event) {
  if (!cell || !cellValues) {
    tooltip.hide();
    return;
  }

  const i = cell.i;
  const { startIndex, endIndex } = yearIndexes();
  let peakSites = 0;
  for (let year = startIndex; year <= endIndex; year++) {
    peakSites = Math.max(peakSites, base.sites[i * base.yearCount + year]);
  }

  const birds = cellValues.birdsPerChecklist[i];
  const trend = cellValues.trend[i];
  tooltip.show(event, cellLabel(cell), [
    { label: "Observation rate", value: formatPercent(cellValues.rate[i]) },
    { label: "Birds per checklist", value: Number.isFinite(birds) ? birds.toFixed(2) : "–" },
    { label: "Trend", value: Number.isFinite(trend) ? `${formatPoints(trend)} percentage points per decade` : "–" },
    { label: "Checklists", value: formatCount(cellValues.totalChecklists[i]) },
    { label: "Sites (peak winter)", value: formatCount(peakSites) },
  ]);
}

function updateRegion() {
  if (!speciesData || !cellValues) return;

  const cells = regionCells(base, state.regionKey);
  map.setRegion(state.regionKey === "all" ? null : cells);

  const region = poolCells(base, speciesData, cells);
  const regionName = REGIONS[state.regionKey].name;
  const hasCell = state.cell != null;
  const cell = hasCell ? poolCells(base, speciesData, [state.cell]) : null;
  const cellName = hasCell ? cellLabel(base.cells[state.cell]) : null;
  regionSummary = { cells, region, regionName, cell, cellName };

  renderTrendLegend(regionName, cells.length, cellName);

  const shared = {
    range: [state.startYear, state.endYear],
    minChecklists: state.minChecklists,
    regionName,
    cellName,
  };
  trendChart.update({ ...shared, region, cell });
  tempChart.update({
    ...shared,
    temp: cell ? cell.temp : region.temp,
    regionName: cell ? cellName : regionName,
  });

  $("#temp-title").textContent = `Winter temperature anomaly${cell ? ": selected cell" : ""}`;
  renderAnomalies(cells, regionName, cellName);
  if (!$("#trend-table").hidden) renderTrendTable();

  renderSummaryNumbers();

  document.dispatchEvent(new CustomEvent("fw:update", {
    detail: { base, speciesData, plates: plates || {}, state: { ...state }, cells },
  }));
}

function renderAnomalies(cells, regionName, cellName) {
  const { startIndex, endIndex } = yearIndexes();
  const anomaliesFor = (cellIndexes) =>
    computeAnomalies(base, speciesData, cellIndexes, startIndex, endIndex, state.minChecklists);

  const region = anomaliesFor(cells);
  const cell = state.cell != null ? anomaliesFor([state.cell]) : null;
  anomalyChart.update({ base, region, cell });

  renderAnomalyLegend(region, cell, regionName, cellName);
  $("#anomaly-note").textContent = describeAnomalies(cell ? cell.fit : region.fit, cell ? cellName : `the ${regionName}`, Boolean(cell));
}

function renderAnomalyLegend(region, cell, regionName, cellName) {
  const legend = d3.select("#anomaly-legend").html("");
  const addItem = (color, text) => {
    const item = legend.append("span");
    item.append("span").attr("class", "swatch dot-swatch").style("background", color);
    item.append("span").text(text);
  };
  addItem("var(--series-1)", `${regionName} (${formatCount(region.points.length)} cell-winters)`);
  if (cell) addItem("var(--series-2)", `${cellName} (${cell.points.length} winters)`);
}

function describeAnomalies(fit, place, forCell) {
  const name = currentSpecies().name;
  if (!fit) return `Not enough winters in ${place} to compare ${name} with temperature.`;

  const pointsPerDegree = Math.abs(fit.slope * 100).toFixed(1);
  const opening = pointsPerDegree === "0.0"
    ? `In ${place}, warmer and colder winters made almost no difference to how often ${name} was reported`
    : fit.slope > 0
      ? `In ${place}, ${name} was reported more often in warmer winters: about ${pointsPerDegree} percentage points above the usual rate for each 1 °C above normal`
      : `In ${place}, ${name} was reported less often in warmer winters: about ${pointsPerDegree} percentage points below the usual rate for each 1 °C above normal`;

  const r = fit.r.toFixed(2).replace("-", "−");
  const sample = `${formatCount(fit.count)} ${forCell ? "winters" : "cell-winters"}`;
  return `${opening}. The link is ${describeStrength(fit.r)} (correlation r = ${r}, from ${sample}).`;
}

function renderTrendLegend(regionName, cellCount, cellName) {
  const legend = d3.select("#trend-legend").html("");
  const addItem = (color, text) => {
    const item = legend.append("span");
    item.append("span").attr("class", "swatch").style("background", color);
    item.append("span").text(text);
  };
  addItem("var(--series-1)", `${regionName} (${cellCount} cells)`);
  if (cellName) addItem("var(--series-2)", cellName);
}

function renderSummaryNumbers() {
  const { region, regionName } = regionSummary;
  const { startIndex, endIndex } = yearIndexes();
  const summary = summarizeWinters(base, pooledCounts(region), startIndex, endIndex, state.minChecklists);
  const { checklists, reporting, trend } = summary;

  const when = seasonPhrase(state.startYear, state.endYear);
  $("#kpi-rate").textContent = checklists ? formatPercent(reporting / checklists, 1) : "–";
  $("#kpi-rate-s").textContent = checklists
    ? `of checklists in the ${regionName} ${when} reported ${currentSpecies().name}`
    : "No checklists in this region and range of winters";

  $("#kpi-trend-k").textContent = `Trend, ${selectedRange()}`;

  const trendValue = $("#kpi-trend");
  if (Number.isFinite(trend)) {
    const unit = document.createElement("span");
    unit.className = "unit";
    unit.textContent = " percentage points per decade";
    trendValue.replaceChildren(formatPoints(trend), unit);
    $("#kpi-trend-s").textContent = "Weighted regression of each winter's observation rate";
  } else {
    trendValue.textContent = "–";
    $("#kpi-trend-s").textContent = "Needs ≥5 winters in range";
  }
}

function renderTrendTable() {
  if (!regionSummary) return;
  const { region, cell, regionName, cellName } = regionSummary;

  const rateOrDash = (series, year) =>
    series.checklists[year] >= state.minChecklists ? formatPercent(series.rate[year], 1) : "–";

  const headings = ["Winter", `${regionName} rate`, "Checklists", `${regionName} winter temp anomaly`];
  if (cell) headings.push(`${cellName} rate`, `${cellName} winter temp anomaly`);

  const table = document.createElement("table");
  const headerRow = table.createTHead().insertRow();
  headings.forEach((heading, i) => {
    const th = document.createElement("th");
    th.textContent = heading;
    if (i > 0) th.className = "num";
    headerRow.append(th);
  });

  const body = table.createTBody();
  base.years.forEach((winter, year) => {
    if (winter < state.startYear || winter > state.endYear) return;

    const values = [
      seasonLabel(winter),
      rateOrDash(region, year),
      formatCount(region.checklists[year]),
      formatTemp(region.temp[year]),
    ];
    if (cell) values.push(rateOrDash(cell, year), formatTemp(cell.temp[year]));

    const row = body.insertRow();
    values.forEach((value, i) => {
      const td = row.insertCell();
      td.textContent = value;
      if (i > 0) td.className = "num";
    });
  });

  $("#trend-table").replaceChildren(table);
}

function setPlayButton(playing) {
  const button = $("#play");
  button.setAttribute("aria-pressed", String(playing));
  button.textContent = playing ? "❚❚ Pause" : "▶ Play";
}

function stopPlay() {
  if (!playTimer) return;
  clearInterval(playTimer);
  playTimer = null;
  setPlayButton(false);
}

function togglePlay() {
  if (playTimer) {
    stopPlay();
    return;
  }
  setPlayButton(true);

  const firstYear = base.years[0];
  const lastYear = base.years.at(-1);
  const span = state.metric === "trend" ? PLAY_WINDOW - 1 : 0;

  const alreadyPlaying = state.endYear - state.startYear === span && state.endYear < lastYear;
  let start = alreadyPlaying ? state.startYear + 1 : firstYear;
  setRange(start, start + span);

  playTimer = setInterval(() => {
    start += 1;
    if (start + span > lastYear) {
      stopPlay();
      return;
    }
    setRange(start, start + span);
  }, PLAY_STEP_MS);
}

function updatePlayTitle() {
  $("#play").title = state.metric === "trend"
    ? `Animate ${PLAY_WINDOW}-winter windows, one winter at a time`
    : "Animate winter by winter";
}

function writeHash() {
  const params = new URLSearchParams({
    sp: state.species,
    y0: state.startYear,
    y1: state.endYear,
    m: state.metric,
  });
  if (state.regionKey !== "all") params.set("r", state.regionKey);
  history.replaceState(null, "", `#${params}`);
}

function readHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  const species = params.get("sp");
  const start = params.get("y0");
  const end = params.get("y1");
  const metric = params.get("m");
  const region = params.get("r");

  if (species) state.species = species;
  if (start) state.startYear = +start;
  if (end) state.endYear = +end;
  if (["rate", "trend"].includes(metric)) state.metric = metric;
  if (region && REGIONS[region]) state.regionKey = region;
}
