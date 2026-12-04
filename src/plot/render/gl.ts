/**
 * WebGL points: one draw call of gl.POINTS with round, anti-aliased sprites. Positions upload once; pan and zoom only change a
 * uniform, so frame cost is the fill rate (measured on Iris Xe: 1M points in 12.6 ms a frame, 2M in 52 ms). Colors re-upload when emphasis changes.
 */
import type { PointsLayer } from "../scene";

export const VS = `
attribute vec2 a_pos; attribute vec4 a_col;
uniform vec4 u_dom; // x0, x1, y0, y1
uniform float u_size;
varying vec4 v_col;
varying float v_size;
void main() {
  vec2 p = vec2((a_pos.x - u_dom.x) / (u_dom.y - u_dom.x), (a_pos.y - u_dom.z) / (u_dom.w - u_dom.z));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = u_size;
  v_size = u_size;
  v_col = a_col;
}`;
export const FS = `
precision mediump float;
// the size arrives as a varying: a uniform shared by both stages must match precision, and fragment highp is optional in WebGL 1
varying vec4 v_col;
varying float v_size;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r = length(d);
  float aa = 1.5 / v_size;
  float a = v_col.a * (1.0 - smoothstep(1.0 - aa, 1.0 + aa * 0.5, r));
  if (a <= 0.0) discard;
  gl_FragColor = vec4(v_col.rgb * a, a);
}`;

export class GLPoints {
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private pos: WebGLBuffer;
  private col: WebGLBuffer;
  private n = 0;
  private loc: { pos: number; col: number; dom: WebGLUniformLocation; size: WebGLUniformLocation };
  lost = false;

  static create(canvas: HTMLCanvasElement): GLPoints | null {
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true, antialias: false, alpha: true, preserveDrawingBuffer: false }) as WebGLRenderingContext | null;
    if (!gl) return null;
    try { return new GLPoints(gl, canvas); } catch (e) { console.warn("WebGL points unavailable, using canvas 2D:", e); return null; }
  }

  private constructor(gl: WebGLRenderingContext, canvas: HTMLCanvasElement) {
    this.gl = gl;
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader"); return s; };
    const p = gl.createProgram()!; gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("link");
    this.prog = p;
    this.pos = gl.createBuffer()!; this.col = gl.createBuffer()!;
    this.loc = { pos: gl.getAttribLocation(p, "a_pos"), col: gl.getAttribLocation(p, "a_col"), dom: gl.getUniformLocation(p, "u_dom")!, size: gl.getUniformLocation(p, "u_size")! };
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.lost = true; });
  }

  setPoints(layer: PointsLayer) {
    const gl = this.gl; this.n = layer.n;
    const xy = new Float32Array(layer.n * 2);
    for (let k = 0; k < layer.n; k++) { xy[k * 2] = layer.x[k]; xy[k * 2 + 1] = layer.y[k]; }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pos); gl.bufferData(gl.ARRAY_BUFFER, xy, gl.STATIC_DRAW);
    this.setColors(layer.rgba);
  }
  setColors(rgba: Uint8Array) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.col); gl.bufferData(gl.ARRAY_BUFFER, rgba, gl.DYNAMIC_DRAW); }

  /**
   * Draw into the viewport rect (device px) for data domain xd x yd. Above `maxPoints` it draws every k-th point through a strided
   * attribute pointer (the buffer is already in draw order, so emphasis order holds); hosts pass LIMITS.glInteractive while a pan or
   * zoom gesture is live and Infinity when still.
   */
  draw(vp: { x: number; y: number; w: number; h: number }, canvasH: number, xd: [number, number], yd: [number, number], radiusDevicePx: number, maxPoints = Infinity) {
    const gl = this.gl;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.n) return;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(Math.floor(vp.x), Math.floor(canvasH - vp.y - vp.h), Math.ceil(vp.w), Math.ceil(vp.h));
    gl.viewport(vp.x, canvasH - vp.y - vp.h, vp.w, vp.h);
    gl.useProgram(this.prog);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // WebGL caps attribute strides at 255 bytes: 8-byte positions allow every 31st point at most
    const k = Math.min(31, Math.max(1, Math.ceil(this.n / maxPoints)));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pos); gl.enableVertexAttribArray(this.loc.pos); gl.vertexAttribPointer(this.loc.pos, 2, gl.FLOAT, false, k > 1 ? 8 * k : 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.col); gl.enableVertexAttribArray(this.loc.col); gl.vertexAttribPointer(this.loc.col, 4, gl.UNSIGNED_BYTE, true, k > 1 ? 4 * k : 0, 0);
    gl.uniform4f(this.loc.dom, xd[0], xd[1], yd[0], yd[1]);
    gl.uniform1f(this.loc.size, Math.max(1, radiusDevicePx * 2 + 1));
    gl.drawArrays(gl.POINTS, 0, Math.floor(this.n / k));
    gl.disable(gl.SCISSOR_TEST);
  }

  /** Force the GPU to finish (benchmarks only). */
  finish() { this.gl.finish(); const px = new Uint8Array(4); this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, px); }

  dispose() { const gl = this.gl; gl.deleteBuffer(this.pos); gl.deleteBuffer(this.col); gl.deleteProgram(this.prog); gl.getExtension("WEBGL_lose_context")?.loseContext(); }
}
