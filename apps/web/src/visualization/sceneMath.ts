import type { SpaceObject, TrajectoryPoint, UniverseScale } from '@helios/astro-core';
import { interpolateTrajectory, propagateKeplerianAu, propagateTleAt } from '@helios/astro-core';
import type { SolarScaleMode } from '../state/uiStore.js';

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  if (Number.isNaN(n)) return [148, 163, 184];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Radial mapping for Solar System view:
 * - 'schematic' (default): non-linear power compression so inner planets, outer giants, and Voyager remain visible together.
 * - 'true_proportions': linear AU scaling (42 units/AU) revealing real interplanetary distances.
 */
export function mapSolarAuToScene(
  x: number,
  y: number,
  z: number,
  scaleMode: SolarScaleMode = 'schematic',
): [number, number, number] {
  const r = Math.hypot(x, y, z);
  if (r < 1e-9) return [0, 0, 0];
  const rScene = scaleMode === 'true_proportions' ? r * 42 : Math.pow(r, 0.68) * 110;
  const k = rScene / r;
  return [x * k, y * k, z * k];
}

/**
 * Exaggerated planetocentric offset in scene units so moons visibly orbit
 * their host planets at any zoom level without collapsing into the host marker.
 */
export function mapMoonOffsetToScene(
  xAu: number,
  yAu: number,
  zAu: number,
): [number, number, number] {
  const rAu = Math.hypot(xAu, yAu, zAu);
  if (rAu < 1e-12) return [0, 0, 0];
  const rScene = 4.2 + Math.pow(rAu * 1000, 0.52) * 3.8;
  const k = rScene / rAu;
  return [xAu * k, yAu * k, zAu * k];
}

export function mapDeepSpaceToScene(
  x: number,
  y: number,
  z: number,
  scale: 'interstellar' | 'extragalactic',
): [number, number, number] {
  const r = Math.hypot(x, y, z);
  if (r < 1e-9) return [0, 0, 0];
  const base = scale === 'interstellar' ? 35 : 90;
  const rScene = Math.log10(1 + r) * base;
  const k = rScene / r;
  return [x * k, y * k, z * k];
}

export function buildCirclePath(
  radiusScene: number,
  segments = 96,
): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i <= segments; i++) {
    const theta = (Math.PI * 2 * i) / segments;
    pts.push([Math.cos(theta) * radiusScene, Math.sin(theta) * radiusScene, 0]);
  }
  return pts;
}

/**
 * Deterministic procedural particle belt (Main Asteroid Belt / Kuiper Belt)
 * mapped into Solar System scene coordinates once at startup.
 */
export function buildSolarBeltPoints(
  innerAu: number,
  outerAu: number,
  count: number,
  seedOffset = 1,
  scaleMode: SolarScaleMode = 'schematic',
): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  let s = seedOffset * 9301 + 49297;
  const nextRand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  for (let i = 0; i < count; i++) {
    const r = innerAu + nextRand() * (outerAu - innerAu);
    const theta = nextRand() * Math.PI * 2;
    const z = (nextRand() - 0.5) * (outerAu - innerAu) * 0.14;
    pts.push(mapSolarAuToScene(Math.cos(theta) * r, Math.sin(theta) * r, z, scaleMode));
  }
  return pts;
}

export function buildEarthGraticulePaths(): Array<{
  path: Array<[number, number, number]>;
  isEquator: boolean;
}> {
  const paths: Array<{ path: Array<[number, number, number]>; isEquator: boolean }> = [];

  for (let lat = -60; lat <= 60; lat += 30) {
    const line: Array<[number, number, number]> = [];
    for (let lon = -180; lon <= 180; lon += 10) {
      line.push([lon, lat, 1000]);
    }
    paths.push({ path: line, isEquator: lat === 0 });
  }

  for (let lon = -180; lon < 180; lon += 30) {
    const line: Array<[number, number, number]> = [];
    for (let lat = -80; lat <= 80; lat += 10) {
      line.push([lon, lat, 1000]);
    }
    paths.push({ path: line, isEquator: lon === 0 });
  }

  return paths;
}

export interface RenderedNode {
  id: string;
  object: SpaceObject;
  scenePos: [number, number, number];
  radiusPx: number;
  color: [number, number, number, number];
  speedKmS?: number;
  lonDeg?: number;
  latDeg?: number;
  altKm?: number;
}

export type LivePositionEntry = {
  x: number;
  y: number;
  z: number;
  lonDeg?: number;
  latDeg?: number;
  altKm?: number;
  speedKmS?: number;
};

export function resolveParentScenePosition(
  parentId: string,
  timestampMs: number,
  livePositions: Map<string, LivePositionEntry>,
  objectsById?: Map<string, SpaceObject>,
  scaleMode: SolarScaleMode = 'schematic',
): [number, number, number] | null {
  const parentLive = livePositions.get(parentId);
  if (parentLive) {
    return mapSolarAuToScene(parentLive.x, parentLive.y, parentLive.z, scaleMode);
  }
  const parentObj = objectsById?.get(parentId);
  if (parentObj?.kepler) {
    const st = propagateKeplerianAu(parentObj.kepler, timestampMs);
    return mapSolarAuToScene(st.xAu, st.yAu, st.zAu, scaleMode);
  }
  return null;
}

export function computeObjectScenePosition(
  obj: SpaceObject,
  timestampMs: number,
  scale: UniverseScale,
  livePositions: Map<string, LivePositionEntry>,
  selectedTrajectory?: TrajectoryPoint[],
  objectsById?: Map<string, SpaceObject>,
  scaleMode: SolarScaleMode = 'schematic',
): [number, number, number] | null {
  if (scale === 'earth_orbit') {
    const cached = livePositions.get(obj.id);
    if (cached && cached.lonDeg !== undefined && cached.latDeg !== undefined) {
      return [cached.lonDeg, cached.latDeg, (cached.altKm ?? 420) * 1000];
    }
    if (obj.tle) {
      const sat = propagateTleAt(obj.tle, timestampMs);
      if (sat) return [sat.lonDeg, sat.latDeg, sat.altKm * 1000];
    }
    return null;
  }

  if (scale === 'solar_system') {
    if (obj.category === 'moon' && obj.parentId) {
      const parentScene = resolveParentScenePosition(
        obj.parentId,
        timestampMs,
        livePositions,
        objectsById,
        scaleMode,
      );
      if (!parentScene) return null;
      const localCached = livePositions.get(obj.id);
      const localOffset = localCached
        ? mapMoonOffsetToScene(localCached.x, localCached.y, localCached.z)
        : obj.kepler
          ? (() => {
              const st = propagateKeplerianAu(obj.kepler, timestampMs);
              return mapMoonOffsetToScene(st.xAu, st.yAu, st.zAu);
            })()
          : ([0, 0, 0] as [number, number, number]);
      return [
        parentScene[0] + localOffset[0],
        parentScene[1] + localOffset[1],
        parentScene[2] + localOffset[2],
      ];
    }

    if (selectedTrajectory && selectedTrajectory.length > 1) {
      const pt = interpolateTrajectory(selectedTrajectory, timestampMs);
      if (pt) return mapSolarAuToScene(pt.x, pt.y, pt.z, scaleMode);
    }
    const cached = livePositions.get(obj.id);
    if (cached) {
      return mapSolarAuToScene(cached.x, cached.y, cached.z, scaleMode);
    }
    if (obj.kepler) {
      const st = propagateKeplerianAu(obj.kepler, timestampMs);
      return mapSolarAuToScene(st.xAu, st.yAu, st.zAu, scaleMode);
    }
    if (obj.position && obj.position.unit === 'au') {
      return mapSolarAuToScene(obj.position.x, obj.position.y, obj.position.z, scaleMode);
    }
    return null;
  }

  // interstellar or extragalactic
  if (obj.position) {
    return mapDeepSpaceToScene(obj.position.x, obj.position.y, obj.position.z, scale);
  }
  return null;
}

export function splitTrajectoryPastFuture(
  points: TrajectoryPoint[],
  timestampMs: number,
  scale: UniverseScale,
  moonParentScenePos?: [number, number, number] | null,
  scaleMode: SolarScaleMode = 'schematic',
): {
  past: Array<[number, number, number]>;
  future: Array<[number, number, number]>;
} {
  const past: Array<[number, number, number]> = [];
  const future: Array<[number, number, number]> = [];

  const toScene = (pt: TrajectoryPoint): [number, number, number] => {
    if (scale === 'earth_orbit' && pt.lonDeg !== undefined && pt.latDeg !== undefined) {
      return [pt.lonDeg, pt.latDeg, (pt.altKm ?? 420) * 1000];
    }
    if (scale === 'solar_system') {
      if (moonParentScenePos) {
        const off = mapMoonOffsetToScene(pt.x, pt.y, pt.z);
        return [
          moonParentScenePos[0] + off[0],
          moonParentScenePos[1] + off[1],
          moonParentScenePos[2] + off[2],
        ];
      }
      return mapSolarAuToScene(pt.x, pt.y, pt.z, scaleMode);
    }
    if (scale === 'interstellar' || scale === 'extragalactic') {
      return mapDeepSpaceToScene(pt.x, pt.y, pt.z, scale);
    }
    return [pt.x, pt.y, pt.z];
  };

  for (const pt of points) {
    const coord = toScene(pt);
    if (pt.timestampMs <= timestampMs) {
      past.push(coord);
    } else {
      future.push(coord);
    }
  }

  // Connect past & future smoothly across timestampMs
  const interp = interpolateTrajectory(points, timestampMs);
  if (interp) {
    const mid = toScene(interp);
    if (past.length > 0) past.push(mid);
    if (future.length > 0) future.unshift(mid);
  }

  return { past, future };
}
