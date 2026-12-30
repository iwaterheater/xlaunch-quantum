// GLSL for the launch computer, lit like a product photograph. An opaque pass draws every box and cylinder (instanced)
// with metal and roughness, a studio to reflect, soft sun shadows and ambient occlusion read from a height map of the
// board; the rocket has a pass of its own. The glass case is laid over them in two passes (what it lets through, then
// what it reflects), then bloom and a lens pass: depth of field, a touch of chromatic aberration, tone map and grain.

export const HEAD = "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2DShadow;\nprecision highp sampler2DArray;\n";

/** Material ids, shared with the scene builder. */
export const MAT = {
  BOARD: 0, // solder mask; copper, gold pads and silkscreen come from the board print
  SUBSTRATE: 1, // the processor's package substrate
  BODY: 2, // its anodised housing
  FIN: 3, // bare aluminium
  LID: 4, // nickel-plated heat spreader
  TRACE: 5, // bare silver
  BLOCK: 6, // black epoxy of a chip, laser marked on top
  DECAL: 7, // the housing face with the inscription (sign.ts)
  EMIT: 8, // milky LED lens, lit by its emission
  VIA: 9, // plated ring
  GLASS: 10,
  PIN: 11, // tinned leads and end caps
  CERAMIC: 12, // capacitor body
  FERRITE: 13, // choke
  CAP: 14, // capacitor can: sleeve, bare top with its vent
  PLASTIC: 15, // connector housing
  STEEL: 16, // polished rims
  HOLE: 17, // a drilled hole, dark
} as const;
export const MAT_COUNT = 18;
/** How many token chips the board has: each may show a picture on its top. */
export const CHIPS = 12;
/** The inscription on the processor's side changes in small cells: so many across and down. */
export const SIGN_CELLS = [160, 40] as const;
/** When each cell gives up the old words and when it gets the new ones, in seconds: the plate and the points that fly
 *  between the two (sign.ts) keep the same time. */
const SIGN_TIME = `
uniform vec4 uSignAt; // the old words go: from, across the plate; the new ones come: from, across the plate
float cellRand(vec2 c){ return fract(sin(dot(c, vec2(41.31, 289.17)))*24634.6345); }
vec2 cellOf(vec2 uv){ return floor(uv*vec2(${SIGN_CELLS[0]}.0, ${SIGN_CELLS[1]}.0)); }
float goesAt(vec2 uv){ return uSignAt.x + uSignAt.y*uv.x + 0.12*cellRand(cellOf(uv)); }
float comesAt(vec2 uv){ return uSignAt.z + uSignAt.w*uv.x + 0.12*cellRand(cellOf(uv) + 7.0); }
`;

const INSTANCE = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec3 iC;
layout(location=3) in vec3 iX;
layout(location=4) in vec3 iY;
layout(location=5) in vec3 iZ;
layout(location=6) in vec2 iM;
layout(location=7) in vec4 iE;
`;

export const MAIN_VS =
  HEAD +
  INSTANCE +
  `
uniform mat4 uVP;
out vec3 vW; out vec3 vLoc; out vec3 vLN; out vec4 vE;
flat out vec3 vAx; flat out vec3 vAy; flat out vec3 vAz; flat out vec3 vHalf; flat out vec2 vM;
void main(){
  vec3 W = iC + iX*aPos.x + iY*aPos.y + iZ*aPos.z;
  vW = W; vLoc = aPos; vLN = aNrm; vE = iE; vM = iM;
  vHalf = vec3(length(iX), length(iY), length(iZ));
  vAx = iX/vHalf.x; vAy = iY/vHalf.y; vAz = iZ/vHalf.z;
  gl_Position = uVP*vec4(W, 1.0);
}`;

const VARYINGS = `
in vec3 vW; in vec3 vLoc; in vec3 vLN; in vec4 vE;
flat in vec3 vAx; flat in vec3 vAy; flat in vec3 vAz; flat in vec3 vHalf; flat in vec2 vM;
`;

// the studio the metal and glass reflect: a dim room, a big key softbox overhead, a lime gelled light behind and a cool
// strip to one side. Softboxes are brighter in the middle and fall off to their edges, as real ones do.
export const ENV = `
uniform vec3 uEnvSky, uEnvGnd, uBox1Dir, uBox1, uBox2Dir, uBox2, uStripN, uStrip;
vec3 env(vec3 R, float rough){
  vec3 c = mix(uEnvGnd, uEnvSky, smoothstep(-0.3, 0.8, R.y));
  float w = rough*rough;
  float k = (1.0 - rough*0.85)*(1.0 - rough*0.85);
  float d1 = dot(R, uBox1Dir), d2 = dot(R, uBox2Dir);
  c += uBox1*(smoothstep(0.95 - w, 0.982 - w*0.5, d1)*0.7 + smoothstep(0.975 - w, 0.996 - w*0.4, d1)*0.5)*k;
  c += uBox2*smoothstep(0.955 - w, 0.99 - w*0.5, d2)*k;
  c += uStrip*(1.0 - smoothstep(0.0, 0.03 + w*0.5, abs(dot(R, uStripN))))*smoothstep(0.02, 0.45, R.y)*(1.0 - smoothstep(0.7, 0.95, R.y))*k;
  return c;
}`;

const NOISE = `
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);
  return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

export const MAIN_FS =
  HEAD +
  VARYINGS +
  ENV +
  NOISE +
  `
uniform int uKind;                       // 0 box, 1 cylinder
uniform vec3 uCam;
uniform vec3 uAlb[${MAT_COUNT}]; uniform vec2 uMR[${MAT_COUNT}];
uniform vec3 uSunDir, uSunCol, uSkyAmb, uGndAmb, uFog, uInk, uCu;
uniform float uFogNear, uFogFar, uPoolR, uPoolK, uAOK;
uniform sampler2DShadow uShadow; uniform mat4 uShadowVP;
uniform sampler2D uHeight; uniform mat4 uHeightVP; uniform vec2 uHeightRange; // depth 0..1 maps to y top..bottom
uniform sampler2D uPrint; uniform float uPrintR;
uniform sampler2D uDecal; uniform vec3 uDecalA, uDecalB;
// the inscription: two layers of words and one of digits; which layer is written now, seconds into a change, and which
// kind of change it is (0: none, 1 and 2: point by point, 3: a plain fade)
uniform sampler2DArray uSignTex; uniform vec3 uSign;
${SIGN_TIME}
uniform vec4 uPL[8]; uniform vec3 uPLc[8]; uniform int uNPL;
// the pictures on the token chips: per chip how lit it is, how far down the light has swept, whether it stays open above
// and below that, and its extra brightness; then the colour of the sweep
uniform sampler2DArray uFaces; uniform vec4 uFace[${CHIPS}]; uniform vec3 uFaceCol[${CHIPS}]; uniform float uExposure, uFocus;
out vec4 o;
const float PI = 3.14159265;

// soft sun shadow: a rotated Poisson disc, wider than one texel, so edges fall off as under a big light
const vec2 POI[12] = vec2[](vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621),
  vec2(0.962, -0.195), vec2(0.473, -0.480), vec2(0.519, 0.767), vec2(0.185, -0.893), vec2(0.507, 0.064),
  vec2(0.896, 0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598));
float shadowAt(vec3 P, vec3 N, float rot){
  vec4 s = uShadowVP*vec4(P + N*0.025, 1.0);
  vec3 p = s.xyz/s.w*0.5 + 0.5;
  if(p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  vec2 tx = 1.0/vec2(textureSize(uShadow, 0));
  float c = cos(rot), si = sin(rot);
  mat2 m = mat2(c, si, -si, c);
  float sum = 0.0;
  for(int i = 0; i < 12; i++) sum += texture(uShadow, vec3(p.xy + m*POI[i]*tx*2.6, p.z - 0.0006));
  return sum/12.0;
}

// ambient occlusion from the board's height map: whatever stands higher than this point close by shades it,
// the more the nearer. Samples behind a wall the point faces away from do not count.
float aoAt(vec3 P, vec3 N, float rot){
  vec4 s = uHeightVP*vec4(P, 1.0);
  vec2 uv = s.xy*0.5 + 0.5;
  if(uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 1.0;
  float occ = 0.0, wsum = 0.0;
  for(int i = 0; i < 12; i++){
    float fi = float(i) + 0.5;
    float r = 0.08 + 1.5*fi*fi/144.0;
    float an = fi*2.39996 + rot;
    vec2 d = vec2(cos(an), sin(an));
    if(dot(d, N.xz) < -0.2) continue;
    vec3 Q = P + vec3(d.x, 0.0, d.y)*r;
    vec4 q = uHeightVP*vec4(Q, 1.0);
    float depth = texture(uHeight, q.xy*0.5 + 0.5).r;
    float hy = mix(uHeightRange.x, uHeightRange.y, depth);
    float w = 1.0/(1.0 + r);
    occ += clamp((hy - P.y - 0.02)/(r*1.1), 0.0, 1.0)*w;
    wsum += w;
  }
  return 1.0 - uAOK*occ/max(wsum, 1e-3);
}

// the scene light that the lens pass turns back into exactly this colour
vec3 unlens(vec3 c){
  vec3 y = min(pow(c, vec3(2.2)), vec3(0.93)), a = 2.43*y - 2.51, b = 0.59*y - 0.03;
  return (-b - sqrt(max(b*b - 0.56*a*y, 0.0)))/(2.0*a)/uExposure;
}

void main(){
  int m = int(vM.x + 0.5);
  float seed = vM.y;
  vec3 alb = uAlb[m]; float metal = uMR[m].x, rough = uMR[m].y;
  vec3 emit = vE.rgb;
  float rot = ign(gl_FragCoord.xy)*6.2831;

  // edges are not knife sharp: near an edge the normal rolls over, so every edge catches a line of light
  vec3 n = vLN;
  if(uKind == 0){
    vec3 a = abs(vLN);
    vec3 d = (1.0 - abs(vLoc))*vHalf;
    vec3 b = min(vec3(0.035), vHalf*0.5);
    n += (1.0 - a)*(1.0 - smoothstep(vec3(0.0), b, d))*sign(vLoc)*1.3;
  } else if(uKind == 1){
    float r = length(vLoc.xz);
    if(abs(vLN.y) > 0.5){
      float d = (1.0 - r)*vHalf.x;
      n.xz += (vLoc.xz/max(r, 1e-3))*(1.0 - smoothstep(0.0, min(0.04, vHalf.x*0.5), d))*1.3;
    } else if(vHalf.y > 0.08){
      // (short pieces, like the segments of a ring, are left smooth, or the ring would look knurled)
      float d = (1.0 - abs(vLoc.y))*vHalf.y;
      n.y += sign(vLoc.y)*(1.0 - smoothstep(0.0, min(0.04, vHalf.y*0.5), d))*1.3;
    }
  }
  vec3 N = normalize(mat3(vAx, vAy, vAz)*normalize(n));
  vec3 V = normalize(uCam - vW);
  float dist = length(uCam - vW);
  vec2 top = vLoc.xz*vHalf.xz; // world units across a top face

  if(m == ${MAT.BOARD}){
    // the print: R silkscreen ink, G copper under the mask, B bare plated pads
    vec2 uv = vW.xz/(2.0*uPrintR) + 0.5;
    if(uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0){
      vec4 pr = texture(uPrint, uv);
      vec2 tx = 1.0/vec2(textureSize(uPrint, 0));
      float gx = texture(uPrint, uv + vec2(tx.x, 0.0)).g - texture(uPrint, uv - vec2(tx.x, 0.0)).g;
      float gz = texture(uPrint, uv + vec2(0.0, tx.y)).g - texture(uPrint, uv - vec2(0.0, tx.y)).g;
      N = normalize(N - vec3(gx, 0.0, gz)*0.45);
      alb = mix(alb, uCu, pr.g);
      rough = mix(rough, rough*0.75, pr.g);
      alb = mix(alb, uAlb[${MAT.TRACE}], pr.b); metal = mix(metal, 1.0, pr.b); rough = mix(rough, 0.32, pr.b);
      alb = mix(alb, uInk, pr.r); rough = mix(rough, 0.8, pr.r); metal *= 1.0 - pr.r;
    }
    // the mask is not perfectly even
    vec2 mq = mat2(0.8, 0.6, -0.6, 0.8)*vW.xz;
    alb *= 0.94 + 0.08*n2(mq*0.35) + 0.04*n2(mq*1.7 + 3.0);
    rough *= 0.92 + 0.16*n2(mq*0.9 + 7.0);
  }
  if(m == ${MAT.BLOCK} && vLN.y > 0.5 && min(vHalf.x, vHalf.z) > 0.35){
    // laser marking on a chip: the pin-1 dimple and three lines of type, lighter and matte
    vec2 h = vHalf.xz;
    float dimple = 1.0 - smoothstep(0.07, 0.09, length(top - (-h + vec2(0.26))));
    float ink = 0.0;
    for(int i = 0; i < 3; i++){
      float fi = float(i);
      float y = (fi - 1.0)*0.24*min(1.0, h.y);
      float lineH = (i == 0 ? 0.075 : 0.05)*min(1.0, h.y*1.2);
      float x0 = -h.x*0.55, x1 = h.x*(0.25 + 0.3*fract(seed*7.0 + fi*0.37));
      float row = step(abs(top.y - y), lineH)*step(x0, top.x)*step(top.x, x1);
      float ch = step(0.22, fract(top.x*(i == 0 ? 5.0 : 7.5) + fi*0.31))*step(0.18, h2(floor(vec2(top.x*(i == 0 ? 5.0 : 7.5), fi + seed*13.0))));
      ink = max(ink, row*ch);
    }
    alb = mix(alb, alb*4.0 + 0.03, ink*0.8);
    rough = mix(rough, 0.85, ink);
    alb *= 1.0 - dimple*0.4; rough = mix(rough, 0.2, dimple);
  }
  if(m == ${MAT.LID} || m == ${MAT.FIN} || m == ${MAT.BODY}){
    // brushed metal: fine streaks along one direction, faded out where they would be finer than a pixel
    vec2 q = abs(vLN.y) > 0.5 ? vW.xz : vec2(vW.x + vW.z, vW.y);
    float fq = 40.0;
    float fade = 1.0 - smoothstep(0.15, 0.5, fwidth(q.y)*fq);
    float s = mix(0.5, n2(vec2(q.x*0.8, q.y*fq))*0.65 + n2(vec2(q.x*2.1, q.y*fq*2.3))*0.35, fade);
    rough = clamp(rough + (s - 0.5)*0.1, 0.05, 1.0);
    alb *= 0.97 + 0.06*s;
  }
  if(m == ${MAT.LID} && vLN.y > 0.5 && vHalf.x > 4.0){
    // the processor's lid, laser marked: the marking is darker and matte on the polished nickel
    float a = texture(uDecal, vLoc.xz*0.5 + 0.5).a;
    alb *= 1.0 - a*0.55;
    rough = mix(rough, 0.55, a);
  }
  if(m == ${MAT.CAP}){
    // a capacitor can: a dark sleeve with a pale stripe and a bare top with its scored vent
    if(vLN.y > 0.5){
      float r = length(vLoc.xz);
      float vent = (1.0 - smoothstep(0.02, 0.05, min(abs(top.x), abs(top.y))))*step(r, 0.72);
      alb = mix(vec3(0.62, 0.62, 0.64), vec3(0.15), vent); metal = 1.0 - vent*0.6; rough = 0.3 + vent*0.3;
      alb *= 1.0 - 0.25*smoothstep(0.85, 1.0, r);
    } else if(vLoc.y < 0.88){
      float an = atan(vLoc.z, vLoc.x);
      float stripe = 1.0 - smoothstep(0.2, 0.26, abs(an - 2.2));
      alb = mix(alb, vec3(0.5, 0.5, 0.52), stripe);
    } else {
      alb = vec3(0.62, 0.62, 0.64); metal = 1.0; rough = 0.3;
    }
  }
  if(m == ${MAT.FERRITE} && vLN.y > 0.5){
    // printed value on a choke
    float t = step(abs(top.y), 0.07)*step(abs(top.x), 0.18)*step(0.3, fract(top.x*9.0));
    alb = mix(alb, vec3(0.5), t*0.7);
  }
  float lit = 0.0; // how much of this point is a picture or words, which the lens keeps sharp
  if(m == ${MAT.DECAL} && vLN.z > 0.5){
    // the inscription, cut through the anodising and backlit, as logos on hardware are: frosted, light behind
    vec2 uv = vec2(vLoc.x, -vLoc.y)*0.5 + 0.5;
    vec2 ink = texture(uSignTex, vec3(uv, uSign.x)).rg; // where there is ink, and how much of it is white
    float t = uSign.y, hot = 0.0, code = 0.0;
    if(uSign.z > 0.5){
      vec2 next = texture(uSignTex, vec3(uv, 1.0 - uSign.x)).rg;
      if(uSign.z > 2.5) ink = mix(ink, next, smoothstep(0.0, 0.6, t));
      else {
        float a = goesAt(uv), b = comesAt(uv);
        float gone = smoothstep(a, a + 0.05, t), come = smoothstep(b, b + 0.05, t);
        // in between, the digits of a signature
        vec2 g = uv*vec2(26.0, 4.0), at = floor(g), f = g - at;
        float tick = floor(t*13.0 + cellRand(at)*6.0);
        float digit = floor(cellRand(at + tick*1.37)*16.0);
        code = textureGrad(uSignTex, vec3((digit + f.x)/16.0, mix(0.34, 0.66, f.y), 2.0), dFdx(uv)*vec2(1.625, 1.28), dFdy(uv)*vec2(1.625, 1.28)).r;
        code *= gone*(1.0 - come)*(0.18 + 0.9*pow(cellRand(at - tick*0.71), 4.0));
        hot = (1.0 - gone)*smoothstep(a - 0.16, a, t)*0.5 + come*exp(-(t - b)/0.24);
        ink = ink*(1.0 - gone) + next*come;
        // and the light that writes: a bar across the plate
        float bar = (t - uSignAt.z - 0.06 - uSignAt.w*uv.x)/0.035;
        code += 0.8*exp(-bar*bar);
      }
    }
    lit = min(1.0, ink.r + code);
    alb = mix(alb, vec3(0.55), ink.r); metal *= 1.0 - ink.r; rough = mix(rough, 0.6, ink.r);
    vec3 lime = mix(uDecalA, uDecalB, smoothstep(0.1, 0.9, uv.x + uv.y*0.3));
    vec3 white = vec3(0.95, 1.0, 0.86)*max(uDecalB.g, 0.0)*1.15;
    emit += (lime*(ink.r - ink.g) + white*ink.g)*(1.0 + hot*3.5) + white*ink.r*hot*1.5 + mix(lime, white, 0.35)*code*1.2;
  }

  // a token's chip while the token trades: its top is a small display with the logo and the trade, swept on from the top
  int chip = int(vE.a + 0.5) - 1;
  if(chip >= 0 && vLN.y > 0.5){
    vec4 f = uFace[chip];
    vec2 uv = vLoc.xz*0.5 + 0.5;
    vec4 px = texture(uFaces, vec3(uv, float(chip)));
    lit = px.a*f.x*max(f.z, 1.0 - smoothstep(f.y - 0.03, f.y, uv.y));
    float beam = (uv.y - f.y)/0.04;
    alb = mix(alb, vec3(0.012), lit); metal *= 1.0 - lit; rough = mix(rough, 0.2, lit);
    emit += unlens(px.rgb/max(px.a, 1e-3))*lit*(1.0 + f.w) + uFaceCol[chip]*px.a*f.x*exp(-beam*beam)*3.0;
  }

  float sh = shadowAt(vW, N, rot);
  float ao = aoAt(vW + N*0.02, N, rot);
  alb *= 1.0 + (seed - 0.5)*0.08;
  vec3 F0 = mix(vec3(0.04), alb, metal);
  vec3 dif = alb*(1.0 - metal);
  float ndv = clamp(dot(N, V), 1e-3, 1.0);
  vec3 L = uSunDir, H = normalize(L + V);
  float ndl = max(dot(N, L), 0.0), ndh = max(dot(N, H), 0.0), vdh = max(dot(V, H), 0.0);
  float a = max(rough*rough, 0.002), a2 = a*a;
  float dd = ndh*ndh*(a2 - 1.0) + 1.0;
  float D = a2/(PI*dd*dd);
  float k = a*0.5;
  float G = 1.0/((ndl*(1.0 - k) + k)*(ndv*(1.0 - k) + k));
  vec3 F = F0 + (1.0 - F0)*pow(1.0 - vdh, 5.0);
  vec3 col = (dif/PI*(1.0 - F) + D*G*0.25*F)*uSunCol*ndl*sh;
  col += dif*mix(uGndAmb, uSkyAmb, N.y*0.5 + 0.5)*ao;
  vec3 R = reflect(-V, N);
  vec3 Fe = F0 + (max(vec3(1.0 - rough), F0) - F0)*pow(1.0 - ndv, 5.0);
  col += env(R, rough)*Fe*mix(0.35, 1.0, sh)*mix(1.0, ao, 0.8);
  for(int i = 0; i < 8; i++){
    if(i >= uNPL) break;
    vec3 Lp = uPL[i].xyz - vW; float d2 = dot(Lp, Lp), rr = uPL[i].w*uPL[i].w;
    float att = max(0.0, 1.0 - d2/(9.0*rr))/(1.0 + d2/rr);
    vec3 l = Lp*inversesqrt(d2); float nl = max(dot(N, l), 0.0);
    vec3 hp = normalize(l + V);
    float dp = max(dot(N, hp), 0.0);
    float dq = dp*dp*(a2 - 1.0) + 1.0;
    col += uPLc[i]*att*nl*(dif/PI + F0*min(a2/(PI*dq*dq), 40.0)*0.25);
  }
  if(m == ${MAT.BOARD}){
    float r = length(vW.xz);
    col *= mix(uPoolK, 1.0, exp(-r*r/(uPoolR*uPoolR)));
  }
  col += emit;
  col = mix(col, uFog, smoothstep(uFogNear, uFogFar, dist));
  // a lit chip is in focus wherever it stands
  o = vec4(col, mix(dist, uFocus, lit));
}`;

/**
 * The glass case, drawn twice per face: first what it lets through (multiplied over the scene: a little lost at
 * each surface, more at a grazing angle, and green-grey through its thick edges), then what it reflects, added.
 */
export const GLASS_FS =
  HEAD +
  VARYINGS +
  ENV +
  `
uniform vec3 uCam, uGlow; uniform float uBaseY, uTop, uPass, uEdge;
out vec4 o;
void main(){
  if(vLN.y < -0.5) discard; // the case stands in its frame on the lid: no bottom face
  vec3 N = normalize(mat3(vAx, vAy, vAz)*vLN);
  if(!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCam - vW);
  float ndv = abs(dot(N, V));
  float F = 0.04 + 0.96*pow(1.0 - ndv, 5.0);
  // how near the face's edge: the panes' polished edges, seen end on, are thick glass
  vec3 d = (1.0 - abs(vLoc))*vHalf;
  vec3 msk = vec3(1.0) - abs(vLN);
  float e = min(d.x + (1.0 - msk.x)*9.0, min(d.y + (1.0 - msk.y)*9.0, d.z + (1.0 - msk.z)*9.0));
  float edge = 1.0 - smoothstep(uEdge*0.6, uEdge, e);
  if(uPass < 0.5){
    vec3 T = vec3(0.975, 0.99, 0.985)*(1.0 - F);
    T = mix(T, vec3(0.42, 0.6, 0.56), edge);
    o = vec4(T, 1.0);
    return;
  }
  // the top pane is coated against reflections, or the rocket would hide behind the softbox in it
  vec3 refl = env(reflect(-V, N), 0.03)*F*(vLN.y > 0.5 ? 0.3 : 1.0);
  // the edges carry light along the pane: a bright line with the glass's own green cast
  refl += edge*(vec3(0.05, 0.075, 0.07) + env(reflect(-V, N), 0.25)*0.35);
  float h = clamp((vW.y - uBaseY)/(uTop - uBaseY), 0.0, 1.0);
  refl += uGlow*exp(-h*9.0)*(0.05 + edge*0.6);
  o = vec4(refl, 0.0);
}`;

export const SHADOW_VS =
  HEAD +
  INSTANCE +
  `
uniform mat4 uVP;
void main(){ gl_Position = uVP*vec4(iC + iX*aPos.x + iY*aPos.y + iZ*aPos.z, 1.0); }`;

export const SHADOW_FS = HEAD + "void main(){}";

// points of light: the signal heads running along the traces, the rocket's flames and its sparks
export const SPRITE_VS =
  HEAD +
  `
layout(location=0) in vec3 aP; layout(location=1) in vec4 aC;
uniform mat4 uVP; uniform float uPxs;
out vec3 vC;
void main(){ gl_Position = uVP*vec4(aP, 1.0); gl_PointSize = clamp(aC.w*uPxs/gl_Position.w, 1.5, 64.0); vC = aC.rgb; }`;

export const SPRITE_FS =
  HEAD +
  `
in vec3 vC; out vec4 o;
void main(){ float d = length(gl_PointCoord - 0.5)*2.0; float a = exp(-d*d*6.0)*(1.0 - smoothstep(0.7, 1.0, d)); o = vec4(vC*a, 0.0); }`;

/** The points the words come apart into (sign.ts): each leaves its cell of the plate, finds its place in the lattice,
 *  known only up to an error that shrinks, and falls onto its cell of the new words. */
export const LATTICE_VS =
  HEAD +
  SIGN_TIME +
  `
layout(location=0) in vec2 aFrom; layout(location=1) in vec2 aTo; layout(location=2) in vec4 aNode;
uniform mat4 uVP, uPlate, uLattice; uniform float uT, uPxs, uGlow;
out vec3 vC;
vec3 h3(float n){ return fract(sin(vec3(n + 0.13, n + 1.71, n + 2.93)*vec3(43.17, 71.31, 23.77))*4758.5453); }
void main(){
  float r = aNode.w, a = goesAt(aFrom), b = comesAt(aTo);
  float go = clamp((uT - a)/0.6, 0.0, 1.0), back = clamp((uT - b + 0.5)/0.5, 0.0, 1.0);
  go = 1.0 - pow(1.0 - go, 3.0);
  back = back*back*back;
  vec3 err = h3(r*97.0) + h3(r*31.0 + 5.0) - 1.0;
  err *= mix(1.0, 0.1, smoothstep(a + 0.25, a + 1.05, uT)) + 0.03*sin(uT*30.0 + r*40.0);
  vec3 node = (uLattice*vec4(aNode.xyz + err, 1.0)).xyz;
  vec3 p = mix((uPlate*vec4(aFrom, 0.0, 1.0)).xyz, node, go);
  p += uPlate[2].xyz*sin(go*3.14159)*(0.25 + 0.6*r);
  p = mix(p, (uPlate*vec4(aTo, 0.0, 1.0)).xyz, back);
  gl_Position = uVP*vec4(p, 1.0);
  float here = smoothstep(a, a + 0.03, uT)*(1.0 - smoothstep(b, b + 0.06, uT));
  float hot = max(exp(-max(uT - a, 0.0)/0.22), back);
  float settled = go*(1.0 - back);
  float twinkle = 0.6 + 0.4*sin(uT*17.0 + r*71.0);
  gl_PointSize = clamp((0.06 + 0.075*settled + 0.03*hot)*uPxs/gl_Position.w, 1.5, 24.0);
  vC = mix(vec3(0.37, 0.72, 0.016), vec3(0.9, 1.0, 0.7), clamp(hot + 0.35*settled*r, 0.0, 1.0))*here*uGlow*mix(1.6 + 2.0*hot, 0.85*twinkle, settled);
}`;

/** The lines of the lattice, and the glowing points of the path that is found through it. */
export const LINK_VS =
  HEAD +
  `
layout(location=0) in vec3 aNode; layout(location=1) in float aAlong; // how far along the path, or -1 on a line of the grid
uniform mat4 uVP, uLattice; uniform float uT, uPxs, uGlow, uFound;
out vec3 vC;
void main(){
  gl_Position = uVP*uLattice*vec4(aNode, 1.0);
  gl_PointSize = 1.0;
  float there = smoothstep(0.7, 1.05, uT)*(1.0 - smoothstep(uFound + 0.2, uFound + 0.42, uT));
  if(aAlong < 0.0){
    float wave = 0.5 + 0.5*sin(aNode.x*1.7 + aNode.y*2.3 - uT*7.0);
    vC = vec3(0.37, 0.72, 0.016)*there*(0.1 + 0.25*wave + 0.4*exp(-abs(uT - uFound)/0.12))*uGlow;
  } else {
    float head = (uT - uFound + 0.55)/0.5;
    float tip = exp(-abs(head - aAlong)*20.0)*(1.0 - smoothstep(1.0, 1.1, head));
    float flash = exp(-abs(uT - uFound)/0.12);
    vC = mix(vec3(0.6, 0.95, 0.16), vec3(0.95, 1.0, 0.8), max(tip, flash))*there*step(aAlong, head)*(1.0 + 3.5*tip + 2.2*flash)*uGlow;
    gl_PointSize = clamp((0.1 + 0.16*tip + 0.05*flash)*uPxs/gl_Position.w, 1.5, 24.0);
  }
}`;

export const LATTICE_FS =
  HEAD +
  `
in vec3 vC; out vec4 o; uniform float uFocus, uRound;
void main(){
  float a = 1.0;
  if(uRound > 0.5){ float d = length(gl_PointCoord - 0.5)*2.0; a = exp(-d*d*5.0)*(1.0 - smoothstep(0.7, 1.0, d)); }
  vec3 c = vC*a;
  if(max(c.r, c.g) < 0.01) discard;
  o = vec4(c, uFocus);
}`;

export const QUAD_VS = HEAD + "layout(location=0) in vec2 aP; out vec2 vUv; void main(){ vUv = aP*0.5 + 0.5; gl_Position = vec4(aP, 0.0, 1.0); }";

export const PRE_FS =
  HEAD +
  `
in vec2 vUv; uniform sampler2D uTex; uniform vec2 uTexel; uniform float uThr; out vec4 o;
void main(){
  vec3 c = texture(uTex, vUv + uTexel*vec2(-0.5, -0.5)).rgb + texture(uTex, vUv + uTexel*vec2(0.5, -0.5)).rgb
         + texture(uTex, vUv + uTexel*vec2(-0.5, 0.5)).rgb + texture(uTex, vUv + uTexel*vec2(0.5, 0.5)).rgb;
  c = min(c*0.25, vec3(24.0));
  float b = max(c.r, max(c.g, c.b));
  o = vec4(c*max(b - uThr, 0.0)/max(b, 1e-4), 1.0);
}`;

export const DOWN_FS =
  HEAD +
  `
in vec2 vUv; uniform sampler2D uTex; uniform vec2 uTexel; out vec4 o;
void main(){
  vec3 c = texture(uTex, vUv).rgb*4.0 + texture(uTex, vUv + uTexel*vec2(-1.0, -1.0)).rgb + texture(uTex, vUv + uTexel*vec2(1.0, -1.0)).rgb
         + texture(uTex, vUv + uTexel*vec2(-1.0, 1.0)).rgb + texture(uTex, vUv + uTexel*vec2(1.0, 1.0)).rgb;
  o = vec4(c/8.0, 1.0);
}`;

export const UP_FS =
  HEAD +
  `
in vec2 vUv; uniform sampler2D uTex; uniform vec2 uTexel; uniform float uK; out vec4 o;
void main(){
  vec3 c = texture(uTex, vUv + uTexel*vec2(-2.0, 0.0)).rgb + texture(uTex, vUv + uTexel*vec2(2.0, 0.0)).rgb
         + texture(uTex, vUv + uTexel*vec2(0.0, -2.0)).rgb + texture(uTex, vUv + uTexel*vec2(0.0, 2.0)).rgb
         + 2.0*(texture(uTex, vUv + uTexel*vec2(-1.0, -1.0)).rgb + texture(uTex, vUv + uTexel*vec2(1.0, -1.0)).rgb
         + texture(uTex, vUv + uTexel*vec2(-1.0, 1.0)).rgb + texture(uTex, vUv + uTexel*vec2(1.0, 1.0)).rgb);
  o = vec4(c/12.0*uK, 1.0);
}`;

export const COMP_FS =
  HEAD +
  `
in vec2 vUv; out vec4 o;
uniform sampler2D uScene, uBloom; uniform vec2 uRes;
uniform float uFocus, uDof, uMaxPx, uBloomK, uExposure, uTime, uCA, uGrain;
vec3 aces(vec3 x){ return clamp((x*(2.51*x + 0.03))/(x*(2.43*x + 0.59) + 0.14), 0.0, 1.0); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float coc(float d){ return clamp(abs(d - uFocus)/max(d, 1.0)*uDof, 0.0, 1.0)*uMaxPx; }
vec3 sceneAt(vec2 uv){
  // the lens splits colour a little towards the corners
  vec2 d = (uv - 0.5)*uCA/uRes;
  return vec3(texture(uScene, uv - d).r, texture(uScene, uv).g, texture(uScene, uv + d).b);
}
void main(){
  vec4 s = texture(uScene, vUv);
  vec3 col = uCA > 0.0 ? sceneAt(vUv) : s.rgb;
  if(uDof > 0.0){
    float c0 = coc(s.a);
    if(c0 > 0.75){
      float rot = ign(gl_FragCoord.xy)*6.2831, ws = 1.0;
      for(int i = 0; i < 20; i++){
        float fi = float(i) + 0.5, r = sqrt(fi/20.0), an = fi*2.39996323 + rot;
        vec2 off = vec2(cos(an), sin(an))*r*c0/uRes;
        vec4 t = texture(uScene, vUv + off);
        float w = clamp(coc(t.a)/max(r*c0, 0.5), 0.0, 1.0);
        col += t.rgb*w; ws += w;
      }
      col /= ws;
    }
  }
  col += texture(uBloom, vUv).rgb*uBloomK;
  col = pow(aces(col*uExposure), vec3(1.0/2.2));
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // film grain, strongest in the mid-tones, and a dither
  float g = ign(gl_FragCoord.xy*1.7 + fract(uTime*7.3)*131.0) - 0.5;
  col += g*uGrain*smoothstep(0.02, 0.25, lum)*(1.0 - smoothstep(0.6, 1.0, lum));
  col += (ign(gl_FragCoord.xy + fract(uTime)*97.0) - 0.5)/255.0;
  o = vec4(col, 1.0);
}`;

// ------------------------------------------------------------------------------------------------ the rocket

export const ROCKET_VS =
  HEAD +
  `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec3 aAux;
uniform mat4 uVP, uModel; uniform mat3 uRot;
out vec3 vP; out vec3 vN; out vec3 vA; out vec3 vW;
void main(){
  vP = aPos; vA = aAux; vN = uRot*aNrm;
  vec4 w = uModel*vec4(aPos, 1.0);
  vW = w.xyz;
  gl_Position = uVP*w;
}`;

/**
 * The rocket keeps the mark's own colours whatever the light, so its faces are mostly lit flat, like enamel under a
 * ring light; what gives it body are its darker sides, bright bevels and the studio in its clear coat.
 * vA: kind (0 face, 1 bevel, 2 side), place round the edge, part (0 hull, 1 window, 2 fins, 3 jets).
 */
export const ROCKET_FS =
  HEAD +
  ENV +
  `
in vec3 vP; in vec3 vN; in vec3 vA; in vec3 vW;
uniform vec3 uCam, uFog, uFlash, uRim, uHull, uFin, uJet, uHeat, uKey, uFill;
uniform float uFogNear, uFogFar, uSheen, uRun, uSpark, uGain, uPad;
out vec4 o;
void main(){
  vec3 N = normalize(vN), V = normalize(uCam - vW);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float key = max(dot(N, uKey), 0.0), fil = max(dot(N, uFill), 0.0);
  int part = int(vA.z + 0.5);
  vec3 base = part < 2 ? uHull : part == 2 ? uFin : uJet;
  // how far along the rocket: 0 at its tail, 1 at its nose
  float along = clamp(dot(vP.xy, vec2(0.70711))*0.5 + 0.5, 0.0, 1.0);
  vec3 c;
  float coat = 0.0;
  if(vA.x < 0.5){
    // painted metal: darker towards the tail, a long soft reflection of the studio across it
    c = base*(part < 2 ? 0.2 + 0.4*key : 0.42 + 0.42*key)*(0.7 + 0.45*along);
    vec3 R = reflect(-V, N);
    c += env(R, 0.34)*(part < 2 ? 0.2 : 0.1)*(base*0.6 + 0.4);
    float s = (dot(vP.xy, normalize(vec2(1.0, 0.45))) - uSheen)/0.17;
    c += (base*0.35 + 0.22)*exp(-s*s);
    coat = 0.55;
  } else if(vA.x < 1.5){
    c = mix(base, vec3(dot(base, vec3(0.34, 0.33, 0.33))*1.25 + 0.12), 0.35)*(0.72 + 0.62*key);
    float d = abs(fract(vA.y - uRun + 0.5) - 0.5);
    c += (base*0.6 + vec3(0.5, 0.62, 0.3))*exp(-d*d*1100.0)*uSpark;
    coat = 1.0;
  } else {
    c = base*(0.07 + 0.36*fil + 0.24*key);
    coat = 0.7;
  }
  float F = 0.05 + 0.95*pow(1.0 - ndv, 5.0);
  c += env(reflect(-V, N), part == 3 ? 0.3 : 0.16)*F*coat*(part == 3 ? 2.2 : 1.0);
  c *= uGain;
  // the pad's light from below
  c += uFin*uPad*max(-N.y*0.7 + 0.3, 0.0)*(1.0 - smoothstep(0.0, 0.75, along))*(vA.x < 0.5 ? 0.35 : 1.0);
  // the jets glow towards their mouths
  if(part == 3) c += uHeat*pow(1.0 - smoothstep(0.02, 0.27, along), 1.6)*(vA.x < 0.5 ? 1.0 : 1.5);
  // a trade flashes through the edges, and a little through the faces; the pointer lights the bevel
  c += uFlash*(vA.x < 0.5 ? 0.16 : vA.x < 1.5 ? 1.0 : 0.5);
  c += uRim*(vA.x < 0.5 ? 0.03 : vA.x < 1.5 ? 1.0 : 0.22);
  float dist = length(uCam - vW);
  c = mix(c, uFog, smoothstep(uFogNear, uFogFar, dist));
  o = vec4(c, dist);
}`;
