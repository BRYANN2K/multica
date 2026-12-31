import { SOUL_POINTS } from "../soul-shape";
import { floorPoints, placePoints } from "./points";
import { FRAGMENT, VERTEX } from "./shaders";
import type { Mask } from "./mask";
import type { Frame } from "./simulation";

/** Built once per session, then kept for every context. */
let floor: Float32Array | null = null;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(shader));
  return shader;
}

/** The part of the canvas the place shows in, in CSS pixels from its top left. */
export interface Pane {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

/** Everything that lives on the GPU: the points, the calm field, the program. */
export class Renderer {
  private readonly program: WebGLProgram;
  private readonly at: number;
  private readonly floor: WebGLBuffer;
  private readonly body: WebGLBuffer;
  private place: { buffer: WebGLBuffer; count: number } | null = null;
  private readonly mask: WebGLTexture;
  private maskKey = "";
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>();
  private readonly shaders: WebGLShader[];

  constructor(private readonly gl: WebGL2RenderingContext) {
    const program = gl.createProgram()!;
    this.shaders = [compile(gl, gl.VERTEX_SHADER, VERTEX), compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)];
    for (const shader of this.shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("place: the program did not link");
    gl.useProgram(program);
    this.program = program;
    this.at = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(this.at);

    floor ??= floorPoints();
    this.floor = this.upload(floor, gl.STATIC_DRAW);
    this.body = this.upload(new Float32Array(4), gl.DYNAMIC_DRAW);

    this.mask = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    // Free until the page is read.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([255]));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private upload(data: Float32Array, usage: number): WebGLBuffer {
    const { gl } = this;
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    return buffer;
  }

  private bind(buffer: WebGLBuffer): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.vertexAttribPointer(this.at, 4, gl.FLOAT, false, 0, 0);
  }

  private uniform(name: string): WebGLUniformLocation | null {
    let found = this.uniforms.get(name);
    if (found === undefined) {
      found = this.gl.getUniformLocation(this.program, name);
      this.uniforms.set(name, found);
    }
    return found;
  }

  setBody(points: Float32Array): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.body);
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.DYNAMIC_DRAW);
  }

  setMask(mask: Mask): void {
    if (mask.key === this.maskKey) return;
    this.maskKey = mask.key;
    const { gl } = this;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, mask.width, mask.height, 0, gl.RED, gl.UNSIGNED_BYTE, mask.data);
  }

  draw(frame: Frame, ratio: number, pane: Pane | null = null): void {
    const { gl } = this;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.disable(gl.SCISSOR_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (pane) {
      // Nothing is drawn, nor shaded, outside the pane.
      gl.enable(gl.SCISSOR_TEST);
      const bottom = gl.drawingBufferHeight - (pane.y + pane.height) * ratio;
      gl.scissor(Math.round(pane.x * ratio), Math.round(bottom), Math.round(pane.width * ratio), Math.round(pane.height * ratio));
    }
    gl.useProgram(this.program);
    gl.uniform1f(this.uniform("P"), ratio);
    for (const [name, value] of Object.entries(frame.uniforms)) {
      const at = this.uniform(name);
      if (typeof value === "number") gl.uniform1f(at, value);
      else if (value.length === 2) gl.uniform2f(at, value[0]!, value[1]!);
      else if (value.length === 3) gl.uniform3f(at, value[0]!, value[1]!, value[2]!);
      else gl.uniform4f(at, value[0]!, value[1]!, value[2]!, value[3]!);
    }
    gl.uniform4fv(this.uniform("U"), frame.beats);
    gl.uniform3fv(this.uniform("K"), frame.beatColors);

    if (frame.shrine && !this.place) {
      const points = placePoints();
      this.place = { buffer: this.upload(points, gl.STATIC_DRAW), count: points.length / 4 };
    }
    for (const pass of frame.passes) {
      gl.uniform1f(this.uniform("Z"), pass.z);
      gl.uniform1f(this.uniform("G"), pass.g);
      gl.uniform1f(this.uniform("D"), pass.d);
      if (pass.floor) {
        this.bind(this.floor);
        gl.drawArrays(gl.POINTS, 0, floor!.length / 4);
      }
      if (frame.shrine && this.place) {
        this.bind(this.place.buffer);
        gl.drawArrays(gl.POINTS, 0, this.place.count);
      }
    }
    if (frame.orb) {
      this.bind(this.body);
      gl.drawArrays(gl.POINTS, 0, SOUL_POINTS);
    }
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteProgram(this.program);
    for (const shader of this.shaders) gl.deleteShader(shader);
    gl.deleteBuffer(this.floor);
    gl.deleteBuffer(this.body);
    if (this.place) gl.deleteBuffer(this.place.buffer);
    gl.deleteTexture(this.mask);
  }
}
