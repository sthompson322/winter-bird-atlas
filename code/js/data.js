const MIN_WINTERS_FOR_TREND = 5;

export async function loadBase() {
  const [meta, species] = await Promise.all([
    d3.json("data/meta.json"),
    d3.json("data/species.json"),
  ]);

  const yearCount = meta.years.length;
  const cellCount = meta.cells.length;
  const size = cellCount * yearCount;

  const checklists = new Float64Array(size);
  const sites = new Float64Array(size);
  const winterTemp = new Float64Array(size).fill(NaN);

  for (const [cell, year, checklistCount, siteCount, temp] of meta.effort) {
    const index = cell * yearCount + year;
    checklists[index] = checklistCount;
    sites[index] = siteCount;
    if (temp != null) winterTemp[index] = temp;
  }

  const cells = meta.cells.map(([lat, lon, state], i) => ({ i, lat, lon, state }));

  return {
    years: meta.years,
    yearCount,
    cellCount,
    cells,
    checklists,
    sites,
    winterTemp,
    species,
    cellSize: meta.cellSize,
  };
}

const speciesCache = new Map();

export async function loadSpecies(code, base) {
  if (speciesCache.has(code)) return speciesCache.get(code);

  const rows = await d3.json(`data/species/${code}.json`);
  const { yearCount, cellCount } = base;
  const reportingChecklists = new Float64Array(cellCount * yearCount);
  const birdsCounted = new Float64Array(cellCount * yearCount);

  for (const [cell, year, reporting, birds] of rows) {
    const index = cell * yearCount + year;
    reportingChecklists[index] = reporting;
    birdsCounted[index] = birds;
  }

  const speciesData = { code, reportingChecklists, birdsCounted };
  speciesCache.set(code, speciesData);
  return speciesData;
}

export function seasonLabel(year) {
  return `${year - 1}–${String(year).slice(-2)}`;
}

export function seasonRange(startYear, endYear) {
  if (startYear === endYear) return seasonLabel(startYear);
  return `${seasonLabel(startYear)} to ${seasonLabel(endYear)}`;
}

export function seasonPhrase(startYear, endYear) {
  if (startYear === endYear) return `in the ${seasonLabel(startYear)} winter`;
  return `from ${seasonLabel(startYear)} to ${seasonLabel(endYear)}`;
}

export function cellLabel(cell) {
  const state = cell.state ? `${cell.state.replace(/^US-/, "")}, ` : "";
  return `${state}${cell.lat.toFixed(1)}°N ${Math.abs(cell.lon).toFixed(1)}°W`;
}

export function formatPercent(value, decimals) {
  if (!Number.isFinite(value)) return "–";
  if (value === 0) return "0%";
  const digits = decimals ?? (value < 0.1 ? 1 : 0);
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatTemp(value) {
  if (!Number.isFinite(value)) return "–";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)} °C`;
}

export function weightedSlope(xs, ys, weights) {
  let totalWeight = 0;
  let weightedX = 0;
  let weightedY = 0;
  for (let i = 0; i < xs.length; i++) {
    totalWeight += weights[i];
    weightedX += weights[i] * xs[i];
    weightedY += weights[i] * ys[i];
  }
  if (totalWeight <= 0) return NaN;

  const meanX = weightedX / totalWeight;
  const meanY = weightedY / totalWeight;
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - meanX;
    numerator += weights[i] * dx * (ys[i] - meanY);
    denominator += weights[i] * dx * dx;
  }
  return denominator > 0 ? numerator / denominator : NaN;
}

export function cellCounts(base, speciesData, cell) {
  return (year) => {
    const index = cell * base.yearCount + year;
    return {
      checklists: base.checklists[index],
      reporting: speciesData.reportingChecklists[index],
      birds: speciesData.birdsCounted[index],
    };
  };
}

export function pooledCounts(pooled) {
  return (year) => ({
    checklists: pooled.checklists[year],
    reporting: pooled.reporting[year],
    birds: pooled.birds[year],
  });
}

export function summarizeWinters(base, countsFor, startIndex, endIndex, minChecklists) {
  let checklists = 0;
  let reporting = 0;
  let birds = 0;
  const trendYears = [];
  const trendRates = [];
  const trendWeights = [];

  for (let year = startIndex; year <= endIndex; year++) {
    const counts = countsFor(year);
    if (!counts.checklists) continue;

    checklists += counts.checklists;
    reporting += counts.reporting;
    birds += counts.birds;

    if (counts.checklists >= minChecklists) {
      trendYears.push(base.years[year]);
      trendRates.push(counts.reporting / counts.checklists);
      trendWeights.push(Math.sqrt(counts.checklists));
    }
  }

  const trend = trendYears.length >= MIN_WINTERS_FOR_TREND
    ? weightedSlope(trendYears, trendRates, trendWeights) * 10
    : NaN;

  return { checklists, reporting, birds, trend };
}

export function poolCells(base, speciesData, cellIndexes) {
  const { yearCount, checklists, winterTemp } = base;
  const totalChecklists = new Float64Array(yearCount);
  const reporting = new Float64Array(yearCount);
  const birds = new Float64Array(yearCount);
  const tempSum = new Float64Array(yearCount);
  const tempWeight = new Float64Array(yearCount);

  for (const cell of cellIndexes) {
    for (let year = 0; year < yearCount; year++) {
      const index = cell * yearCount + year;
      const count = checklists[index];
      if (!count) continue;

      totalChecklists[year] += count;
      reporting[year] += speciesData.reportingChecklists[index];
      birds[year] += speciesData.birdsCounted[index];

      if (!Number.isNaN(winterTemp[index])) {
        tempSum[year] += winterTemp[index] * count;
        tempWeight[year] += count;
      }
    }
  }

  const perChecklist = (values) =>
    Array.from(totalChecklists, (count, year) => (count > 0 ? values[year] / count : NaN));

  return {
    checklists: totalChecklists,
    reporting,
    birds,
    rate: perChecklist(reporting),
    birdsPerChecklist: perChecklist(birds),
    temp: Array.from(tempWeight, (weight, year) => (weight > 0 ? tempSum[year] / weight : NaN)),
  };
}
