/**
 * The comparison viewer: two files of one chart or screenshot, split by a
 * divider you can drag, or shown one at a time. Zoom goes to 1:1, one image
 * pixel per screen pixel, and beyond. Another image of the same kind keeps
 * the pair; see pairs.ts.
 *
 * Isolate shows one of the two files alone on black, full screen, sized as a
 * share of the screen. An OLED dims as more of its screen lights up, so a
 * peak-brightness test needs nothing else lit and a known share.
 *
 * In Simple the toolbar keeps only what a phone has room for: the two files,
 * what to show of them, fit and 1:1.
 */

import type { Catalog } from "./catalog";
import { formatBytes, h, messageOf } from "./dom";
import type { FileEntry, Subject, VariantInfo } from "./generated/manifest";
import { load, release, type Shown } from "./media";
import { ANY_PAIR, type Pair, Pairs } from "./pairs";
import { bindSdrWhiteInput, sdrWhite } from "./settings";
import { named, offers } from "./simple";
import { type Mode, type ViewState, stateHash } from "./state";

type Side = "a" | "b";
type ZoomPreset = "fit" | "1:1" | "2:1";

const SIDES: readonly Side[] = ["a", "b"];
const MODES: readonly (readonly [Mode, string, string])[] = [
  ["split", "Split", "Both, split by the divider (3)"],
  ["a", "A", "Only A (1)"],
  ["b", "B", "Only B (2)"],
];
const ZOOMS: readonly (readonly [ZoomPreset, string, string])[] = [
  ["fit", "Fit", "The whole image (0)"],
  ["1:1", "1:1", "One image pixel per screen pixel (Z cycles)"],
  ["2:1", "2:1", "Each image pixel on 2 × 2 screen pixels"],
];
const KEYS: readonly (readonly [string, string])[] = [
  ["1 / 2 / 3", "only A / only B / split"],
  ["Space", "swap A and B: flips between them in A or B mode"],
  ["← →", "move the divider (Shift: faster)"],
  ["0, Z", "fit; cycle fit, 1:1 and 2:1"],
  ["Wheel, drag", "zoom at the pointer; pan"],
  ["F", "full screen"],
  ["H", "hide the controls"],
  ["I", "isolate: only the file shown, on black, sized by share of the screen"],
  ["Esc", "close"],
];
const MAX_ZOOM = 16;

/** Isolate's sizes, as shares of the screen's area: the windows of display tests. */
const SHARES: readonly number[] = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1];
const SHARE_MIN = 0.005;
const SHARE_DEFAULT = 0.1;
const SHARE_KEY = "hdr-test:isolate-share";
/** Isolate's help fades, and the pointer hides, after this long without input. */
const IDLE_MS = 2500;
const ISOLATE_KEYS =
  "Wheel or + −: size · 0: largest · Z: 1:1 · 1, 2: A or B · H: hide this · Esc or I: back";

function storedShare(): number {
  try {
    const value = Number(localStorage.getItem(SHARE_KEY));
    if (value >= SHARE_MIN && value <= 1) return value;
  } catch {
    // Storage is blocked: use the default.
  }
  return SHARE_DEFAULT;
}

function storeShare(share: number): void {
  try {
    localStorage.setItem(SHARE_KEY, String(share));
  } catch {
    // Storage is blocked: keep it for this visit only.
  }
}

/** A share, 0 to 1, as a percentage with the digits it needs. */
function percent(share: number): string {
  const value = share * 100;
  return `${value.toFixed(value >= 10 ? 0 : value >= 1 ? 1 : 2)} %`;
}

interface Drag {
  readonly kind: "divider" | "pan";
  readonly startX: number;
  readonly startY: number;
  readonly x: number;
  readonly y: number;
  moved: boolean;
}

/** One side of the comparison. */
class Layer {
  readonly box: HTMLElement;
  readonly tag: HTMLElement;
  readonly message: HTMLElement;
  shown: Shown | null = null;
  /** Runs when the tag changes, so that Isolate's help can follow it. */
  onTag: (() => void) | null = null;
  #url = "";
  #token = 0;

  constructor(side: Side) {
    this.message = h("p", { class: "layer-message" });
    this.box = h("div", { class: `layer layer-${side}` }, this.message);
    this.tag = h("span", { class: `tag tag-${side}` });
  }

  #setTag(
    side: Side,
    variant: VariantInfo,
    file: FileEntry,
    status: string,
  ): void {
    const parts: (Node | string)[] = [
      h("strong", {}, side.toUpperCase()),
      ` ${variant.label} · ${formatBytes(file.bytes)}`,
    ];
    if (status) parts.push(h("span", { class: "tag-status" }, ` · ${status}`));
    this.tag.replaceChildren(...parts);
    this.onTag?.();
  }

  /** Shows the file, unless it is already shown; `ready` runs once it is. */
  show(
    side: Side,
    variant: VariantInfo,
    file: FileEntry,
    alt: string,
    ready: () => void,
  ): void {
    if (file.url === this.#url) {
      if (this.shown !== null) ready();
      return;
    }
    this.clear();
    const token = this.#token;
    this.#url = file.url;
    this.#setTag(side, variant, file, "loading…");
    load(file, variant, alt, (text) => {
      if (token === this.#token) this.#setTag(side, variant, file, text);
    }).then(
      (shown) => {
        if (token !== this.#token) {
          release(shown);
          return;
        }
        this.shown = shown;
        this.box.prepend(shown.element);
        const flag =
          shown.kind === "canvas" && !shown.canvas.extended ? "SDR canvas" : "";
        this.#setTag(side, variant, file, flag);
        ready();
      },
      (error: unknown) => {
        if (token !== this.#token) return;
        this.message.textContent = `${variant.label}: not shown, ${messageOf(error)}.`;
        this.#setTag(side, variant, file, "not shown");
      },
    );
  }

  clear(): void {
    this.#token++;
    if (this.shown !== null) release(this.shown);
    this.shown = null;
    this.#url = "";
    this.message.textContent = "";
  }
}

/** The classes of a button that Simple leaves out. */
const ADVANCED_TOOL = "tool advanced-only";

function button(
  text: string,
  title: string,
  onClick: () => void,
  classes = "tool",
): HTMLButtonElement {
  const element = h("button", { type: "button", class: classes, title }, text);
  element.addEventListener("click", onClick);
  return element;
}

export class Viewer {
  readonly #catalog: Catalog;
  readonly #pairs: Pairs;
  readonly #dialog: HTMLDialogElement;
  readonly #stage: HTMLElement;
  readonly #divider: HTMLElement;
  readonly #layers: Readonly<Record<Side, Layer>> = {
    a: new Layer("a"),
    b: new Layer("b"),
  };
  readonly #subjectSelect = h("select", { class: "subject-select" });
  readonly #selects: Readonly<Record<Side, HTMLSelectElement>> = {
    a: h("select", { "aria-label": "File A" }),
    b: h("select", { "aria-label": "File B" }),
  };
  readonly #modeButtons = new Map<Mode, HTMLButtonElement>();
  readonly #zoomButtons = new Map<ZoomPreset, HTMLButtonElement>();
  readonly #zoomReadout = h("span", { class: "zoom-readout advanced-only" });
  readonly #sdrSetting: HTMLElement;
  readonly #info = h("div", { class: "viewer-info advanced-only" });
  readonly #hud = h("div", { class: "isolate-hud" });
  /** Isolate's state: the mode to go back to, and whether it went full screen. */
  #isolated: { readonly mode: Mode; readonly fullscreen: boolean } | null =
    null;
  #share = storedShare();
  #idleTimer = 0;
  #state: ViewState | null = null;
  #subject: Subject | null = null;
  #fit = true;
  #scale = 1;
  #x = 0;
  #y = 0;
  #split = 0.5;
  #drag: Drag | null = null;

  constructor(catalog: Catalog, dialog: HTMLDialogElement) {
    this.#catalog = catalog;
    this.#pairs = new Pairs(catalog);
    this.#dialog = dialog;
    this.#divider = h(
      "div",
      { class: "divider" },
      h("span", { class: "handle", title: "Drag to move the divider" }),
    );
    this.#stage = h(
      "div",
      { class: "stage", tabindex: 0, "aria-label": "Comparison" },
      this.#layers.a.box,
      this.#layers.b.box,
      this.#divider,
      this.#layers.a.tag,
      this.#layers.b.tag,
      this.#hud,
    );
    for (const side of SIDES) {
      this.#layers[side].onTag = () => {
        if (this.#isolated !== null) this.#layout();
      };
    }
    const sdrInput = h("input", { type: "number", class: "number" });
    bindSdrWhiteInput(sdrInput);
    this.#sdrSetting = h(
      "label",
      {
        class: "field advanced-only",
        title: "The SDR white the page assumes when it draws JPEG XR",
      },
      "SDR white",
      sdrInput,
      "nits",
    );
    dialog.append(this.#toolbar(), this.#stage, this.#info);
    this.#fillSubjects();
    this.#listen();
  }

  #toolbar(): HTMLElement {
    for (const [mode, text, title] of MODES) {
      this.#modeButtons.set(
        mode,
        button(text, title, () => {
          this.#setMode(mode);
        }),
      );
    }
    for (const [zoom, text, title] of ZOOMS) {
      this.#zoomButtons.set(
        zoom,
        button(
          text,
          title,
          () => {
            this.#zoomPreset(zoom);
          },
          zoom === "2:1" ? ADVANCED_TOOL : "tool",
        ),
      );
    }
    const keys = h(
      "details",
      { class: "keys advanced-only" },
      h("summary", { class: "tool" }, "Keys"),
      h(
        "dl",
        {},
        KEYS.map(([key, text]) =>
          h("div", {}, h("dt", {}, h("kbd", {}, key)), h("dd", {}, text)),
        ),
      ),
    );
    return h(
      "div",
      { class: "viewer-bar" },
      h(
        "label",
        { class: "field advanced-only" },
        "Image",
        this.#subjectSelect,
      ),
      h("label", { class: "field" }, "A", this.#selects.a),
      button(
        "⇄",
        "Swap A and B (Space)",
        () => {
          this.#swap();
        },
        ADVANCED_TOOL,
      ),
      h("label", { class: "field" }, "B", this.#selects.b),
      h("span", { class: "tools", role: "group", "aria-label": "Show" }, [
        ...this.#modeButtons.values(),
      ]),
      h(
        "span",
        { class: "tools", role: "group", "aria-label": "Zoom" },
        [...this.#zoomButtons.values()],
        this.#zoomReadout,
      ),
      this.#sdrSetting,
      h("span", { class: "bar-end" }),
      keys,
      button(
        "Isolate",
        "Only the file shown, on black, at a share of the screen you choose, with nothing else lit (I)",
        () => {
          this.#isolate();
        },
        ADVANCED_TOOL,
      ),
      button(
        "Full screen",
        "Full screen (F)",
        () => {
          this.#toggleFullscreen();
        },
        ADVANCED_TOOL,
      ),
      button("Close", "Close (Esc)", () => {
        this.#dialog.close();
      }),
    );
  }

  #fillSubjects(): void {
    const { charts, shots } = this.#catalog.manifest;
    const group = (label: string, subjects: Subject[]): HTMLOptGroupElement =>
      h(
        "optgroup",
        { label },
        subjects.map((subject) =>
          h(
            "option",
            { value: subject.id },
            subject.kind === "shot"
              ? `${subject.title}: ${subject.subtitle}`
              : subject.title,
          ),
        ),
      );
    this.#subjectSelect.append(group("Charts", charts));
    if (shots.length > 0)
      this.#subjectSelect.append(group("Screenshots", shots));
  }

  #variant(subject: Subject, id: string): VariantInfo {
    return named(subject.kind, this.#catalog.variant(id));
  }

  /** The files to pick from: those of the page's level, and the pair shown. */
  #fillVariants(subject: Subject, pair: Pair): void {
    const groups = this.#catalog.groups(
      subject,
      (id) => offers(subject.kind, id) || id === pair.a || id === pair.b,
    );
    for (const side of SIDES) {
      this.#selects[side].replaceChildren(
        ...groups.map(({ info, files }) =>
          h(
            "optgroup",
            { label: info.title },
            files.map((file) =>
              h(
                "option",
                { value: file.variant },
                `${this.#variant(subject, file.variant).label} · ${formatBytes(file.bytes)}`,
              ),
            ),
          ),
        ),
      );
    }
  }

  #listen(): void {
    this.#subjectSelect.addEventListener("change", () => {
      const subject = this.#catalog.subject(this.#subjectSelect.value);
      const state = this.#state;
      if (subject === undefined || state === null) return;
      // A chart keeps the pair of the chart before it, a screenshot that of
      // the screenshot before it; across kinds, the pair last shown for the
      // new kind.
      const sameKind = this.#subject?.kind === subject.kind;
      this.#fit = true;
      this.#apply({
        ...state,
        ...this.#pairs.choose(subject, sameKind ? state : ANY_PAIR),
        subject: subject.id,
      });
    });
    for (const side of SIDES) {
      this.#selects[side].addEventListener("change", () => {
        if (this.#state === null) return;
        this.#apply({ ...this.#state, [side]: this.#selects[side].value });
      });
    }
    this.#dialog.addEventListener("close", () => {
      this.#closed();
    });
    // Esc leaves Isolate before it closes the viewer; in full screen the
    // browser takes Esc to leave full screen, which leaves Isolate too.
    this.#dialog.addEventListener("cancel", (event) => {
      if (this.#isolated === null) return;
      event.preventDefault();
      this.#unisolate();
    });
    document.addEventListener("fullscreenchange", () => {
      if (this.#isolated === null) return;
      if (document.fullscreenElement === null) this.#unisolate();
      else this.#layout();
    });
    this.#dialog.addEventListener("pointermove", () => {
      if (this.#isolated !== null) this.#wake();
    });
    this.#dialog.addEventListener("keydown", (event) => {
      this.#onKey(event);
    });
    // After a click on a control, keys go to the viewer again, not to the control.
    this.#dialog.addEventListener("click", (event) => {
      if (event.detail > 0 && event.target instanceof HTMLButtonElement) {
        this.#stage.focus({ preventScroll: true });
      }
    });
    this.#stage.addEventListener("pointerdown", (event) => {
      this.#onPointerDown(event);
    });
    this.#stage.addEventListener("pointermove", (event) => {
      this.#onPointerMove(event);
    });
    this.#stage.addEventListener("pointerup", (event) => {
      this.#onPointerUp(event);
    });
    this.#stage.addEventListener("pointercancel", () => {
      this.#drag = null;
    });
    this.#stage.addEventListener("dblclick", (event) => {
      if (this.#isolated !== null) return;
      if (this.#fit)
        this.#zoomAt(1 / devicePixelRatio, ...this.#stagePoint(event));
      else this.#zoomPreset("fit");
    });
    this.#stage.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const step =
          event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 0.002 : 0.1;
        if (this.#isolated !== null) {
          this.#wake();
          // From the share asked for, not the one shown: that one is rounded
          // to whole screen pixels, which would round small steps away.
          this.#setShare(this.#share * Math.exp(-event.deltaY * step));
          return;
        }
        this.#zoomAt(
          this.#scale * Math.exp(-event.deltaY * step),
          ...this.#stagePoint(event),
        );
      },
      { passive: false },
    );
    new ResizeObserver(() => {
      this.#layout();
    }).observe(this.#stage);
  }

  get isOpen(): boolean {
    return this.#dialog.open;
  }

  /** Opens the viewer, or changes what it shows; unknown subjects are ignored. */
  open(state: ViewState): void {
    const subject = this.#catalog.subject(state.subject);
    if (subject === undefined) return;
    if (!this.#dialog.open) {
      this.#fit = true;
      this.#split = 0.5;
      this.#dialog.showModal();
      this.#stage.focus({ preventScroll: true });
    }
    this.#apply({
      ...this.#pairs.choose(subject, state),
      subject: subject.id,
      mode: state.mode,
    });
  }

  close(): void {
    if (this.#dialog.open) this.#dialog.close();
  }

  #closed(): void {
    this.#isolated = null;
    clearTimeout(this.#idleTimer);
    this.#dialog.classList.remove("isolated", "idle", "hud-hidden");
    for (const side of SIDES) this.#layers[side].clear();
    this.#state = null;
    this.#subject = null;
    if (document.fullscreenElement !== null) {
      document.exitFullscreen().catch(() => undefined);
    }
    if (location.hash) {
      history.replaceState(null, "", location.pathname + location.search);
    }
  }

  #apply(state: ViewState): void {
    const subject = this.#catalog.subject(state.subject);
    if (subject === undefined) return;
    if (subject !== this.#subject) {
      this.#subject = subject;
      this.#fillVariants(subject, state);
      this.#subjectSelect.value = subject.id;
    }
    this.#state = state;
    this.#pairs.remember(subject.kind, state);
    for (const side of SIDES) {
      const id = state[side];
      const file = this.#catalog.file(subject, id);
      if (file === undefined) continue;
      const variant = this.#variant(subject, id);
      this.#selects[side].value = id;
      const alt = `${subject.title}, ${variant.label}`;
      this.#layers[side].show(side, variant, file, alt, () => {
        this.#layout();
      });
    }
    for (const [mode, element] of this.#modeButtons) {
      element.setAttribute("aria-pressed", String(mode === state.mode));
    }
    this.#stage.dataset.mode = state.mode;
    const jxr = SIDES.some(
      (side) => this.#catalog.variant(state[side]).display === "jxr-canvas",
    );
    this.#sdrSetting.hidden = !jxr;
    this.#describe(subject, state);
    this.#layout();
    history.replaceState(null, "", stateHash(state));
  }

  #describe(subject: Subject, state: ViewState): void {
    this.#info.replaceChildren(
      ...SIDES.map((side) => {
        const variant = this.#catalog.variant(state[side]);
        const file = this.#catalog.file(subject, variant.id);
        return h(
          "p",
          { class: `info-${side}` },
          h("strong", {}, `${side.toUpperCase()}: ${variant.label}. `),
          `${variant.encoding}; ${variant.signaling}.`,
          file === undefined ? "" : ` This file: ${file.settings}.`,
        );
      }),
    );
  }

  #setMode(mode: Mode): void {
    if (this.#isolated !== null && mode === "split") return;
    if (this.#state !== null) this.#apply({ ...this.#state, mode });
  }

  #swap(): void {
    const state = this.#state;
    if (state !== null) this.#apply({ ...state, a: state.b, b: state.a });
  }

  #toggleFullscreen(): void {
    if (document.fullscreenElement === null) {
      this.#dialog.requestFullscreen().catch(() => undefined);
    } else {
      document.exitFullscreen().catch(() => undefined);
    }
  }

  #onKey(event: KeyboardEvent): void {
    const target = event.target;
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement &&
        target.closest("summary, button") !== null &&
        (event.key === " " || event.key === "Enter"))
    ) {
      return;
    }
    const key = event.key.toLowerCase();
    if (this.#isolated !== null) {
      this.#wake();
      if (this.#onIsolatedKey(key)) {
        event.preventDefault();
        return;
      }
    }
    const nudge = event.shiftKey ? 0.1 : 0.02;
    switch (key) {
      case "1":
        this.#setMode("a");
        break;
      case "2":
        this.#setMode("b");
        break;
      case "3":
        this.#setMode("split");
        break;
      case " ":
        this.#swap();
        break;
      case "arrowleft":
        this.#setSplit(this.#split - nudge);
        break;
      case "arrowright":
        this.#setSplit(this.#split + nudge);
        break;
      case "0":
        this.#zoomPreset("fit");
        break;
      case "z":
        this.#zoomPreset(this.#fit ? "1:1" : this.#isZoom(1) ? "2:1" : "fit");
        break;
      case "f":
        this.#toggleFullscreen();
        break;
      case "h":
        this.#dialog.classList.toggle("bare");
        break;
      case "i":
        this.#isolate();
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  /** Isolate's own keys; false for those that work as in the viewer. */
  #onIsolatedKey(key: string): boolean {
    switch (key) {
      case "+":
      case "=":
        this.#stepShare(1);
        return true;
      case "-":
      case "_":
        this.#stepShare(-1);
        return true;
      case "0":
        this.#setShare(1);
        return true;
      case "z":
        this.#setShare(this.#oneToOneShare());
        return true;
      case "i":
        this.#unisolate();
        return true;
      // Hides Isolate's help alone, not the viewer's controls.
      case "h":
        this.#dialog.classList.toggle("hud-hidden");
        return true;
      // No split and no divider in Isolate.
      case "3":
      case "arrowleft":
      case "arrowright":
        return true;
      default:
        return false;
    }
  }

  /** Shows the file on the side shown, alone on black and full screen. */
  #isolate(): void {
    const state = this.#state;
    if (state === null || this.#isolated !== null) return;
    const fullscreen = document.fullscreenElement === null;
    this.#isolated = { mode: state.mode, fullscreen };
    this.#dialog.classList.add("isolated");
    if (fullscreen) this.#dialog.requestFullscreen().catch(() => undefined);
    this.#stage.focus({ preventScroll: true });
    this.#wake();
    this.#apply({ ...state, mode: state.mode === "split" ? "a" : state.mode });
  }

  #unisolate(): void {
    const isolated = this.#isolated;
    if (isolated === null) return;
    this.#isolated = null;
    clearTimeout(this.#idleTimer);
    this.#dialog.classList.remove("isolated", "idle", "hud-hidden");
    if (isolated.fullscreen && document.fullscreenElement !== null) {
      document.exitFullscreen().catch(() => undefined);
    }
    const state = this.#state;
    if (state === null) return;
    this.#apply({
      ...state,
      mode: isolated.mode === "split" ? "split" : state.mode,
    });
  }

  /** Shows Isolate's help and the pointer again, until the next pause. */
  #wake(): void {
    this.#dialog.classList.remove("idle");
    clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => {
      if (this.#isolated !== null) this.#dialog.classList.add("idle");
    }, IDLE_MS);
  }

  /**
   * Isolate's placement: the image centered and as big as the share asks,
   * up to the whole image, as [scale, x, y] in CSS pixels.
   */
  #isolatedPlace(
    subject: Subject,
    width: number,
    height: number,
  ): [number, number, number] {
    const ratio = devicePixelRatio;
    const wanted = Math.sqrt(
      (this.#share * width * height) / (subject.width * subject.height),
    );
    const fitted = Math.min(wanted, this.#fitScale(subject));
    // Whole screen pixels wide, so that the share shown is the share told.
    const pixels = Math.max(1, Math.round(subject.width * fitted * ratio));
    const scale = pixels / ratio / subject.width;
    const x = Math.round(((width - subject.width * scale) / 2) * ratio) / ratio;
    const y =
      Math.round(((height - subject.height * scale) / 2) * ratio) / ratio;
    return [scale, x, y];
  }

  /** The share of the stage the image covers in Isolate. */
  #shownShare(): number {
    const subject = this.#subject;
    const width = this.#stage.clientWidth;
    const height = this.#stage.clientHeight;
    if (subject === null || width === 0 || height === 0) return this.#share;
    const [scale] = this.#isolatedPlace(subject, width, height);
    return (subject.width * scale * subject.height * scale) / (width * height);
  }

  /** The share at which one image pixel lands on one screen pixel. */
  #oneToOneShare(): number {
    const subject = this.#subject;
    const area = this.#stage.clientWidth * this.#stage.clientHeight;
    if (subject === null || area === 0) return this.#share;
    const ratio = devicePixelRatio;
    return (subject.width * subject.height) / (ratio * ratio * area);
  }

  #setShare(share: number): void {
    const subject = this.#subject;
    const area = this.#stage.clientWidth * this.#stage.clientHeight;
    let largest = 1;
    if (subject !== null && area > 0) {
      const fit = this.#fitScale(subject);
      largest = (subject.width * fit * subject.height * fit) / area;
    }
    this.#share = Math.min(largest, 1, Math.max(SHARE_MIN, share));
    storeShare(this.#share);
    this.#layout();
  }

  #stepShare(direction: 1 | -1): void {
    const shown = this.#shownShare();
    this.#setShare(
      direction > 0
        ? (SHARES.find((share) => share > shown * 1.01) ?? 1)
        : (SHARES.findLast((share) => share < shown * 0.99) ?? SHARE_MIN),
    );
  }

  /** Isolate's help: the file, its size and what it lights up. */
  #describeIsolation(
    subject: Subject,
    state: ViewState,
    scale: number,
    width: number,
    height: number,
  ): void {
    const ratio = devicePixelRatio;
    const side: Side = state.mode === "b" ? "b" : "a";
    const variant = this.#catalog.variant(state[side]);
    const share =
      (subject.width * scale * subject.height * scale) / (width * height);
    const full = document.fullscreenElement !== null;
    const area = full ? "the screen" : "the window";
    const shownWidth = Math.round(subject.width * scale * ratio);
    const shownHeight = Math.round(subject.height * scale * ratio);
    const oneToOne = Math.abs(scale * ratio - 1) < 1e-6 ? ", 1:1" : "";
    const size = [
      `${percent(share)} of ${area}`,
      `${String(shownWidth)} × ${String(shownHeight)} screen pixels${oneToOne}`,
    ];
    // The share comes from the HDR source; an SDR file has nothing above
    // SDR white.
    if (subject.bright_share !== null && variant.family !== "sdr") {
      size.push(
        `${percent(share * subject.bright_share)} of ${area} brighter than SDR white`,
      );
    }
    if (variant.display === "jxr-canvas") {
      size.push(`drawn for SDR white at ${String(sdrWhite())} nits`);
    }
    const name =
      subject.kind === "shot"
        ? `${subject.title}: ${subject.subtitle}`
        : subject.title;
    const lines = [
      h(
        "p",
        { class: "isolate-file" },
        `${this.#layers[side].tag.textContent} · ${name}`,
      ),
      h("p", {}, size.join(" · ")),
    ];
    if (!full) {
      lines.push(
        h(
          "p",
          { class: "isolate-warn" },
          "Not full screen: the browser's bars and the taskbar stay lit.",
        ),
      );
    }
    lines.push(h("p", { class: "isolate-keys" }, ISOLATE_KEYS));
    this.#hud.replaceChildren(...lines);
  }

  #stagePoint(event: MouseEvent): [number, number] {
    const rect = this.#stage.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  }

  #onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || this.#isolated !== null) return;
    const onDivider =
      event.target instanceof Element &&
      event.target.closest(".divider") !== null;
    this.#stage.setPointerCapture(event.pointerId);
    this.#drag = {
      kind: onDivider ? "divider" : "pan",
      startX: event.clientX,
      startY: event.clientY,
      x: this.#x,
      y: this.#y,
      moved: false,
    };
  }

  #onPointerMove(event: PointerEvent): void {
    const drag = this.#drag;
    if (drag === null) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (drag.kind === "divider") {
      this.#setSplit(this.#stagePoint(event)[0] / this.#stage.clientWidth);
    } else if (drag.moved && !this.#fit) {
      this.#x = drag.x + dx;
      this.#y = drag.y + dy;
      this.#layout();
    }
  }

  #onPointerUp(event: PointerEvent): void {
    const drag = this.#drag;
    this.#drag = null;
    if (drag?.kind === "pan" && !drag.moved && this.#state?.mode === "split") {
      this.#setSplit(this.#stagePoint(event)[0] / this.#stage.clientWidth);
    }
  }

  #setSplit(split: number): void {
    this.#split = Math.min(1, Math.max(0, split));
    this.#layout();
  }

  #fitScale(subject: Subject): number {
    return Math.min(
      this.#stage.clientWidth / subject.width,
      this.#stage.clientHeight / subject.height,
    );
  }

  #isZoom(pixels: number): boolean {
    return (
      !this.#fit && Math.abs(this.#scale * devicePixelRatio - pixels) < 1e-6
    );
  }

  #zoomPreset(zoom: ZoomPreset): void {
    if (zoom === "fit") {
      this.#fit = true;
      this.#layout();
      return;
    }
    const pixels = zoom === "1:1" ? 1 : 2;
    this.#zoomAt(
      pixels / devicePixelRatio,
      this.#stage.clientWidth / 2,
      this.#stage.clientHeight / 2,
    );
  }

  /** Zooms to `scale` CSS pixels per image pixel, keeping the point at (px, py) still. */
  #zoomAt(scale: number, px: number, py: number): void {
    const subject = this.#subject;
    if (subject === null) return;
    const fit = this.#fitScale(subject);
    // Out to the whole image, or to 1:1 for images smaller than the stage.
    const floor = Math.min(fit, 1 / devicePixelRatio);
    const next = Math.min(MAX_ZOOM / devicePixelRatio, Math.max(scale, floor));
    if (next === floor && floor === fit) {
      this.#fit = true;
      this.#layout();
      return;
    }
    if (this.#fit) {
      this.#scale = fit;
      this.#x = (this.#stage.clientWidth - subject.width * fit) / 2;
      this.#y = (this.#stage.clientHeight - subject.height * fit) / 2;
    }
    const ix = (px - this.#x) / this.#scale;
    const iy = (py - this.#y) / this.#scale;
    this.#fit = false;
    this.#scale = next;
    this.#x = px - ix * next;
    this.#y = py - iy * next;
    this.#layout();
  }

  #layout(): void {
    const subject = this.#subject;
    const state = this.#state;
    if (subject === null || state === null) return;
    const width = this.#stage.clientWidth;
    const height = this.#stage.clientHeight;
    if (width === 0 || height === 0) return;
    const ratio = devicePixelRatio;
    let scale: number;
    let x: number;
    let y: number;
    if (this.#isolated !== null) {
      [scale, x, y] = this.#isolatedPlace(subject, width, height);
    } else {
      if (this.#fit) {
        this.#scale = this.#fitScale(subject);
      }
      const shownWidth = subject.width * this.#scale;
      const shownHeight = subject.height * this.#scale;
      const place = (offset: number, shown: number, room: number): number =>
        this.#fit || shown <= room
          ? (room - shown) / 2
          : Math.min(0, Math.max(room - shown, offset));
      // Whole screen pixels, so that 1:1 stays sharp.
      this.#x = Math.round(place(this.#x, shownWidth, width) * ratio) / ratio;
      this.#y = Math.round(place(this.#y, shownHeight, height) * ratio) / ratio;
      [scale, x, y] = [this.#scale, this.#x, this.#y];
    }
    const pixelated =
      (this.#isolated !== null || !this.#fit) && scale * ratio >= 1.99;
    const transform = `translate(${String(x)}px, ${String(y)}px) scale(${String(scale)})`;
    for (const side of SIDES) {
      const element = this.#layers[side].shown?.element;
      if (element === undefined) continue;
      element.style.width = `${String(subject.width)}px`;
      element.style.height = `${String(subject.height)}px`;
      element.style.transform = transform;
      element.classList.toggle("pixelated", pixelated);
    }
    const splitAt = Math.round(this.#split * width);
    const { a, b } = this.#layers;
    a.box.hidden = state.mode === "b";
    b.box.hidden = state.mode === "a";
    a.tag.hidden = a.box.hidden;
    b.tag.hidden = b.box.hidden;
    this.#divider.hidden = state.mode !== "split";
    a.box.style.clipPath =
      state.mode === "split" ? `inset(0 ${String(width - splitAt)}px 0 0)` : "";
    b.box.style.clipPath =
      state.mode === "split" ? `inset(0 0 0 ${String(splitAt)}px)` : "";
    this.#divider.style.left = `${String(splitAt)}px`;
    const percent = Math.round(this.#scale * ratio * 100);
    this.#zoomReadout.textContent = this.#fit
      ? `fit, ${String(percent)} %`
      : `${String(percent)} %`;
    this.#zoomButtons
      .get("fit")
      ?.setAttribute("aria-pressed", String(this.#fit));
    this.#zoomButtons
      .get("1:1")
      ?.setAttribute("aria-pressed", String(this.#isZoom(1)));
    this.#zoomButtons
      .get("2:1")
      ?.setAttribute("aria-pressed", String(this.#isZoom(2)));
    if (this.#isolated !== null) {
      this.#describeIsolation(subject, state, scale, width, height);
    }
  }
}
