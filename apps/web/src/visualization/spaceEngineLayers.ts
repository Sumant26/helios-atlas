import type { SpaceObject } from '@helios/astro-core';
import { hexToRgb, mapDeepSpaceToScene, type RenderedNode } from './sceneMath.js';

export interface SpectralStarPoint {
  position: [number, number, number];
  radiusPx: number;
  color: [number, number, number, number];
}

export interface CloudParticlePoint {
  position: [number, number, number];
  radiusPx: number;
  color: [number, number, number, number];
}

export interface DiffractionSpikeSegment {
  path: Array<[number, number, number]>;
  color: [number, number, number, number];
}

const SPECTRAL_PALETTE: Array<[number, number, number]> = [
  [155, 176, 255], // O / B blue-white
  [202, 215, 255], // A white-blue
  [248, 247, 255], // F white
  [255, 244, 234], // G yellow-white
  [255, 210, 161], // K warm orange
  [255, 189, 130], // M red-orange
];

/**
 * Generates a spectral blackbody starfield dome matching SpaceEngine's realistic
 * O/B/A/F/G/K/M color distribution and magnitude falloff.
 */
export function buildSpectralStarfield(count = 1100): SpectralStarPoint[] {
  const pts: SpectralStarPoint[] = [];
  let s = 424242;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  for (let i = 0; i < count; i++) {
    const u = rnd();
    const v = rnd();
    const theta = u * 2 * Math.PI;
    const phi = Math.acos(2 * v - 1);
    const r = 240 + rnd() * 220;
    const spec = SPECTRAL_PALETTE[Math.floor(rnd() * SPECTRAL_PALETTE.length)] ?? [248, 247, 255];
    const brightRoll = rnd();
    const isBright = brightRoll > 0.92;
    const alpha = isBright ? 190 + Math.round(rnd() * 65) : 45 + Math.round(rnd() * 110);
    pts.push({
      position: [
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.sin(phi) * Math.sin(theta),
        r * Math.cos(phi),
      ],
      radiusPx: isBright ? 1.8 + rnd() * 1.1 : 0.75 + rnd() * 0.7,
      color: [spec[0], spec[1], spec[2], alpha],
    });
  }
  return pts;
}

/**
 * Generates SpaceEngine-style volumetric dust & emission nebula wisps concentrated
 * along the galactic plane for interstellar / solar views.
 */
export function buildGalacticNebulaBand(count = 260): CloudParticlePoint[] {
  const pts: CloudParticlePoint[] = [];
  let s = 81917;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  const tintPalette: Array<[number, number, number]> = [
    [99, 102, 241], // deep indigo
    [139, 92, 246], // ionized violet
    [56, 189, 248], // [O III] cyan reflection
    [244, 114, 182], // H-alpha magenta
    [251, 191, 36], // warm core gold
  ];

  for (let i = 0; i < count; i++) {
    const lon = rnd() * Math.PI * 2;
    const bandLat = (rnd() - 0.5) * 0.28 + Math.sin(lon * 2.0) * 0.08;
    const r = 185 + rnd() * 85;
    const galacticInclination = 1.05; // ~60° tilt vs ecliptic
    const gx = r * Math.cos(bandLat) * Math.cos(lon);
    const gy = r * Math.cos(bandLat) * Math.sin(lon);
    const gz = r * Math.sin(bandLat);

    const ry = gy * Math.cos(galacticInclination) - gz * Math.sin(galacticInclination);
    const rz = gy * Math.sin(galacticInclination) + gz * Math.cos(galacticInclination);
    const tint = tintPalette[Math.floor(rnd() * tintPalette.length)] ?? [139, 92, 246];
    pts.push({
      position: [gx, ry, rz],
      radiusPx: 14 + rnd() * 24,
      color: [tint[0], tint[1], tint[2], 14 + Math.round(rnd() * 18)],
    });
  }
  return pts;
}

export function isRelativisticBlackHole(obj: SpaceObject): boolean {
  if (obj.category !== 'deep_sky' && obj.category !== 'galaxy' && obj.category !== 'star') {
    return false;
  }
  const hay = `${obj.id} ${obj.name} ${obj.designation ?? ''}`.toLowerCase();
  return (
    hay.includes('black hole') ||
    hay.includes('sgr a*') ||
    hay.includes('sagittarius a*') ||
    hay.includes('ton 618') ||
    hay.includes('m87*') ||
    hay.includes('messier 87') ||
    hay.includes('cygnus x-1') ||
    hay.includes('quasar') ||
    hay.includes('blazar')
  );
}

/**
 * Generates procedural 3D spiral star-clouds around spiral galaxies and emission clouds
 * around deep-sky nebulae so extragalactic & nebula objects exhibit volumetric depth.
 */
export function buildDeepSkyVolumetricClouds(nodes: RenderedNode[]): CloudParticlePoint[] {
  const clouds: CloudParticlePoint[] = [];
  for (const node of nodes) {
    const obj = node.object;
    if (obj.category !== 'galaxy' && obj.category !== 'deep_sky') continue;
    const [cx, cy, cz] = node.scenePos;
    const [r, g, b] = hexToRgb(obj.colorHex);
    const blackHole = isRelativisticBlackHole(obj);

    if (blackHole) {
      // Event horizon glow halo + relativistic accretion plane particles
      clouds.push({
        position: [cx, cy, cz],
        radiusPx: node.radiusPx * 3.4,
        color: [251, 146, 60, 48],
      });
      clouds.push({
        position: [cx, cy, cz],
        radiusPx: node.radiusPx * 2.0,
        color: [254, 240, 138, 85],
      });
      for (let i = 0; i < 18; i++) {
        const ang = (Math.PI * 2 * i) / 18;
        const dist = 2.6 + (i % 3) * 1.1;
        const dopplerBlue = Math.sin(ang) > 0;
        clouds.push({
          position: [cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist * 0.42, cz + Math.sin(ang) * 0.6],
          radiusPx: dopplerBlue ? 2.4 : 2.0,
          color: dopplerBlue ? [191, 219, 254, 185] : [249, 115, 22, 165],
        });
      }
      continue;
    }

    if (obj.category === 'galaxy') {
      // Outer diffuse halo + 2-arm logarithmic spiral structure
      clouds.push({
        position: [cx, cy, cz],
        radiusPx: node.radiusPx * 3.2,
        color: [r, g, b, 28],
      });
      const arms = 2;
      for (let arm = 0; arm < arms; arm++) {
        const armOffset = arm * Math.PI;
        for (let step = 1; step <= 8; step++) {
          const t = step / 8;
          const theta = armOffset + t * Math.PI * 1.7;
          const rad = 1.6 + t * 7.2;
          clouds.push({
            position: [
              cx + Math.cos(theta) * rad,
              cy + Math.sin(theta) * rad * 0.72,
              cz + (t - 0.5) * 0.9,
            ],
            radiusPx: Math.max(1.8, (1 - t * 0.55) * 5.2),
            color: [r, g, b, Math.round(90 * (1 - t * 0.65))],
          });
        }
      }
    } else {
      // Deep-sky nebula multi-lobe ionized gas glow
      clouds.push({
        position: [cx, cy, cz],
        radiusPx: node.radiusPx * 3.8,
        color: [r, g, b, 34],
      });
      clouds.push({
        position: [cx + 2.2, cy - 1.4, cz + 0.8],
        radiusPx: node.radiusPx * 2.5,
        color: [244, 114, 182, 28],
      });
      clouds.push({
        position: [cx - 2.0, cy + 1.6, cz - 0.7],
        radiusPx: node.radiusPx * 2.3,
        color: [56, 189, 248, 28],
      });
    }
  }
  return clouds;
}

/**
 * Generates SpaceEngine optical HDR diffraction crosshairs + concentric corona layers
 * for stars, pulsars, and bright galactic cores.
 */
export function buildStellarCoronaAndSpikes(nodes: RenderedNode[]): {
  halos: CloudParticlePoint[];
  spikes: DiffractionSpikeSegment[];
} {
  const halos: CloudParticlePoint[] = [];
  const spikes: DiffractionSpikeSegment[] = [];

  for (const node of nodes) {
    const { object: obj, scenePos, radiusPx } = node;
    const [r, g, b] = hexToRgb(obj.colorHex);
    const isStar = obj.category === 'star' || obj.id === 'sol';
    const isAtmospherePlanet =
      obj.category === 'planet' &&
      obj.id !== 'planet-mercury';

    if (isStar) {
      halos.push({
        position: scenePos,
        radiusPx: radiusPx * 3.8,
        color: [r, g, b, 36],
      });
      halos.push({
        position: scenePos,
        radiusPx: radiusPx * 2.1,
        color: [255, 250, 235, 82],
      });

      if (obj.id === 'sol' || (obj.magnitude ?? 4) < 0.8 || radiusPx >= 7) {
        const spikeLen = obj.id === 'sol' ? 18 : 11;
        const [x, y, z] = scenePos;
        spikes.push(
          {
            path: [
              [x - spikeLen, y, z],
              [x + spikeLen, y, z],
            ],
            color: [255, 250, 240, 115],
          },
          {
            path: [
              [x, y - spikeLen, z],
              [x, y + spikeLen, z],
            ],
            color: [255, 250, 240, 115],
          },
        );
      }
    } else if (isAtmospherePlanet) {
      // Soft atmospheric Rayleigh / thermal scattering limb halo
      halos.push({
        position: scenePos,
        radiusPx: radiusPx * 1.95,
        color: [r, g, b, 46],
      });
    }
  }

  return { halos, spikes };
}

export function buildExtragalacticJetPaths(nodes: RenderedNode[]): DiffractionSpikeSegment[] {
  const jets: DiffractionSpikeSegment[] = [];
  for (const node of nodes) {
    if (!isRelativisticBlackHole(node.object)) continue;
    const [x, y, z] = node.scenePos;
    jets.push({
      path: [
        [x, y, z - 11],
        [x, y, z + 11],
      ],
      color: [125, 211, 252, 165],
    });
  }
  return jets;
}

export function buildMilkyWayDustSpine(): CloudParticlePoint[] {
  const spine: CloudParticlePoint[] = [];
  for (let i = -5; i <= 5; i++) {
    const pos = mapDeepSpaceToScene(i * 18, Math.sin(i * 0.7) * 14, i * 4, 'interstellar');
    spine.push({
      position: pos,
      radiusPx: 26 - Math.abs(i) * 2,
      color: [167, 139, 250, 16],
    });
  }
  return spine;
}
