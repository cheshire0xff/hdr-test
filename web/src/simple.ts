/**
 * What Simple shows: the HDR check chart and the screenshots, in the main
 * formats, under plainer names than the full list's.
 */

import type { Catalog } from "./catalog";
import { Cells } from "./cells";
import { h } from "./dom";
import type { Subject, VariantInfo } from "./generated/manifest";
import { level } from "./level";

type Kind = Subject["kind"];

/**
 * Simple's files, by variant. JPEG XR is left out: browsers don't decode it,
 * and a screenshot's is around 30 MB, too much for a phone's data plan.
 */
const NAMES: Readonly<Record<Kind, ReadonlyMap<string, string>>> = {
  chart: new Map([
    ["avif-pq-hdrshot", "AVIF"],
    ["png-pq-cicp", "PNG"],
    ["jxl-pq", "JPEG XL"],
    ["uhdr-3ch", "Ultra HDR JPEG"],
    ["avif-gm-3ch", "AVIF gain map"],
    ["sdr-clip", "SDR"],
  ]),
  shot: new Map([
    ["avif-pq-hdrshot", "AVIF"],
    ["uhdr-3ch", "Ultra HDR JPEG"],
    ["avif-gm-3ch", "AVIF gain map"],
    ["sdr-theia", "SDR"],
  ]),
};

/** Whether the page's level offers this variant: Advanced offers them all. */
export function offers(kind: Kind, variant: string): boolean {
  return level() === "advanced" || NAMES[kind].has(variant);
}

/** The variant, under Simple's name for it when the page is in Simple. */
export function named(kind: Kind, variant: VariantInfo): VariantInfo {
  const label = level() === "simple" ? NAMES[kind].get(variant.id) : undefined;
  return label === undefined ? variant : { ...variant, label };
}

/** Fills Simple's grid: the HDR check in each of its files. */
export function renderCheck(grid: HTMLElement, catalog: Catalog): void {
  const chart = catalog.subject("hdr-check");
  if (chart === undefined) throw new Error("no chart hdr-check");
  const cells = new Cells();
  for (const [id, label] of NAMES.chart) {
    const file = catalog.file(chart, id);
    if (file === undefined) continue;
    grid.append(
      cells.create(
        chart,
        { ...catalog.variant(id), label },
        file,
        h("span", { class: "compare cell-name" }, label),
      ),
    );
  }
}
