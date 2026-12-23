/** The chart matrix: a row for every encoding, a column for every chart. */

import { type Catalog, FAMILIES } from "./catalog";
import { Cells } from "./cells";
import { formatBytes, h } from "./dom";
import type { FileEntry, Subject, VariantInfo } from "./generated/manifest";
import { stateHash } from "./state";

export class Matrix {
  readonly #catalog: Catalog;
  readonly #grid: HTMLElement;
  readonly #legend: HTMLElement;
  readonly #hidden = new Set<string>();
  readonly #cells = new Cells();

  constructor(catalog: Catalog, grid: HTMLElement, legend: HTMLElement) {
    this.#catalog = catalog;
    this.#grid = grid;
    this.#legend = legend;
    this.#renderLegend();
    this.#render();
  }

  #charts(): Subject[] {
    return this.#catalog.manifest.charts.filter((c) => !this.#hidden.has(c.id));
  }

  #renderLegend(): void {
    for (const chart of this.#catalog.manifest.charts) {
      const box = h("input", { type: "checkbox", checked: true });
      box.addEventListener("change", () => {
        if (box.checked) this.#hidden.delete(chart.id);
        else this.#hidden.add(chart.id);
        this.#render();
      });
      this.#legend.append(
        h(
          "li",
          { class: "chart-item" },
          h(
            "label",
            { class: "chart-toggle" },
            box,
            h("span", { class: "chart-name" }, chart.title),
          ),
          h("p", { class: "chart-text" }, chart.description),
        ),
      );
    }
  }

  #render(): void {
    this.#cells.clear();
    const charts = this.#charts();
    this.#grid.replaceChildren();
    this.#grid.style.setProperty(
      "--columns",
      String(Math.max(charts.length, 1)),
    );
    if (charts.length === 0) {
      this.#grid.append(
        h("p", { class: "matrix-empty" }, "Pick at least one chart above."),
      );
      return;
    }
    this.#grid.append(h("div", { class: "matrix-corner" }));
    for (const chart of charts) {
      const href = stateHash({
        subject: chart.id,
        a: "",
        b: "",
        mode: "split",
      });
      this.#grid.append(h("a", { class: "matrix-title", href }, chart.title));
    }
    const first = charts[0];
    if (first === undefined) return;
    for (const family of FAMILIES) {
      const variants = first.files
        .map((file) => this.#catalog.variant(file.variant))
        .filter((variant) => variant.family === family.family);
      if (variants.length === 0) continue;
      this.#grid.append(
        h(
          "div",
          { class: "family-head" },
          h("h3", {}, family.title),
          h("p", {}, family.text),
        ),
      );
      for (const variant of variants) {
        this.#grid.append(this.#rowLabel(variant));
        for (const chart of charts) {
          const file = this.#catalog.file(chart, variant.id);
          this.#grid.append(
            file === undefined
              ? h("div", { class: "cell cell-missing" })
              : this.#cell(chart, variant, file),
          );
        }
      }
    }
  }

  #rowLabel(variant: VariantInfo): HTMLElement {
    return h(
      "div",
      { class: "row-label" },
      h(
        "a",
        { class: "row-name", href: `#format-${variant.id}` },
        variant.label,
      ),
      h("span", { class: "row-meta" }, variant.encoding),
    );
  }

  #cell(chart: Subject, variant: VariantInfo, file: FileEntry): HTMLElement {
    return this.#cells.create(
      chart,
      variant,
      file,
      h("span", { class: "cell-size" }, formatBytes(file.bytes)),
      h("span", { class: "compare cell-compare" }, "Compare"),
    );
  }
}
