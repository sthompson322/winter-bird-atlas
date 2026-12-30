import { seasonLabel, cellLabel, formatPercent, formatTemp } from "./data.js";

const margin = { top: 10, right: 14, bottom: 40, left: 52 };
const MIN_WINTERS_PER_CELL = 2;
const MIN_POINTS_FOR_LINE = 3;
const SCALE_PERCENTILE = 0.995;
const HOVER_DISTANCE = 20;

export function computeAnomalies(base, speciesData, cellIndexes, startIndex, endIndex, minChecklists) {
  const points = [];

  for (const cell of cellIndexes) {
    const winters = [];
    let speciesSeen = false;

    for (let year = startIndex; year <= endIndex; year++) {
      const index = cell * base.yearCount + year;
      const checklists = base.checklists[index];
      const temp = base.winterTemp[index];
      if (checklists < minChecklists || Number.isNaN(temp)) continue;

      const reporting = speciesData.reportingChecklists[index];
      if (reporting > 0) speciesSeen = true;
      winters.push({ cell, year, temp, checklists, rate: reporting / checklists });
    }

    if (!speciesSeen || winters.length < MIN_WINTERS_PER_CELL) continue;

    const usual = d3.mean(winters, (winter) => winter.rate);
    for (const winter of winters) {
      points.push({ ...winter, usual, anomaly: winter.rate - usual });
    }
  }

  return { points, fit: fitLine(points) };
}

function fitLine(points) {
  if (points.length < MIN_POINTS_FOR_LINE) return null;

  const meanTemp = d3.mean(points, (point) => point.temp);
  const meanAnomaly = d3.mean(points, (point) => point.anomaly);
  let together = 0;
  let tempSpread = 0;
  let anomalySpread = 0;

  for (const point of points) {
    const tempGap = point.temp - meanTemp;
    const anomalyGap = point.anomaly - meanAnomaly;
    together += tempGap * anomalyGap;
    tempSpread += tempGap * tempGap;
    anomalySpread += anomalyGap * anomalyGap;
  }
  if (!tempSpread || !anomalySpread) return null;

  const slope = together / tempSpread;
  return {
    count: points.length,
    slope,
    intercept: meanAnomaly - slope * meanTemp,
    r: together / Math.sqrt(tempSpread * anomalySpread),
  };
}

export function describeStrength(r) {
  const size = Math.abs(r);
  if (size < 0.1) return "very weak";
  if (size < 0.3) return "weak";
  if (size < 0.5) return "moderate";
  return "strong";
}

export function formatPercentagePoints(value) {
  const points = value * 100;
  if (Math.abs(points) < 0.05) return "0";
  const sign = points > 0 ? "+" : "−";
  const decimals = Math.abs(points) < 10 ? 1 : 0;
  return `${sign}${Math.abs(points).toFixed(decimals)}`;
}

function formatDegrees(value) {
  return `${value > 0 ? "+" : ""}${value}°`;
}

export class AnomalyChart {
  constructor(element, { tooltip }) {
    this.element = element;
    this.tooltip = tooltip;
    this.height = 300;
    this.data = null;
    this.points = [];

    this.canvas = d3.select(element).append("canvas").attr("class", "dots");
    this.svg = d3.select(element).append("svg").attr("class", "over-dots");
    this.gridGroup = this.svg.append("g").attr("class", "gridline");
    this.xAxisGroup = this.svg.append("g").attr("class", "axis");
    this.yAxisGroup = this.svg.append("g").attr("class", "axis");
    this.zeroAcross = this.svg.append("line").attr("class", "zero");
    this.zeroUp = this.svg.append("line").attr("class", "zero");
    this.lineHalo = this.svg.append("line").attr("class", "fit-halo");
    this.line = this.svg.append("line").attr("class", "fit-line");
    this.ring = this.svg.append("circle").attr("class", "anomaly-hover").attr("r", 4).style("display", "none");
    this.xLabel = this.svg.append("text").attr("class", "axis-label").attr("text-anchor", "middle");
    this.yLabel = this.svg.append("text").attr("class", "axis-label").attr("text-anchor", "middle");
    this.emptyMessage = this.svg.append("text").attr("class", "empty-note");

    this.hoverArea = this.svg.append("rect")
      .attr("fill", "transparent")
      .style("pointer-events", "all")
      .on("pointermove", (event) => this.handleHover(event))
      .on("pointerleave", () => this.handleLeave());

    let lastWidth = 0;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      if (width && width !== lastWidth) {
        lastWidth = width;
        if (this.data) this.render();
      }
    });
    observer.observe(element);
  }

  update(data) {
    this.data = data;
    this.render();
  }

  render() {
    const { region, cell } = this.data;
    const width = this.element.clientWidth;
    const height = this.height;
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;
    this.svg.attr("width", width).attr("height", height);

    const cellPoints = cell ? cell.points : [];
    this.points = region.points.concat(cellPoints);
    this.makeScales(innerWidth, innerHeight);

    this.drawAxes(innerWidth, innerHeight, height);
    this.drawDots(width, height, region.points, cellPoints);
    this.drawLine(cell ? cell.fit : region.fit, Boolean(cell));

    this.emptyMessage
      .attr("x", margin.left + innerWidth / 2)
      .attr("y", margin.top + innerHeight / 2)
      .text(this.points.length ? "" : "No winters in view with enough checklists");

    this.hoverArea
      .attr("x", margin.left)
      .attr("y", margin.top)
      .attr("width", innerWidth)
      .attr("height", innerHeight);

    this.finder = d3.Delaunay.from(
      this.points,
      (point) => this.x(point.temp),
      (point) => this.y(point.anomaly),
    );
    this.handleLeave();
  }

  makeScales(innerWidth, innerHeight) {
    const largestTemp = d3.max(this.points, (point) => Math.abs(point.temp)) || 1;
    const tempLimit = Math.max(1, largestTemp);

    const sizes = this.points.map((point) => Math.abs(point.anomaly)).sort(d3.ascending);
    const anomalyLimit = d3.quantile(sizes, SCALE_PERCENTILE) || 0.05;

    this.x = d3.scaleLinear()
      .domain([-tempLimit, tempLimit])
      .nice()
      .range([margin.left, margin.left + innerWidth]);

    this.y = d3.scaleLinear()
      .domain([-anomalyLimit, anomalyLimit])
      .nice()
      .range([margin.top + innerHeight, margin.top])
      .clamp(true);
  }

  drawAxes(innerWidth, innerHeight, height) {
    const { x, y } = this;
    const bottom = margin.top + innerHeight;
    const right = margin.left + innerWidth;

    this.gridGroup
      .attr("transform", `translate(${margin.left},0)`)
      .call(d3.axisLeft(y).ticks(5).tickSize(-innerWidth).tickFormat(""));

    this.yAxisGroup
      .attr("transform", `translate(${margin.left},0)`)
      .call(d3.axisLeft(y).ticks(5).tickFormat(formatPercentagePoints).tickSizeOuter(0))
      .call((group) => group.select(".domain").remove())
      .call((group) => group.selectAll(".tick line").remove());

    const tickCount = Math.max(3, Math.floor(innerWidth / 70));
    this.xAxisGroup
      .attr("transform", `translate(0,${bottom})`)
      .call(d3.axisBottom(x).ticks(tickCount).tickFormat(formatDegrees).tickSizeOuter(0));

    this.xLabel
      .attr("x", margin.left + innerWidth / 2)
      .attr("y", height - 4)
      .text("Winter temperature vs. normal (°C): colder ← → warmer");

    this.yLabel
      .attr("transform", `translate(12,${margin.top + innerHeight / 2}) rotate(-90)`)
      .text("vs. usual rate (percentage points)");

    this.zeroAcross.attr("x1", margin.left).attr("x2", right).attr("y1", y(0)).attr("y2", y(0));
    this.zeroUp.attr("x1", x(0)).attr("x2", x(0)).attr("y1", margin.top).attr("y2", bottom);
  }

  drawDots(width, height, regionPoints, cellPoints) {
    const pixelRatio = window.devicePixelRatio || 1;
    const canvas = this.canvas.node();
    canvas.width = width * pixelRatio;
    canvas.height = height * pixelRatio;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const context = canvas.getContext("2d");
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);

    const colors = getComputedStyle(this.element);
    const regionColor = colors.getPropertyValue("--series-1").trim();
    const cellColor = colors.getPropertyValue("--series-2").trim();

    const paint = (points, color, opacity, radius) => {
      context.fillStyle = color;
      context.globalAlpha = opacity;
      for (const point of points) {
        context.beginPath();
        context.arc(this.x(point.temp), this.y(point.anomaly), radius, 0, 2 * Math.PI);
        context.fill();
      }
    };

    const regionOpacity = Math.max(0.06, Math.min(0.6, 40 / Math.sqrt(regionPoints.length || 1)));
    paint(regionPoints, regionColor, cellPoints.length ? regionOpacity / 2 : regionOpacity, 2);
    paint(cellPoints, cellColor, 0.9, 3);
    context.globalAlpha = 1;
  }

  drawLine(fit, forCell) {
    this.line.classed("cellline", forCell);

    for (const line of [this.lineHalo, this.line]) {
      line.style("display", fit ? null : "none");
    }
    if (!fit) return;

    const [left, right] = this.x.domain();
    for (const line of [this.lineHalo, this.line]) {
      line
        .attr("x1", this.x(left))
        .attr("y1", this.y(fit.intercept + fit.slope * left))
        .attr("x2", this.x(right))
        .attr("y2", this.y(fit.intercept + fit.slope * right));
    }
  }

  handleHover(event) {
    if (!this.finder || !this.points.length) return;

    const [mouseX, mouseY] = d3.pointer(event, this.svg.node());
    const point = this.points[this.finder.find(mouseX, mouseY)];
    const pointX = this.x(point.temp);
    const pointY = this.y(point.anomaly);
    if (Math.hypot(pointX - mouseX, pointY - mouseY) > HOVER_DISTANCE) {
      this.handleLeave();
      return;
    }

    this.ring.style("display", null).attr("cx", pointX).attr("cy", pointY);

    const { base } = this.data;
    const title = `${cellLabel(base.cells[point.cell])}, ${seasonLabel(base.years[point.year])} winter`;
    this.tooltip.show(event, title, [
      { label: "Observation rate", value: formatPercent(point.rate, 1) },
      { label: "Usual for this cell", value: formatPercent(point.usual, 1) },
      { label: "Difference", value: `${formatPercentagePoints(point.anomaly)} percentage points` },
      { label: "Winter temperature vs. normal", value: formatTemp(point.temp) },
      { label: "Checklists", value: d3.format(",")(point.checklists) },
    ]);
  }

  handleLeave() {
    this.ring.style("display", "none");
    this.tooltip.hide();
  }
}
