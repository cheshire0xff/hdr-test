/** What the browser and the display can do, as far as a page can tell. */

import { h } from "./dom";
import { canvasRange, type CanvasRange } from "./gpu";

type State = "yes" | "no" | "info";

interface Row {
  readonly name: string;
  readonly value: string;
  readonly state: State;
  readonly note: string;
}

/** Tiny files in each format; the build makes them. */
const PROBES: readonly (readonly [string, string, string])[] = [
  [
    "AVIF in <img>",
    "probe/probe.avif",
    "Most of this page's HDR files are AVIF.",
  ],
  ["JPEG XL in <img>", "probe/probe.jxl", ""],
  [
    "JPEG XR in <img>",
    "probe/probe.jxr",
    "The page decodes JPEG XR itself, so it doesn't need this.",
  ],
];

export const RANGE_LIMITS = ["no-limit", "constrained", "standard"] as const;
export type RangeLimit = (typeof RANGE_LIMITS)[number];

export function supportedRangeLimits(): RangeLimit[] {
  return RANGE_LIMITS.filter(
    (value) => "CSS" in window && CSS.supports("dynamic-range-limit", value),
  );
}

function decodes(url: string): Promise<boolean> {
  const image = new Image();
  image.src = url;
  return image.decode().then(
    () => image.naturalWidth > 0,
    () => false,
  );
}

function displayRow(): Row {
  const hdr = matchMedia("(dynamic-range: high)").matches;
  return hdr
    ? {
        name: "Display",
        value: "HDR",
        state: "yes",
        note: "The browser says this display can show HDR (dynamic-range: high).",
      }
    : {
        name: "Display",
        value: "SDR",
        state: "no",
        note: "The browser sees no HDR display: turn on HDR in the system's display settings, or move this window to an HDR display.",
      };
}

function gamutRow(): Row {
  const value = matchMedia("(color-gamut: rec2020)").matches
    ? "Rec. 2020"
    : matchMedia("(color-gamut: p3)").matches
      ? "Display P3"
      : "sRGB";
  return {
    name: "Color gamut",
    value,
    state: "info",
    note: "The widest gamut the browser says the display covers.",
  };
}

function canvasRow(range: CanvasRange): Row {
  const name = "HDR canvas (WebGPU)";
  switch (range) {
    case "extended":
      return {
        name,
        value: "extended range",
        state: "yes",
        note: "JPEG XR is drawn in HDR.",
      };
    case "standard":
      return {
        name,
        value: "SDR only",
        state: "no",
        note: "WebGPU works, but its canvases stop at SDR white: JPEG XR is clipped there.",
      };
    case "none":
      return {
        name,
        value: "no WebGPU",
        state: "no",
        note: "JPEG XR is drawn on a 2D canvas, clipped at SDR white.",
      };
  }
}

function rangeLimitRow(): Row {
  const values = supportedRangeLimits();
  return values.length > 0
    ? {
        name: "dynamic-range-limit (CSS)",
        value: values.join(", "),
        state: "yes",
        note: "A page can ask for less HDR headroom; try it in the setting below.",
      }
    : {
        name: "dynamic-range-limit (CSS)",
        value: "not supported",
        state: "no",
        note: "",
      };
}

function screenRow(): Row {
  const ratio = devicePixelRatio;
  const width = Math.round(screen.width * ratio);
  const height = Math.round(screen.height * ratio);
  return {
    name: "Screen",
    value: `${String(width)} × ${String(height)} pixels`,
    state: "info",
    note: `${String(screen.width)} × ${String(screen.height)} CSS pixels at ${String(ratio)} pixels each. 1:1 in the viewer is one image pixel to one screen pixel.`,
  };
}

const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/Edg\/(\d+)/, "Edge"],
  [/OPR\/(\d+)/, "Opera"],
  [/Firefox\/(\d+)/, "Firefox"],
  [/HeadlessChrome\/(\d+)/, "Chrome, headless"],
  [/Chrome\/(\d+)/, "Chrome"],
  [/Version\/(\d+(?:\.\d+)?).*Safari/, "Safari"],
];

function browserRow(): Row {
  const agent = navigator.userAgent;
  let value = "unknown";
  for (const [pattern, name] of BROWSERS) {
    const version = pattern.exec(agent)?.[1];
    if (version !== undefined) {
      value = `${name} ${version}`;
      break;
    }
  }
  return { name: "Browser", value, state: "info", note: agent };
}

function rowElement(row: Row): HTMLDivElement {
  return h(
    "div",
    { class: "fact", "data-state": row.state },
    h("dt", {}, row.name),
    h(
      "dd",
      {},
      h("span", { class: "fact-value" }, row.value),
      row.note ? h("span", { class: "fact-note" }, row.note) : null,
    ),
  );
}

export function renderCapabilities(list: HTMLDListElement): void {
  const slot = (row: Row): ((next: Row) => void) => {
    let element = rowElement(row);
    list.append(element);
    return (next) => {
      const replacement = rowElement(next);
      element.replaceWith(replacement);
      element = replacement;
    };
  };
  // The first: it is the only one Simple shows (see style.css).
  const display = slot(displayRow());
  matchMedia("(dynamic-range: high)").addEventListener("change", () => {
    display(displayRow());
  });
  const gamut = slot(gamutRow());
  for (const query of ["(color-gamut: p3)", "(color-gamut: rec2020)"]) {
    matchMedia(query).addEventListener("change", () => {
      gamut(gamutRow());
    });
  }
  for (const [name, url, note] of PROBES) {
    const update = slot({ name, value: "checking…", state: "info", note: "" });
    void decodes(url).then((ok) => {
      update({
        name,
        value: ok ? "decodes" : "doesn't decode",
        state: ok ? "yes" : "no",
        note,
      });
    });
  }
  const canvas = slot({
    name: "HDR canvas (WebGPU)",
    value: "checking…",
    state: "info",
    note: "",
  });
  void canvasRange().then((range) => {
    canvas(canvasRow(range));
  });
  slot(rangeLimitRow());
  slot(screenRow());
  slot(browserRow());
}
