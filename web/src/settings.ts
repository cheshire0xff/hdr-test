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
