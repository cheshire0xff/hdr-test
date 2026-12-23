/**
 * Which two files the viewer compares. It remembers the last pair it showed,
 * one for the charts and one for the screenshots, so that opening another
 * file or image keeps the file it is compared against.
 */

import type { Catalog } from "./catalog";
import type { Subject } from "./generated/manifest";
import { level } from "./level";
import { offers } from "./simple";

type Kind = Subject["kind"];

export interface Pair {
  readonly a: string;
  readonly b: string;
}

/** No file asked for: the viewer picks both. */
export const ANY_PAIR: Pair = { a: "", b: "" };

/** Until the viewer has shown a pair: an HDR file against an SDR one. */
const FIRST_PAIR: Readonly<Record<Kind, Pair>> = {
  chart: { a: "png-pq-cicp", b: "sdr-clip" },
  shot: { a: "avif-pq-hdrshot", b: "sdr-theia" },
};

function storageKey(kind: Kind): string {
  return `hdr-test:pair:${kind}`;
}

function stored(kind: Kind): Pair | null {
  try {
    const params = new URLSearchParams(
      localStorage.getItem(storageKey(kind)) ?? "",
    );
    const a = params.get("a");
    const b = params.get("b");
    if (a !== null && b !== null) return { a, b };
  } catch {
    // Storage is blocked: start from the first pair.
  }
  return null;
}

export class Pairs {
  readonly #catalog: Catalog;
  readonly #last = new Map<Kind, Pair>();

  constructor(catalog: Catalog) {
    this.#catalog = catalog;
  }

  #lastPair(kind: Kind): Pair {
    let pair = this.#last.get(kind);
    if (pair === undefined) {
      pair = stored(kind) ?? FIRST_PAIR[kind];
      this.#last.set(kind, pair);
    }
    return pair;
  }

  /**
   * The pair to go on from: the last one shown. Simple goes on from its A
   * only, if Simple has that file, and always against SDR.
   */
  #previous(kind: Kind): Pair {
    const last = this.#lastPair(kind);
    if (level() === "advanced") return last;
    const first = FIRST_PAIR[kind];
    return { a: offers(kind, last.a) ? last.a : first.a, b: first.b };
  }

  /**
   * The pair to show for a subject: the files asked for where it has them.
   * A side asked for nothing, or for a file the subject lacks, gets the file
   * last shown for this kind of subject, then the first pair's. B is only the
   * same file as A when asked for.
   */
  choose(subject: Subject, wanted: Pair): Pair {
    const has = (id: string): boolean =>
      this.#catalog.file(subject, id) !== undefined;
    const last = this.#previous(subject.kind);
    const first = FIRST_PAIR[subject.kind];
    const every = subject.files.map((file) => file.variant);
    const a = [wanted.a, last.a, first.a, ...every].find(has) ?? "";
    const b = has(wanted.b)
      ? wanted.b
      : ([last.b, last.a, first.b, first.a, ...every].find(
          (id) => id !== a && has(id),
        ) ?? a);
    return { a, b };
  }

  /** Remembers the pair shown, for the next subject of its kind. */
  remember(kind: Kind, pair: Pair): void {
    const last = this.#lastPair(kind);
    if (last.a === pair.a && last.b === pair.b) return;
    this.#last.set(kind, { a: pair.a, b: pair.b });
    try {
      localStorage.setItem(
        storageKey(kind),
        new URLSearchParams({ a: pair.a, b: pair.b }).toString(),
      );
    } catch {
      // Storage is blocked: remember for this visit only.
    }
  }
}
