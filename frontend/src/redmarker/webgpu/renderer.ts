// WebGPU stroke renderer (Layer 0 background texture + Layer 1 ink strokes).
//
// Pipeline overview:
//   * `vs_bg_main`/`fs_bg_main` draw the exam-sheet photograph (texture upload
//     via copyExternalImageToTexture).
//   * `vs_main`/`fs_main` draw tessellated stroke geometry. Raw StrokePoint[]
//     are converted to triangle-list quads with round caps/joins
//     (tessellateStroke), honouring per-point pressure for variable width.
//   * Uniform buffers carry resolution (transform), ink color and stroke width.
//
// Graceful fallback: `RedMarkerRenderer.create` returns null when WebGPU is
// unavailable (`navigator.gpu` missing / adapter / device failure); callers
// then use the Canvas 2D fallback in drawStrokes2D below.
import type { Stroke, StrokePoint } from '../types';
import { BG_SHADER_CODE, STROKE_SHADER_CODE } from './shaders';

export function hexToRgba(hex: string, alpha = 1): [number, number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0.73, 0.11, 0.11, alpha];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha];
}

/**
 * Tessellate a stroke into a triangle-list position array (sheet pixels).
 * Each segment becomes a quad; round caps are fans at both ends; joins are
 * covered by the segment quads meeting at the shared point disc.
 */
export function tessellateStroke(points: StrokePoint[], width: number): Float32Array {
  if (points.length === 0) return new Float32Array(0);
  const verts: number[] = [];
  const halfAt = (p: StrokePoint) => {
    const pressure = p.pressure != null && p.pressure > 0 ? Math.min(1.5, p.pressure) : 0.75;
    return (width * (0.55 + 0.75 * pressure)) / 2;
  };
  const pushTri = (a: StrokePoint, b: StrokePoint, c: StrokePoint) => {
    verts.push(a.x, a.y, b.x, b.y, c.x, c.y);
  };
  const disc = (centre: StrokePoint, r: number) => {
    const SEG = 10;
    for (let i = 0; i < SEG; i++) {
      const a0 = (i / SEG) * Math.PI * 2;
      const a1 = ((i + 1) / SEG) * Math.PI * 2;
      pushTri(centre, { x: centre.x + Math.cos(a0) * r, y: centre.y + Math.sin(a0) * r, timestamp: 0 },
        { x: centre.x + Math.cos(a1) * r, y: centre.y + Math.sin(a1) * r, timestamp: 0 });
    }
  };
  if (points.length === 1) {
    disc(points[0], halfAt(points[0]));
    return new Float32Array(verts);
  }
  for (let i = 0; i < points.length - 1; i++) {
    const p = points[i];
    const q = points[i + 1];
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const len = Math.hypot(dx, dy) || 1e-6;
    const nx = (-dy / len);
    const ny = (dx / len);
    const hp = halfAt(p);
    const hq = halfAt(q);
    const pL = { x: p.x + nx * hp, y: p.y + ny * hp, timestamp: 0 };
    const pR = { x: p.x - nx * hp, y: p.y - ny * hp, timestamp: 0 };
    const qL = { x: q.x + nx * hq, y: q.y + ny * hq, timestamp: 0 };
    const qR = { x: q.x - nx * hq, y: q.y - ny * hq, timestamp: 0 };
    pushTri(pL, pR, qL);
    pushTri(pR, qR, qL);
  }
  disc(points[0], halfAt(points[0]));
  disc(points[points.length - 1], halfAt(points[points.length - 1]));
  // Join discs keep corners round without gaps.
  for (let i = 1; i < points.length - 1; i++) disc(points[i], halfAt(points[i]) * 0.99);
  return new Float32Array(verts);
}

/** Canvas 2D fallback renderer (also used to bake strokes into PDF export). */
export function drawStrokes2D(
  ctx: CanvasRenderingContext2D,
  strokes: Stroke[],
  scale = 1,
): void {
  ctx.save();
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const stroke of strokes) {
    if (stroke.tool === 'eraser' || stroke.points.length === 0) continue;
    const [r, g, b, a] = hexToRgba(stroke.color, stroke.tool === 'highlighter' ? 0.35 : 1);
    ctx.strokeStyle = `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = stroke.width;
    if (stroke.points.length === 1) {
      const p = stroke.points[0];
      ctx.beginPath();
      ctx.arc(p.x, p.y, stroke.width / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
    for (let i = 1; i < stroke.points.length; i++) ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
    ctx.stroke();
  }
  ctx.restore();
}

const BG_QUAD = new Float32Array([
  // pos.xy (clip)        uv
  -1, -1, 0, 1,   1, -1, 1, 1,   -1, 1, 0, 0,
  1, -1, 1, 1,    1, 1, 1, 0,   -1, 1, 0, 0,
]);

export class RedMarkerRenderer {
  readonly device: GPUDevice;
  private readonly context: GPUCanvasContext;
  private readonly canvas: HTMLCanvasElement;
  private readonly bgPipeline: GPURenderPipeline;
  private readonly strokePipeline: GPURenderPipeline;
  private readonly bgUniform: GPUBuffer;
  private readonly strokeUniform: GPUBuffer;
  private readonly bgVertex: GPUBuffer;
  private strokeVertex: GPUBuffer | null = null;
  private strokeVertexCap = 0;
  private bgBindGroup: GPUBindGroup | null = null;
  private texture: GPUTexture | null = null;
  private sampler: GPUSampler;
  private destroyed = false;

  private constructor(canvas: HTMLCanvasElement, device: GPUDevice, context: GPUCanvasContext, format: GPUTextureFormat) {
    this.canvas = canvas;
    this.device = device;
    this.context = context;
    context.configure({ device, format, alphaMode: 'premultiplied' });

    const bgModule = device.createShaderModule({ code: BG_SHADER_CODE, label: 'redmarker-bg' });
    const strokeModule = device.createShaderModule({ code: STROKE_SHADER_CODE, label: 'redmarker-strokes' });

    this.bgPipeline = device.createRenderPipeline({
      label: 'redmarker-bg-pipeline',
      layout: 'auto',
      vertex: {
        module: bgModule, entryPoint: 'vs_bg_main',
        buffers: [{
          arrayStride: 16,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x2' },
            { shaderLocation: 1, offset: 8, format: 'float32x2' },
          ],
        }],
      },
      fragment: { module: bgModule, entryPoint: 'fs_bg_main', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    this.strokePipeline = device.createRenderPipeline({
      label: 'redmarker-stroke-pipeline',
      layout: 'auto',
      vertex: {
        module: strokeModule, entryPoint: 'vs_main',
        buffers: [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] }],
      },
      fragment: {
        module: strokeModule, entryPoint: 'fs_main',
        targets: [{
          format,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        }],
      },
      primitive: { topology: 'triangle-list' },
    });

    this.bgUniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.strokeUniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.bgVertex = device.createBuffer({
      size: BG_QUAD.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.bgVertex, 0, BG_QUAD);
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

    // 1x1 white placeholder so Layer 0 renders before an image is uploaded.
    this.uploadPlaceholder(format);
  }

  /** Returns null when WebGPU is unavailable — callers use the 2D fallback. */
  static async create(canvas: HTMLCanvasElement): Promise<RedMarkerRenderer | null> {
    try {
      const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
      if (!gpu) return null;
      const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      device.lost.then(() => { /* next render() no-ops; UI falls back gracefully */ });
      const context = canvas.getContext('webgpu') as GPUCanvasContext | null;
      if (!context) return null;
      const format = gpu.getPreferredCanvasFormat();
      return new RedMarkerRenderer(canvas, device, context, format);
    } catch {
      return null; // WebGPU unsupported / blocked: 2D fallback acceptable (spec).
    }
  }

  private uploadPlaceholder(_format: GPUTextureFormat): void {
    const tex = this.device.createTexture({
      size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.device.queue.writeTexture({ texture: tex }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, { width: 1, height: 1 });
    this.texture = tex;
    this.rebuildBgBindGroup();
  }

  private rebuildBgBindGroup(): void {
    if (!this.texture) return;
    this.bgBindGroup = this.device.createBindGroup({
      layout: this.bgPipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: this.texture.createView() },
        { binding: 1, resource: this.sampler },
      ],
    });
  }

  /** Upload the exam sheet image as the Layer 0 texture. */
  async setBackgroundImage(source: HTMLImageElement | ImageBitmap): Promise<void> {
    try {
      const w = 'width' in source ? source.width : 1;
      const h = 'height' in source ? source.height : 1;
      if (!w || !h) return;
      this.texture?.destroy();
      this.texture = this.device.createTexture({
        size: [w, h], format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.device.queue.copyExternalImageToTexture(
        { source, flipY: false },
        { texture: this.texture },
        { width: w, height: h },
      );
      this.rebuildBgBindGroup();
    } catch {
      /* keep placeholder background; strokes still render above it */
    }
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  /** Render one frame: Layer 0 background, then Layer 1 strokes. */
  render(strokes: Stroke[], sheetWidth: number, sheetHeight: number): void {
    if (this.destroyed) return;
    const view = this.context.getCurrentTexture().createView();
    // Layer 0 — exam sheet texture.
    if (this.bgBindGroup) {
      const enc0 = this.device.createCommandEncoder({ label: 'redmarker-bg-pass' });
      const pass0 = enc0.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', clearValue: { r: 1, g: 1, b: 1, a: 1 }, storeOp: 'store' }] });
      pass0.setPipeline(this.bgPipeline);
      pass0.setVertexBuffer(0, this.bgVertex);
      pass0.setBindGroup(0, this.device.createBindGroup({
        layout: this.bgPipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.bgUniform } }],
      }));
      pass0.setBindGroup(1, this.bgBindGroup);
      pass0.draw(6);
      pass0.end();
      this.device.queue.submit([enc0.finish()]);
    }
    // Layer 1 — tessellated strokes (one draw per stroke, uniform per stroke).
    const strokeBindGroup = this.device.createBindGroup({
      layout: this.strokePipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.strokeUniform } }],
    });
    for (const stroke of strokes) {
      if (stroke.tool === 'eraser' || stroke.points.length === 0) continue;
      const geo = tessellateStroke(stroke.points, stroke.width);
      const vertCount = geo.length / 2;
      if (vertCount === 0) continue;
      if (!this.strokeVertex || this.strokeVertexCap < geo.byteLength) {
        this.strokeVertex?.destroy();
        this.strokeVertexCap = Math.max(geo.byteLength, 65536);
        this.strokeVertex = this.device.createBuffer({
          size: this.strokeVertexCap,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
      }
      this.device.queue.writeBuffer(this.strokeVertex, 0, geo);
      const [r, g, b, a] = hexToRgba(stroke.color, stroke.tool === 'highlighter' ? 0.35 : 1);
      const uniforms = new Float32Array(8);
      uniforms[0] = sheetWidth; uniforms[1] = sheetHeight; // resolution (transform)
      uniforms[2] = stroke.width;                            // stroke width
      uniforms[3] = 0;
      uniforms[4] = r; uniforms[5] = g; uniforms[6] = b; uniforms[7] = a; // color
      this.device.queue.writeBuffer(this.strokeUniform, 0, uniforms);
      const enc = this.device.createCommandEncoder({ label: 'redmarker-stroke-pass' });
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }],
      });
      pass.setPipeline(this.strokePipeline);
      pass.setBindGroup(0, strokeBindGroup);
      pass.setVertexBuffer(0, this.strokeVertex);
      pass.draw(vertCount);
      pass.end();
      this.device.queue.submit([enc.finish()]);
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.texture?.destroy();
    this.strokeVertex?.destroy();
    this.bgVertex.destroy();
    this.bgUniform.destroy();
    this.strokeUniform.destroy();
    this.device.destroy();
  }
}
