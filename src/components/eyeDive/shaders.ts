import { AVATAR } from "./avatar";
import { TL } from "./timeline";

const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

/**
 * `release` decides when each spot of a word breaks off (or lands). The text
 * shader and the particle shader both call it, which is what makes a letter
 * erode at precisely the place its particles are leaving from.
 */
const COMMON = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
#define PI 3.14159265
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u);
  return mix(mix(hash(i), hash(i + vec2(1,0)), u.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), u.x), u.y);
}
float fbm(vec2 p){ return vnoise(p) * .55 + vnoise(p * 2.1 + 7.) * .3 + vnoise(p * 4.3 + 19.) * .15; }
// p: css px from the text centre, size: css px
float release(vec2 p, vec2 size){
  float sweep = p.x / size.x + .5 + (p.y / size.y) * .18;
  return clamp(sweep * .62 + fbm(p / 26. + 40.) * .46 - .06, 0., 1.);
}
float ease(float t){ return t * t * t * (t * (t * 6. - 15.) + 10.); }
const vec3 INK = vec3(.039, .043, .039);
const vec3 CREAM = vec3(.957, .945, .918);
const vec3 GREEN = vec3(.482, .769, .498);
`;

export const PARTICLE_VS = /* glsl */ `${COMMON}
layout(location=0) in vec2 aSrc;
layout(location=1) in vec4 aFace;
layout(location=2) in vec3 aDst;
layout(location=3) in vec4 aSeed;

uniform int uMode;            // 0: words -> face, 1: tunnel -> words
uniform float uP, uTime, uDpr, uTrail;
uniform vec2 uRes;
uniform vec2 uSrcC, uSrcSize, uDstC, uDstSize;
uniform float uSrcDot, uFaceDot, uDstDot;
uniform float uFaceS;
uniform vec2 uRot, uGaze;
uniform float uCam, uZoom;
uniform vec2 uFocus, uFocusTo;
uniform vec3 uPointer;

out vec4 vColor;
out float vGlyph;
out float vSoft;

void cull(){ gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 0.; vColor = vec4(0.); vGlyph = -1.; vSoft = 0.; }

void main(){
  vec2 scr; float size; float alpha = 1.; vec3 col; vGlyph = -1.; vSoft = 0.;

  if (uMode == 0) {
    float start = mix(${f(TL.erodeStart)}, ${f(TL.erodeEnd)}, release(aSrc, uSrcSize)) - aSeed.x * .006;
    float t = clamp((uP - start) / (${f(TL.flight)} * (.72 + .5 * aSeed.y)), 0., 1.);
    if (t <= 0.) { cull(); return; }
    float e = ease(t), b = sin(PI * t);

    // the head: inflated drawing, turned by the pointer
    vec3 h = aFace.xyz * uFaceS;
    if (aFace.w > .5) h.xy += uGaze * uFaceS;
    h.xy += vec2(sin(uTime * 1.3 + aSeed.x * 40.), cos(uTime * 1.1 + aSeed.y * 40.)) * .35;
    h = vec3(h.x * cos(uRot.x) + h.z * sin(uRot.x), h.y, h.z * cos(uRot.x) - h.x * sin(uRot.x));
    h = vec3(h.x, h.y * cos(uRot.y) - h.z * sin(uRot.y), h.z * cos(uRot.y) + h.y * sin(uRot.y));

    vec3 pos = mix(vec3(aSrc + uSrcC, 0.), h, e);

    // flight: a slow vortex, folded by layered sines, a few grains thrown at the lens
    float a = b * (1.1 + aSeed.z * 1.5);
    vec2 c = pos.xy; 
    pos.xy = mix(pos.xy, vec2(c.x * cos(a) - c.y * sin(a) * .7, c.x * sin(a) * .7 + c.y * cos(a)), .75);
    vec3 q = vec3(pos.xy / uRes.y * 5., uTime * .12);
    pos.x += sin(q.y * 1.7 + q.z + aSeed.w * 2.5) * b * uRes.y * .13;
    pos.y += (cos(q.x * 1.4 - q.z + aSeed.z * 2.5) * .15 - .05) * b * uRes.y;
    pos.z += b * (pow(aSeed.w, 7.) * 1.0 + (aSeed.x - .5) * .5) * uCam;

    float k = uCam / max(uCam - pos.z, uCam * .06);
    scr = pos.xy * k;

    // the cursor parts the dust
    vec2 away = scr - uPointer.xy;
    float push = uPointer.z * exp(-dot(away, away) / 8100.) * (b * 70. + e * 16. * (1. - step(.5, aFace.w)));
    scr += normalize(away + .001) * push * min(1., uP * 20.);

    scr = (scr - uFocus) * uZoom + uFocusTo;
    size = mix(uSrcDot, uFaceDot, e) * k * pow(uZoom, .82);

    // depth of field: near grains go big and faint
    vSoft = clamp((k - 1.5) * .5, 0., 1.);
    alpha = mix(1., .22, vSoft) * (1. - smoothstep(10., 30., uZoom));

    vec3 kind = aFace.w > 1.5 ? INK : aFace.w > .5 ? mix(GREEN * .62, GREEN, aSeed.z) : INK;
    // a pulse of green runs through the cloud mid-flight
    col = mix(mix(INK, kind, smoothstep(.55, .95, t)), GREEN * .9, b * step(.86, aSeed.y));
  } else {
    float land = mix(${f(TL.landStart)}, ${f(TL.landEnd)}, release(aDst.xy, uDstSize)) + aSeed.x * .005;
    float t = clamp((uP - land + ${f(TL.landing)}) / ${f(TL.landing)}, 0., 1.);
    if (uP > land + .012 || (uTrail > 0. && t > .6)) { cull(); return; }
    float e = ease(t), b = sin(PI * t);

    // tunnel: particles stream towards the lens as you scroll
    float z = fract(aSeed.z - min(uP, land - ${f(TL.landing)} * .6) * 4.) + uTrail * (.004 + .012 * aSeed.x);
    // grains bunch into spiral arms, so the depth of the tunnel can be read
    float arm = floor(aSeed.x * 9.) / 9.;
    float stray = fract(aSeed.x * 9.) - .5;
    float ang = (arm + stray * mix(.11, .035, step(.35, aSeed.y))) * PI * 2. + uTime * .05 + z * 3.4 + uP * 2.5;
    float rad = (.22 + .75 * aSeed.w * aSeed.w) * uRes.y;
    float k = .22 / (z + .015);
    vec2 tun = vec2(cos(ang), sin(ang)) * rad * k;
    float far = length(tun), lim = length(uRes) * (.35 + .45 * aSeed.x);
    float tunA = smoothstep(1., .55, z) * smoothstep(.0, .04, z);
    vec2 orbit = far > lim ? tun * lim / far : tun;

    vec2 dst = aDst.xy + uDstC;
    scr = mix(t > 0. ? mix(tun, orbit, min(1., t * 6.)) : tun, dst, e);
    float sw = b * (1. - e) * 1.6;
    vec2 rel = scr - dst;
    scr = dst + vec2(rel.x * cos(sw) - rel.y * sin(sw), rel.x * sin(sw) + rel.y * cos(sw));

    float tunSize = clamp(1.3 * k, .7, 9.);
    bool glyph = aSeed.y > .965;
    if (glyph) tunSize = clamp(13. * k, 1., 46.);
    size = mix(tunSize, uDstDot, e);
    if (glyph) vGlyph = floor(fract(aSeed.y * 91.7) * 16.);
    alpha = mix(tunA * (glyph ? .85 : .7), 1., e) * (uTrail > 0. ? (glyph ? 0. : .5 * (1. - uTrail / 7.)) * (1. - e) : 1.);
    vec3 tint = aSeed.w > .7 ? GREEN : CREAM;
    col = mix(tint, mix(CREAM, GREEN, aDst.z), e);
  }

  if (alpha < .01) { cull(); return; }
  // sub-pixel dots fade instead of flickering
  float px = size * uDpr;
  if (px < 1.) { alpha *= px; px = 1.; }
  gl_Position = vec4(scr / (uRes * .5) * vec2(1., -1.), 0., 1.);
  gl_PointSize = px + 1.;
  if (px < 7.) vGlyph = -1.;
  vColor = vec4(col, alpha);
}`;

export const PARTICLE_FS = /* glsl */ `${COMMON}
in vec4 vColor; in float vGlyph; in float vSoft;
uniform int uMode;
uniform sampler2D uAtlas;
uniform float uDpr;
uniform vec2 uRes, uFocusTo;
uniform float uPupilPx;
out vec4 o;
void main(){
  float a;
  if (vGlyph >= 0.) {
    vec2 cell = vec2(mod(vGlyph, 4.), floor(vGlyph / 4.));
    a = texture(uAtlas, (cell + gl_PointCoord) / 4.).a;
  } else {
    float d = length(gl_PointCoord - .5);
    a = smoothstep(.5, mix(.5 - max(fwidth(d), .02) * 1.4, .1, vSoft), d);
  }
  if (uMode == 1) {
    // before the pupil fills the screen, the tunnel only exists inside it
    vec2 s = vec2(gl_FragCoord.x, uRes.y * uDpr - gl_FragCoord.y) / uDpr - uRes * .5;
    a *= smoothstep(uPupilPx, uPupilPx * .82, length(s - uFocusTo));
  }
  a *= vColor.a;
  o = vec4(vColor.rgb * a, a);
}`;

export const QUAD_VS = /* glsl */ `${COMMON}
layout(location=0) in vec2 aPos;  // -.5..5
uniform vec2 uRes, uCenter, uSize;
out vec2 vP;
void main(){
  vP = aPos * uSize;
  gl_Position = vec4((vP + uCenter) / (uRes * .5) * vec2(1., -1.), 0., 1.);
}`;

export const TEXT_FS = /* glsl */ `${COMMON}
in vec2 vP;
uniform sampler2D uTex;
uniform vec2 uSize;
uniform float uP;
uniform int uMode;
out vec4 o;
void main(){
  vec4 c = texture(uTex, vP / uSize + .5);
  float r = release(vP, uSize);
  if (uMode == 0) {
    float at = mix(${f(TL.erodeStart)}, ${f(TL.erodeEnd)}, r);
    c *= smoothstep(-.001, .003, at - uP);
  } else {
    float at = mix(${f(TL.landStart)}, ${f(TL.landEnd)}, r);
    float age = uP - at;
    c *= smoothstep(-.001, .008, age);
    // freshly landed pixels are still hot
    c.rgb = mix(c.rgb, GREEN * c.a, smoothstep(.022, .0, age) * .8);
  }
  o = c;
}`;

export const EYE_FS = /* glsl */ `${COMMON}
in vec2 vP;
uniform vec2 uFocusTo;
uniform float uScale;   // css px per portrait px
uniform float uDilate, uAlpha, uOpen;
out vec4 o;
void main(){
  vec2 q = (vP - uFocusTo) / uScale;
  float r = length(q), aa = 1.2 / uScale;
  vec2 d = q / max(r, .001);
  const float R = ${f(AVATAR.irisRadius)};
  float P = ${f(AVATAR.pupilRadius)} * uDilate;
  if (r > R + 2.) { o = vec4(0.); return; }

  float x = clamp((r - P) / (R - P), 0., 1.);   // 0 pupil edge, 1 rim
  // fibres: stretched along the radius, sampled on the circle so there is no seam
  vec2 warp = d + (fbm(d * 5. + r * .12) - .5) * .16;
  float fine = fbm(warp * 34. + x * 1.3);
  float broad = fbm(warp * 11. - x * 1.8 + 9.);
  float crypt = smoothstep(.62, .8, fbm(warp * 7. + vec2(x * 3.2, 4.)));
  float collar = P + (R - P) * (.30 + .10 * (fbm(d * 6. + 3.) - .5));

  vec3 deep = vec3(.035, .13, .075), mid = vec3(.16, .42, .24), lite = vec3(.72, .95, .70);
  vec3 col = mix(deep, mid, smoothstep(.25, .7, broad));
  col = mix(col, GREEN, smoothstep(.42, .72, fine) * .85);
  col = mix(col, lite, smoothstep(.60, .84, fine) * (1. - x) * .9);
  col *= 1. - crypt * .55;
  col += vec3(.55, .62, .30) * smoothstep(3.4, .0, abs(r - collar)) * fine * .55;
  col *= mix(.45, 1., smoothstep(0., .16, x));       // shadow round the pupil
  col *= 1. - smoothstep(.72, 1., x) * .88;          // limbal ring

  float edge = P + (fbm(d * 9.) - .5) * 1.1;
  col = mix(INK, col, smoothstep(edge - aa, edge + aa + .35, r));

  // catch-light: a window, bent over the cornea
  vec2 g = (q - vec2(${f(AVATAR.glint.x)}, ${f(AVATAR.glint.y)})) / ${f(AVATAR.glint.r)};
  g += g.yx * .16;
  vec2 w = abs(g) - .62;
  float win = smoothstep(.22, .0, max(w.x, w.y)) * smoothstep(.02, .09, min(abs(g.x), abs(g.y)));
  col = mix(col, vec3(1.), win * .92 * (1. - smoothstep(1.15, 1.7, uDilate)));

  // tucked under the upper lid, which opens wide as we fall in
  float lid = -28. - .12 * q.x + .008 * q.x * q.x - uOpen * 60.;
  float under = smoothstep(lid - aa, lid + aa, q.y);
  col *= mix(1., smoothstep(lid - 2., lid + 9., q.y), .55);

  float a = smoothstep(R + aa, R - aa, r) * uAlpha * under;
  o = vec4(col * a, a);
}`;
