import { STRIDE } from "./dimensions";
import { effortColor, type Color, type ScenePalette } from "./palette";
import { BLUR_FRAGMENT, COMPOSE_FRAGMENT, POINT_FRAGMENT, POINT_VERTEX, SCREEN_VERTEX } from "./shaders";
import type { SceneFrame } from "./simulation";

interface Program {
  program: WebGLProgram;
  at: (name: string) => WebGLUniformLocation | null;
}

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

interface Points {
  array: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  count: number;
  stride: number;
}

interface TimerExtension {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program {
  const program = gl.createProgram();
  const shaders = [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const;
  const made = shaders.map(([type, source]) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  gl.linkProgram(program);
  const linked = gl.getProgramParameter(program, gl.LINK_STATUS) as boolean;
  const log = linked ? "" : [gl.getProgramInfoLog(program), ...made.map((s) => gl.getShaderInfoLog(s))].join("\n");
  // The program keeps them alive until it is deleted itself.
  made.forEach((shader) => gl.deleteShader(shader));
  if (!linked) {
    gl.deleteProgram(program);
    throw new Error(`Scene shader: ${log}`);
  }
  const found = new Map<string, WebGLUniformLocation | null>();
  return {
    program,
    at: (name) => {
      if (!found.has(name)) found.set(name, gl.getUniformLocation(program, name));
      return found.get(name)!;
    },
  };
}

/** Draws the place with WebGL2. Owns every GPU resource it makes. */
export class SceneRenderer {
  private readonly points: Program;
  private readonly blur: Program;
  private readonly compose: Program;
  private readonly place: Points;
  private readonly soul: Points;
  private readonly quad: { array: WebGLVertexArrayObject; buffer: WebGLBuffer };
  /** Full size, two quarters and two eighths. */
  private targets: Target[] = [];
  private readonly timer: TimerExtension | null;
  private query: WebGLQuery | null = null;
  private pending = false;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.points = compile(gl, POINT_VERTEX, POINT_FRAGMENT);
    this.blur = compile(gl, SCREEN_VERTEX, BLUR_FRAGMENT);
    this.compose = compile(gl, SCREEN_VERTEX, COMPOSE_FRAGMENT);
    this.place = this.pointArray();
    this.soul = this.pointArray();
    const array = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.quad = { array, buffer };
    this.timer = gl.getExtension("EXT_disjoint_timer_query_webgl2") as TimerExtension | null;
  }

  private pointArray(): Points {
    return { array: this.gl.createVertexArray(), buffer: this.gl.createBuffer(), count: 0, stride: 0 };
  }

  /** Reads one point in `stride`, which thins every part of the place alike. */
  private layout(points: Points, stride: number): void {
    if (points.stride === stride) return;
    const { gl } = this;
    points.stride = stride;
    gl.bindVertexArray(points.array);
    gl.bindBuffer(gl.ARRAY_BUFFER, points.buffer);
    const bytes = STRIDE * 4 * stride;
    [3, 4, 1].reduce((offset, size, index) => {
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, bytes, offset * 4);
      return offset + size;
    }, 0);
  }

  private upload(points: Points, data: Float32Array, usage: number): void {
    const { gl } = this;
    points.count = data.length / STRIDE;
    gl.bindBuffer(gl.ARRAY_BUFFER, points.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
  }

  setPlace(data: Float32Array): void {
    this.upload(this.place, data, this.gl.STATIC_DRAW);
  }

  setSoul(data: Float32Array): void {
    this.upload(this.soul, data, this.gl.DYNAMIC_DRAW);
  }

  private target(width: number, height: number): Target {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, framebuffer, width, height };
  }

  private freeTargets(): void {
    for (const { texture, framebuffer } of this.targets) {
      this.gl.deleteTexture(texture);
      this.gl.deleteFramebuffer(framebuffer);
    }
    this.targets = [];
  }

  /** Sizes are those of the canvas, in device pixels. */
  resize(width: number, height: number): void {
    this.freeTargets();
    this.targets = [1, 4, 4, 8, 8].map((by) => this.target(Math.max(1, width >> Math.log2(by)), Math.max(1, height >> Math.log2(by))));
  }

  /** The GPU time of a frame that has finished since, in milliseconds. */
  private elapsed(): number | null {
    const { gl, timer, query } = this;
    if (!timer || !query || !this.pending) return null;
    if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return null;
    this.pending = false;
    if (gl.getParameter(timer.GPU_DISJOINT_EXT)) return null;
    return (gl.getQueryParameter(query, gl.QUERY_RESULT) as number) / 1e6;
  }

  private color(program: Program, name: string, [r, g, b]: Color): void {
    this.gl.uniform3f(program.at(name), r, g, b);
  }

  private image(program: Program, name: string, unit: number, target: Target): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.uniform1i(program.at(name), unit);
  }

  private into(target: Target | null): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(0, 0, target?.width ?? gl.drawingBufferWidth, target?.height ?? gl.drawingBufferHeight);
  }

  /** `ratio` turns the frame's CSS pixels into canvas pixels. */
  draw(frame: SceneFrame, palette: ScenePalette, ratio: number, stride: number): number | null {
    const { gl, points, compose } = this;
    const [image, halfway, near, quarterway, far] = this.targets;
    if (!image || !halfway || !near || !quarterway || !far) return null;
    const cost = this.elapsed();
    const timing = this.timer && !this.pending;
    if (timing) {
      this.query ??= gl.createQuery();
      gl.beginQuery(this.timer!.TIME_ELAPSED_EXT, this.query!);
    }

    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const glow = effortColor(palette, frame.effort);
    const paper = palette.paper ? 1 : 0;

    this.into(image);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(points.program);
    gl.uniform2f(points.at("uResolution"), width, height);
    gl.uniform3f(points.at("uCamera"), ...frame.camera);
    gl.uniform3f(points.at("uView"), (frame.width / 2) * ratio, frame.horizon * ratio, frame.focal * ratio);
    gl.uniform1f(points.at("uTime"), frame.time);
    gl.uniform1f(points.at("uBoot"), frame.boot);
    gl.uniform1f(points.at("uPaper"), paper);
    gl.uniform1f(points.at("uScanY"), frame.scanY);
    gl.uniform1f(points.at("uEffort"), frame.effort);
    gl.uniform1f(points.at("uStretch"), frame.stretch);
    gl.uniform1f(points.at("uDim"), frame.dim);
    gl.uniform4f(points.at("uSoul"), ...frame.light, frame.radius);
    gl.uniform4f(points.at("uWaveRadius"), ...frame.waveRadius);
    gl.uniform4f(points.at("uWaveStrength"), ...frame.waveStrength);
    this.color(points, "uGlow", glow);
    this.color(points, "uLow", palette.low);
    this.color(points, "uMid", palette.mid);
    this.color(points, "uHigh", palette.high);
    this.color(points, "uSpark", palette.spark);
    this.color(points, "uShrine", palette.shrine);
    this.color(points, "uBeam", palette.beam);
    for (const [set, step] of [[this.place, stride], [this.soul, 1]] as const) {
      this.layout(set, step);
      gl.bindVertexArray(set.array);
      gl.drawArrays(gl.POINTS, 0, Math.floor(set.count / step));
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.quad.array);

    // Paper does not bloom.
    if (!paper) {
      gl.useProgram(this.blur.program);
      const pass = (from: Target, to: Target, x: number, y: number) => {
        this.into(to);
        this.image(this.blur, "uImage", 0, from);
        gl.uniform2f(this.blur.at("uStep"), x / to.width, y / to.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      pass(image, halfway, 0.5, 0);
      pass(halfway, near, 0, 0.5);
      pass(near, quarterway, 1, 0);
      pass(quarterway, far, 0, 1);
    }

    this.into(null);
    gl.useProgram(compose.program);
    this.image(compose, "uImage", 0, image);
    this.image(compose, "uNear", 1, near);
    this.image(compose, "uFar", 2, far);
    const { core, band } = frame;
    gl.uniform2f(compose.at("uResolution"), width, height);
    gl.uniform4f(compose.at("uCore"), core.x * ratio, core.y * ratio, Math.max(1, core.radius * ratio), core.intensity);
    gl.uniform4f(compose.at("uBand"), (frame.width / 2) * ratio, band.y * ratio, Math.max(1, band.half * ratio), band.strength);
    gl.uniform1f(compose.at("uPaper"), paper);
    gl.uniform1f(compose.at("uFlash"), frame.flash);
    gl.uniform1f(compose.at("uEffort"), frame.effort);
    gl.uniform1f(compose.at("uDim"), frame.dim);
    this.color(compose, "uGround", palette.ground);
    this.color(compose, "uGlow", glow);
    this.color(compose, "uFlashColor", palette.flash);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (timing) {
      gl.endQuery(this.timer!.TIME_ELAPSED_EXT);
      this.pending = true;
    }
    return cost;
  }

  dispose(): void {
    const { gl } = this;
    this.freeTargets();
    for (const { array, buffer } of [this.place, this.soul, this.quad]) {
      gl.deleteVertexArray(array);
      gl.deleteBuffer(buffer);
    }
    for (const { program } of [this.points, this.blur, this.compose]) gl.deleteProgram(program);
    if (this.query) gl.deleteQuery(this.query);
    this.query = null;
  }
}
