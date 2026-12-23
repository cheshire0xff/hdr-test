/**
 * The screenshots: a card for each. The picture opens the viewer with the
 * pair compared last (HDR against SDR at first); the links under it open
 * other pairs.
 */

import { h } from "./dom";
import type { Subject } from "./generated/manifest";
import { stateHash } from "./state";

/** Pairs worth comparing, A against B. */
const PAIRS: readonly (readonly [string, string, string])[] = [
  ["HDR / SDR", "avif-pq-hdrshot", "sdr-theia"],
  ["AVIF / Ultra HDR", "avif-pq-hdrshot", "uhdr-3ch"],
  ["Gain map: 3 / 1 channels", "uhdr-3ch", "uhdr-1ch"],
  ["JPEG XR / AVIF", "jxr-float", "avif-pq-hdrshot"],
];

function link(shot: Subject, a: string, b: string): string {
  return stateHash({ subject: shot.id, a, b, mode: "split" });
}

export function renderShots(
  list: HTMLElement,
  shots: readonly Subject[],
): void {
  for (const shot of shots) {
    list.append(
      h(
        "li",
        { class: "shot" },
        h(
          "a",
          {
            class: "shot-link",
            href: link(shot, "", ""),
            title: `${shot.title}: compare two of its files`,
          },
          h(
            "span",
            { class: "shot-image" },
            shot.thumbnail === null
              ? null
              : h("img", {
                  src: shot.thumbnail,
                  alt: "",
                  width: shot.width,
                  height: shot.height,
                  loading: "lazy",
                  decoding: "async",
                }),
            h("span", { class: "compare shot-compare" }, "Compare"),
          ),
          h("span", { class: "shot-title" }, shot.title),
        ),
        h("p", { class: "shot-caption" }, shot.subtitle),
        shot.description
          ? h("p", { class: "shot-meta advanced-only" }, shot.description)
          : null,
        h(
          "p",
          { class: "shot-pairs advanced-only" },
          PAIRS.map(([text, a, b]) =>
            h("a", { class: "pair", href: link(shot, a, b) }, text),
          ),
        ),
      ),
    );
  }
}
