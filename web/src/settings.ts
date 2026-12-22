/**
 * The SDR white the page assumes, in nits. JPEG XR stores absolute light,
 * but an HDR canvas is relative to the display's SDR white, so the page
 * needs this number to put the light where it belongs.
 */

const KEY = "hdr-test:sdr-white";
/** BT.2408's reference white, which the page's files are made for. */
export const SDR_WHITE_DEFAULT = 203;
/** Windows' SDR content brightness slider goes from 80 to 480 nits. */
export const SDR_WHITE_MIN = 80;
export const SDR_WHITE_MAX = 480;

type Listener = (nits: number) => void;
const listeners = new Set<Listener>();

function stored(): number {
  try {
    const value = Number(localStorage.getItem(KEY));
    if (value >= SDR_WHITE_MIN && value <= SDR_WHITE_MAX) return value;
  } catch {
    // Storage is blocked: use the default.
  }
  return SDR_WHITE_DEFAULT;
}

let current = stored();

export function sdrWhite(): number {
  return current;
}

export function setSdrWhite(nits: number): void {
  if (!Number.isFinite(nits)) return;
  const value = Math.min(
    SDR_WHITE_MAX,
    Math.max(SDR_WHITE_MIN, Math.round(nits)),
  );
  if (value === current) return;
  current = value;
  try {
    localStorage.setItem(KEY, String(value));
  } catch {
    // Storage is blocked: the setting lasts until the page is closed.
  }
  for (const listener of listeners) listener(value);
}

/** Calls `listener` whenever the setting changes; returns the unsubscriber. */
export function onSdrWhite(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Windows' slider: 80 nits plus 4 for each of its 100 steps. */
const SLIDER_BASE = 80;
const SLIDER_STEP = 4;
export const SLIDER_MAX = (SDR_WHITE_MAX - SLIDER_BASE) / SLIDER_STEP;

/** The SDR white, in nits, that Windows' slider gives at `step`. */
export function sliderNits(step: number): number {
  return SLIDER_BASE + SLIDER_STEP * step;
}

/** The slider step that gives `nits`, or null if no whole step does. */
export function sliderStep(nits: number): number | null {
  const step = (nits - SLIDER_BASE) / SLIDER_STEP;
  return Number.isInteger(step) && step >= 0 && step <= SLIDER_MAX
    ? step
    : null;
}

/**
 * A number input for Windows' SDR content brightness slider, bound to the
 * setting both ways; empty when the setting is between two steps.
 */
export function bindSliderInput(input: HTMLInputElement): void {
  input.min = "0";
  input.max = String(SLIDER_MAX);
  input.step = "1";
  const show = (nits: number): void => {
    const step = sliderStep(nits);
    input.value = step === null ? "" : String(step);
  };
  show(current);
  input.addEventListener("change", () => {
    if (Number.isFinite(input.valueAsNumber)) {
      setSdrWhite(sliderNits(Math.round(input.valueAsNumber)));
    }
    show(current);
  });
  onSdrWhite(show);
}

/** A number input bound to the setting, both ways. */
export function bindSdrWhiteInput(input: HTMLInputElement): void {
  input.min = String(SDR_WHITE_MIN);
  input.max = String(SDR_WHITE_MAX);
  input.step = "1";
  input.value = String(current);
  input.addEventListener("change", () => {
    setSdrWhite(input.valueAsNumber);
    input.value = String(current);
  });
  onSdrWhite((nits) => {
    input.value = String(nits);
  });
}
