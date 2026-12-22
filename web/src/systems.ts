/**
 * Which kind of system the page runs on, to open the help that fits it. The
 * rest of the help stays on the page, closed: the guess can be wrong.
 */

/** Windows; systems whose SDR white follows the brightness; the rest. */
export type System = "windows" | "apple-android" | "other";

/** The browser's name for its platform, or else its user agent string. */
function platformName(): string {
  if ("userAgentData" in navigator) {
    const data = navigator.userAgentData;
    if (
      typeof data === "object" &&
      data !== null &&
      "platform" in data &&
      typeof data.platform === "string" &&
      data.platform !== ""
    ) {
      return data.platform;
    }
  }
  return navigator.userAgent;
}

export function detectSystem(): System | null {
  const name = platformName();
  if (/windows/i.test(name)) return "windows";
  // Before Linux: Android's user agent string names Linux too. An iPad's
  // names a Mac.
  if (/mac|iphone|ipad|android/i.test(name)) return "apple-android";
  if (/linux|cros|chrome os/i.test(name)) return "other";
  return null;
}

/** Opens the help in `root` for the system detected and closes the rest. */
export function openSystemHelp(root: ParentNode): void {
  const system = detectSystem();
  for (const details of root.querySelectorAll<HTMLDetailsElement>(
    "details[data-system]",
  )) {
    details.open = details.dataset.system === system;
  }
}
