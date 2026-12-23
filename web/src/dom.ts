/** Small helpers for building the page's elements. */

type AttributeValue = string | number | boolean | null | undefined;
export type Child = Node | string | null | undefined | false;

/**
 * An element with these attributes and children. Attributes that are
 * `false`, `null` or `undefined` are left out, `true` ones are set empty;
 * children that are `false`, `null` or `undefined` are skipped.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Readonly<Record<string, AttributeValue>> = {},
  ...children: readonly (Child | readonly Child[])[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    element.setAttribute(name, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) {
      element.append(child);
    }
  }
  return element;
}

/** The element with this id, which the page's HTML must have. */
export function byId<T extends HTMLElement>(
  id: string,
  type: { new (): T; prototype: T },
): T {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`the page has no element #${id} of the expected kind`);
  }
  return element;
}

/** An error's message, for showing on the page. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A file size the way people read them, kept on one line: 812 kB, 4.31 MB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${String(bytes)}\u00a0B`;
  if (bytes < 1e6)
    return `${(bytes / 1e3).toFixed(bytes < 1e4 ? 1 : 0)}\u00a0kB`;
  return `${(bytes / 1e6).toFixed(bytes < 1e7 ? 2 : 1)}\u00a0MB`;
}
