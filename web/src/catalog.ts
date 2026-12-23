/** The manifest, indexed: variants and subjects by id, and how to group them. */

import type {
  Family,
  FileEntry,
  Manifest,
  Subject,
  VariantInfo,
} from "./generated/manifest";

export interface FamilyInfo {
  readonly family: Family;
  readonly title: string;
  readonly text: string;
}

export const FAMILIES: readonly FamilyInfo[] = [
  {
    family: "raw-hdr",
    title: "HDR signal",
    text: "PQ or HLG code values in the file, shown as HDR where the browser reads how the file signals them.",
  },
  {
    family: "gain-map",
    title: "Gain maps",
    text: "An SDR picture plus a map of how much brighter each part of it gets on an HDR display. Browsers that ignore the map show the SDR picture.",
  },
  {
    family: "float",
    title: "Linear float",
    text: "JPEG XR in scRGB, the way Windows and the NVIDIA app capture HDR. No browser decodes it, so this page does.",
  },
  {
    family: "sdr",
    title: "SDR references",
    text: "Plain SDR files, for comparison: what an SDR display shows.",
  },
];

export class Catalog {
  readonly manifest: Manifest;
  readonly #variants: ReadonlyMap<string, VariantInfo>;
  readonly #subjects: ReadonlyMap<string, Subject>;

  constructor(manifest: Manifest) {
    this.manifest = manifest;
    this.#variants = new Map(manifest.variants.map((v) => [v.id, v]));
    this.#subjects = new Map(
      [...manifest.charts, ...manifest.shots].map((s) => [s.id, s]),
    );
  }

  variant(id: string): VariantInfo {
    const variant = this.#variants.get(id);
    if (variant === undefined) throw new Error(`no variant ${id}`);
    return variant;
  }

  subject(id: string): Subject | undefined {
    return this.#subjects.get(id);
  }

  file(subject: Subject, variant: string): FileEntry | undefined {
    return subject.files.find((file) => file.variant === variant);
  }

  /** The subject's files that `offered` keeps, by family, in the page's order. */
  groups(
    subject: Subject,
    offered: (variant: string) => boolean,
  ): { info: FamilyInfo; files: FileEntry[] }[] {
    return FAMILIES.map((info) => ({
      info,
      files: subject.files.filter(
        (file) =>
          this.variant(file.variant).family === info.family &&
          offered(file.variant),
      ),
    })).filter((group) => group.files.length > 0);
  }
}
