/**
 * The charts' pictures: each loads its file as it scrolls into view, and
 * opens the viewer with that file as A, against the file the viewer compared
 * last.
 */

import { h, messageOf } from "./dom";
import type { FileEntry, Subject, VariantInfo } from "./generated/manifest";
import { load, release, type Shown } from "./media";
import { stateHash } from "./state";

/** Start loading cells this far below the screen. */
const LOAD_AHEAD = "800px 0px";

export class Cells {
  readonly #shown = new Set<Shown>();
  readonly #pending = new Map<Element, () => void>();
  readonly #observer: IntersectionObserver;

  constructor() {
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
  }

  /** Forgets every cell made so far, and frees what it shows. */
  clear(): void {
    for (const shown of this.#shown) release(shown);
    this.#shown.clear();
    for (const target of this.#pending.keys()) this.#observer.unobserve(target);
    this.#pending.clear();
  }

  /** A cell for `file`, with `foot` under the picture. */
  create(
    chart: Subject,
    variant: VariantInfo,
    file: FileEntry,
    ...foot: readonly HTMLElement[]
  ): HTMLElement {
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
      h("span", { class: "cell-foot" }, foot),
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
