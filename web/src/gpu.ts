/**
 * Draws linear scRGB images, decoded JPEG XR, on canvases. With WebGPU the
 * canvas is rgba16float in extended range, where 1.0 is the display's SDR
 * white and brighter values use its HDR headroom. Without WebGPU a 2D
 * canvas shows the image clipped at SDR white.
 */

import { onSdrWhite, sdrWhite } from "./settings";

export interface HdrImage {
  readonly width: number;
  readonly height: number;
  /** RGBA half floats (IEEE bit patterns), linear scRGB: 1.0 is 80 nits. */
  readonly pixels: Uint16Array;
}

export interface ImageCanvas {
  readonly element: HTMLCanvasElement;
  /** Whether values above SDR white reach the display. */
  readonly extended: boolean;
  destroy(): void;
}

/** What a canvas can show: HDR, SDR through WebGPU, or SDR without it. */
export type CanvasRange = "extended" | "standard" | "none";

const SCRGB_NITS = 80;

// Extended-range canvases take sRGB-encoded values, the curve mirrored
// below zero for colors outside sRGB, so the shader encodes linear light.
// Small canvases average blocks of pixels in linear light first, which
// scales down more cleanly than the browser's own filtering of a big canvas.
const SHADER = /* wgsl */ `
struct Params {
  // 80 / the SDR white in nits: scRGB times this is relative to SDR white.
  scale: f32,
  // Each canvas pixel is the average of factor × factor image pixels.
  factor: u32,
}

@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var<uniform> params: Params;

@vertex
fn vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  // One triangle that covers the whole canvas.
  let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

fn encode(linear: vec3f) -> vec3f {
  let size = abs(linear);
  let curve = select(
    1.055 * pow(size, vec3f(1.0 / 2.4)) - 0.055,
    size * 12.92,
    size <= vec3f(0.0031308),
  );
  return sign(linear) * curve;
}

@fragment
fn fragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let size = textureDimensions(image);
  let origin = vec2u(position.xy) * params.factor;
  var sum = vec3f(0.0);
  var count = 0.0;
  for (var dy = 0u; dy < params.factor; dy++) {
    for (var dx = 0u; dx < params.factor; dx++) {
      let texel = origin + vec2u(dx, dy);
      if (texel.x < size.x && texel.y < size.y) {
        sum += textureLoad(image, texel, 0).rgb;
        count += 1.0;
      }
    }
  }
  // Averaged in linear light, then encoded.
  return vec4f(encode(sum / max(count, 1.0) * params.scale), 1.0);
}
`;

interface Gpu {
  readonly device: GPUDevice;
  readonly pipeline: GPURenderPipeline;
}

const live = new Set<GpuCanvas>();
let gpuPromise: Promise<Gpu | null> | undefined;
let rangePromise: Promise<CanvasRange> | undefined;

/** How long WebGPU may take to start before the page draws without it. */
const START_TIMEOUT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${what} took too long`));
    }, START_TIMEOUT_MS);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

async function createGpu(): Promise<Gpu | null> {
  if (!("gpu" in navigator)) return null;
  const adapter = await withTimeout(
    navigator.gpu.requestAdapter(),
    "Asking for a WebGPU adapter",
  );
  if (adapter === null) return null;
  const device = await withTimeout(
    adapter.requestDevice(),
    "Starting the WebGPU device",
  );
  const module = device.createShaderModule({ code: SHADER });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: "vertex" },
    fragment: {
      module,
      entryPoint: "fragment",
      targets: [{ format: "rgba16float" }],
    },
    primitive: { topology: "triangle-list" },
  });
  void device.lost.then((info) => {
    gpuPromise = undefined;
    for (const canvas of live) canvas.lose(info.message);
  });
  return { device, pipeline };
}

function gpu(): Promise<Gpu | null> {
  gpuPromise ??= createGpu().catch((error: unknown) => {
    console.warn("WebGPU is not available:", error);
    return null;
  });
  return gpuPromise;
}

function webgpuContext(canvas: HTMLCanvasElement): GPUCanvasContext | null {
  const context = canvas.getContext("webgpu");
  return context instanceof GPUCanvasContext ? context : null;
}

function configure(context: GPUCanvasContext, device: GPUDevice): boolean {
  context.configure({
    device,
    format: "rgba16float",
    colorSpace: "srgb",
    toneMapping: { mode: "extended" },
    alphaMode: "opaque",
  });
  return context.getConfiguration()?.toneMapping?.mode === "extended";
}

/** Whether this browser's canvases can show HDR. */
export function canvasRange(): Promise<CanvasRange> {
  rangePromise ??= gpu()
    .then((found): CanvasRange => {
      if (found === null) return "none";
      const context = webgpuContext(document.createElement("canvas"));
      if (context === null) return "none";
      const extended = configure(context, found.device);
      context.unconfigure();
      return extended ? "extended" : "standard";
    })
    .catch((): CanvasRange => "none");
  return rangePromise;
}

class GpuCanvas implements ImageCanvas {
  readonly element = document.createElement("canvas");
  readonly extended: boolean;
  readonly #gpu: Gpu;
  readonly #context: GPUCanvasContext;
  readonly #texture: GPUTexture;
  readonly #uniforms: GPUBuffer;
  readonly #bindGroup: GPUBindGroup;
  readonly #unsubscribe: () => void;

  readonly #factor: number;

  constructor(found: Gpu, image: HdrImage, factor: number) {
    const { device, pipeline } = found;
    this.#gpu = found;
    this.#factor = factor;
    this.element.width = Math.ceil(image.width / factor);
    this.element.height = Math.ceil(image.height / factor);
    const context = webgpuContext(this.element);
    if (context === null) throw new Error("this browser has no WebGPU canvas");
    this.#context = context;
    this.extended = configure(context, device);
    this.#texture = device.createTexture({
      size: [image.width, image.height],
      format: "rgba16float",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture(
      { texture: this.#texture },
      image.pixels,
      { bytesPerRow: image.width * 8, rowsPerImage: image.height },
      [image.width, image.height],
    );
    this.#uniforms = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.#bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.#texture.createView() },
        { binding: 1, resource: { buffer: this.#uniforms } },
      ],
    });
    live.add(this);
    this.#render(sdrWhite());
    this.#unsubscribe = onSdrWhite((nits) => {
      this.#render(nits);
    });
  }

  #render(white: number): void {
    const { device, pipeline } = this.#gpu;
    const params = new ArrayBuffer(16);
    new Float32Array(params, 0, 1)[0] = SCRGB_NITS / white;
    new Uint32Array(params, 4, 1)[0] = this.#factor;
    device.queue.writeBuffer(this.#uniforms, 0, params);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.#context.getCurrentTexture().createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: [0, 0, 0, 1],
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.#bindGroup);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  /** The GPU device was lost: the canvas can't draw any more. */
  lose(reason: string): void {
    this.element.dataset.lost = reason || "the GPU device was lost";
    this.destroy();
  }

  destroy(): void {
    if (!live.delete(this)) return;
    this.#unsubscribe();
    this.#texture.destroy();
    this.#uniforms.destroy();
    this.#context.unconfigure();
  }
}

const halfTable = new Float32Array(65536);
for (let bits = 0; bits < 65536; bits++) {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  halfTable[bits] =
    exponent === 0
      ? sign * 2 ** -14 * (fraction / 1024)
      : exponent === 31
        ? fraction
          ? NaN
          : sign * Infinity
        : sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

/** Half float bits to 8-bit sRGB, clipped at SDR white. */
function srgbTable(scale: number): Uint8ClampedArray {
  const table = new Uint8ClampedArray(65536);
  for (let bits = 0; bits < 65536; bits++) {
    const linear = Math.min(1, Math.max(0, (halfTable[bits] ?? 0) * scale));
    const encoded =
      linear <= 0.0031308
        ? linear * 12.92
        : 1.055 * linear ** (1 / 2.4) - 0.055;
    table[bits] = Number.isNaN(encoded) ? 0 : encoded * 255;
  }
  return table;
}

class FlatCanvas implements ImageCanvas {
  readonly element = document.createElement("canvas");
  readonly extended = false;
  readonly #image: HdrImage;
  readonly #unsubscribe: () => void;

  constructor(image: HdrImage) {
    this.#image = image;
    this.element.width = image.width;
    this.element.height = image.height;
    this.#render(sdrWhite());
    this.#unsubscribe = onSdrWhite((nits) => {
      this.#render(nits);
    });
  }

  #render(white: number): void {
    const context = this.element.getContext("2d");
    if (context === null) return;
    const { width, height, pixels } = this.#image;
    const table = srgbTable(SCRGB_NITS / white);
    const data = context.createImageData(width, height);
    const out = data.data;
    for (let index = 0; index < pixels.length; index++) {
      out[index] = (index & 3) === 3 ? 255 : (table[pixels[index] ?? 0] ?? 0);
    }
    context.putImageData(data, 0, 0);
  }

  destroy(): void {
    this.#unsubscribe();
  }
}

/**
 * A canvas showing `image`, in HDR where the browser can. With a `factor`
 * above 1, a WebGPU canvas is that many times smaller than the image.
 */
export async function drawHdr(
  image: HdrImage,
  factor = 1,
): Promise<ImageCanvas> {
  const found = await gpu();
  return found === null
    ? new FlatCanvas(image)
    : new GpuCanvas(found, image, Math.max(1, Math.floor(factor)));
}
