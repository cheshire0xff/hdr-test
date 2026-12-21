/** The messages between the page and its JPEG XR worker. */

export interface DecodeRequest {
  /** The compiled decoder, so that no worker compiles it again. */
  readonly module: WebAssembly.Module;
  /** The file's absolute URL. */
  readonly url: string;
}

export type WorkerMessage =
  | {
      readonly kind: "progress";
      readonly loaded: number;
      readonly total: number | null;
    }
  | { readonly kind: "decoding" }
  | {
      readonly kind: "done";
      readonly width: number;
      readonly height: number;
      /** RGBA half floats, linear scRGB. */
      readonly pixels: Uint16Array<ArrayBuffer>;
    }
  | { readonly kind: "error"; readonly message: string };
