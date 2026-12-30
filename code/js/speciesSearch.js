import { formatPercent } from "./data.js";

const MAX_RESULTS = 80;

export function setupSpeciesSearch(allSpecies, { currentName, onChoose }) {
  const input = document.querySelector("#species-input");
  const list = document.querySelector("#species-list");
  let matches = [];
  let activeIndex = 0;

  const open = () => {
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
  };

  const close = () => {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
  };

  const choose = (species) => {
    close();
    input.blur();
    onChoose(species.code);
  };

  const buildOption = (species, index) => {
    const name = document.createElement("div");
    name.textContent = species.name;

    const scientificName = document.createElement("div");
    scientificName.className = "sci";
    scientificName.textContent = species.sci;

    const names = document.createElement("div");
    names.append(name, scientificName);

    const share = document.createElement("span");
    share.className = "meta";
    share.textContent = `${formatPercent(species.overallRate)} of checklists`;

    const option = document.createElement("li");
    option.id = `opt-${species.code}`;
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", index === activeIndex);
    option.append(names, share);
    option.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      choose(species);
    });
    return option;
  };

  const renderList = () => {
    const query = input.value.trim().toLowerCase();
    matches = allSpecies
      .filter((species) =>
        !query ||
        species.name.toLowerCase().includes(query) ||
        species.sci.toLowerCase().includes(query) ||
        species.code === query)
      .slice(0, MAX_RESULTS);
    activeIndex = 0;

    list.replaceChildren(...matches.map(buildOption));

    if (!matches.length) {
      const empty = document.createElement("li");
      empty.textContent = "No matching species";
      empty.className = "muted";
      list.append(empty);
    }
  };

  const highlightActive = () => {
    [...list.children].forEach((option, i) => option.setAttribute("aria-selected", i === activeIndex));
    list.children[activeIndex]?.scrollIntoView({ block: "nearest" });
  };

  input.addEventListener("focus", () => {
    input.select();
    input.value = "";
    renderList();
    open();
  });

  input.addEventListener("input", () => {
    renderList();
    open();
  });

  input.addEventListener("blur", () => {
    close();
    input.value = currentName();
  });

  input.addEventListener("keydown", (event) => {
    switch (event.key) {
      case "ArrowDown":
        activeIndex = Math.min(matches.length - 1, activeIndex + 1);
        highlightActive();
        event.preventDefault();
        break;
      case "ArrowUp":
        activeIndex = Math.max(0, activeIndex - 1);
        highlightActive();
        event.preventDefault();
        break;
      case "Enter":
        if (matches[activeIndex]) {
          choose(matches[activeIndex]);
          event.preventDefault();
        }
        break;
      case "Escape":
        input.blur();
        break;
    }
  });
}
