import { DOOR, KIND, SHRINE } from "./dimensions";

const float = (value: number) => value.toFixed(3);

const HEADER = `#version 300 es
precision highp float;
`;

/** One point of the place or of the light, sized and lit where it lands. */
export const POINT_VERTEX = `${HEADER}
layout(location = 0) in vec3 position;
layout(location = 1) in vec4 shape; // size, light, tall, kind
layout(location = 2) in float seed;

uniform vec2 uResolution;
uniform vec3 uCamera;
uniform vec3 uView; // centre x, horizon y, focal length, in device pixels
uniform float uTime, uBoot, uPaper, uScanY, uEffort, uStretch, uDim;
uniform vec4 uSoul; // centre and radius of the light
uniform vec3 uGlow;
uniform vec4 uWaveRadius, uWaveStrength;
uniform vec3 uLow, uMid, uHigh, uSpark, uShrine, uBeam;

out vec4 vColor;
flat out float vWidth;

vec3 ramp(float t) {
  return t < 0.5 ? mix(uLow, uMid, t * 2.0) : mix(uMid, uHigh, t * 2.0 - 1.0);
}

void main() {
  int kind = int(shape.w + 0.5);
  float facing = 1.0;
  vec3 q = position;
  if (kind == ${KIND.beam}) q.y = uScanY;
  if (kind == ${KIND.soul}) {
    float c = cos(uTime * 0.35), s = sin(uTime * 0.35);
    vec3 turned = vec3(position.x * c + position.z * s, position.y, -position.x * s + position.z * c);
    facing = clamp(0.5 - 0.5 * turned.z, 0.0, 1.0);
    q = uSoul.xyz + turned * uSoul.w * (1.0 + (0.012 + 0.03 * uEffort) * sin(uTime * 2.2 + position.y * 7.0));
  }

  vec3 d = q - uCamera;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = 1.0;
  vColor = vec4(0.0);
  vWidth = 1.0;
  if (d.z < 0.12) return;
  // The wall hides what is behind it: only the opening lets through.
  if (kind > ${KIND.hall} && uCamera.z < ${float(DOOR.z)} && q.z > ${float(DOOR.z)}) {
    vec3 hit = uCamera + d * ((${float(DOOR.z)} - uCamera.z) / d.z);
    if (abs(hit.x) > ${float(DOOR.halfWidth)} || hit.y > ${float(DOOR.height)}) return;
  }

  // The scan sweeps outwards on arrival.
  float reach = length(q - vec3(0.0, 1.6, 0.0));
  float scanned = smoothstep(0.0, 0.5, uBoot - reach);
  float front = (uBoot - reach) / 0.32;
  float flare = exp(-front * front) * step(uBoot, 24.0);

  float twinkle = 0.75 + 0.25 * sin(uTime * (1.0 + seed * 3.0) + seed * 60.0);
  float light = shape.y * mix(1.0, twinkle, 0.55);
  float wave = 0.0;
  for (int i = 0; i < 4; i++) {
    float e = (length(q - vec3(0.0, 0.9, ${float(SHRINE.z)})) - uWaveRadius[i]) / (0.18 + uWaveRadius[i] * 0.05);
    wave += uWaveStrength[i] * exp(-e * e);
  }
  float swept = exp(-pow((q.y - uScanY) / 0.07, 2.0)) * (kind == ${KIND.chamber} || kind == ${KIND.shrine} ? 1.0 : 0.0);
  light = light * scanned * (1.0 + wave * 2.2 + swept * 1.4) + flare * 0.9 * shape.y + wave * 0.1;
  if (kind < ${KIND.soul}) light *= 1.0 - 0.62 * uDim;

  vec4 tint = vec4(0.0);
  if (kind == ${KIND.shrine}) {
    light *= 1.15;
    float n = length(q - uSoul.xyz);
    tint = vec4(uGlow, (0.12 + 0.5 * uEffort) * exp(-max(0.0, n - uSoul.w) * (5.2 - 3.4 * uEffort)));
    light *= 1.0 + tint.a * 0.9;
  }
  if (kind == ${KIND.soul}) {
    tint = vec4(mix(uGlow, vec3(1.0), uPaper > 0.5 ? 0.0 : 0.25 * seed), 1.0);
    light = (0.3 + 0.85 * facing) * scanned;
  }

  vec3 color;
  if (uPaper > 0.5) {
    color = ramp(min(1.0, light * 1.2));
  } else {
    color = ramp(light < 0.5 ? light : 0.5 + 0.5 * min(1.0, (light - 0.5) * 1.5));
    if (kind == ${KIND.shrine}) color = mix(color, uShrine, 0.35);
    if (kind == ${KIND.beam}) color = uBeam;
  }
  color = mix(color, uSpark, clamp(wave * 0.6, 0.0, 0.7));
  color = mix(color, tint.rgb, tint.a * 0.92);

  float size = shape.x * uView.z / d.z;
  float tall = shape.z * (1.0 + flare * 3.0) + uStretch * (3.0 + seed * 10.0);
  float width = max(size, 1.2);
  float height = clamp(size * tall, width, 120.0);
  float alpha = clamp((kind == ${KIND.beam} ? 0.75 * scanned : 0.25 + light * 0.95) * (light > 0.001 ? 1.0 : 0.0), 0.0, 1.0)
    * min(1.0, size + 0.25) * smoothstep(0.12, 0.6, d.z) / (1.0 + uStretch * 1.6);

  vColor = vec4(color, alpha * (uPaper > 0.5 ? 0.9 : 1.0));
  gl_PointSize = height;
  vWidth = width / height;
  vec2 screen = vec2(uView.x + d.x / d.z * uView.z, uView.y - d.y / d.z * uView.z);
  gl_Position = vec4(screen.x / uResolution.x * 2.0 - 1.0, 1.0 - screen.y / uResolution.y * 2.0, 0.0, 1.0);
}
`;

/** A point is a short upright stroke, as a laser scan leaves them. */
export const POINT_FRAGMENT = `${HEADER}
in vec4 vColor;
flat in float vWidth;
out vec4 color;
void main() {
  if (abs(gl_PointCoord.x - 0.5) * 2.0 > vWidth) discard;
  color = vec4(vColor.rgb * vColor.a, vColor.a);
}
`;

export const SCREEN_VERTEX = `${HEADER}
layout(location = 0) in vec2 corner;
out vec2 vUv;
void main() {
  vUv = corner * 0.5 + 0.5;
  gl_Position = vec4(corner, 0.0, 1.0);
}
`;

/** One pass of a gaussian blur, along `uStep`. */
export const BLUR_FRAGMENT = `${HEADER}
in vec2 vUv;
uniform sampler2D uImage;
uniform vec2 uStep;
out vec4 color;
void main() {
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -9; i <= 9; i++) {
    float weight = exp(-float(i * i) / 36.0);
    sum += texture(uImage, vUv + uStep * float(i)) * weight;
    total += weight;
  }
  color = sum / total;
}
`;

/** The points over the ground, their bloom, the halo of the light and the calm band. */
export const COMPOSE_FRAGMENT = `${HEADER}
in vec2 vUv;
uniform sampler2D uImage, uNear, uFar;
uniform vec2 uResolution;
uniform vec4 uCore; // centre, radius, intensity
uniform vec4 uBand; // centre, half height, strength
uniform vec3 uGround, uGlow, uFlashColor;
uniform float uPaper, uFlash, uEffort, uDim;
out vec4 color;
void main() {
  vec2 p = vec2(vUv.x, 1.0 - vUv.y) * uResolution;
  vec4 points = texture(uImage, vUv);
  float r = length(p - uCore.xy) / uCore.z;
  float calm = uBand.w
    * exp(-pow(abs((p.y - uBand.y) / uBand.z), 4.0))
    * exp(-pow(abs((p.x - uBand.x) / (uResolution.x * 0.36)), 4.0));
  float heart = exp(-r * r * mix(46.0, 170.0, uDim));
  vec3 c;
  if (uPaper < 0.5) {
    c = uGround * (1.0 - points.a) + points.rgb + texture(uNear, vUv).rgb * 0.45 + texture(uFar, vUv).rgb * 0.55;
    c += uGlow * uCore.w * (exp(-r * 1.9) * (0.26 + 0.34 * uEffort) + exp(-r * r * 2.6) * 0.14);
    c += mix(vec3(1.0), uGlow, 0.25) * uCore.w * heart * 0.95;
    c *= 1.0 - 0.45 * pow(length(vUv - 0.5) * 1.25, 3.0);
  } else {
    c = uGround * (1.0 - points.a) + points.rgb;
    c = mix(c, uGlow, uCore.w * exp(-r * 1.9) * 0.26);
    c = mix(c, uGlow, uCore.w * heart * 0.9);
  }
  c = mix(c, uGround, calm);
  c = mix(c, uFlashColor, uFlash);
  color = vec4(c, 1.0);
}
`;
