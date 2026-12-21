/**
 * The chart matrix: a row for every encoding, a column for every chart.
 * Files load as they scroll into view; each cell opens the viewer with its
 * file as A, against the file the viewer compared last.
 */

import { type Catalog, FAMILIES } from "./catalog";
import { formatBytes, h, messageOf } from "./dom";
import type { FileEntry, Subject, VariantInfo } from "./generated/manifest";
import { load, release, type Shown } from "./media";
import { stateHash } from "./state";

/** Start loading cells this far below the screen. */
const LOAD_AHEAD = "800px 0px";

export class Matrix {
  readonly #catalog: Catalog;
  readonly #grid: HTMLElement;
  readonly #legend: HTMLElement;
  readonly #hidden = new Set<string>();
  readonly #shown = new Set<Shown>();
  readonly #pending = new Map<Element, () => void>();
  readonly #observer: IntersectionObserver;

  constructor(catalog: Catalog, grid: HTMLElement, legend: HTMLElement) {
    this.#catalog = catalog;
    this.#grid = grid;
    this.#legend = legend;
    this.#observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          this.#observer.unobserve(entry.target);
          const start = this.#pending.get(entry.target);
          this.#pending.delete(entry.target);
          start?.();
        }
      },
      { rootMargin: LOAD_AHEAD },
    );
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
    for (const shown of this.#shown) release(shown);
    this.#shown.clear();
    for (const target of this.#pending.keys()) this.#observer.unobserve(target);
    this.#pending.clear();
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
    const href = stateHash({
      subject: chart.id,
      a: variant.id,
      b: "",
      mode: "split",
    });
    const status = h("span", { class: "cell-status" }, "");
    const media = h(
      "span",
      {
        class: "media",
        style: `aspect-ratio: ${String(chart.width)} / ${String(chart.height)}`,
      },
      status,
    );
    const cell = h(
      "a",
      {
        class: "cell",
        href,
        title: `${chart.title}, ${variant.label}: compare with another file`,
      },
      media,
      chart.white_bar ? h("span", { class: "white-bar" }) : null,
      h(
        "span",
        { class: "cell-foot" },
        h("span", { class: "cell-size" }, formatBytes(file.bytes)),
        h("span", { class: "compare cell-compare" }, "Compare"),
      ),
    );
    this.#pending.set(cell, () => {
      const alt = `${chart.title}, ${variant.label}`;
      const pixels = Math.max(1, media.clientWidth * devicePixelRatio);
      const report = (text: string): void => {
        status.textContent = text;
      };
      load(file, variant, alt, report, chart.width / pixels).then(
        (shown) => {
          if (!cell.isConnected) {
            release(shown);
            return;
          }
          this.#shown.add(shown);
          media.prepend(shown.element);
          status.textContent = "";
          if (shown.kind === "canvas" && !shown.canvas.extended) {
            cell.append(h("span", { class: "cell-flag" }, "SDR canvas"));
          }
        },
        (error: unknown) => {
          cell.classList.add("cell-failed");
          status.textContent = `Not shown: ${messageOf(error)}.`;
        },
      );
    });
    this.#observer.observe(cell);
    return cell;
  }
}
