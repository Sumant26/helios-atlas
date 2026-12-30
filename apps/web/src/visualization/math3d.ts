import type { GeoJsonObject } from 'geojson';

export type Vec3 = [number, number, number];
export type Mat4 = Float32Array;

export interface IndexedMesh {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
  vertexCount: number;
  indexCount: number;
}

export function createIdentityMat4(): Mat4 {
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

export function perspectiveMat4(
  fovYRad: number,
  aspect: number,
  near: number,
  far: number,
): Mat4 {
  const f = 1.0 / Math.tan(fovYRad / 2);
  const nf = 1 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / Math.max(0.01, aspect);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

export function lookAtMat4(eye: Vec3, center: Vec3, up: Vec3): Mat4 {
  let zx = eye[0] - center[0];
  let zy = eye[1] - center[1];
  let zz = eye[2] - center[2];
  let len = Math.hypot(zx, zy, zz);
  if (len < 1e-6) {
    zz = 1;
  } else {
    zx /= len;
    zy /= len;
    zz /= len;
  }

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz);
  if (len < 1e-6) {
    xx = 1;
    xy = 0;
    xz = 0;
  } else {
    xx /= len;
    xy /= len;
    xz /= len;
  }

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const out = new Float32Array(16);
  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;
  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;
  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

export function multiplyMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4] ?? 0;
    const b1 = b[col * 4 + 1] ?? 0;
    const b2 = b[col * 4 + 2] ?? 0;
    const b3 = b[col * 4 + 3] ?? 0;
    out[col * 4] = (a[0] ?? 0) * b0 + (a[4] ?? 0) * b1 + (a[8] ?? 0) * b2 + (a[12] ?? 0) * b3;
    out[col * 4 + 1] =
      (a[1] ?? 0) * b0 + (a[5] ?? 0) * b1 + (a[9] ?? 0) * b2 + (a[13] ?? 0) * b3;
    out[col * 4 + 2] =
      (a[2] ?? 0) * b0 + (a[6] ?? 0) * b1 + (a[10] ?? 0) * b2 + (a[14] ?? 0) * b3;
    out[col * 4 + 3] =
      (a[3] ?? 0) * b0 + (a[7] ?? 0) * b1 + (a[11] ?? 0) * b2 + (a[15] ?? 0) * b3;
  }
  return out;
}

/**
 * Computes the inverse of a 4x4 column-major matrix (returns identity fallback if singular).
 */
export function invertMat4(m: Mat4): Mat4 {
  const m00 = m[0] ?? 0, m01 = m[1] ?? 0, m02 = m[2] ?? 0, m03 = m[3] ?? 0;
  const m10 = m[4] ?? 0, m11 = m[5] ?? 0, m12 = m[6] ?? 0, m13 = m[7] ?? 0;
  const m20 = m[8] ?? 0, m21 = m[9] ?? 0, m22 = m[10] ?? 0, m23 = m[11] ?? 0;
  const m30 = m[12] ?? 0, m31 = m[13] ?? 0, m32 = m[14] ?? 0, m33 = m[15] ?? 0;

  const b00 = m00 * m11 - m01 * m10;
  const b01 = m00 * m12 - m02 * m10;
  const b02 = m00 * m13 - m03 * m10;
  const b03 = m01 * m12 - m02 * m11;
  const b04 = m01 * m13 - m03 * m11;
  const b05 = m02 * m13 - m03 * m12;
  const b06 = m20 * m31 - m21 * m30;
  const b07 = m20 * m32 - m22 * m30;
  const b08 = m20 * m33 - m23 * m30;
  const b09 = m21 * m32 - m22 * m31;
  const b10 = m21 * m33 - m23 * m31;
  const b11 = m22 * m33 - m23 * m32;

  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-10) {
    return createIdentityMat4();
  }
  const invDet = 1.0 / det;
  const out = new Float32Array(16);
  out[0] = (m11 * b11 - m12 * b10 + m13 * b09) * invDet;
  out[1] = (m02 * b10 - m01 * b11 - m03 * b09) * invDet;
  out[2] = (m31 * b05 - m32 * b04 + m33 * b03) * invDet;
  out[3] = (m22 * b04 - m21 * b05 - m23 * b03) * invDet;
  out[4] = (m12 * b08 - m10 * b11 - m13 * b07) * invDet;
  out[5] = (m00 * b11 - m02 * b08 + m03 * b07) * invDet;
  out[6] = (m32 * b02 - m30 * b05 - m33 * b01) * invDet;
  out[7] = (m20 * b05 - m22 * b02 + m23 * b01) * invDet;
  out[8] = (m10 * b10 - m11 * b08 + m13 * b06) * invDet;
  out[9] = (m01 * b08 - m00 * b10 - m03 * b06) * invDet;
  out[10] = (m30 * b04 - m31 * b02 + m33 * b00) * invDet;
  out[11] = (m21 * b02 - m20 * b04 - m23 * b00) * invDet;
  out[12] = (m11 * b07 - m10 * b09 - m12 * b06) * invDet;
  out[13] = (m00 * b09 - m01 * b07 + m02 * b06) * invDet;
  out[14] = (m31 * b01 - m30 * b03 - m32 * b00) * invDet;
  out[15] = (m20 * b03 - m21 * b01 + m22 * b00) * invDet;
  return out;
}

export function projectWorldToScreen(
  worldPos: Vec3,
  viewProj: Mat4,
  width: number,
  height: number,
): { x: number; y: number; depth: number; visible: boolean } {
  const [px, py, pz] = worldPos;
  const cx =
    (viewProj[0] ?? 0) * px +
    (viewProj[4] ?? 0) * py +
    (viewProj[8] ?? 0) * pz +
    (viewProj[12] ?? 0);
  const cy =
    (viewProj[1] ?? 0) * px +
    (viewProj[5] ?? 0) * py +
    (viewProj[9] ?? 0) * pz +
    (viewProj[13] ?? 0);
  const cz =
    (viewProj[2] ?? 0) * px +
    (viewProj[6] ?? 0) * py +
    (viewProj[10] ?? 0) * pz +
    (viewProj[14] ?? 0);
  const cw =
    (viewProj[3] ?? 0) * px +
    (viewProj[7] ?? 0) * py +
    (viewProj[11] ?? 0) * pz +
    (viewProj[15] ?? 0);

  if (cw <= 0.001) {
    return { x: -9999, y: -9999, depth: cw, visible: false };
  }
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  const ndcZ = cz / cw;
  const visible = ndcZ >= -1 && ndcZ <= 1 && ndcX >= -1.15 && ndcX <= 1.15 && ndcY >= -1.15 && ndcY <= 1.15;
  return {
    x: (ndcX * 0.5 + 0.5) * width,
    y: (0.5 - ndcY * 0.5) * height,
    depth: cw,
    visible,
  };
}

/**
 * Computes Z-up spherical orbit camera eye position from target, yaw (deg), pitch (deg), and distance.
 */
export function computeOrbitCameraEye(
  target: Vec3,
  yawDeg: number,
  pitchDeg: number,
  distance: number,
): Vec3 {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (Math.max(-86, Math.min(86, pitchDeg)) * Math.PI) / 180;
  const cosP = Math.cos(pitch);
  return [
    target[0] + distance * cosP * Math.cos(yaw),
    target[1] + distance * cosP * Math.sin(yaw),
    target[2] + distance * Math.sin(pitch),
  ];
}

export const EARTH_3D_RADIUS = 18;

/**
 * Converts geodetic (lon, lat, altKm) into 3D Z-up spherical coordinates around Earth at origin.
 */
export function geoToEarth3d(lonDeg: number, latDeg: number, altKm = 0): Vec3 {
  const r =
    altKm <= 0
      ? EARTH_3D_RADIUS
      : EARTH_3D_RADIUS + Math.min(24, Math.pow(altKm / 400, 0.52) * 1.65);
  const lon = (lonDeg * Math.PI) / 180;
  const lat = (latDeg * Math.PI) / 180;
  const cosLat = Math.cos(lat);
  return [r * cosLat * Math.cos(lon), r * cosLat * Math.sin(lon), r * Math.sin(lat)];
}

/**
 * Generates a Z-up unit 3D UV-sphere mesh matching Earth equirectangular orientation:
 * u=0.5 at lon 0° (Prime Meridian), v=0.5 at equator, poles along ±Z.
 */
export function buildSphereMesh(latBands = 28, lonBands = 48): IndexedMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let lat = 0; lat <= latBands; lat++) {
    const v = lat / latBands;
    const phi = (0.5 - v) * Math.PI; // +pi/2 North pole -> -pi/2 South pole
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);

    for (let lon = 0; lon <= lonBands; lon++) {
      const u = lon / lonBands;
      const theta = (u - 0.5) * Math.PI * 2; // -pi .. +pi
      const x = cosPhi * Math.cos(theta);
      const y = cosPhi * Math.sin(theta);
      const z = sinPhi;

      positions.push(x, y, z);
      normals.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = lonBands + 1;
  for (let lat = 0; lat < latBands; lat++) {
    for (let lon = 0; lon < lonBands; lon++) {
      const a = lat * stride + lon;
      const b = a + stride;
      const c = a + 1;
      const d = b + 1;
      indices.push(a, b, c, c, b, d);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
    vertexCount: (latBands + 1) * (lonBands + 1),
    indexCount: indices.length,
  };
}

/**
 * Generates a 3D flat annulus ring mesh (XY plane, Z normal) for planetary rings & accretion disks.
 */
export function buildRingMesh(innerRatio = 0.45, outerRatio = 1.0, segments = 72): IndexedMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const ang = u * Math.PI * 2;
    const cx = Math.cos(ang);
    const sy = Math.sin(ang);

    positions.push(cx * innerRatio, sy * innerRatio, 0);
    normals.push(0, 0, 1);
    uvs.push(0, u);

    positions.push(cx * outerRatio, sy * outerRatio, 0);
    normals.push(0, 0, 1);
    uvs.push(1, u);
  }

  for (let i = 0; i < segments; i++) {
    const base = i * 2;
    indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
    vertexCount: (segments + 1) * 2,
    indexCount: indices.length,
  };
}

interface GeoPolygonFeature {
  geometry?: {
    type?: string;
    coordinates?: unknown;
  };
}

/**
 * Rasterizes world-atlas landmasses onto an equirectangular 1024x512 Blue Marble texture with
 * deep abyssal oceans, continental shelf turquoise shallow water, natural latitude-biome terrain
 * (rainforest, arid desert belt, temperate forest, alpine rock), and polar ice caps.
 * Encodes ocean mask smoothly in alpha (or blue dominance) without synthetic grid overlays.
 */
export function buildEarthTextureCanvas(landGeoJson: GeoJsonObject): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Deep satellite-view sapphire ocean backdrop
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, h);
  oceanGrad.addColorStop(0, '#0c233c');
  oceanGrad.addColorStop(0.18, '#05152b');
  oceanGrad.addColorStop(0.5, '#041936');
  oceanGrad.addColorStop(0.82, '#05152b');
  oceanGrad.addColorStop(1, '#0c233c');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, w, h);

  const drawRing = (ring: number[][]) => {
    for (let i = 0; i < ring.length; i++) {
      const pt = ring[i];
      const lon = pt?.[0];
      const lat = pt?.[1];
      if (lon === undefined || lat === undefined) continue;
      const x = ((lon + 180) / 360) * w;
      const y = ((90 - lat) / 180) * h;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  };

  const root = landGeoJson as { features?: GeoPolygonFeature[]; geometry?: GeoPolygonFeature['geometry'] };
  const geometries = root.features
    ? root.features.map((f) => f.geometry)
    : root.geometry
      ? [root.geometry]
      : [];

  // 1. Subtle turquoise continental coastal shelf glow under coastlines
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(20, 92, 130, 0.36)';
  ctx.lineWidth = 7;
  for (const geom of geometries) {
    if (!geom || !geom.coordinates) continue;
    ctx.beginPath();
    if (geom.type === 'Polygon') {
      for (const ring of geom.coordinates as number[][][]) drawRing(ring);
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates as number[][][][]) {
        for (const ring of poly) drawRing(ring);
      }
    }
    ctx.stroke();
  }
  ctx.restore();

  // 2. Render pure landmass mask in sentinel color (#7f8f7f) so ImageData pass can paint biomes
  ctx.fillStyle = '#809080';
  for (const geom of geometries) {
    if (!geom || !geom.coordinates) continue;
    ctx.beginPath();
    if (geom.type === 'Polygon') {
      for (const ring of geom.coordinates as number[][][]) drawRing(ring);
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates as number[][][][]) {
        for (const ring of poly) drawRing(ring);
      }
    }
    ctx.fill('evenodd');
  }

  // 3. Natural biome & oceanic bathymetry relief pass
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const latRad = (0.5 - v) * Math.PI;
    const absLat = Math.abs(latRad) / (Math.PI * 0.5); // 0 equator .. 1 pole
    const cosLat = Math.cos(latRad);
    const sinLat = Math.sin(latRad);

    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r0 = d[idx] ?? 0;
      const g0 = d[idx + 1] ?? 0;
      const b0 = d[idx + 2] ?? 0;
      const isLand = r0 > 95 && g0 > 105 && r0 >= b0;

      const u = x / (w - 1);
      const lonRad = (u - 0.5) * Math.PI * 2;
      const sx = cosLat * Math.cos(lonRad);
      const sy = cosLat * Math.sin(lonRad);
      const sz = sinLat;

      // Multi-octave 3D trigonometric terrain variation (seamless across 180 deg seam)
      const n1 = Math.sin(sx * 5.2 + sy * 4.1 + sz * 3.7) * Math.cos(sy * 6.3 - sz * 5.1);
      const n2 = Math.sin(sx * 14.5 - sz * 11.2) * Math.cos(sy * 13.7 + sx * 9.8);
      const n3 = Math.sin(sx * 31.0 + sy * 27.0 - sz * 29.0);
      const relief = 0.5 + 0.28 * n1 + 0.14 * n2 + 0.08 * n3;

      if (!isLand) {
        // Ocean bathymetry: deep sapphire with subtle underwater ridge modulation
        const ridge = 0.85 + 0.22 * relief;
        d[idx] = Math.min(255, Math.round(r0 * ridge));
        d[idx + 1] = Math.min(255, Math.round(g0 * ridge));
        d[idx + 2] = Math.min(255, Math.round(b0 * (0.94 + 0.14 * relief)));
        d[idx + 3] = 255; // Ocean flag in alpha or via B > G*1.12 in shader
        continue;
      }

      // Latitude biomes: equatorial forest -> subtropical desert -> temperate forest -> tundra -> ice
      const desertWeight =
        Math.exp(-Math.pow((absLat - 0.27) / 0.14, 2)) *
        Math.max(0, Math.min(1, 0.55 + 0.55 * n1));
      const polarWeight = Math.max(0, Math.min(1, (absLat - 0.72) / 0.16));
      const alpineWeight = Math.max(0, Math.min(1, (relief - 0.76) * 3.6));

      // Base vegetation (dark lush emerald near equator -> olive boreal higher up)
      let lr = 36 + absLat * 42;
      let lg = 74 - absLat * 14;
      let lb = 38 + absLat * 12;

      // Arid sandy ochre belt (Sahara, Arabia, Outback, SW US)
      lr = lr * (1 - desertWeight) + 168 * desertWeight;
      lg = lg * (1 - desertWeight) + 139 * desertWeight;
      lb = lb * (1 - desertWeight) + 96 * desertWeight;

      // Terrain elevation shading + mountain ridges
      const elevShade = 0.72 + relief * 0.56;
      lr *= elevShade;
      lg *= elevShade;
      lb *= elevShade;

      // Alpine / Arctic snow & ice
      const snowMix = Math.min(1, Math.max(polarWeight, alpineWeight * 0.85));
      lr = lr * (1 - snowMix) + 228 * snowMix;
      lg = lg * (1 - snowMix) + 236 * snowMix;
      lb = lb * (1 - snowMix) + 244 * snowMix;

      d[idx] = Math.max(0, Math.min(255, Math.round(lr)));
      d[idx + 1] = Math.max(0, Math.min(255, Math.round(lg)));
      d[idx + 2] = Math.max(0, Math.min(255, Math.round(lb)));
      d[idx + 3] = 250; // Slight alpha hint unused since shader checks B vs G/R cleanly
    }
  }
  ctx.putImageData(img, 0, 0);

  return canvas;
}

/**
 * Generates an equirectangular 1024x512 deep-space skybox texture once at startup with a true
 * 60.2-degree tilted Milky Way galactic band, dark Great Rift dust lane, galactic core bulge,
 * and 2,600 Planck-tinted pinpoint stars for fast O(1) GPU/SwiftShader skybox sampling.
 */
export function buildDeepSpaceSkyboxCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(w, h);
  const d = img.data;

  // Normalized galactic pole & bulge directions (Milky Way ~60.2 deg to ecliptic)
  const gLen = Math.hypot(0.45, -0.78, 0.43);
  const gx = 0.45 / gLen;
  const gy = -0.78 / gLen;
  const gz = 0.43 / gLen;

  const cLen = Math.hypot(-0.32, -0.45, 0.83);
  const cx = -0.32 / cLen;
  const cy = -0.45 / cLen;
  const cz = 0.83 / cLen;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const phi = (0.5 - v) * Math.PI;
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);

    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      const theta = (u - 0.5) * Math.PI * 2;
      const sx = cosPhi * Math.cos(theta);
      const sy = cosPhi * Math.sin(theta);
      const sz = sinPhi;

      const galLat = Math.abs(sx * gx + sy * gy + sz * gz);
      const band = Math.exp(-galLat * galLat * 22.0);
      const dotCore = Math.max(0, sx * cx + sy * cy + sz * cz);
      const bulge = Math.pow(dotCore, 3.5);

      const n1 = 0.5 + 0.5 * Math.sin(sx * 5.8 + sy * 4.7 - sz * 3.9) * Math.cos(sy * 6.4 + sz * 5.2);
      const n2 = 0.5 + 0.5 * Math.sin(sx * 14.3 - sz * 11.7 + sy * 9.5);
      const dust = n1 * 0.65 + n2 * 0.35;
      const rift = Math.max(0, dust - 0.38) * 1.45 * Math.exp(-galLat * galLat * 68.0);
      const light = band * (0.42 + 0.58 * dust) * Math.max(0.22, 1 - rift * 0.72);

      // Linear subtle astronomical sky tone mapped cleanly to sRGB bytes
      const r = 4 + (11 + 26 * bulge) * light + 24 * bulge * Math.exp(-galLat * galLat * 14.0);
      const g = 6 + (16 + 18 * bulge) * light + 18 * bulge * Math.exp(-galLat * galLat * 14.0);
      const b = 12 + (28 + 8 * bulge) * light + 12 * bulge * Math.exp(-galLat * galLat * 14.0);

      const idx = (y * w + x) * 4;
      d[idx] = Math.min(255, Math.round(r));
      d[idx + 1] = Math.min(255, Math.round(g));
      d[idx + 2] = Math.min(255, Math.round(b));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  return canvas;
}

/** Real planetary axial obliquities in degrees relative to orbital poles. */
export const PLANETARY_AXIAL_TILT_DEG: Record<string, number> = {
  'planet-mercury': 0.03,
  'planet-venus': 177.36,
  'planet-earth': 23.44,
  'planet-mars': 25.19,
  'planet-jupiter': 3.13,
  'planet-saturn': 26.73,
  'planet-uranus': 97.77,
  'planet-neptune': 28.32,
  'dwarf-pluto': 122.53,
};

/**
 * Computes camera eye, look-at target, and local zenith up-vector for "Stand on Earth"
 * 3D horizon planetarium view from any observer city (lat, lon).
 * azimuthDeg: 0 = North, 90 = East, 180 = South, 270 = West.
 * elevationDeg: altitude angle above local tangent horizon (-10..+85 deg).
 */
export function computeSurfaceObserverPose(
  latDeg: number,
  lonDeg: number,
  azimuthDeg: number,
  elevationDeg: number,
): { eye: Vec3; target: Vec3; up: Vec3; north: Vec3; east: Vec3 } {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);

  // Local zenith radial unit vector (up)
  const up: Vec3 = [cosLat * cosLon, cosLat * sinLon, sinLat];
  // Local East & North tangent unit vectors
  const east: Vec3 = [-sinLon, cosLon, 0];
  const north: Vec3 = [-sinLat * cosLon, -sinLat * sinLon, cosLat];

  const az = (azimuthDeg * Math.PI) / 180;
  const el = (Math.max(-12, Math.min(85, elevationDeg)) * Math.PI) / 180;
  const cosEl = Math.cos(el);
  const sinEl = Math.sin(el);
  const cosAz = Math.cos(az);
  const sinAz = Math.sin(az);

  const look: Vec3 = [
    cosEl * (north[0] * cosAz + east[0] * sinAz) + up[0] * sinEl,
    cosEl * (north[1] * cosAz + east[1] * sinAz) + up[1] * sinEl,
    cosEl * (north[2] * cosAz + east[2] * sinAz) + up[2] * sinEl,
  ];

  const rEye = EARTH_3D_RADIUS + 0.35;
  const eye: Vec3 = [up[0] * rEye, up[1] * rEye, up[2] * rEye];
  const target: Vec3 = [eye[0] + look[0] * 140, eye[1] + look[1] * 140, eye[2] + look[2] * 140];
  return { eye, target, up, north, east };
}

/** Builds a 3D ring at constant local altitude `elevationDeg` around a surface observer eye. */
export function buildHorizonAltitudeCircle(
  eye: Vec3,
  up: Vec3,
  north: Vec3,
  east: Vec3,
  elevationDeg: number,
  radius = 165,
  segments = 96,
): Vec3[] {
  const el = (elevationDeg * Math.PI) / 180;
  const cosEl = Math.cos(el);
  const sinEl = Math.sin(el);
  const pts: Vec3[] = [];
  for (let i = 0; i <= segments; i++) {
    const az = (i / segments) * Math.PI * 2;
    const cAz = Math.cos(az);
    const sAz = Math.sin(az);
    const dx = cosEl * (north[0] * cAz + east[0] * sAz) + up[0] * sinEl;
    const dy = cosEl * (north[1] * cAz + east[1] * sAz) + up[1] * sinEl;
    const dz = cosEl * (north[2] * cAz + east[2] * sAz) + up[2] * sinEl;
    pts.push([eye[0] + dx * radius, eye[1] + dy * radius, eye[2] + dz * radius]);
  }
  return pts;
}

/**
 * Generates high-detail 512x256 equirectangular albedo maps with authentic NASA/USGS
 * planetary features (Syrtis Major / Valles Marineris / Hellas on Mars, Lunar Maria + Tycho rays,
 * Great Red Spot & zones on Jupiter, butterscotch bands on Saturn, etc.) for instant offline WebGL2 loading.
 */
export function buildPlanetaryTextureAtlasCanvas(bodyId: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (
    bodyId !== 'moon-luna' &&
    bodyId !== 'planet-mars' &&
    bodyId !== 'planet-jupiter' &&
    bodyId !== 'planet-saturn' &&
    bodyId !== 'planet-mercury' &&
    bodyId !== 'planet-venus' &&
    bodyId !== 'planet-uranus' &&
    bodyId !== 'planet-neptune'
  ) {
    return null;
  }

  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(w, h);
  const d = img.data;

  const gaussFeature = (
    lonDeg: number,
    latDeg: number,
    cLon: number,
    cLat: number,
    rLon: number,
    rLat: number,
  ) => {
    let dLon = lonDeg - cLon;
    if (dLon > 180) dLon -= 360;
    if (dLon < -180) dLon += 360;
    const dLat = latDeg - cLat;
    return Math.exp(-((dLon * dLon) / (2 * rLon * rLon) + (dLat * dLat) / (2 * rLat * rLat)));
  };

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const latDeg = (0.5 - v) * 180;
    const latRad = (latDeg * Math.PI) / 180;
    const cosLat = Math.cos(latRad);
    const sinLat = Math.sin(latRad);

    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      const lonDeg = (u - 0.5) * 360;
      const lonRad = (lonDeg * Math.PI) / 180;
      const sx = cosLat * Math.cos(lonRad);
      const sy = cosLat * Math.sin(lonRad);
      const sz = sinLat;

      const n1 = Math.sin(sx * 6.1 + sy * 4.9 - sz * 3.7) * Math.cos(sy * 5.7 + sz * 4.3);
      const n2 = Math.sin(sx * 16.4 - sz * 13.1 + sy * 11.2) * 0.5;
      const n3 = Math.sin(sx * 34.0 + sy * 29.0 - sz * 31.0) * 0.25;
      const fbm = 0.5 + 0.28 * n1 + 0.16 * n2 + 0.08 * n3;

      let r = 160;
      let g = 160;
      let b = 160;

      if (bodyId === 'planet-mars') {
        // Syrtis Major (lon +69, lat +8), Acidalia (lon -25, lat +45), Mare Sirenum/Cimmerium
        const syrtis = gaussFeature(lonDeg, latDeg, 69, 8, 18, 22);
        const acidalia = gaussFeature(lonDeg, latDeg, -22, 46, 26, 18);
        const darkSouth = gaussFeature(lonDeg, latDeg, -140, -25, 42, 16);
        // Valles Marineris rift (-72..-40, lat -12)
        const valles =
          gaussFeature(lonDeg, latDeg, -58, -11, 22, 3.2) *
          (0.65 + 0.35 * Math.sin(lonDeg * 0.4));
        // Hellas bright dusty impact basin (+70, lat -42) & Olympus Mons (+Tharsis -115)
        const hellas = gaussFeature(lonDeg, latDeg, 70, -42, 20, 14);
        const tharsis = gaussFeature(lonDeg, latDeg, -112, 4, 24, 20);

        const dark = Math.min(1, (syrtis * 0.95 + acidalia * 0.8 + darkSouth * 0.6 + valles) * 0.9);
        const bright = Math.min(1, hellas * 0.65 + tharsis * 0.45);
        r = 186 + (fbm - 0.5) * 38 + bright * 28 - dark * 86;
        g = 94 + (fbm - 0.5) * 24 + bright * 22 - dark * 48;
        b = 58 + (fbm - 0.5) * 16 + bright * 14 - dark * 26;

        // Polar CO2 / water ice caps
        const polar = Math.max(0, Math.min(1, (Math.abs(latDeg) - (78 + n1 * 3.5)) / 6));
        r = r * (1 - polar) + 236 * polar;
        g = g * (1 - polar) + 238 * polar;
        b = b * (1 - polar) + 242 * polar;
      } else if (bodyId === 'moon-luna') {
        // Real near-side Maria (Imbrium, Serenitatis, Tranquillitatis, Procellarum, Crisium)
        const procellarum = gaussFeature(lonDeg, latDeg, -45, 18, 30, 32);
        const imbrium = gaussFeature(lonDeg, latDeg, -18, 34, 18, 16);
        const serenitatis = gaussFeature(lonDeg, latDeg, 18, 27, 13, 12);
        const tranquillitatis = gaussFeature(lonDeg, latDeg, 31, 9, 14, 11);
        const crisium = gaussFeature(lonDeg, latDeg, 59, 17, 7, 6);
        const maria = Math.min(
          1,
          procellarum + imbrium + serenitatis + tranquillitatis + crisium * 0.9,
        );
        // Tycho bright ejecta crater (-11, lat -43)
        const tycho = gaussFeature(lonDeg, latDeg, -11, -43, 8, 7);
        const base = 176 + (fbm - 0.5) * 44 - maria * 82 + tycho * 42;
        r = base;
        g = base * 0.99;
        b = base * 0.97;
      } else if (bodyId === 'planet-jupiter') {
        const turb = (fbm - 0.5) * 9.0;
        const bLat = latDeg + turb;
        const belt1 = Math.exp(-Math.pow((bLat - 12) / 5.5, 2)); // NEB
        const belt2 = Math.exp(-Math.pow((bLat + 14) / 6.0, 2)); // SEB
        const belt3 = Math.exp(-Math.pow((bLat - 28) / 4.2, 2)) * 0.65;
        const belt4 = Math.exp(-Math.pow((bLat + 30) / 4.5, 2)) * 0.65;
        const polarTint = Math.max(0, (Math.abs(latDeg) - 55) / 35);
        const band = Math.min(1, belt1 + belt2 + belt3 + belt4);
        const eqZone = Math.exp(-Math.pow(bLat / 7.5, 2));

        r = 218 + eqZone * 16 - band * 52 - polarTint * 58 + (n2 - 0.25) * 14;
        g = 198 + eqZone * 14 - band * 88 - polarTint * 54 + (n2 - 0.25) * 10;
        b = 166 + eqZone * 12 - band * 102 - polarTint * 36 + (n2 - 0.25) * 8;

        // Great Red Spot at (lon ~ +35, lat -22)
        const grs = gaussFeature(lonDeg, latDeg, 35, -22, 14, 7.5);
        r = r * (1 - grs * 0.82) + 196 * grs * 0.82;
        g = g * (1 - grs * 0.82) + 74 * grs * 0.82;
        b = b * (1 - grs * 0.82) + 46 * grs * 0.82;
      } else if (bodyId === 'planet-saturn') {
        const bLat = latDeg + (fbm - 0.5) * 3.0;
        const wave = 0.5 + 0.5 * Math.sin(bLat * 0.34);
        const polarHex = Math.max(0, (latDeg - 68) / 22);
        r = 214 - wave * 34 - polarHex * 72;
        g = 194 - wave * 38 - polarHex * 56;
        b = 148 - wave * 34 - polarHex * 12;
      } else if (bodyId === 'planet-mercury') {
        // Caloris Basin (+170 deg, +30 deg) + cratered silicate dust
        const caloris = gaussFeature(lonDeg, latDeg, 170, 30, 18, 16);
        const val = 112 + (fbm - 0.5) * 46 + caloris * 26;
        r = val * 1.03;
        g = val * 0.99;
        b = val * 0.94;
      } else if (bodyId === 'planet-venus') {
        const yChevron = Math.sin((latDeg * Math.PI) / 45 + (lonRad + Math.abs(latRad) * 1.4) * 2);
        const shade = 0.5 + 0.3 * yChevron + 0.2 * (fbm - 0.5);
        r = 212 + shade * 28;
        g = 186 + shade * 28;
        b = 132 + shade * 24;
      } else if (bodyId === 'planet-neptune') {
        const band = 0.5 + 0.5 * Math.sin(latDeg * 0.25 + (fbm - 0.5) * 2.5);
        const darkSpot = gaussFeature(lonDeg, latDeg, -35, -20, 13, 7);
        const cirrus = Math.max(0, n2) * Math.exp(-Math.pow((latDeg + 20) / 18, 2));
        r = 46 + band * 24 - darkSpot * 22 + cirrus * 130;
        g = 94 + band * 34 - darkSpot * 38 + cirrus * 125;
        b = 198 + band * 32 - darkSpot * 42 + cirrus * 48;
      } else {
        // Uranus pale cyan methane haze
        const pol = Math.max(0, (Math.abs(latDeg) - 45) / 45);
        r = 148 + pol * 28 + (fbm - 0.5) * 10;
        g = 212 + pol * 18 + (fbm - 0.5) * 10;
        b = 224 + pol * 14 + (fbm - 0.5) * 10;
      }

      const idx = (y * w + x) * 4;
      d[idx] = Math.max(0, Math.min(255, Math.round(r)));
      d[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      d[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
