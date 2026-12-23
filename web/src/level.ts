/**
 * How much the page shows: Simple, where phones start, or Advanced, all of
 * it. The level is an attribute of <html>, and style.css hides the parts of
 * the page that belong to the other one.
 */

export type Level = "simple" | "advanced";

const KEY = "hdr-test:level";

/** A touch screen under 600 pixels on its short side, however it is turned. */
const PHONE =
  "(pointer: coarse) and (max-width: 599px), (pointer: coarse) and (max-height: 599px)";

function isLevel(value: unknown): value is Level {
  return value === "simple" || value === "advanced";
}

function stored(): Level | null {
  try {
    const value = localStorage.getItem(KEY);
    if (isLevel(value)) return value;
  } catch {
    // Storage is blocked: go by the screen.
  }
  return null;
}

let current: Level =
  stored() ?? (matchMedia(PHONE).matches ? "simple" : "advanced");

export function level(): Level {
  return current;
}

function controls(): NodeListOf<HTMLElement> {
  return document.querySelectorAll<HTMLElement>("[data-set-level]");
}

/** Shows the page at this level, for this visit. */
export function showLevel(next: Level): void {
  current = next;
  document.documentElement.dataset.level = next;
  for (const control of controls()) {
    if (control instanceof HTMLButtonElement) {
      control.setAttribute(
        "aria-pressed",
        String(control.dataset.setLevel === next),
      );
    }
  }
}

/** Shows the page at its level and binds the controls that change it. */
export function startLevel(): void {
  showLevel(current);
  for (const control of controls()) {
    control.addEventListener("click", () => {
      const next = control.dataset.setLevel;
      if (!isLevel(next)) return;
      showLevel(next);
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // Storage is blocked: the level lasts until the page is closed.
      }
    });
  }
}
