/**
 * JPEG XR decoding for the page: one file at a time, each in its own
 * worker, with the decoded images kept for a while so that the viewer and
 * the charts needn't decode the same file twice.
 */

import { formatBytes } from "./dom";
import type { HdrImage } from "./gpu";
import type { DecodeRequest, WorkerMessage } from "./jxr-protocol";

export type Progress = (status: string) => void;

/** Decoded pixels kept in memory: a 4K image takes 66 MB. */
const CACHE_BYTES = 700e6;

const cache = new Map<string, HdrImage>();
let cachedBytes = 0;

interface Job {
  readonly promise: Promise<HdrImage>;
  readonly listeners: Set<Progress>;
  started: boolean;
}

const jobs = new Map<string, Job>();
let tail: Promise<unknown> = Promise.resolve();
let wasm: Promise<WebAssembly.Module> | undefined;

async function compile(): Promise<WebAssembly.Module> {
  const url = new URL("jxr_wasm.wasm", import.meta.url);
  try {
    return await WebAssembly.compileStreaming(fetch(url));
  } catch {
    // compileStreaming needs the application/wasm type; try without it.
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `the JPEG XR decoder didn't load: HTTP ${String(response.status)}`,
      );
    }
    return WebAssembly.compile(await response.arrayBuffer());
  }
}

function decoderModule(): Promise<WebAssembly.Module> {
  wasm ??= compile().catch((error: unknown) => {
    wasm = undefined;
    throw error;
  });
  return wasm;
}

function remember(url: string, image: HdrImage): void {
  cache.set(url, image);
  cachedBytes += image.pixels.byteLength;
  for (const [key, old] of cache) {
    if (cachedBytes <= CACHE_BYTES || key === url) break;
    cache.delete(key);
    cachedBytes -= old.pixels.byteLength;
  }
}

function downloadStatus(loaded: number, total: number | null): string {
  return total === null || loaded > total
    ? `Downloading ${formatBytes(loaded)}…`
    : `Downloading ${formatBytes(loaded)} of ${formatBytes(total)}…`;
}

async function decodeInWorker(
  url: string,
  report: Progress,
): Promise<HdrImage> {
  report("Loading the JPEG XR decoder…");
  const module = await decoderModule();
  const worker = new Worker(new URL("jxr-worker.js", import.meta.url), {
    type: "module",
  });
  try {
    return await new Promise<HdrImage>((resolve, reject) => {
      worker.addEventListener(
        "message",
        (event: MessageEvent<WorkerMessage>) => {
          const message = event.data;
          switch (message.kind) {
            case "progress":
              report(downloadStatus(message.loaded, message.total));
              break;
            case "decoding":
              report("Decoding JPEG XR…");
              break;
            case "done":
              resolve({
                width: message.width,
                height: message.height,
                pixels: message.pixels,
              });
              break;
            case "error":
              reject(new Error(message.message));
              break;
          }
        },
      );
      worker.addEventListener("error", (event) => {
        reject(new Error(event.message || "the JPEG XR worker failed"));
      });
      const request: DecodeRequest = {
        module,
        url: new URL(url, document.baseURI).href,
      };
      worker.postMessage(request);
    });
  } finally {
    worker.terminate();
  }
}

/**
 * The decoded file at `url`, relative to the page. `progress` hears what
 * is happening until the image is ready.
 */
export function decodeJxr(url: string, progress: Progress): Promise<HdrImage> {
  const cached = cache.get(url);
  if (cached !== undefined) {
    cache.delete(url);
    cache.set(url, cached);
    return Promise.resolve(cached);
  }
  let job = jobs.get(url);
  if (job === undefined) {
    const listeners = new Set<Progress>();
    const report: Progress = (status) => {
      for (const listener of listeners) listener(status);
    };
    const run = tail.then(() => {
      if (job !== undefined) job.started = true;
      return decodeInWorker(url, report);
    });
    tail = run.catch(() => undefined);
    job = { promise: run, listeners, started: false };
    jobs.set(url, job);
    run.then(
      (image) => {
        remember(url, image);
        jobs.delete(url);
      },
      () => {
        jobs.delete(url);
      },
    );
  }
  job.listeners.add(progress);
  if (!job.started) progress("Waiting to decode…");
  return job.promise;
}
