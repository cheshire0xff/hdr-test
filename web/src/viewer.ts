/**
 * The comparison viewer: two files of one chart or screenshot, split by a
 * divider you can drag, or shown one at a time. Zoom goes to 1:1, one image
 * pixel per screen pixel, and beyond. Another image of the same kind keeps
 * the pair; see pairs.ts.
 */

import type { Catalog } from "./catalog";
import { formatBytes, h, messageOf } from "./dom";
import type { FileEntry, Subject, VariantInfo } from "./generated/manifest";
import { load, release, type Shown } from "./media";
import { ANY_PAIR, Pairs } from "./pairs";
import { bindSdrWhiteInput } from "./settings";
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
  ["Esc", "close"],
];
const MAX_ZOOM = 16;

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

function button(
  text: string,
  title: string,
  onClick: () => void,
): HTMLButtonElement {
  const element = h("button", { type: "button", class: "tool", title }, text);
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
  readonly #zoomReadout = h("span", { class: "zoom-readout" });
  readonly #sdrSetting: HTMLElement;
  readonly #info = h("div", { class: "viewer-info" });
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
    );
    const sdrInput = h("input", { type: "number", class: "number" });
    bindSdrWhiteInput(sdrInput);
    this.#sdrSetting = h(
      "label",
      {
        class: "field",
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
        button(text, title, () => {
          this.#zoomPreset(zoom);
        }),
      );
    }
    const keys = h(
      "details",
      { class: "keys" },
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
      h("label", { class: "field" }, "Image", this.#subjectSelect),
      h("label", { class: "field" }, "A", this.#selects.a),
      button("⇄", "Swap A and B (Space)", () => {
        this.#swap();
      }),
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
      button("Full screen", "Full screen (F)", () => {
        this.#toggleFullscreen();
      }),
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

  #fillVariants(subject: Subject): void {
    for (const side of SIDES) {
      this.#selects[side].replaceChildren(
        ...this.#catalog.groups(subject).map(({ info, files }) =>
          h(
            "optgroup",
            { label: info.title },
            files.map((file) =>
              h(
                "option",
                { value: file.variant },
                `${this.#catalog.variant(file.variant).label} · ${formatBytes(file.bytes)}`,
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
      this.#fillVariants(subject);
      this.#subjectSelect.value = subject.id;
    }
    this.#state = state;
    this.#pairs.remember(subject.kind, state);
    for (const side of SIDES) {
      const id = state[side];
      const file = this.#catalog.file(subject, id);
      if (file === undefined) continue;
      const variant = this.#catalog.variant(id);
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
    const nudge = event.shiftKey ? 0.1 : 0.02;
    switch (event.key.toLowerCase()) {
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
      default:
        return;
    }
    event.preventDefault();
  }

  #stagePoint(event: MouseEvent): [number, number] {
    const rect = this.#stage.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  }

  #onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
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
    const pixelated = !this.#fit && this.#scale * ratio >= 1.99;
    const transform = `translate(${String(this.#x)}px, ${String(this.#y)}px) scale(${String(this.#scale)})`;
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
  }
}
