/** The formats table: what every encoding is and how it was made. */

import { type Catalog, FAMILIES } from "./catalog";
import { h } from "./dom";

const COLUMNS = [
  "Encoding",
  "File",
  "Pixels",
  "Signaling",
  "Made with",
  "Notes",
];

export function renderFormats(table: HTMLTableElement, catalog: Catalog): void {
  table.append(
    h(
      "thead",
      {},
      h(
        "tr",
        {},
        COLUMNS.map((column) => h("th", { scope: "col" }, column)),
      ),
    ),
  );
  for (const family of FAMILIES) {
    const variants = catalog.manifest.variants.filter(
      (variant) => variant.family === family.family,
    );
    if (variants.length === 0) continue;
    table.append(
      h(
        "tbody",
        {},
        h(
          "tr",
          { class: "family-row" },
          h("th", { colspan: COLUMNS.length, scope: "colgroup" }, family.title),
        ),
        variants.map((variant) =>
          h(
            "tr",
            { id: `format-${variant.id}` },
            h("th", { scope: "row" }, variant.label),
            h("td", {}, variant.container),
            h("td", {}, variant.encoding),
            h("td", {}, variant.signaling),
            h("td", {}, variant.made_with),
            h("td", {}, variant.notes),
          ),
        ),
      ),
    );
  }
}

export function renderTools(list: HTMLDListElement, catalog: Catalog): void {
  for (const [tool, version] of Object.entries(catalog.manifest.tools)) {
    list.append(
      h("div", { class: "fact" }, h("dt", {}, tool), h("dd", {}, version)),
    );
  }
}
