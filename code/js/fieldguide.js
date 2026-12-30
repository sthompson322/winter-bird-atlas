import {
  seasonLabel,
  seasonPhrase,
  cellLabel,
  poolCells,
  summarizeWinters,
  cellCounts,
  pooledCounts,
  formatPercent,
} from "./data.js";
import { MapView, REGIONS, regionCells } from "./map.js";
import { tooltip } from "./tooltip.js";

const $ = (selector) => document.querySelector(selector);
const palette = window.FW_PALETTE;

const DECADES = [
  { name: "1990s", startYear: 1989, endYear: 1999 },
  { name: "2000s", startYear: 2000, endYear: 2009 },
  { name: "2010s", startYear: 2010, endYear: 2019 },
  { name: "2020s", startYear: 2020, endYear: 2024 },
];

let decadeViews = null;

function describePercent(value) {
  return value > 0 && value < 0.001 ? "under 0.1%" : formatPercent(value);
}

function inRegion(regionKey) {
  const preposition = regionKey === "pacific" ? "on" : "in";
  return `${preposition} the ${REGIONS[regionKey].name}`;
}

function toRoman(number) {
  const numerals = [
    [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
    [100, "C"], [90, "XC"], [50, "L"], [40, "XL"],
    [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
  ];
  let result = "";
  for (const [value, numeral] of numerals) {
    while (number >= value) {
      result += numeral;
      number -= value;
    }
  }
  return result;
}

document.addEventListener("fw:update", (event) => render(event.detail));

function render({ base, speciesData, plates, state, cells }) {
  const species = base.species.find((s) => s.code === state.species);
  renderPlate(species, plates[species.code]);
  renderAccount(base, speciesData, state, cells, species);
  renderDecades(base, speciesData, state, cells, species);
}

function renderPlate(species, plate) {
  $("#fg-name").textContent = species.name;
  $("#fg-sci").textContent = species.sci;

  const image = $("#fg-plate-img");
  const blank = $("#fg-plate-blank");
  const caption = $("#fg-plate-cap");

  if (!plate) {
    image.hidden = true;
    blank.hidden = false;
    caption.textContent = "";
    return;
  }

  image.src = plate.file;
  image.alt = `Audubon plate ${plate.plate}: ${plate.plateTitle}`;
  image.hidden = false;
  blank.hidden = true;

  const plateName = plate.position
    ? `“${plate.audubonName}” (No. ${plate.position} on the plate).`
    : `“${plate.audubonName}.”`;

  const bookTitle = document.createElement("i");
  bookTitle.textContent = "The Birds of America";

  const sourceLink = document.createElement("a");
  sourceLink.href = plate.source;
  sourceLink.textContent = "Wikimedia Commons";
  sourceLink.target = "_blank";
  sourceLink.rel = "noopener";

  caption.replaceChildren(
    `Plate ${toRoman(plate.plate)}, ${plateName} J. J. Audubon, `,
    bookTitle,
    " (1827–38). Public domain, via ",
    sourceLink,
    ".",
  );
}

function renderAccount(base, speciesData, state, cells, species) {
  const startIndex = state.startYear - base.years[0];
  const endIndex = state.endYear - base.years[0];

  const rateFor = (cellIndexes) => {
    const counts = pooledCounts(poolCells(base, speciesData, cellIndexes));
    const { checklists, reporting } = summarizeWinters(base, counts, startIndex, endIndex, state.minChecklists);
    return checklists ? reporting / checklists : NaN;
  };

  const rateHere = rateFor(cells);
  const regionRates = Object.keys(REGIONS)
    .filter((key) => key !== "all")
    .map((key) => ({ key, rate: rateFor(regionCells(base, key)) }))
    .filter((region) => Number.isFinite(region.rate))
    .sort((a, b) => b.rate - a.rate);

  const where = inRegion(state.regionKey);
  const when = seasonPhrase(state.startYear, state.endYear);
  const sentences = [];

  if (!Number.isFinite(rateHere)) {
    sentences.push(`No feeders ${where} have enough checklists ${when}.`);
  } else if (rateHere === 0) {
    sentences.push(`The ${species.name} was not reported at feeders ${where} ${when}.`);
  } else {
    sentences.push(`The ${species.name} turned up on ${describePercent(rateHere)} of feeder checklists ${where} ${when}.`);

    if (regionRates.length > 1) {
      const highest = regionRates[0];
      const lowest = regionRates.at(-1);
      sentences.push(
        `It is most frequent ${inRegion(highest.key)} (${describePercent(highest.rate)}) ` +
        `and scarcest ${inRegion(lowest.key)} (${describePercent(lowest.rate)}).`,
      );
    }
  }

  $("#fg-account").textContent = sentences.join(" ");
}

function renderDecades(base, speciesData, state, cells, species) {
  if (!decadeViews) decadeViews = buildDecadeMaps(base);

  const colorScale = d3.scaleSequential(d3.interpolateRgbBasis(palette.seq)).domain([0, 1]).clamp(true);
  for (const view of decadeViews) {
    const startIndex = view.startYear - base.years[0];
    const endIndex = view.endYear - base.years[0];
    const rates = new Float64Array(base.cellCount).fill(NaN);

    for (let cell = 0; cell < base.cellCount; cell++) {
      const counts = cellCounts(base, speciesData, cell);
      const { checklists, reporting } = summarizeWinters(base, counts, startIndex, endIndex, state.minChecklists);
      if (checklists >= state.minChecklists) rates[cell] = reporting / checklists;
    }

    view.rates = rates;
    view.map.setFill((cell) => {
      const rate = rates[cell];
      if (!Number.isFinite(rate)) return null;
      return rate === 0 ? palette.zero : colorScale(rate);
    });
    view.map.setRegion(state.regionKey === "all" ? null : cells);
  }

  $("#decades-sub").textContent =
    `Share of checklists reporting the ${species.name} in each decade of winters, on the same scale as Fig. 1. ` +
    `Cells need at least ${state.minChecklists} checklists in the decade.`;
}

function buildDecadeMaps(base) {
  const grid = $("#decade-grid");

  return DECADES.map((decade) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 960 600");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `Observation rate map, ${decade.name}`);

    const name = document.createElement("b");
    name.textContent = decade.name;
    const years = document.createElement("span");
    years.textContent = `${seasonLabel(decade.startYear)} to ${seasonLabel(decade.endYear)}`;

    const label = document.createElement("div");
    label.className = "label";
    label.append(name, years);

    const wrapper = document.createElement("div");
    wrapper.className = "decade";
    wrapper.append(svg, label);
    grid.append(wrapper);

    const view = { ...decade, rates: null };
    view.map = new MapView(svg, base, {
      onCellClick: () => {},
      onCellHover: (cell, event) => showDecadeTooltip(view, cell, event),
    });
    view.map.drawBasemap();
    return view;
  });
}

function showDecadeTooltip(view, cell, event) {
  if (!cell) {
    tooltip.hide();
    return;
  }
  const rate = view.rates[cell.i];
  const value = Number.isFinite(rate) ? describePercent(rate) : "too few checklists";
  tooltip.show(event, cellLabel(cell), [{ label: `${view.name} observation rate`, value }]);
}
