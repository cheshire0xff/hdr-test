/** The HDR test page: loads the manifest and builds the page from it. */

import {
  RANGE_LIMITS,
  renderCapabilities,
  supportedRangeLimits,
} from "./capabilities";
import { Catalog } from "./catalog";
import { byId, messageOf } from "./dom";
import { renderFormats, renderTools } from "./formats";
import type { Manifest } from "./generated/manifest";
import { showLevel, startLevel } from "./level";
import { Matrix } from "./matrix";
import { bindSdrWhiteInput, bindSliderInput } from "./settings";
import { renderShots } from "./shots";
import { renderCheck } from "./simple";
import { parseHash } from "./state";
import { openSystemHelp } from "./systems";
import { Viewer } from "./viewer";

async function loadManifest(): Promise<Manifest> {
  const response = await fetch("manifest.json");
  if (!response.ok) {
    throw new Error(`manifest.json: HTTP ${String(response.status)}`);
  }
  // The build writes it from the same pydantic model these types come from.
  return (await response.json()) as Manifest;
}

function bindRangeLimit(select: HTMLSelectElement, setting: HTMLElement): void {
  const supported = supportedRangeLimits();
  if (supported.length === 0) {
    setting.hidden = true;
    return;
  }
  for (const option of select.options) {
    option.disabled = !supported.some((value) => value === option.value);
  }
  select.addEventListener("change", () => {
    const value = RANGE_LIMITS.find((limit) => limit === select.value);
    if (value === undefined || value === "no-limit") {
      document.documentElement.style.removeProperty("dynamic-range-limit");
    } else {
      document.documentElement.style.setProperty("dynamic-range-limit", value);
    }
  });
}

async function start(): Promise<void> {
  startLevel();
  renderCapabilities(byId("capabilities", HTMLDListElement));
  bindSdrWhiteInput(byId("sdr-white", HTMLInputElement));
  bindSliderInput(byId("sdr-slider", HTMLInputElement));
  openSystemHelp(byId("sdr-white-setting", HTMLElement));
  bindRangeLimit(
    byId("range-limit", HTMLSelectElement),
    byId("range-limit-setting", HTMLElement),
  );
  const catalog = new Catalog(await loadManifest());
  renderCheck(byId("check", HTMLDivElement), catalog);
  new Matrix(
    catalog,
    byId("matrix", HTMLDivElement),
    byId("chart-list", HTMLUListElement),
  );
  renderShots(byId("shot-list", HTMLUListElement), catalog.manifest.shots);
  renderFormats(byId("format-table", HTMLTableElement), catalog);
  renderTools(byId("tools", HTMLDListElement), catalog);
  byId("built", HTMLElement).textContent = catalog.manifest.built;
  const viewer = new Viewer(catalog, byId("viewer", HTMLDialogElement));
  const route = (): void => {
    const state = parseHash(location.hash);
    if (state === null) viewer.close();
    else viewer.open(state);
  };
  addEventListener("hashchange", route);
  route();
  // The browser looked for a section named in the address before the page
  // was built; look again now that it is.
  if (!viewer.isOpen && location.hash.length > 1) {
    const target = document.getElementById(
      decodeURIComponent(location.hash.slice(1)),
    );
    // Simple doesn't have every section a link can name.
    if (target?.closest(".advanced-only")) showLevel("advanced");
    target?.scrollIntoView();
  }
}

start().catch((error: unknown) => {
  const status = document.getElementById("status");
  if (status !== null) {
    status.hidden = false;
    status.textContent = `The page couldn't start: ${messageOf(error)}`;
  }
  console.error(error);
});
