import { seasonLabel, formatPercent, formatTemp } from "./data.js";

const margin = { top: 10, right: 14, bottom: 26, left: 44 };

function winterTitle(year) {
  return `${seasonLabel(year)} winter`;
}

function onWidthChange(element, callback) {
  let lastWidth = 0;
  const observer = new ResizeObserver(([entry]) => {
    const width = Math.round(entry.contentRect.width);
    if (width && width !== lastWidth) {
      lastWidth = width;
      callback();
    }
  });
  observer.observe(element);
}

function plotSize(element, height) {
  const width = element.clientWidth;
  return {
    width,
    height,
    innerWidth: width - margin.left - margin.right,
    innerHeight: height - margin.top - margin.bottom,
  };
}

function yearScale(years, innerWidth) {
  const firstYear = years[0];
  const lastYear = years.at(-1);
  return d3.scaleLinear()
    .domain([firstYear - 0.5, lastYear + 0.5])
    .range([margin.left, margin.left + innerWidth]);
}

function drawYearAxis(group, x, innerWidth, innerHeight) {
  const tickCount = Math.max(3, Math.floor(innerWidth / 85));
  const labelYear = (year) => (Number.isInteger(year) ? seasonLabel(year) : "");

  group
    .attr("transform", `translate(0,${margin.top + innerHeight})`)
    .call(d3.axisBottom(x).ticks(tickCount).tickFormat(labelYear).tickSizeOuter(0));
}

function drawValueAxis(axisGroup, gridGroup, y, innerWidth, tickCount, formatTick) {
  gridGroup
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(tickCount).tickSize(-innerWidth).tickFormat(""));

  axisGroup
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(tickCount).tickFormat(formatTick).tickSizeOuter(0))
    .call((g) => g.select(".domain").remove())
    .call((g) => g.selectAll(".tick line").remove());
}

export class TrendChart {
  constructor(element, years, { tooltip }) {
    this.element = element;
    this.years = years;
    this.tooltip = tooltip;
    this.height = 250;
    this.data = null;

    this.svg = d3.select(element).append("svg");
    this.selectedBand = this.svg.append("rect").attr("class", "range-band");
    this.gridGroup = this.svg.append("g").attr("class", "gridline");
    this.xAxisGroup = this.svg.append("g").attr("class", "axis");
    this.yAxisGroup = this.svg.append("g").attr("class", "axis");
    this.linesGroup = this.svg.append("g");
    this.crosshair = this.svg.append("line").attr("class", "crosshair").style("display", "none");
    this.emptyMessage = this.svg.append("text").attr("class", "empty-note");

    this.hoverArea = this.svg.append("rect")
      .attr("fill", "transparent")
      .style("pointer-events", "all")
      .on("pointermove", (event) => this.handleHover(event))
      .on("pointerleave", () => this.handleLeave());

    onWidthChange(element, () => {
      if (this.data) this.render();
    });
  }

  update(data) {
    this.data = data;
    this.render();
  }

  hasEnoughChecklists(series, index) {
    return series.checklists[index] >= this.data.minChecklists;
  }

  render() {
    const { region, cell, range, minChecklists } = this.data;
    const { width, height, innerWidth, innerHeight } = plotSize(this.element, this.height);
    this.svg.attr("width", width).attr("height", height);

    const x = yearScale(this.years, innerWidth);

    const visibleValues = [region, cell]
      .filter(Boolean)
      .flatMap((series) => series.rate.filter((_, i) => series.checklists[i] >= minChecklists))
      .filter(Number.isFinite);
    const highestValue = Math.max(0.05, d3.max(visibleValues) || 0) * 1.08;
    const y = d3.scaleLinear()
      .domain([0, Math.min(1, highestValue)])
      .nice()
      .range([margin.top + innerHeight, margin.top]);

    this.x = x;
    this.innerWidth = innerWidth;

    drawValueAxis(this.yAxisGroup, this.gridGroup, y, innerWidth, 5, (v) => `${Math.round(v * 100)}%`);
    drawYearAxis(this.xAxisGroup, x, innerWidth, innerHeight);

    const isUsable = (series, i) =>
      i >= 0 && i < series.rate.length && Number.isFinite(series.rate[i]) && this.hasEnoughChecklists(series, i);

    const drawLine = (series) => d3.line()
      .defined((_, i) => isUsable(series, i))
      .x((_, i) => x(this.years[i]))
      .y((value) => y(value))(series.rate);

    const lines = [{ key: "region", d: drawLine(region) }];
    if (cell) lines.push({ key: "cellline", d: drawLine(cell) });

    this.linesGroup.selectAll("path")
      .data(lines, (line) => line.key)
      .join("path")
      .attr("class", (line) => `line ${line.key}`)
      .attr("d", (line) => line.d);

    const isolatedPoints = [];
    const findIsolatedPoints = (series, key) => {
      series.rate.forEach((value, i) => {
        if (isUsable(series, i) && !isUsable(series, i - 1) && !isUsable(series, i + 1)) {
          isolatedPoints.push({ key, x: x(this.years[i]), y: y(value) });
        }
      });
    };
    findIsolatedPoints(region, "region");
    if (cell) findIsolatedPoints(cell, "cellline");

    this.linesGroup.selectAll("circle")
      .data(isolatedPoints)
      .join("circle")
      .attr("class", (point) => `dot ${point.key}`)
      .attr("r", 2.5)
      .attr("cx", (point) => point.x)
      .attr("cy", (point) => point.y);

    const hasAnyData = region.checklists.some((count) => count >= minChecklists);
    this.emptyMessage
      .attr("x", margin.left + innerWidth / 2)
      .attr("y", margin.top + innerHeight / 2)
      .text(hasAnyData ? "" : "No cells in view with enough checklists");

    const [startYear, endYear] = range;
    const isFullRange = startYear === this.years[0] && endYear === this.years.at(-1);
    this.selectedBand
      .style("display", isFullRange ? "none" : null)
      .attr("x", x(startYear - 0.5))
      .attr("width", x(endYear + 0.5) - x(startYear - 0.5))
      .attr("y", margin.top)
      .attr("height", innerHeight);

    this.hoverArea
      .attr("x", margin.left)
      .attr("y", margin.top)
      .attr("width", innerWidth)
      .attr("height", innerHeight);

    this.crosshair
      .attr("y1", margin.top)
      .attr("y2", margin.top + innerHeight);
  }

  handleHover(event) {
    if (!this.data || !this.x) return;

    const [pointerX] = d3.pointer(event, this.svg.node());
    const year = Math.round(this.x.invert(pointerX));
    const index = year - this.years[0];
    const outsideYears = index < 0 || index >= this.years.length;
    const outsidePlot = pointerX < margin.left || pointerX > margin.left + this.innerWidth;
    if (outsideYears || outsidePlot) {
      this.handleLeave();
      return;
    }

    const { region, cell, regionName, cellName } = this.data;
    this.crosshair
      .style("display", null)
      .attr("x1", this.x(year))
      .attr("x2", this.x(year));

    const places = [{ color: "var(--series-1)", name: regionName, series: region }];
    if (cell) places.push({ color: "var(--series-2)", name: cellName, series: cell });

    const rows = places.flatMap(({ color, name, series }) => {
      const enough = this.hasEnoughChecklists(series, index);
      return [
        { key: color, label: name, value: enough ? formatPercent(series.rate[index]) : "too few" },
        { label: "birds per checklist", value: enough ? series.birdsPerChecklist[index].toFixed(2) : "–", indent: true },
        { label: "checklists", value: d3.format(",")(series.checklists[index]), indent: true },
      ];
    });

    this.tooltip.show(event, winterTitle(year), rows);
  }

  handleLeave() {
    this.crosshair.style("display", "none");
    this.tooltip.hide();
  }
}

export class TempChart {
  constructor(element, years, { tooltip }) {
    this.element = element;
    this.years = years;
    this.tooltip = tooltip;
    this.height = 150;
    this.data = null;

    this.svg = d3.select(element).append("svg");
    this.gridGroup = this.svg.append("g").attr("class", "gridline");
    this.xAxisGroup = this.svg.append("g").attr("class", "axis");
    this.yAxisGroup = this.svg.append("g").attr("class", "axis");
    this.barsGroup = this.svg.append("g");
    this.zeroLine = this.svg.append("line").attr("class", "zero");

    onWidthChange(element, () => {
      if (this.data) this.render();
    });
  }

  update(data) {
    this.data = data;
    this.render();
  }

  render() {
    const { temp, range, regionName } = this.data;
    const { width, height, innerWidth, innerHeight } = plotSize(this.element, this.height);
    this.svg.attr("width", width).attr("height", height);

    const x = yearScale(this.years, innerWidth);

    const largestSwing = d3.max(temp, (v) => (Number.isFinite(v) ? Math.abs(v) : 0));
    const extent = Math.max(1, largestSwing || 1);
    const y = d3.scaleLinear()
      .domain([-extent, extent])
      .nice()
      .range([margin.top + innerHeight, margin.top]);

    drawValueAxis(this.yAxisGroup, this.gridGroup, y, innerWidth, 4, (v) => `${v > 0 ? "+" : ""}${v}°`);
    drawYearAxis(this.xAxisGroup, x, innerWidth, innerHeight);

    this.zeroLine
      .attr("x1", margin.left)
      .attr("x2", margin.left + innerWidth)
      .attr("y1", y(0))
      .attr("y2", y(0));

    const barWidth = Math.max(1, innerWidth / this.years.length - 2);
    const cornerRadius = Math.min(2, barWidth / 2);
    const [startYear, endYear] = range;

    const bars = temp
      .map((value, i) => ({ value, year: this.years[i] }))
      .filter((bar) => Number.isFinite(bar.value));

    this.barsGroup.selectAll("path")
      .data(bars, (bar) => bar.year)
      .join("path")
      .attr("class", (bar) => (bar.value >= 0 ? "bar-warm" : "bar-cool"))
      .attr("opacity", (bar) => (bar.year >= startYear && bar.year <= endYear ? 1 : 0.3))
      .attr("d", (bar) => roundedBarPath(
        x(bar.year) - barWidth / 2,
        y(0),
        barWidth,
        y(bar.value) - y(0),
        cornerRadius,
      ))
      .on("pointermove", (event, bar) => {
        this.tooltip.show(event, winterTitle(bar.year), [{
          key: bar.value >= 0 ? "var(--warm)" : "var(--series-1)",
          label: regionName,
          value: formatTemp(bar.value),
        }]);
      })
      .on("pointerleave", () => this.tooltip.hide());
  }
}

function roundedBarPath(left, baseline, width, height, radius) {
  const barHeight = Math.abs(height);
  const r = Math.min(radius, barHeight);
  const right = left + width;

  if (height < 0) {
    const top = baseline - barHeight;
    return [
      `M${left},${baseline}`,
      `V${top + r}`,
      `Q${left},${top} ${left + r},${top}`,
      `H${right - r}`,
      `Q${right},${top} ${right},${top + r}`,
      `V${baseline}Z`,
    ].join("");
  }

  const bottom = baseline + barHeight;
  return [
    `M${left},${baseline}`,
    `V${bottom - r}`,
    `Q${left},${bottom} ${left + r},${bottom}`,
    `H${right - r}`,
    `Q${right},${bottom} ${right},${bottom - r}`,
    `V${baseline}Z`,
  ].join("");
}
