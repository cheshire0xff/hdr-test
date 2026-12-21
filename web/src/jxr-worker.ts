/**
 * Downloads and decodes one JPEG XR file with the jxr crate compiled to
 * WebAssembly (rust/jxr-wasm), then sends the pixels back. The page starts
 * a worker for each file and ends it afterwards, which frees the decoder's
 * memory.
 */

import type { DecodeRequest, WorkerMessage } from "./jxr-protocol";

/** The decoder's DecodeResult record: seven 32-bit words. */
const RECORD_WORDS = 7;
const PROGRESS_INTERVAL_MS = 100;

interface Decoder {
  readonly memory: WebAssembly.Memory;
  readonly alloc: (length: number) => number;
  readonly dealloc: (pointer: number, length: number) => void;
  readonly decode: (pointer: number, length: number) => number;
  readonly freeResult: (result: number) => void;
}

function send(message: WorkerMessage, transfer: Transferable[] = []): void {
  postMessage(message, transfer);
}

function decoderOf(instance: WebAssembly.Instance): Decoder {
  const { memory, alloc, dealloc, decode, free_result } = instance.exports;
  if (
    !(memory instanceof WebAssembly.Memory) ||
    typeof alloc !== "function" ||
    typeof dealloc !== "function" ||
    typeof decode !== "function" ||
    typeof free_result !== "function"
  ) {
    throw new Error("the JPEG XR decoder doesn't export what the page expects");
  }
  return {
    memory,
    alloc: alloc as Decoder["alloc"],
    dealloc: dealloc as Decoder["dealloc"],
    decode: decode as Decoder["decode"],
    freeResult: free_result as Decoder["freeResult"],
  };
}

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `downloading the file failed: HTTP ${String(response.status)}`,
    );
  }
  const length = Number(response.headers.get("content-length"));
  const total = length > 0 ? length : null;
  if (response.body === null) {
    return new Uint8Array(await response.arrayBuffer());
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let reported = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    const now = performance.now();
    if (now - reported > PROGRESS_INTERVAL_MS) {
      reported = now;
      send({ kind: "progress", loaded, total });
    }
  }
  send({ kind: "progress", loaded, total });
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

async function decodeFile(request: DecodeRequest): Promise<void> {
  const bytes = await download(request.url);
  send({ kind: "decoding" });
  const decoder = decoderOf(await WebAssembly.instantiate(request.module, {}));
  const input = decoder.alloc(bytes.length);
  new Uint8Array(decoder.memory.buffer, input, bytes.length).set(bytes);
  const record = decoder.decode(input, bytes.length);
  decoder.dealloc(input, bytes.length);
  try {
    // Decoding grows the memory, so every view is made after it.
    const view = new DataView(decoder.memory.buffer, record, RECORD_WORDS * 4);
    const word = (index: number): number => view.getUint32(index * 4, true);
    if (word(0) !== 0) {
      const text = new Uint8Array(decoder.memory.buffer, word(5), word(6));
      throw new Error(new TextDecoder().decode(text));
    }
    const pixels = new Uint16Array(
      decoder.memory.buffer,
      word(3),
      word(4),
    ).slice();
    send({ kind: "done", width: word(1), height: word(2), pixels }, [
      pixels.buffer,
    ]);
  } finally {
    decoder.freeResult(record);
  }
}

addEventListener("message", (event: MessageEvent<DecodeRequest>) => {
  decodeFile(event.data).catch((error: unknown) => {
    send({
      kind: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  });
});
