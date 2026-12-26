// WGSL shader modules for the RedMarker stroke pipeline (split modules below).
//
// Two pipelines share these entry points:
//   * Background pipeline  -> vs_bg_main / fs_bg_main (textured exam sheet)
//   * Stroke pipeline      -> vs_main    / fs_main    (tessellated ink geometry)
//
// The spec requires `vs_main` / `fs_main` to compile and run, so the stroke
// pipeline uses exactly those names.

export const SHADER_CODE = /* wgsl */ `
struct StrokeUniforms {
  resolution : vec2<f32>,
  _pad      : vec2<f32>,
  color     : vec4<f32>,
};

@group(0) @binding(0) var<uniform> u : StrokeUniforms;

struct BgUniforms {
  // Reserved for future per-draw knobs.
  _pad : vec4<f32>,
};
@group(0) @binding(0) var<uniform> bgU : BgUniforms;

@group(1) @binding(0) var bgTex : texture_2d<f32>;
@group(1) @binding(1) var bgSamp : sampler;

// ---- Background (Layer 0) -------------------------------------------------
struct BgOut {
  @builtin(position) position : vec4<f32>,
  @location(0) uv : vec2<f32>,
};

@vertex
fn vs_bg_main(@location(0) pos : vec2<f32>, @location(1) uv : vec2<f32>) -> BgOut {
  var out : BgOut;
  out.position = vec4<f32>(pos, 0.0, 1.0);
  out.uv = uv;
  return out;
}

@fragment
fn fs_bg_main(@location(0) uv : vec2<f32>) -> @location(0) vec4<f32> {
  return textureSample(bgTex, bgSamp, uv);
}

// ---- Strokes (Layer 1) ---------------------------------------------------
struct VsOut {
  @builtin(position) position : vec4<f32>,
};

@vertex
fn vs_main(@location(0) pos : vec2<f32>) -> VsOut {
  var out : VsOut;
  // pos is in sheet-pixel space; normalise to clip space and flip Y.
  let clip = (pos / u.resolution) * 2.0 - vec2<f32>(1.0, 1.0);
  out.position = vec4<f32>(clip.x, -clip.y, 0.0, 1.0);
  return out;
}

@fragment
fn fs_main() -> @location(0) vec4<f32> {
  return u.color;
}
`;

/** Background (Layer 0) pipeline module: textured fullscreen sheet image. */
export const BG_SHADER_CODE = /* wgsl */ `
struct BgUniforms { _pad : vec4<f32> };
@group(0) @binding(0) var<uniform> bgU : BgUniforms;
@group(1) @binding(0) var bgTex : texture_2d<f32>;
@group(1) @binding(1) var bgSamp : sampler;
struct BgOut {
  @builtin(position) position : vec4<f32>,
  @location(0) uv : vec2<f32>,
};
@vertex
fn vs_bg_main(@location(0) pos : vec2<f32>, @location(1) uv : vec2<f32>) -> BgOut {
  var out : BgOut;
  out.position = vec4<f32>(pos, 0.0, 1.0);
  out.uv = uv;
  return out;
}
@fragment
fn fs_bg_main(@location(0) uv : vec2<f32>) -> @location(0) vec4<f32> {
  return textureSample(bgTex, bgSamp, uv);
}
`;

/** Stroke (Layer 1) pipeline module: vs_main / fs_main (spec entry points). */
export const STROKE_SHADER_CODE = /* wgsl */ `
struct StrokeUniforms {
  resolution : vec2<f32>,
  width      : f32,
  _pad       : f32,
  color      : vec4<f32>,
};
@group(0) @binding(0) var<uniform> u : StrokeUniforms;
struct VsOut { @builtin(position) position : vec4<f32> };
@vertex
fn vs_main(@location(0) pos : vec2<f32>) -> VsOut {
  var out : VsOut;
  let clip = (pos / u.resolution) * 2.0 - vec2<f32>(1.0, 1.0);
  out.position = vec4<f32>(clip.x, -clip.y, 0.0, 1.0);
  return out;
}
@fragment
fn fs_main() -> @location(0) vec4<f32> {
  return u.color;
}
`;
