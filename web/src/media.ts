/** Loads a file the way its variant is shown: in an <img>, or decoded here onto a canvas. */

import type { FileEntry, VariantInfo } from "./generated/manifest";
import { drawHdr, type ImageCanvas } from "./gpu";
import { decodeJxr, type Progress } from "./jxr";

export type Shown =
  | { readonly kind: "img"; readonly element: HTMLImageElement }
  | {
      readonly kind: "canvas";
      readonly element: HTMLCanvasElement;
      readonly canvas: ImageCanvas;
    };

async function loadImage(url: string, alt: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.alt = alt;
  image.decoding = "async";
  image.src = url;
  try {
    await image.decode();
  } catch {
    throw new Error("this browser can't show the file");
  }
  return image;
}

/**
 * Shows `file`. A JPEG XR canvas is made `factor` times smaller than the
 * image, for cells too small to show all of it.
 */
export async function load(
  file: FileEntry,
  variant: VariantInfo,
  alt: string,
  progress: Progress,
  factor = 1,
): Promise<Shown> {
  if (variant.display === "img") {
    progress("Loading…");
    return { kind: "img", element: await loadImage(file.url, alt) };
  }
  const image = await decodeJxr(file.url, progress);
  const canvas = await drawHdr(image, factor);
  canvas.element.setAttribute("role", "img");
  canvas.element.setAttribute("aria-label", alt);
  return { kind: "canvas", element: canvas.element, canvas };
}

/** Frees what a shown file holds on the GPU, and takes it off the page. */
export function release(shown: Shown): void {
  if (shown.kind === "canvas") shown.canvas.destroy();
  shown.element.remove();
}
