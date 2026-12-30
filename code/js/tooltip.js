const tooltipElement = document.querySelector("#tooltip");
const padding = 14;
const edgeGap = 8;

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function buildRow({ key, label, value, indent }) {
  const row = makeElement("div", "tt-row");
  const labelElement = document.createElement("span");

  if (key) {
    const swatch = makeElement("span", "tt-key");
    swatch.style.background = key;
    labelElement.append(swatch);
  }
  if (indent) labelElement.style.paddingLeft = "16px";
  labelElement.append(document.createTextNode(label));

  row.append(labelElement, makeElement("b", null, value));
  return row;
}

export const tooltip = {
  show(event, title, rows) {
    tooltipElement.replaceChildren(
      makeElement("div", "tt-title", title),
      ...rows.map(buildRow),
    );
    tooltipElement.classList.add("show");

    const width = tooltipElement.offsetWidth;
    const height = tooltipElement.offsetHeight;
    let left = event.clientX + padding;
    let top = event.clientY + padding;
    if (left + width > window.innerWidth - edgeGap) left = event.clientX - width - padding;
    if (top + height > window.innerHeight - edgeGap) top = event.clientY - height - padding;

    tooltipElement.style.left = `${Math.max(edgeGap, left)}px`;
    tooltipElement.style.top = `${Math.max(edgeGap, top)}px`;
  },

  hide() {
    tooltipElement.classList.remove("show");
  },
};
