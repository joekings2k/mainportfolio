const HEAD = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uRes, uCenter;   // css px, uCenter from the canvas middle
uniform float uCam;
uniform mat3 uBoard;
vec4 project(vec3 p){
  float w = max((uCam - p.z) / uCam, .04);
  vec2 s = (uCenter * w + p.xy) / (uRes * .5);
  return vec4(s.x, -s.y, 1.0253 * w - .10127, w);
}
const vec3 GREEN = vec3(.482, .769, .498);
`;

/**
 * One rounded box, instanced. The outline is stored as "which corner" + "which
 * way", so corner radii stay perfectly round at any size without remeshing.
 */
export const SLAB_VS = /* glsl */ `${HEAD}
layout(location=0) in vec4 aEdge;     // corner sign xy, arc direction xy
layout(location=1) in vec2 aSide;     // z (-.5 back, .5 front), kind (0 front, 1 back, 2 side)
layout(location=2) in vec3 iPos;
layout(location=3) in vec3 iR0;
layout(location=4) in vec3 iR1;
layout(location=5) in vec3 iR2;
layout(location=6) in vec4 iSize;     // half w, half h, thickness, radius
layout(location=7) in vec4 iUvA;
layout(location=8) in vec4 iUvB;
layout(location=9) in vec4 iFx;       // flip 0..1, axis (0 = y, 1 = x), ghost, height
out vec2 vA, vB, vLocal; out vec3 vN; out vec3 vWorld;
flat out vec4 vSize; flat out vec4 vFx; flat out float vKind;
void main(){
  float r = min(iSize.w, min(iSize.x, iSize.y));
  vec2 xy = aEdge.xy * (iSize.xy - r) + aEdge.zw * r;
  mat3 R = mat3(iR0, iR1, iR2);
  vec3 p = uBoard * (iPos + R * vec3(xy, aSide.x * iSize.z));
  vec3 n = aSide.y < .5 ? vec3(0,0,1) : aSide.y < 1.5 ? vec3(0,0,-1) : vec3(aEdge.zw, 0.);
  vN = uBoard * (R * n);
  vWorld = p; vLocal = xy; vSize = iSize; vFx = iFx; vKind = aSide.y;
  vec2 q = xy / max(iSize.xy, .001) * .5 + .5;
  // the reverse is printed mirrored, so it reads correctly once turned over
  vec2 m = iFx.y < .5 ? vec2(1. - q.x, q.y) : vec2(q.x, 1. - q.y);
  vA = iUvA.xy + q * iUvA.zw;
  vB = iUvB.xy + m * iUvB.zw;
  gl_Position = project(p);
}`;

export const SLAB_FS = /* glsl */ `${HEAD}
in vec2 vA, vB, vLocal; in vec3 vN; in vec3 vWorld;
flat in vec4 vSize; flat in vec4 vFx; flat in float vKind;
uniform sampler2D uTexA, uTexB;
uniform int uPlate;
uniform float uSweep, uFlat, uDimA;
uniform vec2 uGlint;
out vec4 o;
float box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
void main(){
  vec3 n = normalize(vN);
  vec3 a = texture(uTexA, vA).rgb, b = texture(uTexB, vB).rgb;
  vec3 c;
  // 0 while seated: the sides must vanish, or every component gets an outline
  float up = uPlate == 1 ? 1. : smoothstep(.0, 9., vFx.w);
  float edge = -box(vLocal, vSize.xy, min(vSize.w, min(vSize.x, vSize.y)));
  if (uPlate == 1) {
    b = texture(uTexB, vA).rgb;   // the plate never turns over, so no mirroring
    // the plate repaints itself behind a travelling scan line
    float x = vLocal.x / vSize.x * .5 + .5 + (vLocal.y / vSize.y) * .06;
    float at = uSweep * 1.3 - .15;
    c = mix(b, a, smoothstep(at - .002, at + .002, x));
    c = mix(c, GREEN, smoothstep(.012, .0, abs(x - at)) * .9 * step(.001, uSweep) * step(uSweep, .999));
    if (vKind > .5) c = vec3(.085, .095, .087);
  } else {
    a = mix(a, vec3(.07, .08, .072), uDimA);
    c = vKind < .5 ? a : vKind < 1.5 ? b : (vFx.x < .5 ? a : b) * mix(1., .42, up) + .03 * up;
    if (vFx.z > .01) {
      // wireframe understudy
      float line = smoothstep(2.2, .8, edge) + smoothstep(1.2, .2, abs(abs(vLocal.x / vSize.x) - abs(vLocal.y / vSize.y)) * min(vSize.x, vSize.y)) * .28;
      vec3 g = mix(vec3(.055, .067, .058), GREEN, clamp(line, 0., 1.) * .8);
      c = mix(c, g, vFx.z);
    }
    if (vKind < 1.5) c = mix(c, c + .22, smoothstep(1.8, .4, edge) * clamp(vFx.w / 30., 0., 1.));
  }
  vec3 L = normalize(vec3(-.35, -.55, .85));
  float lit = clamp(1. + .8 * (dot(n, L) - L.z), .42, 1.);
  if (vKind > 1.5) lit = mix(1., lit, up);
  // glossy sheen that slides with the pointer
  vec3 V = normalize(vec3(0., 0., uCam) - vWorld);
  vec3 H = normalize(V + normalize(vec3(uGlint * .9, .55)));
  float spec = pow(max(dot(n, H), 0.), 60.) * .13 * step(vKind, 1.5) * smoothstep(4., 60., vFx.w) * float(1 - uPlate);
  o = vec4(mix(c * lit + spec, c, uFlat), 1.);
}`;

/** Soft contact shadows on the plate: a blurred box per slab. */
export const SHADOW_VS = /* glsl */ `${HEAD}
layout(location=0) in vec4 aEdge;
layout(location=2) in vec3 iPos;
layout(location=6) in vec4 iSize;
layout(location=9) in vec4 iFx;
uniform vec2 uPlateHalf;
out vec2 vP; flat out vec2 vHalf; flat out float vBlur; flat out float vA0; out vec2 vOn;
void main(){
  float h = max(iPos.z, 0.);
  vBlur = 3. + h * .22;
  float turn = abs(cos(iFx.x * 3.14159265));
  vHalf = iSize.xy * (iFx.y < .5 ? vec2(turn, 1.) : vec2(1., turn));
  vA0 = iFx.z > .5 ? 0. : .62 * smoothstep(.6, 14., h) / (1. + h / 190.);
  vP = aEdge.xy * (vHalf + vBlur * 1.6);
  vOn = vP + iPos.xy + vec2(.20, .34) * h;
  gl_Position = project(uBoard * vec3(vOn, .25));
}`;

export const SHADOW_FS = /* glsl */ `${HEAD}
in vec2 vP; flat in vec2 vHalf; flat in float vBlur; flat in float vA0; in vec2 vOn;
uniform vec2 uPlateHalf;
out vec4 o;
void main(){
  if (any(greaterThan(abs(vOn), uPlateHalf - 1.))) discard;
  vec2 e = smoothstep(vHalf + vBlur, vHalf - vBlur, abs(vP));
  o = vec4(0., 0., 0., e.x * e.y * vA0);
}`;

/** Assembly-diagram guide lines from each slab down to its socket. */
export const LINE_VS = /* glsl */ `${HEAD}
layout(location=0) in vec4 aPos;  // xyz, along
out float vT;
void main(){ vT = aPos.w; gl_Position = project(uBoard * aPos.xyz); }`;

export const LINE_FS = /* glsl */ `${HEAD}
in float vT; uniform float uAlpha; out vec4 o;
void main(){ float a = uAlpha * step(.45, fract(vT / 9.)); o = vec4(GREEN * a, a); }`;
