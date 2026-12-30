import React, { useEffect, useMemo, useRef } from 'react';
import type { SpaceObject } from '@helios/astro-core';
import { isRelativisticBlackHole } from './spaceEngineLayers.js';

type ShaderBodyMode = 0 | 1 | 2 | 3;

interface ShaderProfile {
  mode: ShaderBodyMode;
  badge: string;
  rgb: [number, number, number];
  isGasGiant: number;
  hasRings: number;
  hasAtmosphere: number;
  seed: number;
}

function hashObjectSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 100;
}

function hexToNormRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  if (Number.isNaN(n)) return [0.35, 0.72, 0.95];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function classifySpaceEngineShader(object: SpaceObject): ShaderProfile {
  const rgb = hexToNormRgb(object.colorHex);
  const seed = hashObjectSeed(object.id);

  if (isRelativisticBlackHole(object)) {
    return {
      mode: 2,
      badge: 'GR ACCRETION SHADER',
      rgb,
      isGasGiant: 0,
      hasRings: 0,
      hasAtmosphere: 0,
      seed,
    };
  }

  if (object.category === 'star') {
    return {
      mode: 1,
      badge: 'CORONA GLSL SHADER',
      rgb,
      isGasGiant: 0,
      hasRings: 0,
      hasAtmosphere: 1,
      seed,
    };
  }

  if (object.category === 'galaxy' || object.category === 'deep_sky') {
    return {
      mode: 3,
      badge: object.category === 'galaxy' ? 'SPIRAL GALAXY GLSL' : 'VOLUMETRIC NEBULA GLSL',
      rgb,
      isGasGiant: object.category === 'galaxy' ? 1 : 0,
      hasRings: 0,
      hasAtmosphere: 0,
      seed,
    };
  }

  const rEarth = typeof object.metrics.radiusEarth === 'number' ? object.metrics.radiusEarth : 1;
  const isGas =
    object.id === 'planet-jupiter' ||
    object.id === 'planet-saturn' ||
    object.id === 'planet-uranus' ||
    object.id === 'planet-neptune' ||
    (object.category === 'exoplanet' && rEarth >= 3.2);
  const hasRings =
    object.id === 'planet-saturn' || object.id === 'planet-uranus' || Boolean(object.metrics.hasRings);
  const hasAtm =
    object.id !== 'planet-mercury' &&
    object.category !== 'asteroid' &&
    object.category !== 'spacecraft' &&
    object.category !== 'satellite';

  return {
    mode: 0,
    badge: isGas ? 'GAS GIANT GLSL' : 'PLANETARY ATM GLSL',
    rgb,
    isGasGiant: isGas ? 1 : 0,
    hasRings: hasRings ? 1 : 0,
    hasAtmosphere: hasAtm ? 1 : 0,
    seed,
  };
}

const VERT_SRC = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uTime;
uniform vec3 uColor;
uniform float uMode;
uniform float uGasGiant;
uniform float uHasRings;
uniform float uHasAtm;
uniform float uSeed;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p *= 2.05;
    a *= 0.5;
  }
  return v;
}

vec3 starBackdrop(vec2 uv) {
  vec3 col = vec3(0.008, 0.012, 0.025);
  vec2 cell = floor(uv * vec2(110.0, 62.0));
  vec2 f = fract(uv * vec2(110.0, 62.0)) - 0.5;
  float rnd = hash(cell + uSeed);
  if (rnd > 0.965) {
    float d = length(f);
    float s = smoothstep(0.24, 0.0, d);
    vec3 tint = mix(vec3(0.7, 0.85, 1.0), vec3(1.0, 0.82, 0.65), fract(rnd * 13.7));
    col += tint * s * (0.55 + 0.45 * sin(uTime * 1.4 + rnd * 40.0));
  }
  return col;
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 bg = starBackdrop(vUv);

  // Mode 2: Relativistic Black Hole + Warped Accretion Disk + Photon Ring
  if (uMode > 1.5 && uMode < 2.5) {
    float r = length(p);
    float eh = 0.16;
    float photon = exp(-abs(r - eh * 1.15) * 42.0) * 1.25;
    vec2 dp = vec2(p.x, p.y * 3.4);
    float dr = length(dp);
    float ang = atan(dp.y, dp.x) - 1.8 / (dr + 0.06) + uTime * 0.9;
    float swirl = fbm(vec2(dr * 9.0, ang * 2.0 + uSeed));
    float diskMask = smoothstep(0.16, 0.24, dr) * smoothstep(0.88, 0.34, dr);
    float doppler = 0.65 + 0.55 * (-p.x / (r + 0.05));
    vec3 diskCol = mix(vec3(0.96, 0.36, 0.08), vec3(0.78, 0.90, 1.0), clamp(doppler * 0.65, 0.0, 1.0));
    vec3 halo = vec3(1.0, 0.72, 0.32) * exp(-abs(r - 0.22) * 16.0) * 0.55;
    vec3 col = bg + halo + diskCol * swirl * diskMask * doppler * 1.35 + vec3(1.0, 0.94, 0.82) * photon;
    if (r < eh) col = vec3(0.0);
    fragColor = vec4(col, 1.0);
    return;
  }

  // Mode 3: Spiral Galaxy or Volumetric Emission Nebula
  if (uMode > 2.5) {
    if (uGasGiant > 0.5) {
      vec2 gp = vec2(p.x * 0.85 + p.y * 0.25, (p.y - p.x * 0.18) * 1.85);
      float gr = length(gp);
      float ang = atan(gp.y, gp.x);
      float arms = sin(ang * 2.0 - gr * 11.0 + uTime * 0.22 + fbm(gp * 6.0 + uSeed) * 2.4);
      float body = exp(-gr * 3.4) * (0.65 + 0.45 * arms);
      float core = exp(-gr * 14.0);
      vec3 galCol = uColor * body * 1.45 + vec3(1.0, 0.92, 0.82) * core * 1.3;
      fragColor = vec4(bg + galCol, 1.0);
      return;
    }
    float n1 = fbm(p * 3.2 + vec2(uTime * 0.05, -uTime * 0.03) + uSeed);
    float n2 = fbm(p * 6.4 - vec2(uTime * 0.04, uTime * 0.05) + uSeed * 1.7);
    float falloff = exp(-dot(p, p) * 3.8);
    vec3 neb = mix(uColor, vec3(0.95, 0.45, 0.72), n2) * n1 * falloff * 1.9;
    neb += vec3(0.22, 0.78, 0.96) * pow(n2, 2.0) * falloff * 0.85;
    fragColor = vec4(bg + neb, 1.0);
    return;
  }

  // Mode 1: Star Photosphere Granulation + HDR Corona
  if (uMode > 0.5 && uMode < 1.5) {
    float r = length(p);
    float sr = 0.29;
    float corona = exp(-max(0.0, r - sr) * 9.5) * (0.7 + 0.3 * fbm(p * 6.0 - uTime * 0.3));
    vec3 col = bg + uColor * corona * 1.25;
    if (r < sr) {
      float z = sqrt(max(0.0, sr * sr - r * r));
      vec3 nrm = normalize(vec3(p, z));
      vec2 sp = vec2(atan(nrm.x, nrm.z) + uTime * 0.22, nrm.y * 3.14);
      float gran = fbm(sp * 5.2 + uSeed);
      float limb = pow(clamp(nrm.z, 0.0, 1.0), 0.42);
      col = mix(uColor * 0.65, vec3(1.0, 0.98, 0.92), clamp(gran * 0.8 + limb * 0.45, 0.0, 1.0)) * (0.55 + 0.7 * limb);
    }
    fragColor = vec4(col, 1.0);
    return;
  }

  // Mode 0: 3D Planetary Ray-Sphere with Clouds/Terrain, Rings & Rayleigh Scattering Limb
  float sr = 0.33;
  vec3 col = bg;
  float r = length(p);

  if (uHasAtm > 0.5) {
    float outerAtm = exp(-abs(r - sr) * 26.0) * 0.62;
    col += mix(uColor, vec3(0.32, 0.74, 1.0), 0.55) * outerAtm;
  }

  // Back/Front Ring plane
  float ringAlpha = 0.0;
  vec3 ringCol = vec3(0.95, 0.84, 0.56);
  if (uHasRings > 0.5) {
    vec2 rp = vec2(p.x * 0.96 + p.y * 0.26, (p.y - p.x * 0.26) * 3.6);
    float rr = length(rp);
    if (rr > 0.41 && rr < 0.72) {
      float bands = 0.65 + 0.35 * sin(rr * 95.0 + uSeed);
      ringAlpha = smoothstep(0.41, 0.44, rr) * smoothstep(0.72, 0.68, rr) * 0.75 * bands;
    }
  }

  if (r < sr) {
    float z = sqrt(max(0.0, sr * sr - r * r));
    vec3 nrm = normalize(vec3(p, z));
    vec2 sp = vec2(atan(nrm.x, nrm.z) + uTime * 0.28, asin(clamp(nrm.y, -1.0, 1.0)));
    float detail = uGasGiant > 0.5
      ? fbm(vec2(sp.x * 1.6, sp.y * 9.0 + fbm(sp * 4.0) * 0.9) + uSeed)
      : fbm(sp * 3.6 + uSeed);
    vec3 baseSurf = mix(uColor * 0.42, mix(uColor, vec3(0.96, 0.97, 0.99), 0.32), detail);
    vec3 lightDir = normalize(vec3(-0.65, 0.38, 0.66));
    float diff = max(0.05, dot(nrm, lightDir));
    float rim = pow(1.0 - max(0.0, nrm.z), 2.8);
    vec3 limbTint = uHasAtm > 0.5 ? mix(uColor, vec3(0.35, 0.75, 1.0), 0.6) * rim * 0.85 : vec3(0.0);
    col = baseSurf * diff + limbTint * smoothstep(0.0, 0.5, diff + 0.2);
  }

  if (uHasRings > 0.5 && (r >= sr || (p.y - p.x * 0.26) < 0.0)) {
    col = mix(col, ringCol, ringAlpha);
  }

  fragColor = vec4(col, 1.0);
}
`;

export const SpaceEngineShaderPreview: React.FC<{ object: SpaceObject }> = ({ object }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const profile = useMemo(() => classifySpaceEngineShader(object), [object]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof navigator !== 'undefined' && navigator.userAgent.toLowerCase().includes('jsdom')) {
      return;
    }

    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'low-power' });
    } catch {
      gl = null;
    }

    if (!gl) {
      // Safe deterministic 2D canvas fallback for environments without WebGL2 (e.g. jsdom / legacy GPUs)
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const w = canvas.width;
        const h = canvas.height;
        ctx.fillStyle = '#020611';
        ctx.fillRect(0, 0, w, h);
        const grad = ctx.createRadialGradient(w * 0.44, h * 0.42, 6, w * 0.5, h * 0.5, h * 0.42);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.45, object.colorHex);
        grad.addColorStop(1, '#020611');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.5, h * 0.34, 0, Math.PI * 2);
        ctx.fill();
      } catch {
        // Safe no-op in headless/jsdom without canvas context support
      }
      return;
    }

    const compileShader = (type: number, source: string): WebGLShader | null => {
      if (!gl) return null;
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compileShader(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return;
    }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );

    const aPos = gl.getAttribLocation(prog, 'aPos');
    const uRes = gl.getUniformLocation(prog, 'uRes');
    const uTime = gl.getUniformLocation(prog, 'uTime');
    const uColor = gl.getUniformLocation(prog, 'uColor');
    const uMode = gl.getUniformLocation(prog, 'uMode');
    const uGasGiant = gl.getUniformLocation(prog, 'uGasGiant');
    const uHasRings = gl.getUniformLocation(prog, 'uHasRings');
    const uHasAtm = gl.getUniformLocation(prog, 'uHasAtm');
    const uSeed = gl.getUniformLocation(prog, 'uSeed');

    let rafId = 0;
    const startMs = performance.now();

    const drawFrame = (nowMs: number) => {
      if (!gl) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, (nowMs - startMs) / 1000);
      gl.uniform3f(uColor, profile.rgb[0], profile.rgb[1], profile.rgb[2]);
      gl.uniform1f(uMode, profile.mode);
      gl.uniform1f(uGasGiant, profile.isGasGiant);
      gl.uniform1f(uHasRings, profile.hasRings);
      gl.uniform1f(uHasAtm, profile.hasAtmosphere);
      gl.uniform1f(uSeed, profile.seed);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      rafId = requestAnimationFrame(drawFrame);
    };

    rafId = requestAnimationFrame(drawFrame);

    return () => {
      cancelAnimationFrame(rafId);
      gl?.deleteBuffer(buf);
      gl?.deleteShader(vs);
      gl?.deleteShader(fs);
      gl?.deleteProgram(prog);
    };
  }, [object.colorHex, profile]);

  return (
    <div className="relative h-44 w-full overflow-hidden bg-black">
      <canvas
        ref={canvasRef}
        width={480}
        height={264}
        data-testid="spaceengine-shader-canvas"
        aria-label={`Real-time GLSL 3D shader preview of ${object.name}`}
        className="h-44 w-full object-cover"
      />
      <span className="pointer-events-none absolute top-2 left-2 border border-fuchsia-400/40 bg-black/75 px-1.5 py-0.5 font-mono text-[8px] tracking-wider text-fuchsia-200 uppercase">
        {profile.badge}
      </span>
    </div>
  );
};
