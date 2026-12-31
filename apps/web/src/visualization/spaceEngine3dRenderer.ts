import {
  buildAsteroidMesh,
  buildCraftMesh,
  buildPlanetaryTextureAtlasCanvas,
  buildRingMesh,
  buildSphereMesh,
  invertMat4,
  multiplyMat4,
  perspectiveMat4,
  lookAtMat4,
  type CraftModelKind,
  type Mat4,
  type Vec3,
} from './math3d.js';

export interface SceneSphere3d {
  id: string;
  position: Vec3;
  radius: number;
  color: [number, number, number];
  /** 0 = Earth texture, 1 = procedural rocky/gas world, 2 = star, 3 = black hole, 4 = multi-material spacecraft, 5 = galaxy (disk + bulge only) */
  kind: 0 | 1 | 2 | 3 | 4 | 5;
  /** Optional authentic 3D multi-part spacecraft / asteroid geometry */
  craftModel?: CraftModelKind;
  /** Physical body shader style: 0=mercury, 1=moon, 2=venus, 3=mars, 4=jupiter, 5=saturn, 6=uranus, 7=icymoon, 8=volcanic, 9=titan, 10=terrestrial, 11=neptune */
  bodyStyle?: number;
  /** Optional planetary albedo key (e.g. 'planet-mars', 'moon-luna') for equirectangular surface maps */
  albedoId?: string;
  /** Axial obliquity tilt around orbital plane in radians */
  axialTiltRad?: number;
  isGasGiant: boolean;
  hasAtmosphere: boolean;
  atmosphereColor: [number, number, number];
  seed: number;
  spinSpeed: number;
  /** Optional explicit rotation offset around local Z axis (rad) */
  spinOffsetRad?: number;
  /** Render crisp 36x72 high-resolution sphere even at small orbital scale */
  highResSphere?: boolean;
  /** High-frequency surface micro-relief enabled when Observer stands on this world */
  horizonGround?: boolean;
  /** Optional 3D cross-section interior cutaway wedge (up to 4 concentric core->crust layers) */
  cutaway?: {
    layers: Array<{
      outerRadiusFrac: number;
      color: [number, number, number];
    }>;
  };
  /** Tilt of rings/disk in radians [tiltX, tiltY] */
  ring?: {
    innerRadius: number;
    outerRadius: number;
    tiltXRad: number;
    tiltYRad: number;
    color: [number, number, number];
    isAccretionDisk: boolean;
    isGalaxyDisk?: boolean;
    isEllipticalGalaxy?: boolean;
  };
  /** Additive glow halo, lens flare, or gravitational lens around body */
  halo?: {
    radius: number;
    color: [number, number, number];
    alpha: number;
    spikes: boolean;
    isGravitationalLens?: boolean;
    lensFlare?: boolean;
  };
}

export interface SceneLine3d {
  points: Vec3[];
  color: [number, number, number, number];
}

export interface ScenePointBatch3d {
  points: Array<{
    position: Vec3;
    sizePx: number;
    color: [number, number, number, number];
  }>;
  additive: boolean;
}

export interface SceneRenderData3d {
  spheres: SceneSphere3d[];
  staticLines?: SceneLine3d[];
  dynamicLines: SceneLine3d[];
  staticPoints?: ScenePointBatch3d[];
  dynamicPoints: ScenePointBatch3d[];
  lightOrigin: Vec3;
  lightIsDirectional: boolean;
  sunDirection?: Vec3;
  eclipseCasters?: Array<{ position: Vec3; radius: number }>;
  skyExposure?: number;
  skyRotationZRad?: number;
  horizon?: {
    active: boolean;
    zenith: Vec3;
    solarAltitudeDeg: number;
    solarDir: Vec3;
    atmColor?: [number, number, number];
    atmDensity?: number;
  };
  nearPlane?: number;
  worldUp?: Vec3;
  cinematic: boolean;
}

function compileProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string,
): WebGLProgram | null {
  const compile = (type: number, src: string): WebGLShader | null => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

const SKY_VS = `#version 300 es
in vec2 aQuad;
out vec2 vNdc;
void main() {
  vNdc = aQuad;
  gl_Position = vec4(aQuad, 0.9999, 1.0);
}
`;

const SKY_FS = `#version 300 es
precision highp float;
in vec2 vNdc;
out vec4 fragColor;

uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
uniform sampler2D uSkyTex;
uniform float uSkyExposure;
uniform float uSkyRotZ;
uniform float uHorizonActive;
uniform vec3 uHorizonZenith;
uniform float uSolarAltDeg;
uniform vec3 uHorizonSunDir;
uniform vec3 uHorizonAtmColor;
uniform float uHorizonDensity;

void main() {
  vec4 farWorld = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(farWorld.xyz / max(0.0001, farWorld.w) - uCameraPos);

  float cr = cos(uSkyRotZ);
  float sr = sin(uSkyRotZ);
  vec3 skyDir = vec3(dir.x * cr - dir.y * sr, dir.x * sr + dir.y * cr, dir.z);

  float u = atan(skyDir.y, skyDir.x) * 0.15915494 + 0.5;
  float v = 0.5 - asin(clamp(skyDir.z, -1.0, 1.0)) * 0.31830988;
  vec3 spaceRgb = texture(uSkyTex, vec2(u, v)).rgb * uSkyExposure;

  if (uHorizonActive > 0.5) {
    float elev = dot(dir, uHorizonZenith);
    // Day / twilight / night sky extinction curves from real solar altitude + planetary density
    float dens = clamp(uHorizonDensity, 0.0, 1.5);
    float dayMix = smoothstep(-5.0, 14.0, uSolarAltDeg) * dens;
    float twiMix = exp(-pow((uSolarAltDeg + 3.0) / 8.0, 2.0)) * clamp(dens, 0.0, 1.1);
    float sunGlow = pow(max(0.0, dot(dir, uHorizonSunDir)), 10.0) * smoothstep(-16.0, 22.0, uSolarAltDeg);
    vec3 zenithTone = uHorizonAtmColor * 0.34;
    vec3 horizonTone = clamp(uHorizonAtmColor * 1.18, 0.0, 1.0);

    if (elev < 0.0) {
      // Curved world surface terrain silhouette below local tangent horizon
      float groundFade = smoothstep(-0.08, 0.0, elev);
      vec3 groundBase = mix(vec3(0.015, 0.018, 0.024), uHorizonAtmColor * 0.12, clamp(dens, 0.0, 1.0));
      vec3 ground = groundBase * (0.45 + 1.25 * dayMix);
      vec3 horGlow = mix(vec3(0.04, 0.07, 0.12), horizonTone, dayMix)
        + vec3(0.82, 0.36, 0.12) * twiMix * (0.35 + 0.65 * max(0.0, dot(dir, uHorizonSunDir)));
      fragColor = vec4(mix(ground, horGlow, groundFade * 0.65), 1.0);
      return;
    }

    float horizonBand = exp(-elev * 7.5);
    float starVis = mix(1.0, smoothstep(4.0, -10.0, uSolarAltDeg), clamp(dens, 0.0, 1.0));
    vec3 skyDay = mix(zenithTone, horizonTone, horizonBand) * dayMix;
    vec3 skyTwilight = vec3(0.55, 0.24, 0.12) * twiMix * horizonBand * (0.35 + 0.85 * max(0.0, dot(dir, uHorizonSunDir)));
    vec3 sunScatter = vec3(1.0, 0.78, 0.52) * sunGlow * (0.18 + 0.45 * clamp(dens, 0.0, 1.0));
    vec3 nightRim = max(vec3(0.018), uHorizonAtmColor * 0.09) * horizonBand * (1.0 - min(1.0, dayMix));
    fragColor = vec4(clamp(spaceRgb * starVis + skyDay + skyTwilight + sunScatter + nightRim, 0.0, 1.0), 1.0);
    return;
  }

  fragColor = vec4(spaceRgb, 1.0);
}
`;

const SPHERE_VS = `#version 300 es
in vec3 aPos;
in vec3 aNormal;
in vec2 aUv;

uniform mat4 uViewProj;
uniform vec3 uCenter;
uniform float uRadius;
uniform float uSpinRad;
uniform float uAxialTiltRad;
uniform vec3 uCameraPos;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
out vec3 vLocalDir;
out vec3 vViewDirLocal;
out vec3 vCutPos;
out vec3 vCutRayDir;

void main() {
  float c = cos(uSpinRad);
  float s = sin(uSpinRad);
  vec3 spunPos = vec3(aPos.x * c - aPos.y * s, aPos.x * s + aPos.y * c, aPos.z);
  vec3 spunNrm = vec3(aNormal.x * c - aNormal.y * s, aNormal.x * s + aNormal.y * c, aNormal.z);

  float ct = cos(uAxialTiltRad);
  float st = sin(uAxialTiltRad);
  vec3 tiltPos = vec3(spunPos.x, spunPos.y * ct - spunPos.z * st, spunPos.y * st + spunPos.z * ct);
  vec3 tiltNrm = vec3(spunNrm.x, spunNrm.y * ct - spunNrm.z * st, spunNrm.y * st + spunNrm.z * ct);

  vec3 world = uCenter + tiltPos * uRadius;
  vWorldPos = world;
  vNormal = normalize(tiltNrm);
  vUv = aUv;
  vLocalDir = normalize(aPos);

  // Transform world camera vector back into un-tilted local body space
  vec3 camRel = (uCameraPos - world) / max(0.001, uRadius);
  vec3 unTiltCam = vec3(camRel.x, camRel.y * ct + camRel.z * st, -camRel.y * st + camRel.z * ct);
  vViewDirLocal = normalize(vec3(
    unTiltCam.x * c + unTiltCam.y * s,
    -unTiltCam.x * s + unTiltCam.y * c,
    unTiltCam.z
  ));

  // Camera-facing 3D cutaway basis rotated -35 deg in XY so all 3 interior core planes are visible
  vec3 camToCenter = uCameraPos - uCenter;
  vec2 uDirXY = length(camToCenter.xy) > 0.001 ? normalize(camToCenter.xy) : vec2(0.0, -1.0);
  vec2 vDirXY = vec2(-uDirXY.y, uDirXY.x);
  float cutCos = 0.819152;
  float cutSin = -0.573576;
  vec3 cutU = vec3(uDirXY * cutCos + vDirXY * cutSin, 0.0);
  vec3 cutV = vec3(-uDirXY * cutSin + vDirXY * cutCos, 0.0);
  vec3 cutW = vec3(0.0, 0.0, camToCenter.z >= -0.05 ? 1.0 : -1.0);
  vCutPos = vec3(dot(tiltPos, cutU), dot(tiltPos, cutV), dot(tiltPos, cutW));
  vec3 rayW = world - uCameraPos;
  vCutRayDir = vec3(dot(rayW, cutU), dot(rayW, cutV), dot(rayW, cutW));

  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

const SPHERE_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
in vec3 vLocalDir;
in vec3 vViewDirLocal;
in vec3 vCutPos;
in vec3 vCutRayDir;

out vec4 fragColor;

uniform sampler2D uEarthTex;
uniform sampler2D uPlanetTex;
uniform float uHasPlanetTex;
uniform vec3 uCameraPos;
uniform vec3 uLightOrigin;
uniform vec3 uSunDir;
uniform float uLightDirectional;
uniform float uKind;
uniform float uStyle;
uniform float uRadius;
uniform float uIsGasGiant;
uniform float uHasAtm;
uniform vec3 uColor;
uniform vec3 uAtmColor;
uniform float uSeed;
uniform float uTime;
uniform float uHasRingShadow;
uniform float uRingInner;
uniform float uRingOuter;
uniform float uRingTiltX;
uniform float uRingTiltY;
uniform float uCutaway;
uniform vec4 uCutRadii;
uniform vec3 uCutCol0;
uniform vec3 uCutCol1;
uniform vec3 uCutCol2;
uniform vec3 uCutCol3;
uniform vec4 uEclipseCasters[4];
uniform float uAmbientFloor;
uniform float uHorizonGround;

float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
        mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
        mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * noise3(p);
    p *= 2.07;
    a *= 0.5;
  }
  return v;
}

// Loop-free fast crater relief approximation for smooth performance across WebGL2/SwiftShader
float craterField(vec3 p) {
  float f1 = noise3(p);
  float f2 = noise3(p * 2.13 + vec3(1.7, 3.1, 2.3));
  float ridge = 1.0 - abs(f1 * 2.0 - 1.0);
  float bowl = smoothstep(0.2, 0.85, f2);
  return clamp(bowl * 0.65 + pow(ridge, 3.0) * 0.35, 0.0, 1.0);
}

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 toLinear(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

float computeRingShadowFactor(vec3 localPos, vec3 L) {
  if (uHasRingShadow < 0.5) return 1.0;
  // Un-rotate local ring normal (0, 0, 1 rotated by tiltX then tiltY)
  float cx = cos(uRingTiltX); float sx = sin(uRingTiltX);
  float cy = cos(uRingTiltY); float sy = sin(uRingTiltY);
  // Ring normal: rotate (0,0,1) around X by tiltX -> (0, -sx, cx), then around Y by tiltY -> (cx*sy, -sx, cx*cy)
  vec3 rNorm = normalize(vec3(cx * sy, -sx, cx * cy));
  float denom = dot(L, rNorm);
  if (abs(denom) < 0.001) return 1.0;
  float tHit = -dot(localPos, rNorm) / denom;
  if (tHit <= 0.0) return 1.0;
  vec3 hit = localPos + L * tHit;
  float r = length(hit);
  if (r < uRingInner || r > uRingOuter) return 1.0;
  float radialT = (r - uRingInner) / max(0.001, uRingOuter - uRingInner);
  float cassini = 1.0 - exp(-pow((radialT - 0.62) * 18.0, 2.0)) * 0.85;
  float ringDensity = smoothstep(0.05, 0.32, radialT) * (0.45 + 0.4 * cassini);
  return mix(1.0, 0.16, clamp(ringDensity, 0.0, 1.0));
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = uLightDirectional > 0.5
    ? normalize(uSunDir)
    : normalize(uLightOrigin - vWorldPos);

  float rawNdotL = dot(N, L);
  float ndotl = max(0.0, rawNdotL);
  float ndotv = max(0.0, dot(N, V));
  float rim = pow(1.0 - ndotv, 3.2);

  // 3D Interior Cutaway Octant Ray-Plane Intersection (camera-facing core wedge)
  if (uCutaway > 0.5 && vCutPos.x > 0.0 && vCutPos.y > 0.0 && vCutPos.z > 0.0) {
    vec3 rayD = normalize(vCutRayDir);
    float bestT = 1e6;
    vec3 wallN = vec3(1.0, 0.0, 0.0);
    if (abs(rayD.x) > 0.0001) {
      float tx = -vCutPos.x / rayD.x;
      if (tx > 0.0 && tx < bestT) {
        vec3 hx = vCutPos + rayD * tx;
        if (hx.y >= -0.002 && hx.z >= -0.002 && length(hx) <= 1.01) {
          bestT = tx;
          wallN = vec3(1.0, 0.0, 0.0);
        }
      }
    }
    if (abs(rayD.y) > 0.0001) {
      float ty = -vCutPos.y / rayD.y;
      if (ty > 0.0 && ty < bestT) {
        vec3 hy = vCutPos + rayD * ty;
        if (hy.x >= -0.002 && hy.z >= -0.002 && length(hy) <= 1.01) {
          bestT = ty;
          wallN = vec3(0.0, 1.0, 0.0);
        }
      }
    }
    if (abs(rayD.z) > 0.0001) {
      float tz = -vCutPos.z / rayD.z;
      if (tz > 0.0 && tz < bestT) {
        vec3 hz = vCutPos + rayD * tz;
        if (hz.x >= -0.002 && hz.y >= -0.002 && length(hz) <= 1.01) {
          bestT = tz;
          wallN = vec3(0.0, 0.0, 1.0);
        }
      }
    }
    if (bestT < 1e5) {
      vec3 hit = vCutPos + rayD * bestT;
      float rFrac = clamp(length(hit), 0.0, 1.0);
      vec3 lCol = rFrac <= uCutRadii.x
        ? toLinear(uCutCol0)
        : rFrac <= uCutRadii.y
          ? toLinear(uCutCol1)
          : rFrac <= uCutRadii.z
            ? toLinear(uCutCol2)
            : toLinear(uCutCol3);
      // Highlight concentric boundary rings & glow from deep interior core
      float ringEdge = exp(-min(
        min(abs(rFrac - uCutRadii.x), abs(rFrac - uCutRadii.y)),
        abs(rFrac - uCutRadii.z)
      ) * 85.0);
      float wallShade = 0.52 + 0.48 * max(0.0, dot(wallN, normalize(vec3(0.6, 0.5, 0.65))));
      float coreGlow = exp(-rFrac * 3.8) * 0.42;
      vec3 cutFinal = lCol * (wallShade + coreGlow) + vec3(0.95, 0.98, 1.0) * ringEdge * 0.28;
      fragColor = vec4(pow(acesFilm(cutFinal), vec3(1.0 / 2.2)), 1.0);
      return;
    }
  }

  // Kind 3: Black Hole Event Horizon + Razor Photon Ring
  if (uKind > 2.5 && uKind < 3.5) {
    float photonRing = pow(1.0 - ndotv, 9.0);
    vec3 col = vec3(1.0, 0.86, 0.62) * photonRing * 2.2;
    fragColor = vec4(pow(acesFilm(col), vec3(1.0 / 2.2)), 1.0);
    return;
  }

  // Kind 2: Physically Emissive Star / Sun Photosphere (Granulation + Sunspots + Limb Darkening)
  if (uKind > 1.5 && uKind < 2.5) {
    float mu = max(0.04, ndotv);
    float limbDark = mix(0.28, 1.0, pow(mu, 0.52));
    vec3 baseStar = toLinear(uColor);
    vec3 coolLimb = baseStar * vec3(1.0, 0.48, 0.22);
    vec3 hotCore = mix(baseStar, vec3(1.0, 0.98, 0.94), 0.75);

    float convect = 0.5;
    float sunspot = 0.0;
    if (uRadius >= 5.0) {
      float gran1 = fbm3(vLocalDir * 11.0 + vec3(uTime * 0.08, -uTime * 0.06, uSeed));
      float spotField = fbm3(vLocalDir * 5.6 + vec3(uSeed * 2.1, uTime * 0.01, 0.5));
      float latBand = exp(-pow(vLocalDir.z * 2.4, 2.0));
      sunspot = smoothstep(0.68, 0.77, spotField) * latBand;
      convect = gran1;
    } else {
      convect = noise3(vLocalDir * 8.0 + uSeed);
    }

    vec3 surf = mix(coolLimb, hotCore, clamp(convect * 0.52 + pow(mu, 0.42) * 0.65, 0.0, 1.0));
    surf *= limbDark * (1.0 - sunspot * 0.82) * 1.85;
    fragColor = vec4(pow(acesFilm(surf), vec3(1.0 / 2.2)), 1.0);
    return;
  }

  // Kind 4: Authentic Multi-Material 3D Spacecraft & Satellite PBR Shading
  if (uKind > 3.5) {
    float matId = vUv.x;
    vec3 matLin = toLinear(uColor);
    float roughnessSpec = 36.0;
    float specAmt = 0.45;
    vec3 shadingN = N;

    if (matId < 0.22) {
      // Titanium / brushed aluminum structural truss & telescope cylinder
      matLin = vec3(0.56, 0.60, 0.65);
      roughnessSpec = 64.0;
      specAmt = 0.72;
    } else if (matId < 0.42) {
      // Crinkled Kapton gold MLI thermal blanket / JWST Be-Au hex primary mirror
      float crinkle = sin(vLocalDir.x * 26.0 + vLocalDir.y * 19.0) * sin(vLocalDir.z * 23.0);
      shadingN = normalize(N + vec3(crinkle * 0.08, -crinkle * 0.08, 0.0));
      matLin = vec3(0.88, 0.54, 0.05);
      roughnessSpec = 54.0;
      specAmt = 0.85;
    } else if (matId < 0.62) {
      // Deep cobalt silicon photovoltaic solar array with silver busbar grid lines
      vec2 cell = abs(fract(vLocalDir.xy * 18.0 + 0.5) - 0.5);
      float grid = step(0.44, max(cell.x, cell.y));
      matLin = mix(vec3(0.02, 0.08, 0.34), vec3(0.46, 0.62, 0.82), grid * 0.55);
      roughnessSpec = 84.0;
      specAmt = 0.78;
    } else if (matId < 0.82) {
      // High-albedo white ceramic thermal blanket / parabolic HGA dish / ISS habitats
      matLin = vec3(0.82, 0.84, 0.88);
      roughnessSpec = 24.0;
      specAmt = 0.26;
    } else {
      // Matte carbon-composite TPS heat shield / optical telescope baffle
      matLin = vec3(0.04, 0.045, 0.055);
      roughnessSpec = 16.0;
      specAmt = 0.14;
    }

    vec3 H = normalize(L + V);
    // In Earth Orbit directional-sun mode, darken satellites inside Earth's night-side umbra cylinder
    float umbraFactor = 1.0;
    if (uLightDirectional > 0.5) {
      float proj = dot(vWorldPos, L);
      float perp = length(vWorldPos - L * proj);
      if (proj < 0.0 && perp < 18.0) {
        umbraFactor = 0.08;
      }
    }
    float spec = pow(max(0.0, dot(shadingN, H)), roughnessSpec) * specAmt * smoothstep(0.0, 0.2, ndotl) * umbraFactor;
    float diff = 0.10 + 0.90 * smoothstep(-0.12, 0.78, dot(shadingN, L)) * umbraFactor;
    float earthshineRim = rim * 0.28 * (0.25 + 0.75 * umbraFactor);
    vec3 lit = matLin * diff + vec3(0.96, 0.98, 1.0) * spec + mix(matLin, vec3(0.28, 0.64, 1.0), 0.35) * earthshineRim;
    fragColor = vec4(pow(acesFilm(lit), vec3(1.0 / 2.2)), 1.0);
    return;
  }

  vec3 surfLinear = vec3(0.5);
  vec3 bumpN = N;
  float specMask = 0.0;
  float nightEmission = 0.0;
  vec3 nightGlowColor = vec3(0.0);
  float terminatorSoft = 0.04;
  float earthshine = 0.005;

  if (uKind < 0.5) {
    // EARTH: Blue Marble / NASA GIBS VIIRS + Dynamic Clouds + Cloud Shadows + City Lights
    vec3 texSrgb = texture(uEarthTex, vUv).rgb;
    vec3 texLin = toLinear(texSrgb);
    bool isOcean = texSrgb.b > max(texSrgb.r, texSrgb.g) * 1.12;

    float cWarp = fbm3(vLocalDir * 2.4 + vec3(0.0, uTime * 0.008, 1.5));
    vec3 cPos = vLocalDir * 4.5 + vec3(uTime * 0.016, 0.0, cWarp * 0.9);
    float cloudDensity = smoothstep(0.49, 0.76, fbm3(cPos));
    // Subtle cloud shadow offset slightly along tangent light direction
    float cloudShadow = smoothstep(0.50, 0.78, fbm3(cPos + L * 0.08));

    vec3 terrain = texLin * (1.0 - cloudShadow * 0.32);
    float cloudAmt = cloudDensity * (uAmbientFloor > 0.01 ? 0.16 : 0.86);
    surfLinear = mix(terrain, vec3(0.92, 0.95, 1.0), cloudAmt);
    specMask = isOcean ? (1.0 - cloudDensity) * 0.65 : 0.04;
    terminatorSoft = 0.09;

    // Night-side golden metropolitan lights strictly on habitable land belts
    if (!isOcean && abs(vLocalDir.z) < 0.78) {
      float urban = smoothstep(0.58, 0.76, fbm3(vLocalDir * 14.0 + vec3(2.1, 4.3, 0.7)));
      float citySparks = smoothstep(0.62, 0.84, noise3(vLocalDir * 48.0));
      float nightMask = smoothstep(0.08, -0.14, rawNdotL);
      nightEmission = urban * citySparks * nightMask * (1.0 - cloudDensity * 0.72) * 1.35;
      nightGlowColor = vec3(1.0, 0.64, 0.24);
    }
    if (uHorizonGround > 0.5) {
      // High-frequency continental soil / ocean ripple micro-relief right beneath surface observer
      float micro = fbm3(vLocalDir * 140.0 + vec3(1.2, 3.4, 2.1));
      float mx = noise3(vLocalDir * 240.0 + vec3(0.04, 0.0, 0.0));
      float my = noise3(vLocalDir * 240.0 + vec3(0.0, 0.04, 0.0));
      bumpN = normalize(N + vec3(micro - mx, micro - my, 0.0) * (isOcean ? 0.45 : 1.15));
      surfLinear *= 0.84 + 0.34 * micro;
    }
  } else {
    float s = uSeed;
    vec3 mapSample = uHasPlanetTex > 0.5 ? toLinear(texture(uPlanetTex, vUv).rgb) : vec3(0.0);
    if (uStyle < 1.5) {
      // Style 0 = Mercury / Silicate Asteroids; Style 1 = Moon (Maria + Highlands + Craters)
      float c1 = craterField(vLocalDir * 5.2 + s);
      float c2 = craterField(vLocalDir * 12.4 - s * 1.3);
      float h = c1 * 0.68 + c2 * 0.32;
      float maria = smoothstep(0.46, 0.68, fbm3(vLocalDir * 2.5 + s));
      vec3 darkBasalt = uStyle > 0.5 ? vec3(0.11, 0.115, 0.125) : vec3(0.095, 0.09, 0.088);
      vec3 highland = uStyle > 0.5 ? vec3(0.36, 0.37, 0.39) : vec3(0.24, 0.22, 0.205);
      surfLinear = uHasPlanetTex > 0.5
        ? mapSample * (0.82 + 0.36 * h)
        : mix(darkBasalt, highland, mix(h, 1.0 - maria, 0.45));

      // Tangent relief perturbation for raking crater rims
      float hx = craterField(vLocalDir * 5.2 + vec3(0.04, 0.0, 0.0) + s);
      float hy = craterField(vLocalDir * 5.2 + vec3(0.0, 0.04, 0.0) + s);
      bumpN = normalize(N + vec3(h - hx, h - hy, 0.0) * 1.6);
      terminatorSoft = 0.018;
      earthshine = uStyle > 0.5 ? 0.014 : 0.004;
      specMask = 0.03;
    } else if (uStyle < 2.5) {
      // Style 2 = Venus (Thick creamy-amber super-rotating sulfuric clouds with Y chevrons)
      float yWave = sin(vLocalDir.z * 7.0 + atan(vLocalDir.y, vLocalDir.x) * 2.0) * 0.25;
      float bands = fbm3(vec3(vLocalDir.x * 2.2, vLocalDir.y * 2.2, vLocalDir.z * 6.5 + yWave) + s);
      surfLinear = uHasPlanetTex > 0.5
        ? mix(mapSample, vec3(0.86, 0.75, 0.52), bands * 0.25)
        : mix(vec3(0.48, 0.36, 0.19), vec3(0.86, 0.75, 0.52), bands);
      terminatorSoft = 0.16;
      specMask = 0.05;
    } else if (uStyle < 3.5) {
      // Style 3 = Mars (Iron-oxide dust + Dark Syrtis basalt + craters + CO2 polar ice caps)
      float macro = fbm3(vLocalDir * 3.1 + s);
      float crater = craterField(vLocalDir * 7.5 + s);
      float hx = craterField(vLocalDir * 7.5 + vec3(0.05, 0.0, 0.0) + s);
      float hy = craterField(vLocalDir * 7.5 + vec3(0.0, 0.05, 0.0) + s);
      bumpN = normalize(N + vec3(crater - hx, crater - hy, 0.0) * 0.9);
      vec3 rust = mix(vec3(0.38, 0.12, 0.05), vec3(0.66, 0.28, 0.12), crater);
      vec3 basalt = vec3(0.16, 0.075, 0.055);
      surfLinear = uHasPlanetTex > 0.5
        ? mapSample * (0.88 + 0.24 * crater)
        : mix(basalt, rust, smoothstep(0.36, 0.68, macro));
      if (uHasPlanetTex < 0.5) {
        float ice = smoothstep(0.84, 0.94, abs(vLocalDir.z) + (macro - 0.5) * 0.1);
        surfLinear = mix(surfLinear, vec3(0.88, 0.90, 0.94), ice);
      }
      terminatorSoft = 0.06;
      specMask = 0.04;
    } else if (uStyle < 4.5) {
      // Style 4 = Jupiter (Zonal belts/zones + eddies + Great Red Spot)
      float lat = vLocalDir.z;
      float lon = atan(vLocalDir.y, vLocalDir.x);
      float turb = fbm3(vec3(vLocalDir.xy * 5.2, lat * 10.5) + s);
      float bandSig = sin((lat + (turb - 0.5) * 0.12) * 26.0) * 0.5 + 0.5;
      float fineBand = cos((lat + (turb - 0.5) * 0.08) * 52.0) * 0.5 + 0.5;
      vec3 zoneCream = vec3(0.84, 0.76, 0.62);
      vec3 beltRust = vec3(0.46, 0.23, 0.12);
      vec3 beltOchre = vec3(0.68, 0.45, 0.26);
      vec3 procJup = mix(beltRust, zoneCream, clamp(bandSig * 0.72 + fineBand * 0.28, 0.0, 1.0));
      procJup = mix(procJup, beltOchre, fbm3(vLocalDir * 6.5 + s) * 0.42);
      float dLat = (lat + 0.37) / 0.11;
      float dLon = atan(sin(lon - 0.7), cos(lon - 0.7)) / 0.24;
      float grs = exp(-(dLat * dLat + dLon * dLon) * 1.45);
      procJup = mix(procJup, vec3(0.68, 0.17, 0.09), grs * 0.85);
      surfLinear = uHasPlanetTex > 0.5 ? mix(mapSample, procJup, 0.22) : procJup;
      terminatorSoft = 0.11;
      specMask = 0.06;
    } else if (uStyle < 5.5) {
      // Style 5 = Saturn (Muted butterscotch/gold atmospheric bands + north polar tint)
      float lat = vLocalDir.z;
      float turb = fbm3(vec3(vLocalDir.xy * 3.0, lat * 14.0) + s);
      float bands = sin((lat + (turb - 0.5) * 0.04) * 32.0) * 0.5 + 0.5;
      vec3 cream = vec3(0.82, 0.74, 0.54);
      vec3 amber = vec3(0.58, 0.46, 0.30);
      vec3 procSat = mix(amber, cream, bands * 0.75 + 0.15);
      float northHex = smoothstep(0.82, 0.96, lat);
      procSat = mix(procSat, vec3(0.32, 0.42, 0.48), northHex * 0.65);
      surfLinear = uHasPlanetTex > 0.5 ? mix(mapSample, procSat, 0.2) : procSat;
      terminatorSoft = 0.11;
      specMask = 0.05;
    } else if (uStyle < 6.5 || uStyle > 10.5) {
      // Style 6 = Uranus (Pale aqua methane), Style 11 = Neptune (Cobalt + white cirrus + dark spot)
      bool isNep = uStyle > 10.5;
      float lat = vLocalDir.z;
      float turb = fbm3(vec3(vLocalDir.xy * 3.5, lat * 12.0) + s);
      if (isNep) {
        vec3 deepAzure = vec3(0.06, 0.16, 0.58);
        vec3 cobaltBand = vec3(0.14, 0.32, 0.76);
        vec3 procNep = mix(deepAzure, cobaltBand, 0.5 + 0.5 * sin(lat * 16.0 + turb));
        float cirrus = smoothstep(0.68, 0.84, fbm3(vec3(vLocalDir.xy * 2.5, lat * 26.0) + s));
        procNep = mix(procNep, vec3(0.82, 0.90, 1.0), cirrus * 0.55);
        surfLinear = uHasPlanetTex > 0.5 ? mix(mapSample, procNep, 0.25) : procNep;
      } else {
        vec3 aqua = vec3(0.42, 0.72, 0.78);
        vec3 polar = vec3(0.62, 0.84, 0.88);
        vec3 procUra = mix(aqua, polar, smoothstep(0.45, 0.95, abs(lat)) * 0.55 + turb * 0.12);
        surfLinear = uHasPlanetTex > 0.5 ? mix(mapSample, procUra, 0.2) : procUra;
      }
      terminatorSoft = 0.12;
      specMask = 0.08;
    } else if (uStyle < 7.5) {
      // Style 7 = Icy Worlds (Europa / Enceladus / Pluto / Triton)
      float ice = fbm3(vLocalDir * 4.0 + s);
      float lineae = 1.0 - abs(sin((vLocalDir.x * 9.0 + vLocalDir.y * 7.0 + ice * 3.5) * 3.5));
      float cracks = pow(clamp(lineae, 0.0, 1.0), 10.0);
      vec3 baseIce = mix(toLinear(uColor) * 0.75, vec3(0.86, 0.89, 0.94), ice);
      vec3 procIce = mix(baseIce, vec3(0.42, 0.24, 0.16), cracks * 0.58);
      surfLinear = uHasPlanetTex > 0.5 ? mix(mapSample, procIce, 0.18) : procIce;
      specMask = 0.22;
      terminatorSoft = 0.03;
    } else if (uStyle < 8.5) {
      // Style 8 = Volcanic Io / Lava Exoplanet (Sulfur plains + glowing magma calderas)
      float sulfur = fbm3(vLocalDir * 5.2 + s);
      float lava = smoothstep(0.70, 0.82, fbm3(vLocalDir * 11.5 - s * 2.0));
      vec3 procIo = mix(vec3(0.55, 0.44, 0.11), vec3(0.82, 0.68, 0.20), sulfur);
      surfLinear = uHasPlanetTex > 0.5 ? mix(mapSample, procIo, 0.15) : procIo;
      nightEmission = lava * 1.45;
      nightGlowColor = vec3(1.0, 0.34, 0.05);
      terminatorSoft = 0.03;
    } else if (uStyle < 9.5) {
      // Style 9 = Titan (Thick golden-orange tholin haze)
      float haze = fbm3(vec3(vLocalDir.xy * 2.5, vLocalDir.z * 7.0) + s);
      vec3 procTitan = mix(vec3(0.58, 0.38, 0.14), vec3(0.82, 0.58, 0.25), haze);
      surfLinear = uHasPlanetTex > 0.5 ? mix(mapSample, procTitan, 0.22) : procTitan;
      terminatorSoft = 0.18;
    } else {
      // Style 10 = Generic Rocky / Terrestrial Exoplanet / Ceres / Asteroids
      float n = craterField(vLocalDir * 5.2 + s);
      float hx = craterField(vLocalDir * 5.2 + vec3(0.05, 0.0, 0.0) + s);
      float hy = craterField(vLocalDir * 5.2 + vec3(0.0, 0.05, 0.0) + s);
      bumpN = normalize(N + vec3(n - hx, n - hy, 0.0) * 1.1);
      vec3 baseLin = toLinear(uColor);
      vec3 lowCol = baseLin * 0.38;
      vec3 highCol = mix(baseLin, vec3(0.92, 0.94, 0.98), 0.26);
      vec3 procRock = mix(lowCol, highCol, n);
      surfLinear = uHasPlanetTex > 0.5 ? mapSample * (0.85 + 0.3 * n) : procRock;
      if (uHasAtm > 0.5 && uHasPlanetTex < 0.5) {
        float polar = smoothstep(0.78, 0.93, abs(vLocalDir.z));
        surfLinear = mix(surfLinear, vec3(0.86, 0.92, 0.98), polar * 0.55);
      }
      specMask = 0.14;
      terminatorSoft = 0.06;
    }
  }

  if (uHorizonGround > 0.5 && uKind > 0.5) {
    // High-resolution geological rocks, regolith dunes & pebble normal relief when standing on off-world surface
    float dune = fbm3(vLocalDir * 85.0 + uSeed);
    float rubble = noise3(vLocalDir * 280.0 - uSeed * 1.7);
    float rx = noise3(vLocalDir * 280.0 + vec3(0.025, 0.0, 0.0) - uSeed * 1.7);
    float ry = noise3(vLocalDir * 280.0 + vec3(0.0, 0.025, 0.0) - uSeed * 1.7);
    bumpN = normalize(bumpN + vec3(rubble - rx, rubble - ry, 0.0) * 1.45);
    surfLinear *= 0.76 + 0.48 * (dune * 0.65 + rubble * 0.35);
  }

  float bumpDot = max(0.0, dot(bumpN, L));
  float ringShadow = computeRingShadowFactor(vLocalDir * 1.0, L);

  // Mutual moon-on-planet eclipse umbra shadow test (Jupiter Galilean moons / Earth Moon)
  float moonEclipse = 1.0;
  if (uKind < 0.5 || (uStyle > 3.5 && uStyle < 4.5)) {
    for (int ei = 0; ei < 4; ei++) {
      vec4 mc = uEclipseCasters[ei];
      if (mc.w > 0.001) {
        vec3 toCaster = mc.xyz - vWorldPos;
        float alongL = dot(toCaster, L);
        if (alongL > 0.0) {
          float perp = length(toCaster - L * alongL);
          float umbra = smoothstep(mc.w * 0.65, mc.w * 1.35, perp);
          moonEclipse = min(moonEclipse, mix(0.08, 1.0, umbra));
        }
      }
    }
  }

  float totalShadow = ringShadow * moonEclipse;
  // Real space illumination: deep dark night side (or starlight floor when Standing on surface)
  float litTerm = smoothstep(-terminatorSoft, terminatorSoft + 0.18, rawNdotL) * (0.35 + 0.65 * bumpDot);
  float diffuse = max(earthshine, uAmbientFloor) + max(0.0, litTerm) * totalShadow;

  vec3 H = normalize(L + V);
  float spec = pow(max(0.0, dot(bumpN, H)), 38.0) * specMask * smoothstep(0.0, 0.15, rawNdotL) * totalShadow;
  vec3 lit = surfLinear * diffuse + vec3(1.0, 0.97, 0.92) * spec;

  if (nightEmission > 0.0) {
    lit += nightGlowColor * nightEmission;
  }

  if (uHasAtm > 0.5) {
    vec3 atmLin = toLinear(uAtmColor);
    float dayTerm = smoothstep(-0.18, 0.45, rawNdotL);
    // Warm sunset Rayleigh-scatter amber band along terminator for Earth/Mars/Titan
    float sunsetBand = exp(-pow(rawNdotL * 4.5, 2.0)) * (uKind < 0.5 || abs(uStyle - 3.0) < 0.5 ? 0.55 : 0.15);
    vec3 rimCol = mix(atmLin, vec3(0.98, 0.42, 0.15), sunsetBand);
    float rimScale = uAmbientFloor > 0.01 ? 0.12 : 1.0;
    lit += rimCol * rim * rimScale * (0.04 + 1.12 * dayTerm) * totalShadow;
    if (uHorizonGround > 0.5) {
      float aerialHaze = pow(1.0 - ndotv, 2.4) * clamp(0.18 + 0.72 * smoothstep(-0.12, 0.25, rawNdotL), 0.08, 0.88);
      lit = mix(lit, rimCol * (0.25 + 0.65 * dayTerm), aerialHaze * 0.55);
    }
  }

  fragColor = vec4(pow(acesFilm(lit), vec3(1.0 / 2.2)), 1.0);
}
`;

const RING_VS = `#version 300 es
in vec3 aPos;
in vec2 aUv;

uniform mat4 uViewProj;
uniform vec3 uCenter;
uniform float uOuterRadius;
uniform float uTiltX;
uniform float uTiltY;

out vec3 vWorldPos;
out vec2 vLocalXy;
out float vRadialT;

void main() {
  vec2 scaled = aPos.xy * uOuterRadius;
  float cx = cos(uTiltX); float sx = sin(uTiltX);
  float cy = cos(uTiltY); float sy = sin(uTiltY);
  vec3 p = vec3(scaled.x, scaled.y * cx, scaled.y * sx);
  vec3 tilted = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);

  vWorldPos = uCenter + tilted;
  vLocalXy = scaled;
  vRadialT = aUv.x;
  gl_Position = uViewProj * vec4(vWorldPos, 1.0);
}
`;

const RING_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec2 vLocalXy;
in float vRadialT;

out vec4 fragColor;

uniform vec3 uCenter;
uniform vec3 uCameraPos;
uniform vec3 uLightOrigin;
uniform vec3 uColor;
uniform float uRingMode; // 0=planetary ring, 1=BH accretion disk, 2=spiral galaxy, 3=elliptical galaxy
uniform float uPlanetRadius;
uniform float uSeed;
uniform float uTime;

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  float t = vRadialT;
  vec3 linBase = pow(max(uColor, vec3(0.0)), vec3(2.2));

  // Mode 1: Relativistic Doppler-Beamed Black Hole Accretion Disk
  if (uRingMode > 0.5 && uRingMode < 1.5) {
    float ang = atan(vLocalXy.y, vLocalXy.x);
    float r = max(0.08, t);
    float shear = ang + uTime * 0.65 - 3.2 / (r + 0.22);
    float filaments = 0.55 + 0.45 * sin(shear * 5.0 + t * 18.0) * cos(shear * 2.0 - t * 11.0);
    float edge = smoothstep(0.0, 0.12, t) * smoothstep(1.0, 0.35, t);

    // Relativistic Doppler beaming from tangent orbital velocity toward camera
    vec3 tangent = normalize(cross(vec3(0.0, 0.0, 1.0), vec3(vLocalXy, 0.0) + vec3(0.0001)));
    float approach = dot(tangent, normalize(uCameraPos - vWorldPos));
    float doppler = clamp(1.0 + approach * 0.62, 0.35, 1.75);

    vec3 hotInner = vec3(1.15, 0.96, 0.78);
    vec3 blueShift = vec3(0.75, 0.90, 1.25);
    vec3 redShift = vec3(0.95, 0.28, 0.06);
    vec3 diskCol = mix(redShift, blueShift, smoothstep(0.45, 1.45, doppler));
    diskCol = mix(hotInner, diskCol, smoothstep(0.06, 0.58, t));

    vec3 col = diskCol * filaments * doppler * 1.45;
    fragColor = vec4(pow(acesFilm(col), vec3(1.0 / 2.2)), edge * 0.92);
    return;
  }

  // Mode 2 & 3: Realistic Spiral & Elliptical Galaxy Disks
  if (uRingMode >= 1.5) {
    float ang = atan(vLocalXy.y, vLocalXy.x);
    float radialFade = exp(-t * 3.1) * smoothstep(1.0, 0.72, t);
    vec3 bulgeCol = vec3(1.15, 0.92, 0.64) * exp(-t * 9.5);
    if (uRingMode > 2.5) {
      // Elliptical galaxy smooth stellar halo
      vec3 eCol = mix(linBase, vec3(1.0, 0.88, 0.68), exp(-t * 4.5)) * radialFade * 1.35 + bulgeCol;
      fragColor = vec4(pow(acesFilm(eCol), vec3(1.0 / 2.2)), clamp(radialFade * 0.85, 0.0, 0.95));
      return;
    }
    // Spiral galaxy logarithmic arms + HII pink knots + dark dust lanes
    float twist = ang - 4.4 * log(t + 0.14) + uSeed * 1.7;
    float arm2 = pow(0.5 + 0.5 * cos(twist * 2.0), 2.4);
    float arm4 = pow(0.5 + 0.5 * cos(twist * 4.0 + 0.8), 3.0) * 0.45;
    float spiral = clamp(arm2 + arm4, 0.0, 1.0);
    float dustLane = smoothstep(0.15, 0.65, sin(twist * 2.0 + 0.75)) * smoothstep(0.12, 0.45, t) * (1.0 - smoothstep(0.75, 1.0, t));
    float h2Knot = pow(0.5 + 0.5 * sin(twist * 9.0 + t * 24.0), 8.0) * arm2;

    vec3 armColor = mix(linBase, vec3(0.45, 0.72, 1.0), 0.55);
    vec3 finalCol = bulgeCol * 1.4 + armColor * spiral * radialFade * 1.15 + vec3(1.0, 0.35, 0.58) * h2Knot * radialFade * 0.95;
    finalCol *= (1.0 - dustLane * 0.42);
    float a = clamp((exp(-t * 7.5) + spiral * radialFade * 0.85) * smoothstep(1.0, 0.82, t), 0.0, 0.92);
    fragColor = vec4(pow(acesFilm(finalCol), vec3(1.0 / 2.2)), a);
    return;
  }

  // Mode 0: Multi-band Planetary Ice/Silicate Rings (C, B, Cassini Division, A, F)
  float cRing = smoothstep(0.02, 0.08, t) * (1.0 - smoothstep(0.22, 0.27, t)) * 0.32;
  float bRing = smoothstep(0.23, 0.29, t) * (1.0 - smoothstep(0.55, 0.60, t)) * 0.92;
  float cassini = 1.0 - exp(-pow((t - 0.615) * 26.0, 2.0)) * 0.94;
  float aRing = smoothstep(0.63, 0.68, t) * (1.0 - smoothstep(0.89, 0.93, t)) * 0.68;
  float encke = 1.0 - exp(-pow((t - 0.845) * 65.0, 2.0)) * 0.75;
  float fRing = exp(-pow((t - 0.965) * 55.0, 2.0)) * 0.42;

  float ringlets = 0.78 + 0.22 * sin(t * 74.0) * cos(t * 23.0);
  float opticalDepth = clamp((cRing + bRing + aRing) * cassini * encke + fRing, 0.0, 0.95);

  // Geometric planet-on-ring eclipse shadow
  vec3 toSun = normalize(uLightOrigin - uCenter);
  vec3 rel = vWorldPos - uCenter;
  float alongSun = dot(rel, toSun);
  float perp = length(rel - toSun * alongSun);
  float shadow = (alongSun < 0.0 && perp < uPlanetRadius * 0.99) ? 0.04 : 1.0;

  // Color variation from icy inner A/B rings to dusty C-ring
  vec3 icyCol = mix(linBase * 0.72, mix(linBase, vec3(0.95, 0.92, 0.86), 0.35), smoothstep(0.18, 0.55, t));
  vec3 lit = icyCol * ringlets * shadow;
  fragColor = vec4(pow(acesFilm(lit), vec3(1.0 / 2.2)), opticalDepth * 0.84);
}
`;

const LINE_VS = `#version 300 es
in vec3 aPos;
in vec4 aColor;
uniform mat4 uViewProj;
out vec4 vColor;
void main() {
  vColor = aColor;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

const LINE_FS = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 fragColor;
void main() {
  fragColor = vColor;
}
`;

const POINT_VS = `#version 300 es
in vec3 aPos;
in float aSize;
in vec4 aColor;
uniform mat4 uViewProj;
uniform float uDpr;
out vec4 vColor;
void main() {
  vColor = aColor;
  gl_Position = uViewProj * vec4(aPos, 1.0);
  gl_PointSize = clamp(aSize * uDpr, 1.0, 52.0);
}
`;

const POINT_FS = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 fragColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(c, c);
  if (d2 > 1.0) discard;
  float soft = exp(-d2 * 3.6);
  float core = exp(-d2 * 14.0);
  float alpha = vColor.a * clamp(soft * 0.65 + core * 0.65, 0.0, 1.0);
  vec3 col = mix(vColor.rgb, vec3(1.0), core * 0.35);
  fragColor = vec4(col, alpha);
}
`;

const HALO_VS = `#version 300 es
in vec2 aQuad;
uniform mat4 uViewProj;
uniform vec3 uCameraPos;
uniform vec3 uWorldUp;
uniform vec3 uCenter;
uniform float uRadius;
out vec2 vLocal;

void main() {
  vec3 toCam = uCameraPos - uCenter;
  vec3 forward = length(toCam) > 0.001 ? normalize(toCam) : vec3(0.0, 0.0, 1.0);
  vec3 right = cross(uWorldUp, forward);
  right = length(right) > 0.001 ? normalize(right) : vec3(1.0, 0.0, 0.0);
  vec3 up = normalize(cross(forward, right));

  vec3 pos = uCenter + (right * aQuad.x + up * aQuad.y) * uRadius;
  vLocal = aQuad;
  gl_Position = uViewProj * vec4(pos, 1.0);
}
`;

const HALO_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
out vec4 fragColor;
uniform vec3 uColor;
uniform float uAlpha;
uniform float uSpikes;
uniform float uIsGravLens;
uniform float uFlare;
uniform sampler2D uPhotoTex;
uniform float uHasPhoto;

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  float r = length(vLocal);
  if (r > 1.0) discard;
  vec3 linCol = pow(max(uColor, vec3(0.0)), vec3(2.2));

  // Real Hubble / JWST / DSS2 / SDO photograph blended seamlessly into 3D space
  if (uHasPhoto > 0.5) {
    vec2 pUv = vec2(vLocal.x * 0.5 + 0.5, 0.5 - vLocal.y * 0.5);
    vec3 imgLin = pow(max(texture(uPhotoTex, pUv).rgb, vec3(0.0)), vec3(2.2));
    float radialMask = smoothstep(0.96, 0.28, r);
    float lum = dot(imgLin, vec3(0.299, 0.587, 0.114));
    float a = radialMask * clamp(smoothstep(0.02, 0.35, lum) * 0.92 + 0.16, 0.0, 0.96) * max(0.55, uAlpha);
    fragColor = vec4(pow(acesFilm(imgLin * 1.25), vec3(1.0 / 2.2)), a);
    return;
  }

  // Black hole gravitational lensing arcs bending around the event horizon shadow
  if (uIsGravLens > 0.5) {
    float einstein = exp(-pow((r - 0.36) * 14.0, 2.0)) * 1.45;
    float upperArc = exp(-pow((r - 0.44) * 9.5, 2.0)) * smoothstep(-0.1, 0.4, abs(vLocal.y));
    float innerHalo = exp(-r * 4.5) * 0.42;
    float mask = smoothstep(0.18, 0.29, r) * (1.0 - r);
    vec3 lensCol = mix(vec3(1.0, 0.52, 0.18), vec3(0.95, 0.92, 1.0), clamp(einstein, 0.0, 1.0));
    float a = clamp((einstein + upperArc + innerHalo) * mask * uAlpha * 1.3, 0.0, 1.0);
    fragColor = vec4(pow(acesFilm(lensCol * (einstein + upperArc + 0.3)), vec3(1.0 / 2.2)), a);
    return;
  }

  float glow = exp(-r * 4.2) * (1.0 - r);
  float spike = 0.0;
  if (uSpikes > 0.5) {
    float sx = exp(-abs(vLocal.y) * 38.0) * exp(-abs(vLocal.x) * 3.8);
    float sy = exp(-abs(vLocal.x) * 38.0) * exp(-abs(vLocal.y) * 3.8);
    spike = (sx + sy) * 0.55 * (1.0 - r);
  }
  // Optical SpaceEngine anamorphic horizontal cyan flare + chromatic aperture halo ring
  float anamorphic = 0.0;
  vec3 flareTint = vec3(0.0);
  if (uFlare > 0.5) {
    anamorphic = exp(-abs(vLocal.y) * 58.0) * exp(-abs(vLocal.x) * 1.9) * 0.38 * (1.0 - r);
    float chromaRing = exp(-pow((r - 0.52) * 22.0, 2.0)) * 0.14;
    flareTint = vec3(0.35, 0.72, 1.0) * anamorphic + vec3(0.95, 0.62, 0.32) * chromaRing;
  }
  float a = clamp((glow + spike + anamorphic) * uAlpha, 0.0, 1.0);
  vec3 col = mix(linCol, vec3(1.0, 0.98, 0.95), clamp(spike + glow * 0.4, 0.0, 1.0)) + flareTint;
  fragColor = vec4(pow(acesFilm(col), vec3(1.0 / 2.2)), a);
}
`;

export class SpaceEngine3dRenderer {
  private gl: WebGL2RenderingContext;
  private skyProg: WebGLProgram;
  private sphereProg: WebGLProgram;
  private ringProg: WebGLProgram;
  private lineProg: WebGLProgram;
  private pointProg: WebGLProgram;
  private haloProg: WebGLProgram;

  private skyVao: WebGLVertexArrayObject;
  private sphereVao: WebGLVertexArrayObject;
  private sphereIndexCount: number;
  private horizonSphereVao: WebGLVertexArrayObject;
  private horizonSphereIndexCount: number;
  private lowSphereVao: WebGLVertexArrayObject;
  private lowSphereIndexCount: number;
  private craftVaos = new Map<CraftModelKind, { vao: WebGLVertexArrayObject; indexCount: number }>();
  private ringVao: WebGLVertexArrayObject;
  private ringIndexCount: number;
  private diskVao: WebGLVertexArrayObject;
  private diskIndexCount: number;
  private haloVao: WebGLVertexArrayObject;
  private lineVao: WebGLVertexArrayObject;
  private linePosBuf: WebGLBuffer;
  private lineColBuf: WebGLBuffer;
  private pointVao: WebGLVertexArrayObject;
  private pointPosBuf: WebGLBuffer;
  private pointSizeBuf: WebGLBuffer;
  private pointColBuf: WebGLBuffer;

  private earthTexture: WebGLTexture;
  private skyTexture: WebGLTexture;
  private gibsTexture: WebGLTexture | null = null;
  private useGibsTexture = false;
  private planetTextures = new Map<string, WebGLTexture>();
  private photoTextures = new Map<string, WebGLTexture>();
  private missingPlanetTextures = new Set<string>();

  private staticLineData: { positions: Float32Array; colors: Float32Array; vertexCount: number } | null =
    null;
  private staticLineVao: WebGLVertexArrayObject;
  private staticLinePosBuf: WebGLBuffer;
  private staticLineColBuf: WebGLBuffer;

  private staticPointBatches: Array<{
    vao: WebGLVertexArrayObject;
    posBuf: WebGLBuffer;
    sizeBuf: WebGLBuffer;
    colBuf: WebGLBuffer;
    count: number;
    additive: boolean;
  }> = [];

  constructor(
    canvas: HTMLCanvasElement,
    defaultEarthCanvas: HTMLCanvasElement | null,
    skyCanvas: HTMLCanvasElement | null = null,
  ) {
    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('WebGL2 unavailable');
    }
    this.gl = gl;

    const skyProg = compileProgram(gl, SKY_VS, SKY_FS);
    const sphereProg = compileProgram(gl, SPHERE_VS, SPHERE_FS);
    const ringProg = compileProgram(gl, RING_VS, RING_FS);
    const lineProg = compileProgram(gl, LINE_VS, LINE_FS);
    const pointProg = compileProgram(gl, POINT_VS, POINT_FS);
    const haloProg = compileProgram(gl, HALO_VS, HALO_FS);
    if (!skyProg || !sphereProg || !ringProg || !lineProg || !pointProg || !haloProg) {
      throw new Error('Failed to compile SpaceEngine 3D shaders');
    }

    this.skyProg = skyProg;
    this.sphereProg = sphereProg;
    this.ringProg = ringProg;
    this.lineProg = lineProg;
    this.pointProg = pointProg;
    this.haloProg = haloProg;

    // 0. Fullscreen 3D skybox quad VAO
    const skyVao = gl.createVertexArray();
    if (!skyVao) throw new Error('Failed to allocate skybox VAO');
    this.skyVao = skyVao;
    gl.bindVertexArray(skyVao);
    this.bindAttribBuffer(
      skyProg,
      'aQuad',
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      2,
    );

    // 1. Standard sphere geometry VAO (fast 1280 tris) + high-res horizon surface VAO (only when Standing)
    const sp = buildSphereMesh(20, 32);
    this.sphereIndexCount = sp.indexCount;
    const sphereVao = gl.createVertexArray();
    if (!sphereVao) throw new Error('Failed to allocate sphere VAO');
    this.sphereVao = sphereVao;
    gl.bindVertexArray(sphereVao);
    this.bindAttribBuffer(sphereProg, 'aPos', sp.positions, 3);
    this.bindAttribBuffer(sphereProg, 'aNormal', sp.normals, 3);
    this.bindAttribBuffer(sphereProg, 'aUv', sp.uvs, 2);
    const spIdx = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, spIdx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sp.indices, gl.STATIC_DRAW);

    const hsp = buildSphereMesh(36, 72);
    this.horizonSphereIndexCount = hsp.indexCount;
    const horizonSphereVao = gl.createVertexArray();
    if (!horizonSphereVao) throw new Error('Failed to allocate horizon sphere VAO');
    this.horizonSphereVao = horizonSphereVao;
    gl.bindVertexArray(horizonSphereVao);
    this.bindAttribBuffer(sphereProg, 'aPos', hsp.positions, 3);
    this.bindAttribBuffer(sphereProg, 'aNormal', hsp.normals, 3);
    this.bindAttribBuffer(sphereProg, 'aUv', hsp.uvs, 2);
    const hspIdx = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, hspIdx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, hsp.indices, gl.STATIC_DRAW);

    const lowSp = buildSphereMesh(10, 16);
    this.lowSphereIndexCount = lowSp.indexCount;
    const lowSphereVao = gl.createVertexArray();
    if (!lowSphereVao) throw new Error('Failed to allocate low-LOD sphere VAO');
    this.lowSphereVao = lowSphereVao;
    gl.bindVertexArray(lowSphereVao);
    this.bindAttribBuffer(sphereProg, 'aPos', lowSp.positions, 3);
    this.bindAttribBuffer(sphereProg, 'aNormal', lowSp.normals, 3);
    this.bindAttribBuffer(sphereProg, 'aUv', lowSp.uvs, 2);
    const lowSpIdx = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lowSpIdx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lowSp.indices, gl.STATIC_DRAW);

    // 2. Ring geometry VAO (planetary rings & accretion disks) + Galaxy continuous disk VAO
    const rg = buildRingMesh(0.42, 1.0, 56);
    this.ringIndexCount = rg.indexCount;
    const ringVao = gl.createVertexArray();
    if (!ringVao) throw new Error('Failed to allocate ring VAO');
    this.ringVao = ringVao;
    gl.bindVertexArray(ringVao);
    this.bindAttribBuffer(ringProg, 'aPos', rg.positions, 3);
    this.bindAttribBuffer(ringProg, 'aUv', rg.uvs, 2);
    const rgIdx = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, rgIdx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, rg.indices, gl.STATIC_DRAW);

    const dk = buildRingMesh(0.02, 1.0, 48);
    this.diskIndexCount = dk.indexCount;
    const diskVao = gl.createVertexArray();
    if (!diskVao) throw new Error('Failed to allocate galaxy disk VAO');
    this.diskVao = diskVao;
    gl.bindVertexArray(diskVao);
    this.bindAttribBuffer(ringProg, 'aPos', dk.positions, 3);
    this.bindAttribBuffer(ringProg, 'aUv', dk.uvs, 2);
    const dkIdx = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, dkIdx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, dk.indices, gl.STATIC_DRAW);

    // 2b. Authentic 3D Multi-Part Spacecraft, Satellite & Irregular Asteroid Mesh VAOs
    const craftKinds: Array<Exclude<CraftModelKind, 'asteroid'>> = [
      'iss',
      'tiangong',
      'hst',
      'jwst',
      'voyager',
      'psp',
      'juno',
      'starlink',
      'radar_dish',
      'sat_wing',
    ];
    for (const cKind of craftKinds) {
      const cm = buildCraftMesh(cKind);
      const cVao = gl.createVertexArray();
      if (!cVao) continue;
      gl.bindVertexArray(cVao);
      this.bindAttribBuffer(sphereProg, 'aPos', cm.positions, 3);
      this.bindAttribBuffer(sphereProg, 'aNormal', cm.normals, 3);
      this.bindAttribBuffer(sphereProg, 'aUv', cm.uvs, 2);
      const cIdx = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cIdx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cm.indices, gl.STATIC_DRAW);
      this.craftVaos.set(cKind, { vao: cVao, indexCount: cm.indexCount });
    }
    const astMesh = buildAsteroidMesh();
    const astVao = gl.createVertexArray();
    if (astVao) {
      gl.bindVertexArray(astVao);
      this.bindAttribBuffer(sphereProg, 'aPos', astMesh.positions, 3);
      this.bindAttribBuffer(sphereProg, 'aNormal', astMesh.normals, 3);
      this.bindAttribBuffer(sphereProg, 'aUv', astMesh.uvs, 2);
      const aIdx = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, aIdx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, astMesh.indices, gl.STATIC_DRAW);
      this.craftVaos.set('asteroid', { vao: astVao, indexCount: astMesh.indexCount });
    }

    // 3. Billboard halo quad VAO
    const haloVao = gl.createVertexArray();
    if (!haloVao) throw new Error('Failed to allocate halo VAO');
    this.haloVao = haloVao;
    gl.bindVertexArray(haloVao);
    this.bindAttribBuffer(
      haloProg,
      'aQuad',
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      2,
    );

    // 4. Dynamic & static line VAOs
    this.lineVao = gl.createVertexArray() as WebGLVertexArrayObject;
    this.linePosBuf = gl.createBuffer() as WebGLBuffer;
    this.lineColBuf = gl.createBuffer() as WebGLBuffer;

    this.staticLineVao = gl.createVertexArray() as WebGLVertexArrayObject;
    this.staticLinePosBuf = gl.createBuffer() as WebGLBuffer;
    this.staticLineColBuf = gl.createBuffer() as WebGLBuffer;

    // 5. Dynamic point VAOs
    this.pointVao = gl.createVertexArray() as WebGLVertexArrayObject;
    this.pointPosBuf = gl.createBuffer() as WebGLBuffer;
    this.pointSizeBuf = gl.createBuffer() as WebGLBuffer;
    this.pointColBuf = gl.createBuffer() as WebGLBuffer;

    gl.bindVertexArray(null);

    // 6. Earth surface texture
    const earthTex = gl.createTexture();
    if (!earthTex) throw new Error('Failed to create Earth texture');
    this.earthTexture = earthTex;
    gl.bindTexture(gl.TEXTURE_2D, earthTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (defaultEarthCanvas) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, defaultEarthCanvas);
      gl.generateMipmap(gl.TEXTURE_2D);
    } else {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([15, 45, 95, 255]),
      );
    }

    // 7. Pre-baked deep-space Milky Way skybox texture
    const skyTex = gl.createTexture();
    if (!skyTex) throw new Error('Failed to create skybox texture');
    this.skyTexture = skyTex;
    gl.bindTexture(gl.TEXTURE_2D, skyTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (skyCanvas) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, skyCanvas);
    } else {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([4, 6, 12, 255]),
      );
    }
  }

  private bindAttribBuffer(
    prog: WebGLProgram,
    name: string,
    data: Float32Array,
    size: number,
  ): void {
    const loc = this.gl.getAttribLocation(prog, name);
    if (loc < 0) return;
    const buf = this.gl.createBuffer();
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buf);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, data, this.gl.STATIC_DRAW);
    this.gl.enableVertexAttribArray(loc);
    this.gl.vertexAttribPointer(loc, size, this.gl.FLOAT, false, 0, 0);
  }

  public setGibsEarthImage(img: HTMLImageElement | null): void {
    const gl = this.gl;
    if (!img) {
      this.useGibsTexture = false;
      return;
    }
    try {
      if (!this.gibsTexture) {
        this.gibsTexture = gl.createTexture();
      }
      if (!this.gibsTexture) return;
      gl.bindTexture(gl.TEXTURE_2D, this.gibsTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      this.useGibsTexture = true;
    } catch {
      this.useGibsTexture = false;
    }
  }

  public setBodyTexture(bodyId: string, img: HTMLImageElement): void {
    const gl = this.gl;
    try {
      if (bodyId === 'planet-earth') {
        gl.bindTexture(gl.TEXTURE_2D, this.earthTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        return;
      }
      let tex = this.planetTextures.get(bodyId);
      if (!tex) {
        tex = gl.createTexture() ?? undefined;
        if (!tex) return;
        this.planetTextures.set(bodyId, tex);
      }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    } catch {
      // Preserve procedural/atlas fallback on CORS or upload error
    }
  }

  public setPhotoTexture(objectId: string, img: HTMLImageElement): void {
    const gl = this.gl;
    try {
      let tex = this.photoTextures.get(objectId);
      if (!tex) {
        tex = gl.createTexture() ?? undefined;
        if (!tex) return;
        this.photoTextures.set(objectId, tex);
      }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    } catch {
      // Keep shader halo fallback on error
    }
  }

  private packLines(lines: SceneLine3d[]): {
    positions: Float32Array;
    colors: Float32Array;
    vertexCount: number;
  } {
    let segCount = 0;
    for (const line of lines) {
      if (line.points.length >= 2) {
        segCount += line.points.length - 1;
      }
    }
    const positions = new Float32Array(segCount * 2 * 3);
    const colors = new Float32Array(segCount * 2 * 4);
    let pi = 0;
    let ci = 0;
    for (const line of lines) {
      const [r, g, b, a] = line.color;
      const rn = r / 255;
      const gn = g / 255;
      const bn = b / 255;
      const an = a / 255;
      for (let i = 0; i < line.points.length - 1; i++) {
        const p1 = line.points[i];
        const p2 = line.points[i + 1];
        if (!p1 || !p2) continue;
        positions[pi++] = p1[0];
        positions[pi++] = p1[1];
        positions[pi++] = p1[2];
        positions[pi++] = p2[0];
        positions[pi++] = p2[1];
        positions[pi++] = p2[2];

        colors[ci++] = rn;
        colors[ci++] = gn;
        colors[ci++] = bn;
        colors[ci++] = an;
        colors[ci++] = rn;
        colors[ci++] = gn;
        colors[ci++] = bn;
        colors[ci++] = an;
      }
    }
    return { positions, colors, vertexCount: segCount * 2 };
  }

  private packPoints(batch: ScenePointBatch3d): {
    positions: Float32Array;
    sizes: Float32Array;
    colors: Float32Array;
    count: number;
  } {
    const count = batch.points.length;
    const positions = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const colors = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const pt = batch.points[i];
      if (!pt) continue;
      positions[i * 3] = pt.position[0];
      positions[i * 3 + 1] = pt.position[1];
      positions[i * 3 + 2] = pt.position[2];
      sizes[i] = pt.sizePx;
      colors[i * 4] = pt.color[0] / 255;
      colors[i * 4 + 1] = pt.color[1] / 255;
      colors[i * 4 + 2] = pt.color[2] / 255;
      colors[i * 4 + 3] = pt.color[3] / 255;
    }
    return { positions, sizes, colors, count };
  }

  public uploadStaticGeometry(lines: SceneLine3d[], pointBatches: ScenePointBatch3d[]): void {
    const gl = this.gl;
    const packed = this.packLines(lines);
    this.staticLineData = packed;
    if (packed.vertexCount > 0) {
      gl.bindVertexArray(this.staticLineVao);
      const posLoc = gl.getAttribLocation(this.lineProg, 'aPos');
      const colLoc = gl.getAttribLocation(this.lineProg, 'aColor');
      gl.bindBuffer(gl.ARRAY_BUFFER, this.staticLinePosBuf);
      gl.bufferData(gl.ARRAY_BUFFER, packed.positions, gl.STATIC_DRAW);
      if (posLoc >= 0) {
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 0, 0);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.staticLineColBuf);
      gl.bufferData(gl.ARRAY_BUFFER, packed.colors, gl.STATIC_DRAW);
      if (colLoc >= 0) {
        gl.enableVertexAttribArray(colLoc);
        gl.vertexAttribPointer(colLoc, 4, gl.FLOAT, false, 0, 0);
      }
    }

    for (const old of this.staticPointBatches) {
      gl.deleteBuffer(old.posBuf);
      gl.deleteBuffer(old.sizeBuf);
      gl.deleteBuffer(old.colBuf);
      gl.deleteVertexArray(old.vao);
    }
    this.staticPointBatches = [];

    for (const batch of pointBatches) {
      if (batch.points.length === 0) continue;
      const pp = this.packPoints(batch);
      const vao = gl.createVertexArray();
      const posBuf = gl.createBuffer();
      const sizeBuf = gl.createBuffer();
      const colBuf = gl.createBuffer();
      if (!vao || !posBuf || !sizeBuf || !colBuf) continue;

      gl.bindVertexArray(vao);
      const pLoc = gl.getAttribLocation(this.pointProg, 'aPos');
      const sLoc = gl.getAttribLocation(this.pointProg, 'aSize');
      const cLoc = gl.getAttribLocation(this.pointProg, 'aColor');

      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, pp.positions, gl.STATIC_DRAW);
      if (pLoc >= 0) {
        gl.enableVertexAttribArray(pLoc);
        gl.vertexAttribPointer(pLoc, 3, gl.FLOAT, false, 0, 0);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, sizeBuf);
      gl.bufferData(gl.ARRAY_BUFFER, pp.sizes, gl.STATIC_DRAW);
      if (sLoc >= 0) {
        gl.enableVertexAttribArray(sLoc);
        gl.vertexAttribPointer(sLoc, 1, gl.FLOAT, false, 0, 0);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
      gl.bufferData(gl.ARRAY_BUFFER, pp.colors, gl.STATIC_DRAW);
      if (cLoc >= 0) {
        gl.enableVertexAttribArray(cLoc);
        gl.vertexAttribPointer(cLoc, 4, gl.FLOAT, false, 0, 0);
      }

      this.staticPointBatches.push({
        vao,
        posBuf,
        sizeBuf,
        colBuf,
        count: pp.count,
        additive: batch.additive,
      });
    }

    gl.bindVertexArray(null);
  }

  private getOrCreatePlanetTexture(bodyId: string): WebGLTexture | null {
    const existing = this.planetTextures.get(bodyId);
    if (existing) return existing;
    if (this.missingPlanetTextures.has(bodyId)) return null;

    const canvas = buildPlanetaryTextureAtlasCanvas(bodyId);
    if (!canvas) {
      this.missingPlanetTextures.add(bodyId);
      return null;
    }
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) {
      this.missingPlanetTextures.add(bodyId);
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    this.planetTextures.set(bodyId, tex);
    return tex;
  }

  public computeViewProj(
    width: number,
    height: number,
    eye: Vec3,
    target: Vec3,
    far = 8000,
    worldUp: Vec3 = [0, 0, 1],
    near = 0.25,
  ): Mat4 {
    const aspect = width / Math.max(1, height);
    const proj = perspectiveMat4((48 * Math.PI) / 180, aspect, near, far);
    const view = lookAtMat4(eye, target, worldUp);
    return multiplyMat4(proj, view);
  }

  public render(
    width: number,
    height: number,
    dpr: number,
    eye: Vec3,
    target: Vec3,
    elapsedSec: number,
    data: SceneRenderData3d,
  ): Mat4 {
    const gl = this.gl;
    gl.viewport(0, 0, Math.floor(width * dpr), Math.floor(height * dpr));
    gl.clearColor(0.002, 0.003, 0.008, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const worldUp: Vec3 = data.worldUp ?? [0, 0, 1];
    const near = data.nearPlane ?? 0.25;
    const viewProj = this.computeViewProj(width, height, eye, target, 8000, worldUp, near);
    const invViewProj = invertMat4(viewProj);

    // 0. Deep-Space Procedural Skybox (Milky Way Galactic Plane + Sidereal GMST + Horizon Sky Dome)
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.useProgram(this.skyProg);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.skyTexture);
    gl.uniform1i(gl.getUniformLocation(this.skyProg, 'uSkyTex'), 1);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.skyProg, 'uInvViewProj'), false, invViewProj);
    gl.uniform3f(gl.getUniformLocation(this.skyProg, 'uCameraPos'), eye[0], eye[1], eye[2]);
    gl.uniform1f(gl.getUniformLocation(this.skyProg, 'uSkyExposure'), data.skyExposure ?? 1.0);
    gl.uniform1f(gl.getUniformLocation(this.skyProg, 'uSkyRotZ'), data.skyRotationZRad ?? 0);
    const hor = data.horizon;
    gl.uniform1f(gl.getUniformLocation(this.skyProg, 'uHorizonActive'), hor?.active ? 1 : 0);
    const hZen = hor?.zenith ?? [0, 0, 1];
    const hSun = hor?.solarDir ?? [1, 0, 0];
    gl.uniform3f(gl.getUniformLocation(this.skyProg, 'uHorizonZenith'), hZen[0], hZen[1], hZen[2]);
    gl.uniform1f(
      gl.getUniformLocation(this.skyProg, 'uSolarAltDeg'),
      hor?.solarAltitudeDeg ?? -30,
    );
    gl.uniform3f(gl.getUniformLocation(this.skyProg, 'uHorizonSunDir'), hSun[0], hSun[1], hSun[2]);
    const hAtm = hor?.atmColor ?? [0.22, 0.46, 0.82];
    gl.uniform3f(gl.getUniformLocation(this.skyProg, 'uHorizonAtmColor'), hAtm[0], hAtm[1], hAtm[2]);
    gl.uniform1f(gl.getUniformLocation(this.skyProg, 'uHorizonDensity'), hor?.atmDensity ?? 1.0);
    gl.bindVertexArray(this.skyVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 1. Parallax Foreground Starfield & Nebulae Point Clouds
    gl.enable(gl.BLEND);
    gl.useProgram(this.pointProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.pointProg, 'uViewProj'), false, viewProj);
    gl.uniform1f(gl.getUniformLocation(this.pointProg, 'uDpr'), dpr);

    for (const batch of this.staticPointBatches) {
      gl.blendFunc(gl.SRC_ALPHA, batch.additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(batch.vao);
      gl.drawArrays(gl.POINTS, 0, batch.count);
    }

    // 2. Depth-Tested 3D Orbital Paths (Static + Dynamic)
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.lineProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.lineProg, 'uViewProj'), false, viewProj);

    if (this.staticLineData && this.staticLineData.vertexCount > 0) {
      gl.bindVertexArray(this.staticLineVao);
      gl.drawArrays(gl.LINES, 0, this.staticLineData.vertexCount);
    }

    if (data.dynamicLines.length > 0) {
      const packedDyn = this.packLines(data.dynamicLines);
      if (packedDyn.vertexCount > 0) {
        gl.bindVertexArray(this.lineVao);
        const posLoc = gl.getAttribLocation(this.lineProg, 'aPos');
        const colLoc = gl.getAttribLocation(this.lineProg, 'aColor');
        gl.bindBuffer(gl.ARRAY_BUFFER, this.linePosBuf);
        gl.bufferData(gl.ARRAY_BUFFER, packedDyn.positions, gl.DYNAMIC_DRAW);
        if (posLoc >= 0) {
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 0, 0);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.lineColBuf);
        gl.bufferData(gl.ARRAY_BUFFER, packedDyn.colors, gl.DYNAMIC_DRAW);
        if (colLoc >= 0) {
          gl.enableVertexAttribArray(colLoc);
          gl.vertexAttribPointer(colLoc, 4, gl.FLOAT, false, 0, 0);
        }
        gl.drawArrays(gl.LINES, 0, packedDyn.vertexCount);
      }
    }

    // 3. Dynamic 3D Point Batches (Moon belts, deep-sky spiral star clouds, fireballs)
    if (data.dynamicPoints.length > 0) {
      gl.useProgram(this.pointProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.pointProg, 'uViewProj'), false, viewProj);
      gl.uniform1f(gl.getUniformLocation(this.pointProg, 'uDpr'), dpr);
      gl.depthMask(false);
      for (const batch of data.dynamicPoints) {
        if (batch.points.length === 0) continue;
        const pp = this.packPoints(batch);
        gl.blendFunc(gl.SRC_ALPHA, batch.additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(this.pointVao);
        const pLoc = gl.getAttribLocation(this.pointProg, 'aPos');
        const sLoc = gl.getAttribLocation(this.pointProg, 'aSize');
        const cLoc = gl.getAttribLocation(this.pointProg, 'aColor');
        gl.bindBuffer(gl.ARRAY_BUFFER, this.pointPosBuf);
        gl.bufferData(gl.ARRAY_BUFFER, pp.positions, gl.DYNAMIC_DRAW);
        if (pLoc >= 0) {
          gl.enableVertexAttribArray(pLoc);
          gl.vertexAttribPointer(pLoc, 3, gl.FLOAT, false, 0, 0);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.pointSizeBuf);
        gl.bufferData(gl.ARRAY_BUFFER, pp.sizes, gl.DYNAMIC_DRAW);
        if (sLoc >= 0) {
          gl.enableVertexAttribArray(sLoc);
          gl.vertexAttribPointer(sLoc, 1, gl.FLOAT, false, 0, 0);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.pointColBuf);
        gl.bufferData(gl.ARRAY_BUFFER, pp.colors, gl.DYNAMIC_DRAW);
        if (cLoc >= 0) {
          gl.enableVertexAttribArray(cLoc);
          gl.vertexAttribPointer(cLoc, 4, gl.FLOAT, false, 0, 0);
        }
        gl.drawArrays(gl.POINTS, 0, pp.count);
      }
      gl.depthMask(true);
    }

    // 4. True 3D Shaded Celestial Spheres (Sun, Planets, Earth, Moons, Stars, Black Holes)
    gl.useProgram(this.sphereProg);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.sphereVao);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.sphereProg, 'uViewProj'), false, viewProj);
    gl.uniform3f(gl.getUniformLocation(this.sphereProg, 'uCameraPos'), eye[0], eye[1], eye[2]);
    gl.uniform3f(
      gl.getUniformLocation(this.sphereProg, 'uLightOrigin'),
      data.lightOrigin[0],
      data.lightOrigin[1],
      data.lightOrigin[2],
    );
    const sunDir = data.sunDirection ?? [1, 0.25, 0.2];
    gl.uniform3f(gl.getUniformLocation(this.sphereProg, 'uSunDir'), sunDir[0], sunDir[1], sunDir[2]);
    gl.uniform1f(
      gl.getUniformLocation(this.sphereProg, 'uLightDirectional'),
      data.lightIsDirectional ? 1 : 0,
    );
    gl.uniform1f(gl.getUniformLocation(this.sphereProg, 'uTime'), elapsedSec);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(
      gl.TEXTURE_2D,
      this.useGibsTexture && this.gibsTexture ? this.gibsTexture : this.earthTexture,
    );
    gl.uniform1i(gl.getUniformLocation(this.sphereProg, 'uEarthTex'), 0);
    gl.uniform1i(gl.getUniformLocation(this.sphereProg, 'uPlanetTex'), 2);

    const casters = data.eclipseCasters ?? [];
    for (let ei = 0; ei < 4; ei++) {
      const c = casters[ei];
      const uLoc = gl.getUniformLocation(this.sphereProg, `uEclipseCasters[${ei}]`);
      if (c) {
        gl.uniform4f(uLoc, c.position[0], c.position[1], c.position[2], c.radius);
      } else {
        gl.uniform4f(uLoc, 0, 0, 0, 0);
      }
    }

    const locCenter = gl.getUniformLocation(this.sphereProg, 'uCenter');
    const locRadius = gl.getUniformLocation(this.sphereProg, 'uRadius');
    const locSpin = gl.getUniformLocation(this.sphereProg, 'uSpinRad');
    const locTilt = gl.getUniformLocation(this.sphereProg, 'uAxialTiltRad');
    const locHasPlanetTex = gl.getUniformLocation(this.sphereProg, 'uHasPlanetTex');
    const locKind = gl.getUniformLocation(this.sphereProg, 'uKind');
    const locStyle = gl.getUniformLocation(this.sphereProg, 'uStyle');
    const locGas = gl.getUniformLocation(this.sphereProg, 'uIsGasGiant');
    const locAtm = gl.getUniformLocation(this.sphereProg, 'uHasAtm');
    const locCol = gl.getUniformLocation(this.sphereProg, 'uColor');
    const locAtmCol = gl.getUniformLocation(this.sphereProg, 'uAtmColor');
    const locSeed = gl.getUniformLocation(this.sphereProg, 'uSeed');
    const locHasRingShadow = gl.getUniformLocation(this.sphereProg, 'uHasRingShadow');
    const locRingInner = gl.getUniformLocation(this.sphereProg, 'uRingInner');
    const locRingOuter = gl.getUniformLocation(this.sphereProg, 'uRingOuter');
    const locRingTiltX = gl.getUniformLocation(this.sphereProg, 'uRingTiltX');
    const locRingTiltY = gl.getUniformLocation(this.sphereProg, 'uRingTiltY');
    const locCutaway = gl.getUniformLocation(this.sphereProg, 'uCutaway');
    const locCutRadii = gl.getUniformLocation(this.sphereProg, 'uCutRadii');
    const locCutCol0 = gl.getUniformLocation(this.sphereProg, 'uCutCol0');
    const locCutCol1 = gl.getUniformLocation(this.sphereProg, 'uCutCol1');
    const locCutCol2 = gl.getUniformLocation(this.sphereProg, 'uCutCol2');
    const locCutCol3 = gl.getUniformLocation(this.sphereProg, 'uCutCol3');
    const locAmbientFloor = gl.getUniformLocation(this.sphereProg, 'uAmbientFloor');
    const locHorizonGround = gl.getUniformLocation(this.sphereProg, 'uHorizonGround');
    gl.uniform1f(locAmbientFloor, data.horizon?.active ? 0.085 : 0.0);

    for (const sp of data.spheres) {
      if (sp.kind === 5) continue; // Galaxies render via dedicated disk + core bulge
      gl.uniform1f(locHorizonGround, sp.horizonGround ? 1 : 0);
      const craftEntry = sp.craftModel ? this.craftVaos.get(sp.craftModel) : undefined;
      const useHorizonLod = Boolean(data.horizon?.active && sp.highResSphere);
      const useLowLod =
        !sp.cutaway &&
        !sp.highResSphere &&
        (sp.kind === 4 || (sp.kind !== 0 && sp.radius < 2.2));
      const activeIndexCount = craftEntry
        ? craftEntry.indexCount
        : useHorizonLod
          ? this.horizonSphereIndexCount
          : useLowLod
            ? this.lowSphereIndexCount
            : this.sphereIndexCount;
      gl.bindVertexArray(
        craftEntry
          ? craftEntry.vao
          : useHorizonLod
            ? this.horizonSphereVao
            : useLowLod
              ? this.lowSphereVao
              : this.sphereVao,
      );

      const pTex = sp.albedoId ? this.getOrCreatePlanetTexture(sp.albedoId) : null;
      if (pTex) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, pTex);
        gl.uniform1f(locHasPlanetTex, 1);
      } else {
        gl.uniform1f(locHasPlanetTex, 0);
      }

      gl.uniform3f(locCenter, sp.position[0], sp.position[1], sp.position[2]);
      gl.uniform1f(locRadius, sp.radius);
      gl.uniform1f(locSpin, (sp.spinOffsetRad ?? 0) + elapsedSec * sp.spinSpeed);
      gl.uniform1f(locTilt, sp.axialTiltRad ?? 0);
      gl.uniform1f(locKind, sp.kind);
      gl.uniform1f(locStyle, sp.bodyStyle ?? 10);
      gl.uniform1f(locGas, sp.isGasGiant ? 1 : 0);
      gl.uniform1f(locAtm, sp.hasAtmosphere ? 1 : 0);
      gl.uniform3f(locCol, sp.color[0] / 255, sp.color[1] / 255, sp.color[2] / 255);
      gl.uniform3f(
        locAtmCol,
        sp.atmosphereColor[0] / 255,
        sp.atmosphereColor[1] / 255,
        sp.atmosphereColor[2] / 255,
      );
      gl.uniform1f(locSeed, sp.seed);
      const castRingShadow = sp.ring && !sp.ring.isAccretionDisk && !sp.ring.isGalaxyDisk;
      gl.uniform1f(locHasRingShadow, castRingShadow ? 1 : 0);
      if (castRingShadow && sp.ring) {
        gl.uniform1f(locRingInner, sp.ring.innerRadius / Math.max(0.01, sp.radius));
        gl.uniform1f(locRingOuter, sp.ring.outerRadius / Math.max(0.01, sp.radius));
        gl.uniform1f(locRingTiltX, sp.ring.tiltXRad);
        gl.uniform1f(locRingTiltY, sp.ring.tiltYRad);
      }

      if (sp.cutaway && sp.cutaway.layers.length > 0) {
        const layers = [...sp.cutaway.layers].sort(
          (a, b) => a.outerRadiusFrac - b.outerRadiusFrac,
        );
        const l0 = layers[0];
        const l1 = layers[1] ?? l0;
        const l2 = layers[2] ?? l1;
        const l3 = layers[3] ?? l2;
        if (l0 && l1 && l2 && l3) {
          gl.uniform1f(locCutaway, 1);
          gl.uniform4f(
            locCutRadii,
            l0.outerRadiusFrac,
            l1.outerRadiusFrac,
            l2.outerRadiusFrac,
            1.0,
          );
          gl.uniform3f(locCutCol0, l0.color[0] / 255, l0.color[1] / 255, l0.color[2] / 255);
          gl.uniform3f(locCutCol1, l1.color[0] / 255, l1.color[1] / 255, l1.color[2] / 255);
          gl.uniform3f(locCutCol2, l2.color[0] / 255, l2.color[1] / 255, l2.color[2] / 255);
          gl.uniform3f(locCutCol3, l3.color[0] / 255, l3.color[1] / 255, l3.color[2] / 255);
        } else {
          gl.uniform1f(locCutaway, 0);
        }
      } else {
        gl.uniform1f(locCutaway, 0);
      }

      gl.drawElements(
        gl.TRIANGLES,
        activeIndexCount,
        gl.UNSIGNED_SHORT,
        0,
      );
    }

    // 5. True 3D Tilted Planetary Rings, Relativistic Accretion Disks & Spiral Galaxies
    const ringed = data.spheres.filter((s) => Boolean(s.ring));
    if (ringed.length > 0) {
      gl.useProgram(this.ringProg);
      gl.depthMask(false);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.ringProg, 'uViewProj'), false, viewProj);
      gl.uniform3f(gl.getUniformLocation(this.ringProg, 'uCameraPos'), eye[0], eye[1], eye[2]);
      gl.uniform3f(
        gl.getUniformLocation(this.ringProg, 'uLightOrigin'),
        data.lightOrigin[0],
        data.lightOrigin[1],
        data.lightOrigin[2],
      );
      gl.uniform1f(gl.getUniformLocation(this.ringProg, 'uTime'), elapsedSec);

      const rCenter = gl.getUniformLocation(this.ringProg, 'uCenter');
      const rOuter = gl.getUniformLocation(this.ringProg, 'uOuterRadius');
      const rTiltX = gl.getUniformLocation(this.ringProg, 'uTiltX');
      const rTiltY = gl.getUniformLocation(this.ringProg, 'uTiltY');
      const rCol = gl.getUniformLocation(this.ringProg, 'uColor');
      const rMode = gl.getUniformLocation(this.ringProg, 'uRingMode');
      const rPlanetR = gl.getUniformLocation(this.ringProg, 'uPlanetRadius');
      const rSeed = gl.getUniformLocation(this.ringProg, 'uSeed');

      for (const sp of ringed) {
        if (!sp.ring) continue;
        const isGalaxy = Boolean(sp.ring.isGalaxyDisk);
        gl.bindVertexArray(isGalaxy ? this.diskVao : this.ringVao);
        gl.blendFunc(
          gl.SRC_ALPHA,
          isGalaxy || sp.ring.isAccretionDisk ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA,
        );
        const mode = isGalaxy
          ? sp.ring.isEllipticalGalaxy
            ? 3
            : 2
          : sp.ring.isAccretionDisk
            ? 1
            : 0;
        gl.uniform3f(rCenter, sp.position[0], sp.position[1], sp.position[2]);
        gl.uniform1f(rOuter, sp.ring.outerRadius);
        gl.uniform1f(rTiltX, sp.ring.tiltXRad);
        gl.uniform1f(rTiltY, sp.ring.tiltYRad);
        gl.uniform3f(
          rCol,
          sp.ring.color[0] / 255,
          sp.ring.color[1] / 255,
          sp.ring.color[2] / 255,
        );
        gl.uniform1f(rMode, mode);
        gl.uniform1f(rPlanetR, sp.radius);
        gl.uniform1f(rSeed, sp.seed);
        gl.drawElements(
          gl.TRIANGLES,
          isGalaxy ? this.diskIndexCount : this.ringIndexCount,
          gl.UNSIGNED_SHORT,
          0,
        );
      }
      gl.depthMask(true);
    }

    // 6. Additive SpaceEngine HDR Corona, Diffraction Spikes & Gravitational Lensing
    if (data.cinematic) {
      const halos = data.spheres.filter((s) => Boolean(s.halo));
      if (halos.length > 0) {
        gl.useProgram(this.haloProg);
        gl.bindVertexArray(this.haloVao);
        gl.depthMask(false);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        gl.uniformMatrix4fv(gl.getUniformLocation(this.haloProg, 'uViewProj'), false, viewProj);
        gl.uniform3f(gl.getUniformLocation(this.haloProg, 'uCameraPos'), eye[0], eye[1], eye[2]);
        gl.uniform3f(
          gl.getUniformLocation(this.haloProg, 'uWorldUp'),
          worldUp[0],
          worldUp[1],
          worldUp[2],
        );

        const hCenter = gl.getUniformLocation(this.haloProg, 'uCenter');
        const hRadius = gl.getUniformLocation(this.haloProg, 'uRadius');
        const hCol = gl.getUniformLocation(this.haloProg, 'uColor');
        const hAlpha = gl.getUniformLocation(this.haloProg, 'uAlpha');
        const hSpikes = gl.getUniformLocation(this.haloProg, 'uSpikes');
        const hGrav = gl.getUniformLocation(this.haloProg, 'uIsGravLens');
        const hFlare = gl.getUniformLocation(this.haloProg, 'uFlare');
        const hPhotoTex = gl.getUniformLocation(this.haloProg, 'uPhotoTex');
        const hHasPhoto = gl.getUniformLocation(this.haloProg, 'uHasPhoto');

        for (const sp of halos) {
          if (!sp.halo) continue;
          const pTex = this.photoTextures.get(sp.id);
          if (pTex) {
            gl.activeTexture(gl.TEXTURE3);
            gl.bindTexture(gl.TEXTURE_2D, pTex);
            gl.uniform1i(hPhotoTex, 3);
            gl.uniform1f(hHasPhoto, 1);
          } else {
            gl.uniform1f(hHasPhoto, 0);
          }
          gl.uniform3f(hCenter, sp.position[0], sp.position[1], sp.position[2]);
          gl.uniform1f(hRadius, sp.halo.radius);
          gl.uniform3f(
            hCol,
            sp.halo.color[0] / 255,
            sp.halo.color[1] / 255,
            sp.halo.color[2] / 255,
          );
          gl.uniform1f(hAlpha, sp.halo.alpha);
          gl.uniform1f(hSpikes, sp.halo.spikes ? 1 : 0);
          gl.uniform1f(hGrav, sp.halo.isGravitationalLens ? 1 : 0);
          gl.uniform1f(hFlare, sp.halo.lensFlare ? 1 : 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
        gl.depthMask(true);
      }
    }

    gl.bindVertexArray(null);
    return viewProj;
  }

  public dispose(): void {
    const gl = this.gl;
    for (const batch of this.staticPointBatches) {
      gl.deleteBuffer(batch.posBuf);
      gl.deleteBuffer(batch.sizeBuf);
      gl.deleteBuffer(batch.colBuf);
      gl.deleteVertexArray(batch.vao);
    }
    gl.deleteBuffer(this.linePosBuf);
    gl.deleteBuffer(this.lineColBuf);
    gl.deleteBuffer(this.staticLinePosBuf);
    gl.deleteBuffer(this.staticLineColBuf);
    gl.deleteBuffer(this.pointPosBuf);
    gl.deleteBuffer(this.pointSizeBuf);
    gl.deleteBuffer(this.pointColBuf);
    gl.deleteVertexArray(this.skyVao);
    gl.deleteVertexArray(this.sphereVao);
    gl.deleteVertexArray(this.horizonSphereVao);
    gl.deleteVertexArray(this.lowSphereVao);
    for (const entry of this.craftVaos.values()) {
      gl.deleteVertexArray(entry.vao);
    }
    this.craftVaos.clear();
    gl.deleteVertexArray(this.ringVao);
    gl.deleteVertexArray(this.diskVao);
    gl.deleteVertexArray(this.haloVao);
    gl.deleteVertexArray(this.lineVao);
    gl.deleteVertexArray(this.staticLineVao);
    gl.deleteVertexArray(this.pointVao);
    gl.deleteTexture(this.earthTexture);
    gl.deleteTexture(this.skyTexture);
    if (this.gibsTexture) gl.deleteTexture(this.gibsTexture);
    for (const tex of this.planetTextures.values()) {
      gl.deleteTexture(tex);
    }
    this.planetTextures.clear();
    for (const tex of this.photoTextures.values()) {
      gl.deleteTexture(tex);
    }
    this.photoTextures.clear();
    gl.deleteProgram(this.skyProg);
    gl.deleteProgram(this.sphereProg);
    gl.deleteProgram(this.ringProg);
    gl.deleteProgram(this.lineProg);
    gl.deleteProgram(this.pointProg);
    gl.deleteProgram(this.haloProg);
  }
}
