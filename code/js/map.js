const mapWidth = 960;
const mapHeight = 600;
const mapPadding = 6;
const basemapUrl = "https://cdn.jsdelivr.net/npm/us-atlas@3.0.1/states-10m.json";

export const REGIONS = {
  all: { name: "US (Lower 48 States)", states: null },
  northeast: { name: "Northeast", states: ["ME", "NH", "VT", "MA", "RI", "CT", "NY", "NJ", "PA"] },
  southeast: {
    name: "Southeast",
    states: ["DE", "MD", "DC", "VA", "WV", "NC", "SC", "GA", "FL", "KY", "TN", "AL", "MS", "AR", "LA"],
  },
  midwest: { name: "Midwest", states: ["OH", "IN", "IL", "MI", "WI", "MN", "IA", "MO"] },
  plains: { name: "Great Plains", states: ["ND", "SD", "NE", "KS", "OK", "TX"] },
  mountain: { name: "Mountain West", states: ["MT", "ID", "WY", "CO", "UT", "NV", "AZ", "NM"] },
  pacific: { name: "Pacific Coast", states: ["WA", "OR", "CA"] },
};

export function regionCells(base, regionKey) {
  const region = REGIONS[regionKey];
  if (!region.states) return base.cells.map((cell) => cell.i);

  const stateCodes = new Set(region.states.map((state) => `US-${state}`));
  return base.cells
    .filter((cell) => stateCodes.has(cell.state))
    .map((cell) => cell.i);
}

function isLower48(geometry) {
  const alaska = "02";
  const hawaii = "15";
  return +geometry.id <= 56 && geometry.id !== alaska && geometry.id !== hawaii;
}

export class MapView {
  constructor(svgElement, base, { onCellClick, onCellHover }) {
    this.svg = d3.select(svgElement);

    const cellCorners = base.cells.flatMap(({ lat, lon }) => [
      [lon - 0.5, lat - 0.5],
      [lon + 0.5, lat + 0.5],
      [lon - 0.5, lat + 0.5],
      [lon + 0.5, lat - 0.5],
    ]);
    this.projection = d3.geoAlbers().fitExtent(
      [[mapPadding, mapPadding], [mapWidth - mapPadding, mapHeight - mapPadding]],
      { type: "MultiPoint", coordinates: cellCorners },
    );
    this.path = d3.geoPath(this.projection);

    this.landGroup = this.svg.append("g");
    this.cellsGroup = this.svg.append("g");
    this.bordersGroup = this.svg.append("g");
    this.selectionGroup = this.svg.append("g");

    this.cellPaths = base.cells.map((cell) => this.cellOutline(cell, base.cellSize / 2));

    this.cellShapes = this.cellsGroup.selectAll("path")
      .data(base.cells)
      .join("path")
      .attr("class", "cell")
      .attr("d", (cell) => this.cellPaths[cell.i])
      .on("pointermove", (event, cell) => onCellHover(cell, event))
      .on("pointerleave", () => onCellHover(null))
      .on("click", (event, cell) => onCellClick(cell));
  }

  cellOutline({ lat, lon }, half) {
    const corners = [
      [lon - half, lat - half],
      [lon, lat - half],
      [lon + half, lat - half],
      [lon + half, lat + half],
      [lon, lat + half],
      [lon - half, lat + half],
    ];
    const points = corners.map((corner) => this.projection(corner).join(","));
    return `M${points.join("L")}Z`;
  }

  async drawBasemap() {
    try {
      const us = await d3.json(basemapUrl);
      const stateShapes = us.objects.states.geometries.filter(isLower48);
      const states = { type: "GeometryCollection", geometries: stateShapes };

      this.landGroup.append("path")
        .datum(topojson.merge(us, stateShapes))
        .attr("class", "land")
        .attr("d", this.path);

      this.bordersGroup.append("path")
        .datum(topojson.mesh(us, states, (a, b) => a !== b))
        .attr("class", "borders")
        .attr("d", this.path);

      this.bordersGroup.append("path")
        .datum(topojson.mesh(us, states, (a, b) => a === b))
        .attr("class", "borders outline")
        .attr("d", this.path);
    } catch (error) {
      console.warn("Basemap unavailable (offline?)", error);
    }
  }

  setFill(colorForCell) {
    this.cellShapes
      .attr("fill", (cell) => colorForCell(cell.i) || "none")
      .style("display", (cell) => (colorForCell(cell.i) ? null : "none"));
  }

  setRegion(cellIndexes) {
    const inside = cellIndexes ? new Set(cellIndexes) : null;
    this.cellShapes.classed("dim", (cell) => inside !== null && !inside.has(cell.i));
  }

  select(cellIndex) {
    this.selectionGroup.selectAll("path")
      .data(cellIndex == null ? [] : [cellIndex])
      .join("path")
      .attr("class", "cell-sel")
      .attr("d", (index) => this.cellPaths[index]);
  }
}
