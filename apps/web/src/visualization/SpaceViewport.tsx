import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import landTopoJson from 'world-atlas/land-110m.json';
import {
  AU_IN_KM,
  CONSTELLATION_DEFINITIONS,
  CONSTELLATION_PAIRS,
  PLANETARY_SURFACE_ENVIRONMENTS,
  PLANETARY_SURFACE_LANDMARKS,
  buildCloseFlybyEncounterPath,
  buildEclipticPlanePoints,
  buildGalacticPlanePoints,
  buildSatelliteFootprintCircle,
  compareSpaceObjects,
  computeAuroraOvalRings,
  computeGmstRad,
  computeHohmannTransfer,
  computeSolarEclipseShadowInfo,
  computeSubsolarPoint,
  computeWorldHorizonSkyBodies,
  equatorialToCartesian,
  equatorialToEcfUnit,
  formatLightTimeFromKm,
  getBodyInteriorProfile,
  getWorldRotationHours,
  interpolateFlybyPositionLd,
  isSatelliteSunlitAt,
  propagateKeplerianAu,
  propagateTleAt,
  sampleKeplerOrbitAu,
  sampleSatelliteGroundTrack,
  sampleSatelliteOrbit,
  type SpaceObject,
  type SpaceWeatherEvent,
  type TelescopePointing,
  type TrajectoryPoint,
  type UniverseScale,
} from '@helios/astro-core';
import { clockStore } from '../state/clockStore.js';
import { buildShareUrl } from '../state/urlSync.js';
import { useFireballs, useSatelliteConstellation } from '../state/apiHooks.js';
import { useCityStore } from '../state/cityStore.js';
import { useUiStore, type SatelliteConstellationGroup } from '../state/uiStore.js';
import { propagateBatchSync, type PropagatedBodyOutput } from '../workers/orbitWorker.js';
import {
  buildCirclePath,
  buildEarthGraticulePaths,
  buildSolarBeltPoints,
  computeObjectScenePosition,
  hexToRgb,
  mapDeepSpaceToScene,
  mapMoonOffsetToScene,
  mapSolarAuToScene,
  resolveParentScenePosition,
  splitTrajectoryPastFuture,
  type RenderedNode,
} from './sceneMath.js';
import {
  buildDeepSkyVolumetricClouds,
  buildExtragalacticJetPaths,
  buildGalacticNebulaBand,
  buildMilkyWayDustSpine,
  buildSpectralStarfield,
  isRelativisticBlackHole,
} from './spaceEngineLayers.js';
import {
  type CraftModelKind,
  EARTH_3D_RADIUS,
  PLANETARY_AXIAL_TILT_DEG,
  buildDeepSpaceSkyboxCanvas,
  buildEarthTextureCanvas,
  buildHorizonAltitudeCircle,
  computeOrbitCameraEye,
  computeSurfaceObserverPose,
  geoToEarth3d,
  projectWorldToScreen,
  type Mat4,
  type Vec3,
} from './math3d.js';
import {
  SpaceEngine3dRenderer,
  type SceneLine3d,
  type ScenePointBatch3d,
  type SceneSphere3d,
} from './spaceEngine3dRenderer.js';

const MAIN_ASTEROID_BELT_PTS = buildSolarBeltPoints(2.15, 3.25, 340, 11, 'schematic');
const MAIN_ASTEROID_BELT_PTS_LINEAR = buildSolarBeltPoints(
  2.15,
  3.25,
  340,
  11,
  'true_proportions',
);
const KUIPER_BELT_PTS = buildSolarBeltPoints(30.5, 48.0, 380, 29, 'schematic');
const KUIPER_BELT_PTS_LINEAR = buildSolarBeltPoints(30.5, 48.0, 380, 29, 'true_proportions');
const HELIOPAUSE_RING = buildCirclePath(Math.pow(121, 0.68) * 110, 128);
const HELIOPAUSE_RING_LINEAR = buildCirclePath(121 * 42, 128);
const LOCAL_GROUP_RING = buildCirclePath(Math.log10(1 + 1.5) * 90, 96);
const VIRGO_SUPERCLUSTER_RING = buildCirclePath(Math.log10(1 + 16.5) * 90, 96);

const SPECTRAL_STARFIELD_PTS = buildSpectralStarfield(600);
const GALACTIC_NEBULA_BAND_PTS = buildGalacticNebulaBand(96);
const MILKY_WAY_SPINE_PTS = buildMilkyWayDustSpine();

function mapExoAuToScene(xAu: number, yAu: number, zAu: number): Vec3 {
  const r = Math.hypot(xAu, yAu, zAu);
  if (r < 1e-6) return [0, 0, 0];
  const mappedR = Math.log10(1 + r * 35) * 95;
  const s = mappedR / r;
  return [xAu * s, yAu * s, zAu * s];
}

function seedFromId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 100;
}

function getDefaultCameraForScale(scale: UniverseScale): {
  target: Vec3;
  yawDeg: number;
  pitchDeg: number;
  distance: number;
} {
  if (scale === 'earth_orbit') {
    return { target: [0, 0, 0], yawDeg: 28, pitchDeg: 22, distance: 56 };
  }
  if (scale === 'solar_system') {
    return { target: [0, 0, 0], yawDeg: -38, pitchDeg: 32, distance: 265 };
  }
  if (scale === 'interstellar') {
    return { target: [0, 0, 0], yawDeg: -42, pitchDeg: 28, distance: 175 };
  }
  return { target: [0, 0, 0], yawDeg: -32, pitchDeg: 24, distance: 215 };
}

function resolveCraftModelKind(obj: SpaceObject): CraftModelKind | undefined {
  const id = obj.id.toLowerCase();
  if (id === 'sat-iss') return 'iss';
  if (id === 'sat-tiangong') return 'tiangong';
  if (id === 'probe-jwst') return 'jwst';
  if (id === 'sat-hst' || /xrism|chandra|xmm|spitzer|astrosat|euclid/i.test(id)) return 'hst';
  if (id === 'probe-juno') return 'juno';
  if (id === 'probe-psp' || /solar-orbiter/i.test(id)) return 'psp';
  if (/voyager|cassini|new-horizons|pioneer|rosetta/i.test(id)) return 'voyager';
  if (/starlink/i.test(id)) return 'starlink';
  if (/nisar|eos-04|radarsat|alos|sentinel-1|aditya/i.test(id)) return 'radar_dish';
  if (obj.category === 'satellite' || obj.category === 'spacecraft') return 'sat_wing';
  if (
    obj.category === 'asteroid' ||
    obj.category === 'comet' ||
    id === 'moon-phobos' ||
    id === 'moon-deimos'
  ) {
    return 'asteroid';
  }
  return undefined;
}

function get3dPlanetRadius(obj: SpaceObject, isSelected: boolean): number {
  if (obj.id === 'sol') return 8.2;
  if (obj.id === 'planet-jupiter') return 5.4;
  if (obj.id === 'planet-saturn') return 4.6;
  if (obj.id === 'planet-uranus') return 3.3;
  if (obj.id === 'planet-neptune') return 3.2;
  if (obj.id === 'planet-earth') return 2.8;
  if (obj.id === 'planet-venus') return 2.6;
  if (obj.id === 'planet-mars') return 2.1;
  if (obj.id === 'planet-mercury') return 1.6;
  if (obj.category === 'planet') return 2.8;
  if (obj.category === 'dwarf_planet') return 1.5;
  if (obj.category === 'moon') return isSelected ? 1.5 : 1.05;
  if (obj.category === 'exoplanet') {
    const rE = typeof obj.metrics.radiusEarth === 'number' ? obj.metrics.radiusEarth : 1.5;
    return Math.max(1.5, Math.min(4.2, 1.4 + Math.sqrt(rE) * 0.75));
  }
  if (obj.category === 'star') return Math.max(1.3, Math.min(4.0, 3.0 - (obj.magnitude ?? 2) * 0.25));
  if (obj.category === 'galaxy') return 2.8;
  if (obj.category === 'deep_sky') return 2.1;
  if (obj.category === 'satellite') return isSelected ? 0.95 : 0.48;
  if (obj.category === 'spacecraft') return isSelected ? 1.25 : 0.65;
  return isSelected ? 1.35 : 0.95;
}

function resolveBodyStyle(obj: SpaceObject): number {
  const id = obj.id.toLowerCase();
  if (id === 'planet-mercury' || id === 'dwarf-ceres' || id.includes('ceres')) return 0;
  if (
    id === 'moon-luna' ||
    id.includes('callisto') ||
    id.includes('rhea') ||
    id.includes('mimas') ||
    id.includes('phobos') ||
    id.includes('deimos') ||
    id.includes('charon')
  ) {
    return 1;
  }
  if (id === 'planet-venus') return 2;
  if (id === 'planet-mars') return 3;
  if (id === 'planet-jupiter') return 4;
  if (id === 'planet-saturn') return 5;
  if (id === 'planet-uranus') return 6;
  if (id === 'planet-neptune') return 11;
  if (
    id.includes('europa') ||
    id.includes('enceladus') ||
    id.includes('triton') ||
    id.includes('pluto') ||
    id.includes('ganymede') ||
    id.includes('miranda') ||
    id.includes('haumea') ||
    id.includes('makemake') ||
    id.includes('eris')
  ) {
    return 7;
  }
  if (id.includes('moon-io')) return 8;
  if (id.includes('titan')) return 9;
  if (obj.category === 'asteroid' || obj.category === 'comet') return 0;
  if (obj.category === 'exoplanet') {
    const temp =
      typeof obj.metrics.equilibriumTempK === 'number' ? obj.metrics.equilibriumTempK : 320;
    if (temp >= 1400) return 8;
    const rE = typeof obj.metrics.radiusEarth === 'number' ? obj.metrics.radiusEarth : 1.5;
    if (rE >= 6.5) return 4;
    if (rE >= 3.2) return 11;
    return 10;
  }
  return 10;
}

function resolveAtmosphereProfile(
  obj: SpaceObject,
  rgb: [number, number, number],
  isPlanetOrWorld: boolean,
): { hasAtmosphere: boolean; atmosphereColor: [number, number, number] } {
  const id = obj.id.toLowerCase();
  if (id === 'planet-earth') return { hasAtmosphere: true, atmosphereColor: [72, 168, 255] };
  if (id === 'planet-mars') return { hasAtmosphere: true, atmosphereColor: [216, 132, 92] };
  if (id === 'planet-venus') return { hasAtmosphere: true, atmosphereColor: [244, 206, 138] };
  if (id === 'planet-jupiter') return { hasAtmosphere: true, atmosphereColor: [224, 194, 154] };
  if (id === 'planet-saturn') return { hasAtmosphere: true, atmosphereColor: [232, 210, 160] };
  if (id === 'planet-uranus') return { hasAtmosphere: true, atmosphereColor: [142, 224, 236] };
  if (id === 'planet-neptune') return { hasAtmosphere: true, atmosphereColor: [74, 148, 255] };
  if (id.includes('titan')) return { hasAtmosphere: true, atmosphereColor: [242, 166, 72] };

  if (
    !isPlanetOrWorld ||
    id === 'planet-mercury' ||
    id === 'moon-luna' ||
    obj.category === 'moon' ||
    obj.category === 'dwarf_planet'
  ) {
    return { hasAtmosphere: false, atmosphereColor: rgb };
  }
  return { hasAtmosphere: true, atmosphereColor: rgb };
}

interface SpaceViewportProps {
  objects: SpaceObject[];
  selectedTrajectory?: TrajectoryPoint[];
  weather?: SpaceWeatherEvent[];
  telescopePointings?: TelescopePointing[];
  hudPortalEl?: HTMLElement | null;
}

const WORLD_LAND_GEOJSON = (() => {
  const topo = landTopoJson as unknown as Topology<{ land: GeometryCollection }>;
  return feature(topo, topo.objects.land);
})();

function hasWebGL2Support(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.userAgent.toLowerCase().includes('jsdom')) {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

interface CameraState3d {
  target: Vec3;
  yawDeg: number;
  pitchDeg: number;
  distance: number;
}

interface ProjectedLabelItem {
  id: string;
  label: string;
  x: number;
  y: number;
  selected: boolean;
  category: SpaceObject['category'];
}

export const SpaceViewport: React.FC<SpaceViewportProps> = ({
  objects,
  selectedTrajectory,
  weather = [],
  telescopePointings = [],
  hudPortalEl,
}) => {
  const activeView = useUiStore((s) => s.activeView);
  const activeScale = useUiStore((s) => s.activeScale);
  const selectedObjectId = useUiStore((s) => s.selectedObjectId);
  const trackedObjectId = useUiStore((s) => s.trackedObjectId);
  const categoryFilter = useUiStore((s) => s.categoryFilter);
  const showOrbits = useUiStore((s) => s.showOrbits);
  const showLabels = useUiStore((s) => s.showLabels);
  const selectObject = useUiStore((s) => s.selectObject);
  const setTrackedObjectId = useUiStore((s) => s.setTrackedObjectId);
  const transferMission = useUiStore((s) => s.transferMission);
  const setTransferMission = useUiStore((s) => s.setTransferMission);
  const showSkyGrid = useUiStore((s) => s.showSkyGrid);
  const toggleSkyGrid = useUiStore((s) => s.toggleSkyGrid);
  const solarScaleMode = useUiStore((s) => s.solarScaleMode);
  const setSolarScaleMode = useUiStore((s) => s.setSolarScaleMode);
  const graphicsPreset = useUiStore((s) => s.graphicsPreset);
  const setGraphicsPreset = useUiStore((s) => s.setGraphicsPreset);
  const distanceMeasureMode = useUiStore((s) => s.distanceMeasureMode);
  const setDistanceMeasureMode = useUiStore((s) => s.setDistanceMeasureMode);
  const distanceMeasureTargetId = useUiStore((s) => s.distanceMeasureTargetId);
  const setDistanceMeasureTargetId = useUiStore((s) => s.setDistanceMeasureTargetId);
  const flybyEncounter = useUiStore((s) => s.flybyEncounter);
  const setFlybyEncounter = useUiStore((s) => s.setFlybyEncounter);
  const activeConstellation = useUiStore((s) => s.activeConstellation);
  const setActiveConstellation = useUiStore((s) => s.setActiveConstellation);
  const focusedSystemId = useUiStore((s) => s.focusedSystemId);
  const enterSolarSystem = useUiStore((s) => s.enterSolarSystem);
  const exitSolarSystem = useUiStore((s) => s.exitSolarSystem);
  const focusZoomRequest = useUiStore((s) => s.focusZoomRequest);
  const requestFocusZoom = useUiStore((s) => s.requestFocusZoom);
  const flyToRequest = useUiStore((s) => s.flyToRequest);
  const flightMode = useUiStore((s) => s.flightMode);
  const setFlightMode = useUiStore((s) => s.setFlightMode);
  const horizonTarget = useUiStore((s) => s.horizonTarget);
  const standHere = useUiStore((s) => s.standHere);
  const cutawayMode = useUiStore((s) => s.cutawayMode);
  const shareCameraPose = useUiStore((s) => s.shareCameraPose);
  const setShareCameraPose = useUiStore((s) => s.setShareCameraPose);
  const requestFlyTo = useUiStore((s) => s.requestFlyTo);
  const setActiveScale = useUiStore((s) => s.setActiveScale);

  const constellationQuery = useSatelliteConstellation(
    activeScale === 'earth_orbit' ? activeConstellation : 'none',
  );
  const fireballsQuery = useFireballs(activeScale === 'earth_orbit');
  const cities = useCityStore((s) => s.cities);
  const activeCityId = useCityStore((s) => s.activeCityId);
  const activeCity = cities.find((c) => c.id === activeCityId) ?? cities[0];

  const [simTimeMs, setSimTimeMs] = useState(() => clockStore.getSnapshot().timeMs);
  const [liveMap, setLiveMap] = useState<Map<string, PropagatedBodyOutput>>(() => new Map());
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    node: RenderedNode;
  } | null>(null);
  const [projectedLabels, setProjectedLabels] = useState<ProjectedLabelItem[]>([]);
  const [earthTextureMode, setEarthTextureMode] = useState<'vector' | 'gibs'>('vector');
  const [webglOk, setWebglOk] = useState(() => hasWebGL2Support());
  const [isDragging, setIsDragging] = useState(false);
  const [freeflySpeed, setFreeflySpeed] = useState(45);
  const [horizonViewDeg, setHorizonViewDeg] = useState({ az: 180, el: 4 });
  const [horizonDetailsOpen, setHorizonDetailsOpen] = useState(true);
  const [loadedRealBodySet, setLoadedRealBodySet] = useState<string[]>([]);
  const [shareCopied, setShareCopied] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<SpaceEngine3dRenderer | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const keysPressedRef = useRef<Set<string>>(new Set());
  const freeflySpeedRef = useRef(45);
  freeflySpeedRef.current = freeflySpeed;
  const horizonPoseRef = useRef({ az: 180, el: 4 });
  const seamlessScaleAtRef = useRef(0);

  // Smooth 3D perspective camera (current interpolated state vs desired goal state)
  const cameraGoalRef = useRef<CameraState3d>(getDefaultCameraForScale(activeScale));
  const cameraCurrRef = useRef<CameraState3d>(getDefaultCameraForScale(activeScale));
  const latestViewProjRef = useRef<{
    viewProj: Mat4;
    width: number;
    height: number;
  } | null>(null);
  const dragRef = useRef<{
    active: boolean;
    button: number;
    shiftKey: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  }>({
    active: false,
    button: 0,
    shiftKey: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false,
  });

  // Off-thread batch propagation worker
  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    try {
      const worker = new Worker(new URL('../workers/orbitWorker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (
        ev: MessageEvent<{
          satellites: PropagatedBodyOutput[];
          keplerBodies: PropagatedBodyOutput[];
        }>,
      ) => {
        const next = new Map<string, PropagatedBodyOutput>();
        for (const item of ev.data.satellites) next.set(item.id, item);
        for (const item of ev.data.keplerBodies) next.set(item.id, item);
        setLiveMap(next);
      };
      workerRef.current = worker;
      return () => {
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, []);

  // Subscribe to simulation clock at ~12Hz for smooth 3D orbital animation
  useEffect(() => {
    let lastPosPush = 0;
    return clockStore.subscribeTime((t) => {
      const now = performance.now();
      if (now - lastPosPush >= 80) {
        lastPosPush = now;
        setSimTimeMs(t);
      }
    });
  }, []);

  // Merge optional on-demand satellite constellation overlay in Earth Orbit
  const mergedObjects = useMemo(() => {
    if (
      activeScale !== 'earth_orbit' ||
      activeConstellation === 'none' ||
      !constellationQuery.data?.items.length
    ) {
      return objects;
    }
    const existing = new Set(objects.map((o) => o.id));
    const extras = constellationQuery.data.items.filter((o) => !existing.has(o.id));
    return extras.length > 0 ? [...objects, ...extras] : objects;
  }, [objects, activeScale, activeConstellation, constellationQuery.data]);

  // Initialize worker catalog once per objects update
  useEffect(() => {
    const satellites = mergedObjects.flatMap((o) =>
      o.scale === 'earth_orbit' && o.tle ? [{ id: o.id, tle: o.tle }] : [],
    );
    const keplerBodies = mergedObjects.flatMap((o) =>
      o.scale === 'solar_system' && o.kepler ? [{ id: o.id, kepler: o.kepler }] : [],
    );
    if (workerRef.current) {
      workerRef.current.postMessage({ type: 'init', satellites, keplerBodies });
    }
  }, [mergedObjects]);

  // Propagate only active scale bodies
  useEffect(() => {
    if (activeScale === 'interstellar' || activeScale === 'extragalactic') {
      return;
    }
    reqIdRef.current += 1;
    if (workerRef.current) {
      workerRef.current.postMessage({
        type: 'propagate',
        requestId: reqIdRef.current,
        timestampMs: simTimeMs,
        activeScale,
      });
    } else {
      const satellites =
        activeScale === 'earth_orbit'
          ? mergedObjects.flatMap((o) =>
              o.scale === 'earth_orbit' && o.tle ? [{ id: o.id, tle: o.tle }] : [],
            )
          : [];
      const keplerBodies =
        activeScale === 'solar_system'
          ? mergedObjects.flatMap((o) =>
              o.scale === 'solar_system' && o.kepler ? [{ id: o.id, kepler: o.kepler }] : [],
            )
          : [];
      const res = propagateBatchSync({
        requestId: reqIdRef.current,
        timestampMs: simTimeMs,
        satellites,
        keplerBodies,
      });
      const next = new Map<string, PropagatedBodyOutput>();
      for (const item of res.satellites) next.set(item.id, item);
      for (const item of res.keplerBodies) next.set(item.id, item);
      setLiveMap(next);
    }
  }, [mergedObjects, simTimeMs, activeScale]);

  const objectsById = useMemo(
    () => new Map(mergedObjects.map((o) => [o.id, o])),
    [mergedObjects],
  );

  const focusedHostObj = useMemo(
    () => (focusedSystemId ? objectsById.get(focusedSystemId) ?? null : null),
    [focusedSystemId, objectsById],
  );

  const focusedSystemPlanets = useMemo(() => {
    if (!focusedHostObj) return [];
    return mergedObjects
      .filter((o) => {
        if (o.category !== 'exoplanet' || !o.kepler) return false;
        if (o.parentId === focusedHostObj.id) return true;
        if (
          focusedHostObj.raDeg !== undefined &&
          focusedHostObj.decDeg !== undefined &&
          o.raDeg !== undefined &&
          o.decDeg !== undefined &&
          Math.abs(focusedHostObj.raDeg - o.raDeg) < 0.01 &&
          Math.abs(focusedHostObj.decDeg - o.decDeg) < 0.01
        ) {
          return true;
        }
        return false;
      })
      .sort((a, b) => (a.kepler?.semiMajorAxisAu ?? 0) - (b.kepler?.semiMajorAxisAu ?? 0));
  }, [focusedHostObj, mergedObjects]);

  const inFocusedExoSystem =
    Boolean(focusedHostObj) &&
    focusedSystemPlanets.length > 0 &&
    (activeScale === 'interstellar' || activeScale === 'extragalactic');

  const visibleObjects = useMemo(() => {
    if (inFocusedExoSystem && focusedHostObj) {
      return [focusedHostObj, ...focusedSystemPlanets];
    }
    return mergedObjects.filter((o) => {
      if (o.scale !== activeScale) return false;
      if (categoryFilter !== 'all' && o.category !== categoryFilter) return false;
      return true;
    });
  }, [
    inFocusedExoSystem,
    focusedHostObj,
    focusedSystemPlanets,
    mergedObjects,
    activeScale,
    categoryFilter,
  ]);

  const renderedNodes = useMemo<RenderedNode[]>(() => {
    const nodes: RenderedNode[] = [];
    if (inFocusedExoSystem && focusedHostObj) {
      nodes.push({
        id: focusedHostObj.id,
        object: focusedHostObj,
        scenePos: [0, 0, 0],
        radiusPx: 14,
        color: [...hexToRgb(focusedHostObj.colorHex), 255],
      });
      for (const planet of focusedSystemPlanets) {
        if (!planet.kepler) continue;
        const k = propagateKeplerianAu(planet.kepler, simTimeMs);
        const pos = mapExoAuToScene(k.xAu, k.yAu, k.zAu);
        const isSel = planet.id === selectedObjectId;
        nodes.push({
          id: planet.id,
          object: planet,
          scenePos: pos,
          radiusPx: isSel ? 10 : 6.5,
          color: [...hexToRgb(planet.colorHex), isSel ? 255 : 235],
          speedKmS: k.speedKmS,
        });
      }
      return nodes;
    }

    if (
      activeScale === 'interstellar' &&
      !inFocusedExoSystem &&
      (categoryFilter === 'all' || categoryFilter === 'star')
    ) {
      const solObj = objectsById.get('sol');
      if (solObj) {
        const isSel = solObj.id === selectedObjectId;
        nodes.push({
          id: solObj.id,
          object: solObj,
          scenePos: [0, 0, 0],
          radiusPx: isSel ? 12 : 9,
          color: [...hexToRgb(solObj.colorHex), 255],
        });
      }
    }

    for (const obj of visibleObjects) {
      if (activeScale === 'earth_orbit') {
        const cached = liveMap.get(obj.id);
        let lonDeg = cached?.lonDeg;
        let latDeg = cached?.latDeg;
        let altKm = cached?.altKm;
        let speedKmS = cached?.speedKmS;
        if ((lonDeg === undefined || latDeg === undefined) && obj.tle) {
          const sat = propagateTleAt(obj.tle, simTimeMs);
          if (sat) {
            lonDeg = sat.lonDeg;
            latDeg = sat.latDeg;
            altKm = sat.altKm;
            speedKmS = sat.speedKmS;
          }
        }
        if (lonDeg === undefined || latDeg === undefined) continue;
        const pos3d = geoToEarth3d(lonDeg, latDeg, altKm ?? 420);
        const isSel = obj.id === selectedObjectId;
        nodes.push({
          id: obj.id,
          object: obj,
          scenePos: pos3d,
          radiusPx: isSel ? 8.5 : 5.5,
          color: [...hexToRgb(obj.colorHex), isSel ? 255 : 235],
          speedKmS,
          lonDeg,
          latDeg,
          altKm,
        });
        continue;
      }

      const traj =
        obj.id === selectedObjectId && obj.category !== 'moon' ? selectedTrajectory : undefined;
      const pos = computeObjectScenePosition(
        obj,
        simTimeMs,
        activeScale,
        liveMap,
        traj,
        objectsById,
        solarScaleMode,
      );
      if (!pos) continue;

      const rgb = hexToRgb(obj.colorHex);
      const isSelected = obj.id === selectedObjectId;
      const baseRadius =
        obj.id === 'sol'
          ? 13
          : obj.category === 'planet'
            ? 7
            : obj.category === 'moon'
              ? 3.8
              : obj.category === 'galaxy'
                ? 8.5
                : obj.category === 'deep_sky'
                  ? 6.5
                  : obj.category === 'star'
                    ? Math.max(3, Math.min(7.5, 5.2 - (obj.magnitude ?? 3) * 0.45))
                    : 5;

      const live = liveMap.get(obj.id);
      nodes.push({
        id: obj.id,
        object: obj,
        scenePos: pos,
        radiusPx: isSelected ? baseRadius + 3 : baseRadius,
        color: [...rgb, isSelected ? 255 : 235],
        speedKmS: live?.speedKmS,
        lonDeg: live?.lonDeg,
        latDeg: live?.latDeg,
        altKm: live?.altKm,
      });
    }

    // Separate L1/L2 / near-Earth spacecraft & Moon cleanly in schematic mode so 3D craft sit in open space
    if (activeScale === 'solar_system' && solarScaleMode === 'schematic') {
      const earthNode = nodes.find((n) => n.id === 'planet-earth');
      if (earthNode) {
        const [ex, ey, ez] = earthNode.scenePos;
        let nearIdx = 0;
        for (const n of nodes) {
          if (
            n.object.category !== 'spacecraft' &&
            n.object.category !== 'satellite' &&
            n.object.category !== 'asteroid'
          ) {
            continue;
          }
          const dx = n.scenePos[0] - ex;
          const dy = n.scenePos[1] - ey;
          const dz = n.scenePos[2] - ez;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < 10.5) {
            const slot = nearIdx++;
            const ang = (slot * 2.39996) + (seedFromId(n.id) * 0.25); // Golden-angle separation around Earth
            const ringDist = 8.5 + (slot % 3) * 3.2;
            const zLift = ((slot % 5) - 2) * 1.4;
            n.scenePos = [
              ex + Math.cos(ang) * ringDist,
              ey + Math.sin(ang) * ringDist,
              ez + zLift,
            ];
          }
        }
      }
    }

    return nodes;
  }, [
    inFocusedExoSystem,
    focusedHostObj,
    focusedSystemPlanets,
    visibleObjects,
    selectedObjectId,
    selectedTrajectory,
    simTimeMs,
    activeScale,
    liveMap,
    objectsById,
    categoryFilter,
    solarScaleMode,
  ]);

  const nodesById = useMemo(
    () => new Map(renderedNodes.map((n) => [n.id, n])),
    [renderedNodes],
  );

  // Camera scale transitions
  useEffect(() => {
    cameraGoalRef.current = getDefaultCameraForScale(activeScale);
  }, [activeScale]);

  // Camera lock onto tracked object smoothly in 3D (orbit mode only so Free-Fly & Pan remain free)
  useEffect(() => {
    if (!trackedObjectId || flightMode !== 'orbit') return;
    const node = nodesById.get(trackedObjectId);
    if (!node) return;
    cameraGoalRef.current.target = [...node.scenePos];
  }, [trackedObjectId, nodesById, flightMode]);

  useEffect(() => {
    if (!focusZoomRequest || activeScale !== 'solar_system') return;
    const node = nodesById.get(focusZoomRequest.id);
    if (!node) return;
    const dist = Math.max(14, 240 / Math.max(0.5, focusZoomRequest.zoom));
    cameraGoalRef.current = {
      ...cameraGoalRef.current,
      target: [...node.scenePos],
      distance: dist,
    };
  }, [focusZoomRequest, activeScale, nodesById]);

  useEffect(() => {
    if (inFocusedExoSystem) {
      cameraGoalRef.current = {
        target: [0, 0, 0],
        yawDeg: -36,
        pitchDeg: 26,
        distance: 115,
      };
    }
  }, [inFocusedExoSystem, focusedSystemId]);

  useEffect(() => {
    if (!flybyEncounter || activeScale !== 'solar_system') return;
    const earthObj = objects.find((o) => o.id === 'planet-earth');
    const eState = earthObj?.kepler
      ? propagateKeplerianAu(earthObj.kepler, Date.parse(flybyEncounter.approachIso) || simTimeMs)
      : null;
    const ePos: Vec3 = eState
      ? mapSolarAuToScene(eState.xAu, eState.yAu, eState.zAu, solarScaleMode)
      : [110, 0, 0];
    cameraGoalRef.current = {
      ...cameraGoalRef.current,
      target: ePos,
      distance: 46,
    };
  }, [flybyEncounter, activeScale, objects, simTimeMs, solarScaleMode]);

  const slowEpochBucket = Math.floor(simTimeMs / 60_000);
  const trailEpochBucket = Math.floor(simTimeMs / 15_000);

  const auroraOval = useMemo(() => {
    const maxKp = weather.reduce((acc, ev) => {
      if (typeof ev.kpIndex === 'number' && ev.kpIndex > acc) return ev.kpIndex;
      return acc;
    }, 3.3);
    return computeAuroraOvalRings(maxKp);
  }, [weather]);

  const activeHohmann = useMemo(() => {
    if (activeScale !== 'solar_system' || !transferMission) return null;
    const origin = objects.find((o) => o.id === transferMission.originId);
    const target = objects.find((o) => o.id === transferMission.targetId);
    if (!origin || !target) return null;
    return computeHohmannTransfer(origin, target, simTimeMs);
  }, [activeScale, transferMission, objects, simTimeMs]);

  const eclipseShadow = useMemo(
    () => computeSolarEclipseShadowInfo(slowEpochBucket * 60_000),
    [slowEpochBucket],
  );

  // Build static 3D geometry (starfield, nebulae, graticule, solar orbits, celestial cage)
  const staticGeometry = useMemo<{
    lines: SceneLine3d[];
    pointBatches: ScenePointBatch3d[];
  }>(() => {
    const lines: SceneLine3d[] = [];
    const pointBatches: ScenePointBatch3d[] = [];

    if (graphicsPreset === 'cinematic') {
      pointBatches.push({
        additive: true,
        points: SPECTRAL_STARFIELD_PTS.slice(0, 650).map((p) => ({
          position: p.position,
          sizePx: Math.min(2.6, Math.max(1.0, p.radiusPx * 0.95)),
          color: [
            p.color[0],
            p.color[1],
            p.color[2],
            Math.round(p.color[3] * 0.72),
          ] as [number, number, number, number],
        })),
      });
      if (activeScale === 'interstellar') {
        pointBatches.push({
          additive: true,
          points: [...GALACTIC_NEBULA_BAND_PTS, ...MILKY_WAY_SPINE_PTS].map((p) => ({
            position: p.position,
            sizePx: p.radiusPx * 1.8,
            color: [
              p.color[0],
              p.color[1],
              p.color[2],
              Math.round(p.color[3] * 0.55),
            ] as [number, number, number, number],
          })),
        });
      }
    }

    if (activeScale === 'earth_orbit') {
      if (showSkyGrid) {
        const grat = buildEarthGraticulePaths();
        for (const g of grat) {
          const pts3 = g.path.map(([lon, lat]) => geoToEarth3d(lon, lat, 40));
          lines.push({
            points: pts3,
            color: g.isEquator ? [56, 189, 248, 36] : [56, 189, 248, 14],
          });
        }
      }
      lines.push({
        points: auroraOval.northernRing.map(([lon, lat]) => geoToEarth3d(lon, lat, 120)),
        color: [52, 211, 153, 195],
      });
      lines.push({
        points: auroraOval.southernRing.map(([lon, lat]) => geoToEarth3d(lon, lat, 120)),
        color: [52, 211, 153, 195],
      });
      lines.push({
        points: eclipseShadow.eclipsePath.map(([lon, lat]) => geoToEarth3d(lon, lat, 25)),
        color: [251, 146, 60, 165],
      });
      lines.push({
        points: eclipseShadow.penumbraRing.map(([lon, lat]) => geoToEarth3d(lon, lat, 30)),
        color: [251, 146, 60, 145],
      });
      lines.push({
        points: eclipseShadow.umbraRing.map(([lon, lat]) => geoToEarth3d(lon, lat, 35)),
        color: [244, 63, 94, 225],
      });
      if (activeCity) {
        lines.push({
          points: buildSatelliteFootprintCircle(activeCity.lat, activeCity.lon, 420, 48).map(
            ([lon, lat]) => geoToEarth3d(lon, lat, 25),
          ),
          color: [16, 185, 129, 150],
        });
      }
      return { lines, pointBatches };
    }

    // Distance Rings
    const radii =
      activeScale === 'solar_system'
        ? [1, 5.2, 10, 30, 100].map((au) =>
            solarScaleMode === 'true_proportions' ? au * 42 : Math.pow(au, 0.68) * 110,
          )
        : activeScale === 'interstellar'
          ? [5, 25, 100, 1000].map((pc) => Math.log10(1 + pc) * 35)
          : [1, 10, 50, 200].map((mpc) => Math.log10(1 + mpc) * 90);

    for (const r of radii) {
      lines.push({
        points: buildCirclePath(r, 96),
        color: [56, 78, 112, 36],
      });
    }

    if (activeScale === 'solar_system') {
      const astPts =
        solarScaleMode === 'true_proportions'
          ? MAIN_ASTEROID_BELT_PTS_LINEAR
          : MAIN_ASTEROID_BELT_PTS;
      const kpPts =
        solarScaleMode === 'true_proportions' ? KUIPER_BELT_PTS_LINEAR : KUIPER_BELT_PTS;
      const hpRing =
        solarScaleMode === 'true_proportions' ? HELIOPAUSE_RING_LINEAR : HELIOPAUSE_RING;

      pointBatches.push({
        additive: false,
        points: [
          ...astPts.map((position) => ({
            position,
            sizePx: 1.9,
            color: [164, 158, 148, 95] as [number, number, number, number],
          })),
          ...kpPts.map((position) => ({
            position,
            sizePx: 1.9,
            color: [158, 195, 224, 72] as [number, number, number, number],
          })),
        ],
      });
      lines.push({ points: hpRing, color: [148, 163, 184, 48] });

      if (showOrbits) {
        const anchorMs = Date.UTC(2026, 0, 1);
        for (const o of visibleObjects) {
          if (!o.kepler || o.category === 'moon' || o.id === selectedObjectId) continue;
          const pts = sampleKeplerOrbitAu(o.kepler, anchorMs, 72).map((p) =>
            mapSolarAuToScene(p.x, p.y, p.z, solarScaleMode),
          );
          const [r, g, b] = hexToRgb(o.colorHex);
          lines.push({
            points: pts,
            color: [r, g, b, o.category === 'planet' ? 76 : 30],
          });
        }
      }
    }

    if (activeScale === 'extragalactic') {
      lines.push({ points: LOCAL_GROUP_RING, color: [56, 189, 248, 95] });
      lines.push({ points: VIRGO_SUPERCLUSTER_RING, color: [251, 146, 60, 85] });
    }

    if (activeScale === 'interstellar') {
      for (const [aId, bId] of CONSTELLATION_PAIRS) {
        const a = objectsById.get(aId);
        const b = objectsById.get(bId);
        if (!a?.position || !b?.position) continue;
        lines.push({
          points: [
            mapDeepSpaceToScene(a.position.x, a.position.y, a.position.z, 'interstellar'),
            mapDeepSpaceToScene(b.position.x, b.position.y, b.position.z, 'interstellar'),
          ],
          color: [56, 189, 248, 95],
        });
      }

      const conStars: Array<{
        position: Vec3;
        sizePx: number;
        color: [number, number, number, number];
      }> = [];
      for (const con of CONSTELLATION_DEFINITIONS) {
        const isSel = con.id === selectedObjectId;
        const proj = con.stars.map((s) => {
          const cart = equatorialToCartesian(s.raDeg, s.decDeg, con.distancePc);
          const scene = mapDeepSpaceToScene(cart.x, cart.y, cart.z, 'interstellar');
          conStars.push({
            position: scene,
            sizePx: isSel ? 5.5 : 3.2,
            color: isSel ? [254, 240, 138, 245] : [224, 242, 254, 195],
          });
          return scene;
        });
        for (const [idxA, idxB] of con.edges) {
          const pA = proj[idxA];
          const pB = proj[idxB];
          if (pA && pB) {
            lines.push({
              points: [pA, pB],
              color: isSel ? [250, 204, 21, 215] : [56, 189, 248, 95],
            });
          }
        }
      }
      if (conStars.length > 0) {
        pointBatches.push({ additive: true, points: conStars });
      }

      if (showSkyGrid) {
        for (let raH = 0; raH < 12; raH++) {
          const ra = raH * 15;
          const meridian: Vec3[] = [];
          for (let dec = -80; dec <= 80; dec += 20) {
            const c = equatorialToCartesian(ra, dec, 140);
            meridian.push(mapDeepSpaceToScene(c.x, c.y, c.z, 'interstellar'));
          }
          lines.push({ points: meridian, color: [56, 189, 248, 38] });
        }
        for (const dec of [-60, -30, 0, 30, 60]) {
          const ring: Vec3[] = [];
          for (let ra = 0; ra <= 360; ra += 10) {
            const c = equatorialToCartesian(ra, dec, 140);
            ring.push(mapDeepSpaceToScene(c.x, c.y, c.z, 'interstellar'));
          }
          lines.push({
            points: ring,
            color: dec === 0 ? [34, 211, 238, 85] : [56, 189, 248, 34],
          });
        }
        lines.push({
          points: buildEclipticPlanePoints(120, 96).map((p) =>
            mapDeepSpaceToScene(p.x, p.y, p.z, 'interstellar'),
          ),
          color: [251, 191, 36, 130],
        });
        lines.push({
          points: buildGalacticPlanePoints(120, 96).map((p) =>
            mapDeepSpaceToScene(p.x, p.y, p.z, 'interstellar'),
          ),
          color: [167, 139, 250, 130],
        });
      }
    }

    return { lines, pointBatches };
  }, [
    activeScale,
    graphicsPreset,
    solarScaleMode,
    showOrbits,
    visibleObjects,
    selectedObjectId,
    objectsById,
    showSkyGrid,
    auroraOval,
    eclipseShadow,
    activeCity,
  ]);

  const horizonSky = useMemo(() => {
    if (flightMode !== 'horizon') return null;

    const targetBodyId = horizonTarget?.bodyId ?? 'planet-earth';
    if (targetBodyId === 'planet-earth' && activeScale === 'earth_orbit') {
      const latDeg = horizonTarget?.latDeg ?? activeCity?.lat ?? 12.9716;
      const lonDeg = horizonTarget?.lonDeg ?? activeCity?.lon ?? 77.5946;
      const gmstRad = computeGmstRad(simTimeMs);
      const surf = computeSurfaceObserverPose(latDeg, lonDeg, 0, 0);
      const report = computeWorldHorizonSkyBodies('planet-earth', latDeg, lonDeg, simTimeMs, objects);
      const compassDirs: Array<{ id: string; label: string; azDeg: number }> = [
        { id: '__compass_n__', label: 'N', azDeg: 0 },
        { id: '__compass_ne__', label: 'NE', azDeg: 45 },
        { id: '__compass_e__', label: 'E', azDeg: 90 },
        { id: '__compass_se__', label: 'SE', azDeg: 135 },
        { id: '__compass_s__', label: 'S', azDeg: 180 },
        { id: '__compass_sw__', label: 'SW', azDeg: 225 },
        { id: '__compass_w__', label: 'W', azDeg: 270 },
        { id: '__compass_nw__', label: 'NW', azDeg: 315 },
      ];
      const compassPoints = compassDirs.map((c) => {
        const az = (c.azDeg * Math.PI) / 180;
        const ca = Math.cos(az);
        const sa = Math.sin(az);
        const dx = surf.north[0] * ca + surf.east[0] * sa;
        const dy = surf.north[1] * ca + surf.east[1] * sa;
        const dz = surf.north[2] * ca + surf.east[2] * sa;
        return {
          id: c.id,
          label: c.label,
          scenePos: [
            surf.eye[0] + dx * 165,
            surf.eye[1] + dy * 165,
            surf.eye[2] + dz * 165,
          ] as Vec3,
        };
      });
      return {
        bodyId: 'planet-earth',
        locationLabel: horizonTarget?.label ?? activeCity?.label ?? 'Earth',
        gmstRad,
        latDeg,
        lonDeg,
        center: [0, 0, 0] as Vec3,
        groundCenter: [0, 0, 0] as Vec3,
        surfaceRadius: EARTH_3D_RADIUS + 0.14,
        atmColor: [0.22, 0.46, 0.82] as [number, number, number],
        atmDensity: 1.0,
        surf,
        report,
        compassPoints,
      };
    }

    // Off-world "Stand Here" horizon on Mars, Moon, Titan, Europa, Pluto, Mercury, Venus, etc.
    const hostNode = nodesById.get(targetBodyId);
    const latDeg = horizonTarget?.latDeg ?? 18.0;
    const lonDeg = horizonTarget?.lonDeg ?? 0.0;
    const report = computeWorldHorizonSkyBodies(targetBodyId, latDeg, lonDeg, simTimeMs, objects);
    const basis = report.observerBasis;
    const up: Vec3 = basis ? [...basis.up] : [0, 0, 1];
    const north: Vec3 = basis ? [...basis.north] : [1, 0, 0];
    const east: Vec3 = basis ? [...basis.east] : [0, 1, 0];
    const groundRadius = 26.0;
    const groundCenter: Vec3 = [
      -up[0] * groundRadius,
      -up[1] * groundRadius,
      -up[2] * groundRadius,
    ];
    const eye: Vec3 = [up[0] * 0.09, up[1] * 0.09, up[2] * 0.09];

    const atmProfile =
      targetBodyId === 'planet-mars'
        ? { color: [0.76, 0.39, 0.25] as [number, number, number], density: 0.55 }
        : targetBodyId === 'planet-venus'
          ? { color: [0.86, 0.68, 0.34] as [number, number, number], density: 1.25 }
          : targetBodyId === 'moon-titan'
            ? { color: [0.82, 0.52, 0.20] as [number, number, number], density: 1.15 }
            : targetBodyId === 'planet-jupiter' || targetBodyId === 'planet-saturn'
              ? { color: [0.76, 0.64, 0.44] as [number, number, number], density: 0.9 }
              : targetBodyId === 'planet-uranus' || targetBodyId === 'planet-neptune'
                ? { color: [0.22, 0.52, 0.84] as [number, number, number], density: 0.9 }
                : { color: [0.06, 0.09, 0.14] as [number, number, number], density: 0.0 };

    const compassDirs: Array<{ id: string; label: string; azDeg: number }> = [
      { id: '__compass_n__', label: 'N', azDeg: 0 },
      { id: '__compass_ne__', label: 'NE', azDeg: 45 },
      { id: '__compass_e__', label: 'E', azDeg: 90 },
      { id: '__compass_se__', label: 'SE', azDeg: 135 },
      { id: '__compass_s__', label: 'S', azDeg: 180 },
      { id: '__compass_sw__', label: 'SW', azDeg: 225 },
      { id: '__compass_w__', label: 'W', azDeg: 270 },
      { id: '__compass_nw__', label: 'NW', azDeg: 315 },
    ];
    const compassPoints = compassDirs.map((c) => {
      const az = (c.azDeg * Math.PI) / 180;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const dx = north[0] * ca + east[0] * sa;
      const dy = north[1] * ca + east[1] * sa;
      const dz = north[2] * ca + east[2] * sa;
      return {
        id: c.id,
        label: c.label,
        scenePos: [eye[0] + dx * 165, eye[1] + dy * 165, eye[2] + dz * 165] as Vec3,
      };
    });

    return {
      bodyId: targetBodyId,
      locationLabel: horizonTarget?.label ?? hostNode?.object.name ?? objectsById.get(targetBodyId)?.name ?? 'World Surface',
      gmstRad: report.spinRad ?? 0,
      latDeg,
      lonDeg,
      center: [0, 0, 0] as Vec3,
      groundCenter,
      surfaceRadius: groundRadius + 0.14,
      atmColor: atmProfile.color,
      atmDensity: atmProfile.density,
      surf: {
        eye,
        target: [eye[0] + north[0] * 140, eye[1] + north[1] * 140, eye[2] + north[2] * 140] as Vec3,
        up,
        north,
        east,
      },
      report,
      compassPoints,
    };
  }, [flightMode, horizonTarget, activeScale, activeCity?.lat, activeCity?.lon, activeCity?.label, simTimeMs, nodesById, objects, objectsById]);

  // Dynamic 3D scene spheres, lines, and point clouds
  const dynamicSceneData = useMemo(() => {
    const spheres: SceneSphere3d[] = [];
    const dynamicLines: SceneLine3d[] = [];
    const dynamicPoints: ScenePointBatch3d[] = [];

    if (horizonSky) {
      const { surf, report } = horizonSky;
      // Horizon compass circles (0° horizon, 30° & 60° altitude rings)
      dynamicLines.push({
        points: buildHorizonAltitudeCircle(surf.eye, surf.up, surf.north, surf.east, 0, 165),
        color: [56, 189, 248, 130],
      });
      dynamicLines.push({
        points: buildHorizonAltitudeCircle(surf.eye, surf.up, surf.north, surf.east, 30, 165),
        color: [56, 189, 248, 42],
      });
      dynamicLines.push({
        points: buildHorizonAltitudeCircle(surf.eye, surf.up, surf.north, surf.east, 60, 165),
        color: [56, 189, 248, 42],
      });

      // Exact GMST-rotated (Earth) or J2000-anchored (off-world) constellation asterisms above local horizon
      const starPoints: Array<{
        position: Vec3;
        sizePx: number;
        color: [number, number, number, number];
      }> = [];
      for (const con of CONSTELLATION_DEFINITIONS) {
        const dirs = con.stars.map((s) => {
          if (horizonSky.bodyId === 'planet-earth') {
            return equatorialToEcfUnit(s.raDeg, s.decDeg, simTimeMs);
          }
          const cart = equatorialToCartesian(s.raDeg, s.decDeg, 1);
          const l = Math.hypot(cart.x, cart.y, cart.z) || 1;
          return [cart.x / l, cart.y / l, cart.z / l] as [number, number, number];
        });
        const anyAbove = dirs.some(
          (d) => d[0] * surf.up[0] + d[1] * surf.up[1] + d[2] * surf.up[2] > -0.15,
        );
        if (!anyAbove) continue;
        const proj = dirs.map(
          (d) =>
            [
              surf.eye[0] + d[0] * 195,
              surf.eye[1] + d[1] * 195,
              surf.eye[2] + d[2] * 195,
            ] as Vec3,
        );
        for (const [idxA, idxB] of con.edges) {
          const pA = proj[idxA];
          const pB = proj[idxB];
          if (pA && pB) {
            dynamicLines.push({ points: [pA, pB], color: [125, 211, 252, 85] });
          }
        }
        for (let i = 0; i < proj.length; i++) {
          const pt = proj[i];
          const mag = con.stars[i]?.mag ?? 2.5;
          if (!pt) continue;
          starPoints.push({
            position: pt,
            sizePx: Math.max(2.2, 5.2 - mag * 0.7),
            color: [224, 242, 254, 235],
          });
        }
      }
      if (starPoints.length > 0) {
        dynamicPoints.push({ additive: true, points: starPoints });
      }

      // Render the actual textured planetary surface sphere right beneath the observer on off-world sites
      if (horizonSky.bodyId !== 'planet-earth') {
        const hostWorldObj = objectsById.get(horizonSky.bodyId);
        const hostRgb = hostWorldObj
          ? hexToRgb(hostWorldObj.colorHex)
          : ([214, 142, 98] as [number, number, number]);
        spheres.push({
          id: '__horizon_world_ground__',
          position: horizonSky.groundCenter,
          radius: 26.0,
          color: hostRgb,
          kind: 1,
          highResSphere: true,
          horizonGround: true,
          bodyStyle: hostWorldObj ? resolveBodyStyle(hostWorldObj) : 3,
          albedoId: horizonSky.bodyId,
          isGasGiant:
            horizonSky.bodyId === 'planet-jupiter' || horizonSky.bodyId === 'planet-saturn',
          hasAtmosphere: horizonSky.atmDensity > 0.1,
          atmosphereColor: [
            Math.min(255, Math.round(horizonSky.atmColor[0] * 255)),
            Math.min(255, Math.round(horizonSky.atmColor[1] * 255)),
            Math.min(255, Math.round(horizonSky.atmColor[2] * 255)),
          ],
          seed: seedFromId(horizonSky.bodyId),
          spinSpeed: 0,
          axialTiltRad: ((PLANETARY_AXIAL_TILT_DEG[horizonSky.bodyId] ?? 0) * Math.PI) / 180,
          spinOffsetRad: horizonSky.gmstRad,
        });
      } else {
        spheres.push({
          id: '__earth_globe__',
          position: [0, 0, 0],
          radius: EARTH_3D_RADIUS,
          color: [38, 128, 224],
          kind: 0,
          highResSphere: true,
          horizonGround: true,
          isGasGiant: false,
          hasAtmosphere: true,
          atmosphereColor: [72, 168, 255],
          seed: 1.0,
          spinSpeed: 0,
        });
      }

      // Project true-AU topocentric Sun, Moons & Planets from ANY world sky at accurate angular diameter
      const distantPlanetPts: Array<{
        position: Vec3;
        sizePx: number;
        color: [number, number, number, number];
      }> = [];
      for (const b of report.bodies) {
        if (b.altitudeDeg < -6) continue;
        const worldObj = objectsById.get(b.id);
        const pos: Vec3 = [
          surf.eye[0] + b.ecfUnit[0] * 185,
          surf.eye[1] + b.ecfUnit[1] * 185,
          surf.eye[2] + b.ecfUnit[2] * 185,
        ];
        const rgb = worldObj
          ? hexToRgb(worldObj.colorHex)
          : b.colorHex
            ? hexToRgb(b.colorHex)
            : ([248, 250, 252] as [number, number, number]);

        if (b.isStar || b.angularDiameterDeg >= 0.12) {
          // Resolved angular diameter (Sun ~0.53° Earth / ~0.35° Mars, Moon 0.52°, Phobos ~0.20°, Earth 1.9° from Moon, Jupiter 12°+ from Europa)
          const angRad = (Math.max(0.18, b.angularDiameterDeg) * Math.PI) / 180;
          const bodyRadius = Math.max(0.32, Math.min(72, 185 * Math.tan(angRad / 2)));
          spheres.push({
            id: b.id,
            position: pos,
            radius: bodyRadius,
            color: rgb,
            kind: b.isStar ? 2 : 1,
            highResSphere: bodyRadius > 1.0,
            bodyStyle: worldObj ? resolveBodyStyle(worldObj) : b.id === 'moon-luna' ? 1 : 10,
            albedoId: b.id,
            isGasGiant: b.id === 'planet-jupiter' || b.id === 'planet-saturn',
            hasAtmosphere: b.id !== 'moon-luna' && b.id !== 'planet-mercury' && !b.isStar && b.id !== 'moon-phobos' && b.id !== 'moon-deimos',
            atmosphereColor: rgb,
            seed: seedFromId(b.id),
            spinSpeed: 0,
            ring:
              b.id === 'planet-saturn' && bodyRadius >= 1.0
                ? {
                    innerRadius: bodyRadius * 1.24,
                    outerRadius: bodyRadius * 2.32,
                    tiltXRad: 0.44,
                    tiltYRad: 0.15,
                    color: [222, 204, 165],
                    isAccretionDisk: false,
                  }
                : undefined,
            halo: b.isStar
              ? {
                  radius: bodyRadius * 4.5,
                  color: [255, 215, 130],
                  alpha: 0.9,
                  spikes: true,
                  lensFlare: true,
                }
              : undefined,
          });
        } else {
          // Distant planets (< 0.12°) render accurately as bright star-like points scaled by apparent magnitude
          const magPx = Math.max(2.6, Math.min(8.2, 6.4 - b.magnitude * 0.65));
          distantPlanetPts.push({
            position: pos,
            sizePx: magPx,
            color: [rgb[0], rgb[1], rgb[2], 245],
          });
        }
      }

      // On Earth surface, show above-horizon bright LEO satellites as crisp sky pass flares instead of close huge meshes
      if (horizonSky.bodyId === 'planet-earth') {
        for (const node of renderedNodes) {
          if (!node.object.tle) continue;
          const dx = node.scenePos[0] - surf.eye[0];
          const dy = node.scenePos[1] - surf.eye[1];
          const dz = node.scenePos[2] - surf.eye[2];
          const l = Math.hypot(dx, dy, dz) || 1;
          const dotUp = (dx * surf.up[0] + dy * surf.up[1] + dz * surf.up[2]) / l;
          if (dotUp <= 0.04) continue;
          distantPlanetPts.push({
            position: [surf.eye[0] + (dx / l) * 182, surf.eye[1] + (dy / l) * 182, surf.eye[2] + (dz / l) * 182],
            sizePx: node.id === selectedObjectId || node.id === 'sat-iss' ? 5.2 : 3.2,
            color: [103, 232, 249, 235],
          });
        }
      }
      if (distantPlanetPts.length > 0) {
        dynamicPoints.push({ additive: true, points: distantPlanetPts });
      }
    }

    if (!horizonSky && activeScale === 'earth_orbit') {
      const earthObj = objectsById.get('planet-earth');
      const earthInterior =
        cutawayMode && selectedObjectId === 'planet-earth' && earthObj && !horizonSky
          ? getBodyInteriorProfile(earthObj)
          : null;
      spheres.push({
        id: '__earth_globe__',
        position: [0, 0, 0],
        radius: EARTH_3D_RADIUS,
        color: [38, 128, 224],
        kind: 0,
        highResSphere: true,
        isGasGiant: false,
        hasAtmosphere: true,
        atmosphereColor: [72, 168, 255],
        seed: 1.0,
        // Keep Earth locked in geodetic Earth-Fixed frame so satellites, ground footprints,
        // aurora ovals, eclipse umbra, and solar terminator align to true lat/lon.
        spinSpeed: 0,
        cutaway: earthInterior
          ? {
              layers: earthInterior.layers.map((l) => ({
                outerRadiusFrac: l.outerRadiusFrac,
                color: hexToRgb(l.colorHex),
              })),
            }
          : undefined,
        halo: horizonSky
          ? undefined
          : {
              radius: EARTH_3D_RADIUS * 1.24,
              color: [72, 168, 255],
              alpha: 0.22,
              spikes: false,
            },
      });

      // Hide observer marker while standing on surface so it never encloses the camera
      if (activeCity && !horizonSky) {
        spheres.push({
          id: '__city_pin__',
          position: geoToEarth3d(activeCity.lon, activeCity.lat, 20),
          radius: 0.4,
          color: [16, 185, 129],
          kind: 4,
          isGasGiant: false,
          hasAtmosphere: false,
          atmosphereColor: [16, 185, 129],
          seed: 0,
          spinSpeed: 0,
        });
      }

      if (showOrbits) {
        const anchorMs = trailEpochBucket * 15_000;
        let count = 0;
        for (const o of visibleObjects) {
          if (!o.tle) continue;
          if (o.id !== selectedObjectId && count >= 8) continue;
          count += 1;
          const pts = sampleSatelliteOrbit(o.tle, anchorMs, 24, 0, 2);
          for (let i = 0; i < pts.length - 1; i++) {
            const p1 = pts[i];
            const p2 = pts[i + 1];
            if (
              !p1 ||
              !p2 ||
              p1.lonDeg === undefined ||
              p1.latDeg === undefined ||
              p2.lonDeg === undefined ||
              p2.latDeg === undefined
            ) {
              continue;
            }
            const sunlit = isSatelliteSunlitAt({ x: p1.x, y: p1.y, z: p1.z }, p1.timestampMs);
            const alpha = o.id === selectedObjectId ? 235 : 135;
            dynamicLines.push({
              points: [
                geoToEarth3d(p1.lonDeg, p1.latDeg, p1.altKm ?? 420),
                geoToEarth3d(p2.lonDeg, p2.latDeg, p2.altKm ?? 420),
              ],
              color: sunlit ? [250, 204, 21, alpha] : [100, 116, 139, Math.round(alpha * 0.72)],
            });
          }
        }

        const selSat = selectedObjectId ? nodesById.get(selectedObjectId) : undefined;
        if (
          selSat &&
          selSat.latDeg !== undefined &&
          selSat.lonDeg !== undefined &&
          selSat.altKm !== undefined
        ) {
          dynamicLines.push({
            points: buildSatelliteFootprintCircle(selSat.latDeg, selSat.lonDeg, selSat.altKm).map(
              ([lon, lat]) => geoToEarth3d(lon, lat, 20),
            ),
            color: [34, 211, 238, 185],
          });
          if (selSat.object.tle) {
            const gt = sampleSatelliteGroundTrack(
              selSat.object.tle,
              slowEpochBucket * 60_000,
              20,
              60,
              2,
            );
            dynamicLines.push({
              points: gt.map((pt) => geoToEarth3d(pt.lonDeg, pt.latDeg, 24)),
              color: [45, 212, 191, 210],
            });
          }
        }
      }

      const fireballs = fireballsQuery.data?.items ?? [];
      if (fireballs.length > 0) {
        dynamicPoints.push({
          additive: true,
          points: fireballs.map((fb) => ({
            position: geoToEarth3d(fb.lonDeg, fb.latDeg, 45),
            sizePx: Math.max(6, Math.min(14, 6 + Math.log10(1 + fb.impactEnergyKt * 10) * 3.2)),
            color: [251, 146, 60, 230],
          })),
        });
      }
    }

    if (inFocusedExoSystem) {
      for (const planet of focusedSystemPlanets) {
        if (!planet.kepler) continue;
        const pts = sampleKeplerOrbitAu(planet.kepler, simTimeMs, 72).map((p) =>
          mapExoAuToScene(p.x, p.y, p.z),
        );
        const [r, g, b] = hexToRgb(planet.colorHex);
        dynamicLines.push({
          points: pts,
          color: [r, g, b, planet.id === selectedObjectId ? 235 : 130],
        });
      }
    }

    if (activeScale === 'solar_system') {
      const selectedObj = selectedObjectId ? objectsById.get(selectedObjectId) : undefined;
      const activeMoonParentId =
        selectedObj?.category === 'moon' ? selectedObj.parentId : selectedObj?.id;
      if (showOrbits && activeMoonParentId) {
        const parentScene = resolveParentScenePosition(
          activeMoonParentId,
          simTimeMs,
          liveMap,
          objectsById,
          solarScaleMode,
        );
        if (parentScene) {
          for (const m of visibleObjects) {
            if (
              m.category !== 'moon' ||
              m.parentId !== activeMoonParentId ||
              !m.kepler ||
              m.id === selectedObjectId
            ) {
              continue;
            }
            const pts = sampleKeplerOrbitAu(m.kepler, simTimeMs, 48).map((p) => {
              const off = mapMoonOffsetToScene(p.x, p.y, p.z);
              return [
                parentScene[0] + off[0],
                parentScene[1] + off[1],
                parentScene[2] + off[2],
              ] as Vec3;
            });
            const [r, g, b] = hexToRgb(m.colorHex);
            dynamicLines.push({ points: pts, color: [r, g, b, 95] });
          }
        }
      }

      if (activeHohmann) {
        dynamicLines.push({
          points: activeHohmann.pointsAu.map((p) =>
            mapSolarAuToScene(p.x, p.y, p.z, solarScaleMode),
          ),
          color: [250, 204, 21, 235],
        });
      }

      if (flybyEncounter) {
        const earthObj = objects.find((o) => o.id === 'planet-earth');
        const eState = earthObj?.kepler ? propagateKeplerianAu(earthObj.kepler, simTimeMs) : null;
        const ePos: Vec3 = eState
          ? mapSolarAuToScene(eState.xAu, eState.yAu, eState.zAu, solarScaleMode)
          : [110, 0, 0];
        const ldUnitScale = 22;
        const geoRadius = ldUnitScale * (42_164 / 384_400);
        dynamicLines.push({
          points: buildCirclePath(geoRadius).map(
            ([dx, dy, dz]) => [ePos[0] + dx, ePos[1] + dy, ePos[2] + dz] as Vec3,
          ),
          color: [34, 211, 238, 220],
        });
        dynamicLines.push({
          points: buildCirclePath(ldUnitScale).map(
            ([dx, dy, dz]) => [ePos[0] + dx, ePos[1] + dy, ePos[2] + dz] as Vec3,
          ),
          color: [148, 163, 184, 155],
        });
        const flybyGeom = buildCloseFlybyEncounterPath(
          flybyEncounter.missDistanceLd,
          flybyEncounter.velocityKmS,
          flybyEncounter.approachIso,
        );
        dynamicLines.push({
          points: flybyGeom.pointsLd.map(
            (p) =>
              [
                ePos[0] + p.x * ldUnitScale,
                ePos[1] + p.y * ldUnitScale,
                ePos[2] + p.z * ldUnitScale,
              ] as Vec3,
          ),
          color: [244, 63, 94, 240],
        });
        const liveAst = interpolateFlybyPositionLd(flybyGeom, simTimeMs);
        spheres.push({
          id: '__flyby_ast__',
          position: [
            ePos[0] + liveAst.x * ldUnitScale,
            ePos[1] + liveAst.y * ldUnitScale,
            ePos[2] + liveAst.z * ldUnitScale,
          ],
          radius: 1.4,
          color: [251, 113, 133],
          kind: 4,
          isGasGiant: false,
          hasAtmosphere: false,
          atmosphereColor: [251, 113, 133],
          seed: 7.2,
          spinSpeed: 0.4,
        });
      }

      if (selectedObjectId && selectedObjectId !== 'planet-earth' && selectedObjectId !== 'sol') {
        const targetNode = nodesById.get(selectedObjectId);
        const earthNode = nodesById.get('planet-earth');
        if (earthNode && targetNode) {
          dynamicLines.push({
            points: [earthNode.scenePos, targetNode.scenePos],
            color: [250, 204, 21, 105],
          });
        }
      }
    }

    if (selectedObjectId && selectedTrajectory && selectedTrajectory.length > 1) {
      const selectedObj = objectsById.get(selectedObjectId);
      const moonParentScene =
        selectedObj?.category === 'moon' && selectedObj.parentId
          ? resolveParentScenePosition(
              selectedObj.parentId,
              simTimeMs,
              liveMap,
              objectsById,
              solarScaleMode,
            )
          : null;
      const { past, future } = splitTrajectoryPastFuture(
        selectedTrajectory,
        simTimeMs,
        activeScale as UniverseScale,
        moonParentScene,
        solarScaleMode,
      );
      if (past.length > 1) {
        dynamicLines.push({
          points:
            activeScale === 'earth_orbit'
              ? past.map(([lon, lat, altM]) => geoToEarth3d(lon, lat, altM / 1000))
              : past,
          color: [56, 189, 248, 225],
        });
      }
      if (future.length > 1) {
        dynamicLines.push({
          points:
            activeScale === 'earth_orbit'
              ? future.map(([lon, lat, altM]) => geoToEarth3d(lon, lat, altM / 1000))
              : future,
          color: [52, 211, 153, 210],
        });
      }
    }

    if (activeScale === 'interstellar' && telescopePointings.length > 0) {
      for (const p of telescopePointings) {
        const vec = equatorialToCartesian(p.raDeg, p.decDeg, 85);
        dynamicLines.push({
          points: [[0, 0, 0], mapDeepSpaceToScene(vec.x, vec.y, vec.z, 'interstellar')],
          color: [232, 121, 249, 200],
        });
      }
    }

    if (distanceMeasureMode && selectedObjectId && distanceMeasureTargetId) {
      const nodeA = nodesById.get(selectedObjectId);
      const nodeB = nodesById.get(distanceMeasureTargetId);
      if (nodeA && nodeB && nodeA.id !== nodeB.id) {
        dynamicLines.push({
          points: [nodeA.scenePos, nodeB.scenePos],
          color: [34, 211, 238, 245],
        });
      }
    }

    // Add 3D Shaded Spheres for every visible object (disabled in Stand Here horizon mode so schematic worlds don't hover nearby)
    for (const node of horizonSky ? [] : renderedNodes) {
      const obj = node.object;
      if (horizonSky && horizonSky.bodyId === obj.id) {
        continue;
      }
      const isSel = obj.id === selectedObjectId;
      // In overview Interstellar view, skip redundant overlapping exoplanet spheres stacked on host stars
      if (activeScale === 'interstellar' && !inFocusedExoSystem && obj.category === 'exoplanet' && !isSel) {
        continue;
      }
      const rgb = hexToRgb(obj.colorHex);
      const bh = isRelativisticBlackHole(obj);
      const radius3d = get3dPlanetRadius(obj, isSel);
      const craftModel = resolveCraftModelKind(obj);
      const isRockyIrregular = craftModel === 'asteroid';
      const isStar = obj.category === 'star' || obj.id === 'sol';
      const isPlanetOrWorld =
        obj.category === 'planet' ||
        obj.category === 'dwarf_planet' ||
        obj.category === 'moon' ||
        obj.category === 'exoplanet';
      const isGasGiant =
        obj.id === 'planet-jupiter' ||
        obj.id === 'planet-saturn' ||
        obj.id === 'planet-uranus' ||
        obj.id === 'planet-neptune' ||
        (obj.category === 'exoplanet' &&
          typeof obj.metrics.radiusEarth === 'number' &&
          obj.metrics.radiusEarth >= 3.2);

      const isGalaxy = obj.category === 'galaxy';
      const isEllipticalGalaxy =
        isGalaxy && /elliptical|m87|ic 1101|ngc 4889/i.test(`${obj.name} ${obj.summary}`);
      const kind: SceneSphere3d['kind'] = bh
        ? 3
        : isGalaxy
          ? 5
          : obj.id === 'planet-earth'
            ? 0
            : isStar
              ? 2
              : isPlanetOrWorld || isRockyIrregular
                ? 1
                : 4;

      const bodyStyle = resolveBodyStyle(obj);
      const { hasAtmosphere, atmosphereColor } = resolveAtmosphereProfile(
        obj,
        rgb,
        isPlanetOrWorld,
      );

      // Physical 3D anti-solar ion + curved dust tails for comets in the Solar System
      if (activeScale === 'solar_system' && obj.category === 'comet') {
        const [cx, cy, cz] = node.scenePos;
        const cDist = Math.hypot(cx, cy, cz) || 1;
        const ax = cx / cDist;
        const ay = cy / cDist;
        const az = cz / cDist;
        const tailLen = Math.max(8, Math.min(28, 340 / (cDist + 16)));
        const tanX = -ay;
        const tanY = ax;
        // Narrow straight electric-blue ion plasma tail pointing directly away from Sol
        dynamicLines.push({
          points: [
            node.scenePos,
            [cx + ax * tailLen * 0.5, cy + ay * tailLen * 0.5, cz + az * tailLen * 0.5],
            [cx + ax * tailLen * 1.15, cy + ay * tailLen * 1.15, cz + az * tailLen * 1.15],
          ],
          color: [96, 195, 255, 200],
        });
        // Broader curved warm dust tail trailing orbitally
        const dustPts: Vec3[] = [];
        for (let step = 0; step <= 5; step++) {
          const f = step / 5;
          const lag = f * f * tailLen * 0.36;
          dustPts.push([
            cx + ax * f * tailLen * 0.85 - tanX * lag,
            cy + ay * f * tailLen * 0.85 - tanY * lag,
            cz + az * f * tailLen * 0.85,
          ]);
        }
        dynamicLines.push({ points: dustPts, color: [255, 232, 185, 165] });
        dynamicPoints.push({
          additive: true,
          points: dustPts.map((pt, idx) => ({
            position: pt,
            sizePx: Math.max(2.2, 6.2 - idx * 0.8),
            color: idx === 0 ? [186, 230, 253, 220] : [254, 240, 210, 120 - idx * 18],
          })),
        });
      }

      const ring: SceneSphere3d['ring'] | undefined = bh
        ? {
            innerRadius: radius3d * 1.38,
            outerRadius: radius3d * 4.8,
            tiltXRad: 0.48,
            tiltYRad: 0.16,
            color: [255, 165, 80],
            isAccretionDisk: true,
          }
        : obj.id === 'planet-saturn'
          ? {
              innerRadius: radius3d * 1.24,
              outerRadius: radius3d * 2.45,
              tiltXRad: 0.466,
              tiltYRad: 0.12,
              color: [232, 214, 178],
              isAccretionDisk: false,
            }
          : obj.id === 'planet-uranus'
            ? {
                innerRadius: radius3d * 1.38,
                outerRadius: radius3d * 1.98,
                tiltXRad: 0.18,
                tiltYRad: 1.43,
                color: [164, 212, 224],
                isAccretionDisk: false,
              }
            : isGalaxy
              ? {
                  innerRadius: radius3d * 0.05,
                  outerRadius: radius3d * 4.2,
                  tiltXRad: 0.45 + (seedFromId(obj.id) % 0.85),
                  tiltYRad: (seedFromId(`${obj.id}-y`) % 0.7) - 0.35,
                  color: [
                    Math.round(rgb[0] * 0.74),
                    Math.round(rgb[1] * 0.74),
                    Math.round(rgb[2] * 0.74),
                  ] as [number, number, number],
                  isAccretionDisk: false,
                  isGalaxyDisk: true,
                  isEllipticalGalaxy,
                }
              : undefined;

      const halo: SceneSphere3d['halo'] | undefined =
        graphicsPreset !== 'cinematic'
          ? undefined
          : isStar
            ? {
                radius: radius3d * (obj.id === 'sol' ? 4.4 : 3.2),
                color: rgb,
                alpha: obj.id === 'sol' ? 0.82 : 0.62,
                spikes: obj.id === 'sol' || (obj.magnitude ?? 4) < 0.8 || radius3d >= 2.5,
                lensFlare: obj.id === 'sol' || (obj.magnitude ?? 4) < 0.4,
              }
            : bh
              ? {
                  radius: radius3d * 4.2,
                  color: [255, 175, 95],
                  alpha: 0.85,
                  spikes: false,
                  isGravitationalLens: true,
                }
              : isGalaxy
                ? {
                    radius: radius3d * 1.55,
                    color: [255, 226, 178],
                    alpha: 0.22,
                    spikes: false,
                  }
                : obj.category === 'deep_sky'
                  ? {
                      radius: radius3d * 2.5,
                      color: rgb,
                      alpha: 0.36,
                      spikes: false,
                    }
                  : undefined;

      const spinSpeed =
        obj.id === 'planet-venus'
          ? -0.015 // Slow retrograde rotation
          : obj.id === 'planet-uranus'
            ? -0.14 // Extreme tilt retrograde rotation
            : obj.id === 'comet-halley' || obj.id === 'moon-triton'
              ? -0.12 // Retrograde orbital/spin direction
              : obj.id === 'planet-jupiter'
                ? 0.24
                : obj.id === 'planet-saturn'
                  ? 0.21
                  : obj.id === 'planet-neptune'
                    ? 0.17
                    : obj.id === 'planet-mercury' || obj.id === 'moon-luna'
                      ? 0.025
                      : isStar
                        ? 0.04
                        : isPlanetOrWorld
                          ? 0.11
                          : 0.02;

      const interiorProfile = cutawayMode && isSel ? getBodyInteriorProfile(obj) : null;
      const axialTiltRad = ((PLANETARY_AXIAL_TILT_DEG[obj.id] ?? 0) * Math.PI) / 180;

      spheres.push({
        id: obj.id,
        position: node.scenePos,
        radius: radius3d,
        color: rgb,
        kind,
        craftModel,
        bodyStyle,
        albedoId: obj.id,
        axialTiltRad,
        isGasGiant,
        hasAtmosphere,
        atmosphereColor,
        seed: seedFromId(obj.id),
        spinSpeed,
        cutaway: interiorProfile
          ? {
              layers: interiorProfile.layers.map((l) => ({
                outerRadiusFrac: l.outerRadiusFrac,
                color: hexToRgb(l.colorHex),
              })),
            }
          : undefined,
        ring,
        halo,
      });
    }

    const eclipseCasters =
      activeScale === 'solar_system'
        ? renderedNodes
            .filter(
              (n) =>
                n.id === 'moon-luna' ||
                n.id === 'moon-io' ||
                n.id === 'moon-europa' ||
                n.id === 'moon-ganymede',
            )
            .slice(0, 4)
            .map((n) => ({
              position: n.scenePos,
              radius: get3dPlanetRadius(n.object, false) * 0.72,
            }))
        : [];

    const skyExposure =
      graphicsPreset !== 'cinematic'
        ? 0.72
        : activeScale === 'solar_system'
          ? 0.84
          : activeScale === 'earth_orbit'
            ? 0.78
            : 1.24;

    if (
      graphicsPreset === 'cinematic' &&
      (activeScale === 'interstellar' || activeScale === 'extragalactic')
    ) {
      const clouds = buildDeepSkyVolumetricClouds(renderedNodes);
      if (clouds.length > 0) {
        dynamicPoints.push({
          additive: true,
          points: clouds.map((c) => ({
            position: c.position,
            sizePx: c.radiusPx * 2.1,
            color: c.color,
          })),
        });
      }
      if (activeScale === 'extragalactic') {
        for (const jet of buildExtragalacticJetPaths(renderedNodes)) {
          dynamicLines.push({ points: jet.path, color: jet.color });
        }
      }
    }

    const subsolar = computeSubsolarPoint(slowEpochBucket * 60_000);
    const sunPt3d = geoToEarth3d(subsolar.lonDeg, subsolar.latDeg, 0);
    const sLen = Math.hypot(sunPt3d[0], sunPt3d[1], sunPt3d[2]) || 1;
    const defaultSunDir: Vec3 = [sunPt3d[0] / sLen, sunPt3d[1] / sLen, sunPt3d[2] / sLen];

    return {
      spheres,
      dynamicLines,
      dynamicPoints,
      lightOrigin: [0, 0, 0] as Vec3,
      lightIsDirectional: activeScale === 'earth_orbit' || Boolean(horizonSky),
      sunDirection: horizonSky ? horizonSky.report.solarEcfUnit : defaultSunDir,
      eclipseCasters,
      skyExposure,
      skyRotationZRad:
        horizonSky && horizonSky.bodyId === 'planet-earth' ? horizonSky.gmstRad : 0,
      nearPlane: horizonSky ? 0.04 : 0.25,
      horizon: horizonSky
        ? {
            active: true,
            zenith: horizonSky.surf.up,
            solarAltitudeDeg: horizonSky.report.solarAltitudeDeg,
            solarDir: horizonSky.report.solarEcfUnit,
            atmColor: horizonSky.atmColor,
            atmDensity: horizonSky.atmDensity,
          }
        : undefined,
      cinematic: graphicsPreset === 'cinematic',
    };
  }, [
    activeScale,
    activeCity,
    showOrbits,
    trailEpochBucket,
    slowEpochBucket,
    visibleObjects,
    selectedObjectId,
    nodesById,
    fireballsQuery.data,
    inFocusedExoSystem,
    focusedSystemPlanets,
    simTimeMs,
    objectsById,
    liveMap,
    solarScaleMode,
    activeHohmann,
    flybyEncounter,
    objects,
    selectedTrajectory,
    telescopePointings,
    distanceMeasureMode,
    distanceMeasureTargetId,
    renderedNodes,
    graphicsPreset,
    cutawayMode,
    flightMode,
    horizonSky,
  ]);

  const dynamicSceneRef = useRef(dynamicSceneData);
  dynamicSceneRef.current = dynamicSceneData;
  const horizonSkyRef = useRef(horizonSky);
  horizonSkyRef.current = horizonSky;
  const renderedNodesRef = useRef(renderedNodes);
  renderedNodesRef.current = renderedNodes;
  const sceneDirtyRef = useRef(true);
  useEffect(() => {
    sceneDirtyRef.current = true;
  }, [
    activeView,
    activeScale,
    selectedObjectId,
    solarScaleMode,
    graphicsPreset,
    showOrbits,
    showSkyGrid,
    inFocusedExoSystem,
    earthTextureMode,
    staticGeometry,
    cutawayMode,
    flightMode,
  ]);
  const lastLabelSigRef = useRef('');
  const labelMetaRef = useRef({
    activeView,
    activeScale,
    selectedObjectId,
    showLabels,
    objectsById,
    hudPortalEl,
    graphicsPreset,
    flightMode,
    activeCity,
  });
  labelMetaRef.current = {
    activeView,
    activeScale,
    selectedObjectId,
    showLabels,
    objectsById,
    hudPortalEl,
    graphicsPreset,
    flightMode,
    activeCity,
  };

  // Hydrate camera pose from shared URL parameters when present
  const hydratedPoseRef = useRef(false);
  useEffect(() => {
    if (hydratedPoseRef.current || !shareCameraPose) return;
    hydratedPoseRef.current = true;
    cameraGoalRef.current = { ...cameraGoalRef.current, ...shareCameraPose };
    cameraCurrRef.current = { ...cameraCurrRef.current, ...shareCameraPose };
    sceneDirtyRef.current = true;
  }, [shareCameraPose]);

  // SpaceEngine "Fly To" (G key / FLY TO button) close-up swoop
  const lastFlyNonceRef = useRef(-1);
  useEffect(() => {
    if (!flyToRequest || flyToRequest.nonce === lastFlyNonceRef.current) return;
    const node = nodesById.get(flyToRequest.id);
    if (!node) return;
    lastFlyNonceRef.current = flyToRequest.nonce;
    if (flightMode === 'horizon') {
      setFlightMode('orbit');
    }
    const r = get3dPlanetRadius(node.object, true);
    const hasRings =
      node.object.id === 'planet-saturn' || node.object.id === 'planet-uranus';
    const isCraft =
      node.object.category === 'satellite' || node.object.category === 'spacecraft';
    const closeDist =
      node.object.id === 'planet-earth' && activeScale === 'earth_orbit'
        ? EARTH_3D_RADIUS * 1.95
        : isCraft
          ? Math.max(4.8, r * 3.8)
          : Math.max(5.5, r * (hasRings ? 5.2 : 3.8));
    const isEarthSat =
      activeScale === 'earth_orbit' && node.object.category === 'satellite';
    const outwardYawDeg = isEarthSat
      ? (Math.atan2(node.scenePos[1], node.scenePos[0]) * 180) / Math.PI + 32
      : cameraGoalRef.current.yawDeg;
    cameraGoalRef.current = {
      ...cameraGoalRef.current,
      target: [...node.scenePos],
      yawDeg: outwardYawDeg,
      pitchDeg: 18,
      distance: closeDist,
    };
    sceneDirtyRef.current = true;
  }, [flyToRequest, nodesById, activeScale, flightMode, setFlightMode]);

  useEffect(() => {
    if (flightMode === 'horizon') {
      horizonPoseRef.current.el = 4;
      setHorizonViewDeg({ az: Math.round(horizonPoseRef.current.az), el: 4 });
      sceneDirtyRef.current = true;
    }
  }, [flightMode, horizonTarget]);

  // SpaceEngine keyboard flight (WASD + Q/E free-fly + G Fly-To shortcut)
  useEffect(() => {
    if (activeView !== 'atlas') return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (k === 'g' && selectedObjectId) {
        requestFlyTo(selectedObjectId);
        return;
      }
      if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'q' || k === 'e') {
        keysPressedRef.current.add(k);
        if (trackedObjectId) {
          setTrackedObjectId(null);
        }
        if (flightMode === 'orbit') {
          setFlightMode('freefly');
        }
        sceneDirtyRef.current = true;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysPressedRef.current.delete(e.key.toLowerCase());
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      keysPressedRef.current.clear();
    };
  }, [
    activeView,
    selectedObjectId,
    trackedObjectId,
    flightMode,
    setFlightMode,
    setTrackedObjectId,
    requestFlyTo,
  ]);

  // Initialize WebGL2 True 3D SpaceEngine Renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !webglOk) return;

    let renderer: SpaceEngine3dRenderer | null = null;
    try {
      const earthCanvas = buildEarthTextureCanvas(WORLD_LAND_GEOJSON);
      const skyCanvas = buildDeepSpaceSkyboxCanvas();
      renderer = new SpaceEngine3dRenderer(canvas, earthCanvas, skyCanvas);
      rendererRef.current = renderer;
    } catch {
      setWebglOk(false);
      return;
    }

    const startMs = performance.now();
    let rafId = 0;
    let lastLabelSync = 0;
    let lastRenderMs = 0;

    const frame = (nowMs: number) => {
      const host = containerRef.current;
      if (host && renderer) {
        const meta = labelMetaRef.current;
        const goal = cameraGoalRef.current;
        const curr = cameraCurrRef.current;
        const cameraMoving =
          Math.abs(goal.target[0] - curr.target[0]) > 0.02 ||
          Math.abs(goal.target[1] - curr.target[1]) > 0.02 ||
          Math.abs(goal.target[2] - curr.target[2]) > 0.02 ||
          Math.abs(goal.yawDeg - curr.yawDeg) > 0.02 ||
          Math.abs(goal.pitchDeg - curr.pitchDeg) > 0.02 ||
          Math.abs(goal.distance - curr.distance) > 0.05;

        // Throttle background rendering when a fullscreen module hides the 3D canvas
        // or when the scene & camera are settled so UI interactions stay snappy.
        const isAtlas = meta.activeView === 'atlas';
        const hasKeys = keysPressedRef.current.size > 0;
        const minIntervalMs = !isAtlas
          ? 250
          : dragRef.current.active || cameraMoving || hasKeys
            ? 20
            : sceneDirtyRef.current
              ? 0
              : 100;

        if (
          lastRenderMs === 0 ||
          (isAtlas && (sceneDirtyRef.current || hasKeys)) ||
          nowMs - lastRenderMs >= minIntervalMs
        ) {
          const prevRenderMs = lastRenderMs;
          lastRenderMs = nowMs;
          sceneDirtyRef.current = false;

          const rect = host.getBoundingClientRect();
          const w = Math.max(1, Math.floor(rect.width));
          const h = Math.max(1, Math.floor(rect.height));
          const dpr = Math.min(1.5, window.devicePixelRatio || 1);
          const backingW = Math.floor(w * dpr);
          const backingH = Math.floor(h * dpr);
          if (canvas.width !== backingW || canvas.height !== backingH) {
            canvas.width = backingW;
            canvas.height = backingH;
          }

          // Wall-clock time-normalized camera flight & WASD free-flight motion
          const dtSec = prevRenderMs > 0 ? Math.min(0.25, Math.max(0.016, (nowMs - prevRenderMs) / 1000)) : 0.016;
          if (meta.flightMode === 'freefly' && hasKeys) {
            const yaw = (curr.yawDeg * Math.PI) / 180;
            const pitch = (curr.pitchDeg * Math.PI) / 180;
            const fwd: Vec3 = [
              -Math.cos(pitch) * Math.cos(yaw),
              -Math.cos(pitch) * Math.sin(yaw),
              -Math.sin(pitch),
            ];
            const right: Vec3 = [-Math.sin(yaw), Math.cos(yaw), 0];
            const step = freeflySpeedRef.current * dtSec;
            const keys = keysPressedRef.current;
            let dx = 0;
            let dy = 0;
            let dz = 0;
            if (keys.has('w')) {
              dx += fwd[0] * step;
              dy += fwd[1] * step;
              dz += fwd[2] * step;
            }
            if (keys.has('s')) {
              dx -= fwd[0] * step;
              dy -= fwd[1] * step;
              dz -= fwd[2] * step;
            }
            if (keys.has('d')) {
              dx += right[0] * step;
              dy += right[1] * step;
            }
            if (keys.has('a')) {
              dx -= right[0] * step;
              dy -= right[1] * step;
            }
            if (keys.has('e')) dz += step;
            if (keys.has('q')) dz -= step;
            curr.target = [curr.target[0] + dx, curr.target[1] + dy, curr.target[2] + dz];
            goal.target = [...curr.target];
          }

          const lerp = dragRef.current.active ? 0.55 : Math.min(1, 1 - Math.exp(-dtSec * 14));
          curr.target[0] += (goal.target[0] - curr.target[0]) * lerp;
          curr.target[1] += (goal.target[1] - curr.target[1]) * lerp;
          curr.target[2] += (goal.target[2] - curr.target[2]) * lerp;
          curr.yawDeg += (goal.yawDeg - curr.yawDeg) * lerp;
          curr.pitchDeg += (goal.pitchDeg - curr.pitchDeg) * lerp;
          curr.distance += (goal.distance - curr.distance) * lerp;
          if (Math.abs(goal.target[0] - curr.target[0]) < 0.04) curr.target[0] = goal.target[0];
          if (Math.abs(goal.target[1] - curr.target[1]) < 0.04) curr.target[1] = goal.target[1];
          if (Math.abs(goal.target[2] - curr.target[2]) < 0.04) curr.target[2] = goal.target[2];
          if (Math.abs(goal.yawDeg - curr.yawDeg) < 0.04) curr.yawDeg = goal.yawDeg;
          if (Math.abs(goal.pitchDeg - curr.pitchDeg) < 0.04) curr.pitchDeg = goal.pitchDeg;
          if (Math.abs(goal.distance - curr.distance) < 0.08) curr.distance = goal.distance;

          let eye: Vec3;
          let lookTarget: Vec3;
          let worldUp: Vec3 = [0, 0, 1];
          const activeH = horizonSkyRef.current;
          if (meta.flightMode === 'horizon' && activeH) {
            const az = (horizonPoseRef.current.az * Math.PI) / 180;
            const el = (Math.max(-42, Math.min(85, horizonPoseRef.current.el)) * Math.PI) / 180;
            const cosEl = Math.cos(el);
            const sinEl = Math.sin(el);
            const cAz = Math.cos(az);
            const sAz = Math.sin(az);
            const look: Vec3 = [
              cosEl * (activeH.surf.north[0] * cAz + activeH.surf.east[0] * sAz) + activeH.surf.up[0] * sinEl,
              cosEl * (activeH.surf.north[1] * cAz + activeH.surf.east[1] * sAz) + activeH.surf.up[1] * sinEl,
              cosEl * (activeH.surf.north[2] * cAz + activeH.surf.east[2] * sAz) + activeH.surf.up[2] * sinEl,
            ];
            eye = activeH.surf.eye;
            lookTarget = [eye[0] + look[0] * 140, eye[1] + look[1] * 140, eye[2] + look[2] * 140];
            worldUp = activeH.surf.up;
          } else if (meta.flightMode === 'horizon') {
            const surf = computeSurfaceObserverPose(
              meta.activeCity?.lat ?? 12.9716,
              meta.activeCity?.lon ?? 77.5946,
              horizonPoseRef.current.az,
              horizonPoseRef.current.el,
            );
            eye = surf.eye;
            lookTarget = surf.target;
            worldUp = surf.up;
          } else {
            eye = computeOrbitCameraEye(curr.target, curr.yawDeg, curr.pitchDeg, curr.distance);
            lookTarget = curr.target;
          }
          const viewProj = renderer.render(
            w,
            h,
            dpr,
            eye,
            lookTarget,
            (nowMs - startMs) / 1000,
            { ...dynamicSceneRef.current, worldUp },
          );
          latestViewProjRef.current = { viewProj, width: w, height: h };

          if (meta.activeView === 'atlas' && nowMs - lastLabelSync >= 66) {
            lastLabelSync = nowMs;
            if (!meta.showLabels) {
              if (lastLabelSigRef.current !== '') {
                lastLabelSigRef.current = '';
                setProjectedLabels([]);
              }
            } else {
              const allNodes = renderedNodesRef.current;
              const selObj = meta.selectedObjectId
                ? meta.objectsById.get(meta.selectedObjectId)
                : undefined;
              const activeMoonParentId =
                selObj?.category === 'moon' ? selObj.parentId : selObj?.id;

              const filtered =
                meta.activeScale === 'interstellar'
                  ? allNodes.filter(
                      (n) =>
                        n.id === meta.selectedObjectId ||
                        n.object.category !== 'star' ||
                        (n.object.magnitude ?? 5) < 1.5,
                    )
                  : meta.activeScale === 'solar_system'
                    ? allNodes.filter(
                        (n) =>
                          n.object.category !== 'moon' ||
                          n.id === meta.selectedObjectId ||
                          n.object.parentId === activeMoonParentId,
                      )
                    : meta.activeScale === 'earth_orbit'
                      ? allNodes.slice(0, 22)
                      : allNodes;

              const portalRect = meta.hudPortalEl?.getBoundingClientRect();
              const minX = portalRect ? Math.max(16, portalRect.left - rect.left + 20) : 16;
              const maxX = portalRect
                ? Math.min(w - 16, portalRect.right - rect.left - 20)
                : w - 16;
              const minY = portalRect ? Math.max(94, portalRect.top - rect.top + 94) : 94;
              const maxY = portalRect
                ? Math.min(h - 54, portalRect.bottom - rect.top - 54)
                : h - 54;

              // Prioritize selected target and major bodies first so screen-space decluttering
              // keeps primary stars/planets/systems legible and free of overlapping click targets.
              const priorityOf = (n: RenderedNode) =>
                n.id === meta.selectedObjectId
                  ? 0
                  : n.object.category === 'planet' ||
                      n.object.category === 'star' ||
                      n.object.category === 'galaxy'
                    ? 1
                    : n.object.category === 'exoplanet' || n.object.category === 'deep_sky'
                      ? 2
                      : 3;
              const prioritized = [...filtered].sort((a, b) => priorityOf(a) - priorityOf(b));

              const nextLabels: ProjectedLabelItem[] = [];
              let sig = '';
              const activeHorizon = meta.flightMode === 'horizon' ? horizonSkyRef.current : null;
              if (activeHorizon) {
                for (const cp of activeHorizon.compassPoints) {
                  const p = projectWorldToScreen(cp.scenePos, viewProj, w, h);
                  if (!p.visible || p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) {
                    continue;
                  }
                  const rx = Math.round(p.x);
                  const ry = Math.round(p.y);
                  nextLabels.push({
                    id: cp.id,
                    label: cp.label,
                    x: rx,
                    y: ry,
                    selected: false,
                    category: 'constellation',
                  });
                  sig += `${cp.id}:${rx}:${ry};`;
                }
                for (const b of activeHorizon.report.bodies) {
                  if (b.altitudeDeg < -4) continue;
                  const pos: Vec3 = [
                    activeHorizon.surf.eye[0] + b.ecfUnit[0] * 185,
                    activeHorizon.surf.eye[1] + b.ecfUnit[1] * 185,
                    activeHorizon.surf.eye[2] + b.ecfUnit[2] * 185,
                  ];
                  const p = projectWorldToScreen(pos, viewProj, w, h);
                  if (!p.visible || p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) {
                    continue;
                  }
                  const rx = Math.round(p.x);
                  const ry = Math.round(p.y);
                  const selected = b.id === meta.selectedObjectId;
                  const angText =
                    b.angularDiameterDeg >= 0.12
                      ? ` (${b.angularDiameterDeg >= 1 ? `${b.angularDiameterDeg.toFixed(1)}°` : `${(b.angularDiameterDeg * 60).toFixed(0)}'`})`
                      : '';
                  nextLabels.push({
                    id: b.id,
                    label: `${b.name} ${Math.round(b.altitudeDeg)}°${angText}`,
                    x: rx,
                    y: ry,
                    selected,
                    category: b.isStar ? 'star' : 'planet',
                  });
                  sig += `${b.id}:${rx}:${ry}:${selected ? 1 : 0};`;
                }
              }
              if (!activeHorizon) {
                for (const n of prioritized) {
                  const p = projectWorldToScreen(n.scenePos, viewProj, w, h);
                  if (!p.visible || p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) {
                    continue;
                  }
                  const rx = Math.round(p.x);
                  const selected = n.id === meta.selectedObjectId;
                  const isCraftLabel =
                    n.object.category === 'spacecraft' || n.object.category === 'satellite';
                  const ry =
                    selected || isCraftLabel
                      ? Math.min(maxY, Math.round(p.y) + 26)
                      : Math.round(p.y);
                  const overlaps =
                    !selected &&
                    nextLabels.some(
                      (prev) => Math.abs(rx - prev.x) < 58 && Math.abs(ry - prev.y) < 16,
                    );
                  if (overlaps) continue;
                  nextLabels.push({
                    id: n.id,
                    label: n.object.name.replace(/\s*\(.*?\)\s*/g, ''),
                    x: rx,
                    y: ry,
                    selected,
                    category: n.object.category,
                  });
                  sig += `${n.id}:${rx}:${ry}:${selected ? 1 : 0};`;
                }
              }
              if (sig !== lastLabelSigRef.current) {
                lastLabelSigRef.current = sig;
                setProjectedLabels(nextLabels);
              }
            }
          }
        }
      }
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      renderer?.dispose();
      rendererRef.current = null;
    };
  }, [webglOk]);

  // Upload static buffers cleanly whenever staticGeometry changes
  useEffect(() => {
    rendererRef.current?.uploadStaticGeometry(staticGeometry.lines, staticGeometry.pointBatches);
  }, [staticGeometry]);

  // Load / reset NASA GIBS Earth satellite texture on demand
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    if (earthTextureMode !== 'gibs') {
      renderer.setGibsEarthImage(null);
      return;
    }

    let cancelled = false;
    const gibsDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const gibsUrl = `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=VIIRS_SNPP_CorrectedReflectance_TrueColor&STYLES=&FORMAT=image/jpeg&CRS=EPSG:4326&BBOX=-90,-180,90,180&WIDTH=1024&HEIGHT=512&TIME=${gibsDate}`;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!cancelled) rendererRef.current?.setGibsEarthImage(img);
    };
    img.onerror = () => {
      if (!cancelled) rendererRef.current?.setGibsEarthImage(null);
    };
    img.src = `/api/v1/proxy/image?url=${encodeURIComponent(gibsUrl)}`;

    return () => {
      cancelled = true;
    };
  }, [earthTextureMode]);

  // Stream real NASA/USGS planetary textures & Hubble/JWST/DSS2 sky photos into WebGL2
  const loadedRealTexRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || typeof window === 'undefined') return;

    let cancelled = false;
    const realMapBodies = new Set([
      'planet-earth',
      'planet-mars',
      'moon-luna',
      'planet-mercury',
      'planet-venus',
      'planet-jupiter',
      'planet-saturn',
      'planet-uranus',
      'planet-neptune',
      'dwarf-pluto',
      'dwarf-ceres',
      'moon-io',
      'moon-europa',
      'moon-ganymede',
      'moon-callisto',
      'moon-titan',
      'moon-enceladus',
    ]);

    const priorityIds: string[] = [];
    const addPriority = (id: string) => {
      if (realMapBodies.has(id) && !loadedRealTexRef.current.has(`body:${id}`) && !priorityIds.includes(id)) {
        priorityIds.push(id);
      }
    };
    if (horizonTarget?.bodyId) addPriority(horizonTarget.bodyId);
    if (selectedObjectId) addPriority(selectedObjectId);
    if (activeScale === 'earth_orbit') {
      addPriority('planet-earth');
    } else if (activeScale === 'solar_system') {
      for (const b of ['planet-earth', 'planet-mars', 'planet-jupiter', 'planet-saturn']) {
        addPriority(b);
      }
    }

    // Stream at most 3 surface textures per transition so HTTP/1.1 sockets stay responsive for API calls
    const batch = priorityIds.slice(0, 3);
    for (const id of batch) {
      loadedRealTexRef.current.add(`body:${id}`);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (!cancelled) {
          rendererRef.current?.setBodyTexture(id, img);
          setLoadedRealBodySet((prev) => (prev.includes(id) ? prev : [...prev, id]));
          sceneDirtyRef.current = true;
        }
      };
      img.src = `/api/v1/textures/body/${encodeURIComponent(id)}`;
    }

    // Load real NASA/HST/DSS2 astrophotography on-demand for selected deep-sky / galaxy / star
    if (
      (activeScale === 'interstellar' || activeScale === 'extragalactic') &&
      selectedObjectId &&
      !loadedRealTexRef.current.has(`photo:${selectedObjectId}`)
    ) {
      const selObj = objectsById.get(selectedObjectId);
      if (
        selObj &&
        (selObj.category === 'deep_sky' || selObj.category === 'galaxy') &&
        (selObj.imageUrl || (selObj.raDeg !== undefined && selObj.decDeg !== undefined))
      ) {
        loadedRealTexRef.current.add(`photo:${selObj.id}`);
        const photoUrl =
          selObj.imageUrl ??
          `https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FDSS2%2Fcolor&ra=${(selObj.raDeg ?? 0).toFixed(5)}&dec=${(selObj.decDeg ?? 0).toFixed(5)}&fov=0.4&width=512&height=512&format=jpg`;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (!cancelled) {
            rendererRef.current?.setPhotoTexture(selObj.id, img);
            sceneDirtyRef.current = true;
          }
        };
        img.src = `/api/v1/proxy/image?url=${encodeURIComponent(photoUrl)}`;
      }
    }

    return () => {
      cancelled = true;
    };
  }, [activeScale, horizonTarget?.bodyId, selectedObjectId, objectsById]);

  const pickNodeAtPoint = (clientX: number, clientY: number): RenderedNode | null => {
    const host = containerRef.current;
    const vp = latestViewProjRef.current;
    if (!host || !vp) return null;
    const rect = host.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    let best: RenderedNode | null = null;
    let bestDist = Infinity;
    for (const node of renderedNodesRef.current) {
      const proj = projectWorldToScreen(node.scenePos, vp.viewProj, vp.width, vp.height);
      if (!proj.visible) continue;
      const d = Math.hypot(proj.x - x, proj.y - y);
      const hitRadius = Math.max(16, node.radiusPx + 10);
      if (d <= hitRadius && d < bestDist) {
        best = node;
        bestDist = d;
      }
    }
    return best;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      active: true,
      button: e.button,
      shiftKey: e.shiftKey,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const dr = dragRef.current;
    if (dr.active) {
      const dx = e.clientX - dr.lastX;
      const dy = e.clientY - dr.lastY;
      dr.lastX = e.clientX;
      dr.lastY = e.clientY;
      if (Math.hypot(e.clientX - dr.startX, e.clientY - dr.startY) > 4) {
        dr.moved = true;
      }

      if (flightMode === 'horizon') {
        const nextAz = (horizonPoseRef.current.az - dx * 0.25 + 360) % 360;
        const nextEl = Math.max(-42, Math.min(85, horizonPoseRef.current.el + dy * 0.22));
        horizonPoseRef.current = { az: nextAz, el: nextEl };
        setHorizonViewDeg({ az: Math.round(nextAz), el: Math.round(nextEl) });
        sceneDirtyRef.current = true;
        return;
      }

      if (dr.button === 2 || dr.shiftKey) {
        // Free 3D pan along camera basis
        if (trackedObjectId) {
          setTrackedObjectId(null);
        }
        const yawRad = (cameraGoalRef.current.yawDeg * Math.PI) / 180;
        const scale = cameraGoalRef.current.distance * 0.0018;
        const rightX = -Math.sin(yawRad);
        const rightY = Math.cos(yawRad);
        cameraGoalRef.current.target = [
          cameraGoalRef.current.target[0] - rightX * dx * scale,
          cameraGoalRef.current.target[1] - rightY * dx * scale,
          cameraGoalRef.current.target[2] + dy * scale,
        ];
      } else {
        // Smooth 3D spherical orbit
        cameraGoalRef.current.yawDeg -= dx * 0.32;
        cameraGoalRef.current.pitchDeg = Math.max(
          -85,
          Math.min(85, cameraGoalRef.current.pitchDeg + dy * 0.28),
        );
      }
      return;
    }

    const host = containerRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const hit = pickNodeAtPoint(e.clientX, e.clientY);
    if (hit) {
      setHoverInfo({ x: e.clientX - rect.left, y: e.clientY - rect.top, node: hit });
    } else {
      setHoverInfo(null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const dr = dragRef.current;
    if (!dr.active) return;
    dr.active = false;
    setIsDragging(false);

    if (!dr.moved && dr.button === 0) {
      const hit = pickNodeAtPoint(e.clientX, e.clientY);
      if (hit) {
        if (distanceMeasureMode && selectedObjectId && hit.id !== selectedObjectId) {
          setDistanceMeasureTargetId(hit.id);
        } else {
          selectObject(hit.id);
        }
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (flightMode === 'freefly') {
      const nextSpd = Math.max(2, Math.min(2000, freeflySpeedRef.current * Math.exp(-e.deltaY * 0.0012)));
      setFreeflySpeed(Math.round(nextSpd * 10) / 10);
      return;
    }
    const factor = Math.exp(e.deltaY * 0.0011);
    const nextDist = Math.max(4, Math.min(3400, cameraGoalRef.current.distance * factor));
    cameraGoalRef.current.distance = nextDist;

    // Seamless SpaceEngine scale transitions when zooming far outward
    const now = performance.now();
    if (nextDist >= 2950 && now - seamlessScaleAtRef.current > 1200) {
      if (activeScale === 'solar_system') {
        seamlessScaleAtRef.current = now;
        setActiveScale('interstellar');
      } else if (activeScale === 'interstellar') {
        seamlessScaleAtRef.current = now;
        setActiveScale('extragalactic');
      }
    }
  };

  const viewportOverlays = (
    <>
      {/* Zoomable Galaxies <-> Solar Systems Hierarchy & Quick Zoom HUD */}
      {(() => {
        const selectedObj = selectedObjectId ? objectsById.get(selectedObjectId) : undefined;
        const diveCandidateHostId =
          selectedObj?.id === 'sol' || selectedObj?.scale === 'solar_system'
            ? null
            : selectedObj?.category === 'exoplanet'
              ? (selectedObj.parentId ??
                mergedObjects.find(
                  (m) =>
                    m.category === 'star' &&
                    selectedObj.raDeg !== undefined &&
                    m.raDeg !== undefined &&
                    Math.abs(m.raDeg - selectedObj.raDeg) < 0.01 &&
                    selectedObj.decDeg !== undefined &&
                    m.decDeg !== undefined &&
                    Math.abs(m.decDeg - selectedObj.decDeg) < 0.01,
                )?.id ??
                null)
              : selectedObj &&
                  mergedObjects.some(
                    (m) =>
                      m.category === 'exoplanet' &&
                      (m.parentId === selectedObj.id ||
                        (selectedObj.raDeg !== undefined &&
                          m.raDeg !== undefined &&
                          Math.abs(m.raDeg - selectedObj.raDeg) < 0.01 &&
                          selectedObj.decDeg !== undefined &&
                          m.decDeg !== undefined &&
                          Math.abs(m.decDeg - selectedObj.decDeg) < 0.01)),
                  )
                ? selectedObj.id
                : null;

        return (
          <div
            data-testid="cosmic-zoom-breadcrumbs"
            className="telemetry-panel pointer-events-auto absolute top-3 left-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1.5 px-2.5 py-1.5 font-mono text-[10px]"
          >
            <button
              type="button"
              onClick={() => setActiveScale('extragalactic')}
              className={`border px-1.5 py-0.5 transition ${
                activeScale === 'extragalactic' && !inFocusedExoSystem
                  ? 'border-purple-400/60 bg-purple-500/20 text-purple-200'
                  : 'border-slate-800 bg-black/70 text-slate-400 hover:text-white'
              }`}
            >
              GALAXIES
            </button>
            <span className="text-slate-600">/</span>
            <button
              type="button"
              onClick={() => setActiveScale('interstellar')}
              className={`border px-1.5 py-0.5 transition ${
                activeScale === 'interstellar' && !inFocusedExoSystem
                  ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                  : 'border-slate-800 bg-black/70 text-slate-400 hover:text-white'
              }`}
            >
              STAR SYSTEMS
            </button>
            <span className="text-slate-600">/</span>
            <button
              type="button"
              onClick={() => setActiveScale('solar_system')}
              className={`border px-1.5 py-0.5 transition ${
                activeScale === 'solar_system'
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                  : 'border-slate-800 bg-black/70 text-slate-400 hover:text-white'
              }`}
            >
              SOL SYSTEM
            </button>

            {inFocusedExoSystem && focusedHostObj && (
              <>
                <span className="text-slate-600">/</span>
                <span className="border border-emerald-500/50 bg-emerald-500/15 px-1.5 py-0.5 text-emerald-200">
                  {focusedHostObj.name} ({focusedSystemPlanets.length} Worlds)
                </span>
                <button
                  type="button"
                  data-testid="exit-exo-system-btn"
                  onClick={exitSolarSystem}
                  className="border border-slate-700 bg-black/70 px-1.5 py-0.5 text-slate-300 hover:text-white"
                >
                  ZOOM OUT
                </button>
              </>
            )}

            {!inFocusedExoSystem && selectedObj?.id === 'gal-milky-way' && (
              <button
                type="button"
                data-testid="enter-milky-way-btn"
                onClick={() => setActiveScale('interstellar')}
                className="border border-sky-500/50 bg-sky-500/15 px-1.5 py-0.5 text-sky-200 hover:bg-sky-500/25"
              >
                FLY INTO THE SYSTEM (MILKY WAY) &rarr;
              </button>
            )}

            {!inFocusedExoSystem && selectedObj?.id === 'sol' && activeScale === 'interstellar' && (
              <button
                type="button"
                data-testid="enter-sol-system-btn"
                onClick={() => setActiveScale('solar_system')}
                className="border border-amber-500/50 bg-amber-500/15 px-1.5 py-0.5 text-amber-200 hover:bg-amber-500/25"
              >
                FLY INTO THE SYSTEM (SOL) &rarr;
              </button>
            )}

            {!inFocusedExoSystem && diveCandidateHostId && (
              <button
                type="button"
                data-testid="enter-exo-system-btn"
                onClick={() => enterSolarSystem(diveCandidateHostId)}
                className="border border-emerald-500/50 bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300 hover:bg-emerald-500/25"
              >
                FLY INTO THE SYSTEM →
              </button>
            )}

            {!inFocusedExoSystem &&
              !diveCandidateHostId &&
              activeScale === 'solar_system' &&
              selectedObj &&
              (selectedObj.category === 'moon' ||
                mergedObjects.some(
                  (m) => m.category === 'moon' && m.parentId === selectedObj.id,
                )) && (
                <button
                  type="button"
                  data-testid="enter-planet-system-btn"
                  onClick={() => {
                    const sysId = selectedObj.parentId ?? selectedObj.id;
                    requestFocusZoom(sysId, 3.2);
                    requestFlyTo(sysId);
                  }}
                  className="border border-emerald-500/50 bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300 hover:bg-emerald-500/25"
                >
                  FLY INTO THE SYSTEM →
                </button>
              )}

            <div className="ml-1 flex items-center gap-0.5 border-l border-slate-800 pl-1.5">
              <button
                type="button"
                aria-label="Zoom in viewport"
                data-testid="viewport-zoom-in"
                onClick={() => {
                  cameraGoalRef.current.distance = Math.max(4, cameraGoalRef.current.distance * 0.72);
                }}
                className="border border-slate-800 bg-black/70 px-1.5 py-0.5 text-slate-300 hover:border-cyan-500/50 hover:text-white"
              >
                +
              </button>
              <button
                type="button"
                aria-label="Zoom out viewport"
                data-testid="viewport-zoom-out"
                onClick={() => {
                  cameraGoalRef.current.distance = Math.min(3400, cameraGoalRef.current.distance * 1.38);
                }}
                className="border border-slate-800 bg-black/70 px-1.5 py-0.5 text-slate-300 hover:border-cyan-500/50 hover:text-white"
              >
                −
              </button>
            </div>

            <button
              type="button"
              data-testid="distance-meter-toggle"
              onClick={() => setDistanceMeasureMode(!distanceMeasureMode)}
              className={`border px-1.5 py-0.5 transition ${
                distanceMeasureMode
                  ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200'
                  : 'border-slate-800 bg-black/70 text-slate-400 hover:text-white'
              }`}
            >
              MEASURE
            </button>

            {activeScale === 'solar_system' && (
              <button
                type="button"
                data-testid="solar-scale-mode-btn"
                onClick={() =>
                  setSolarScaleMode(
                    solarScaleMode === 'schematic' ? 'true_proportions' : 'schematic',
                  )
                }
                className={`border px-1.5 py-0.5 transition ${
                  solarScaleMode === 'true_proportions'
                    ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                    : 'border-slate-800 bg-black/70 text-slate-400 hover:text-white'
                }`}
              >
                {solarScaleMode === 'true_proportions' ? 'SCALE: TRUE AU' : 'SCALE: SCHEMATIC'}
              </button>
            )}

            <button
              type="button"
              data-testid="graphics-quality-btn"
              onClick={() =>
                setGraphicsPreset(graphicsPreset === 'cinematic' ? 'telemetry' : 'cinematic')
              }
              className={`border px-1.5 py-0.5 transition ${
                graphicsPreset === 'cinematic'
                  ? 'border-fuchsia-400/60 bg-fuchsia-500/15 text-fuchsia-200'
                  : 'border-slate-800 bg-black/70 text-slate-400 hover:text-white'
              }`}
            >
              {graphicsPreset === 'cinematic' ? 'GFX: SPACEENGINE' : 'GFX: RADAR'}
            </button>

            <button
              type="button"
              data-testid="flight-mode-toggle"
              onClick={() =>
                setFlightMode(
                  flightMode === 'orbit'
                    ? 'freefly'
                    : flightMode === 'freefly'
                      ? 'horizon'
                      : 'orbit',
                )
              }
              className={`border px-1.5 py-0.5 transition ${
                flightMode === 'freefly'
                  ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                  : flightMode === 'horizon'
                    ? 'border-sky-400/60 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-black/70 text-slate-300 hover:text-white'
              }`}
            >
              {flightMode === 'freefly'
                ? 'MODE: FREE-FLY'
                : flightMode === 'horizon'
                  ? 'MODE: HORIZON'
                  : 'MODE: ORBIT'}
            </button>

            {selectedObjectId && (
              <button
                type="button"
                data-testid="fly-to-selected-btn"
                onClick={() => requestFlyTo(selectedObjectId)}
                className="border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-cyan-200 transition hover:bg-cyan-500/20"
              >
                FLY TO (G)
              </button>
            )}

            <button
              type="button"
              data-testid="stand-here-btn"
              onClick={() => {
                if (flightMode === 'horizon') {
                  setFlightMode('orbit');
                  return;
                }
                const targetObj = selectedObj;
                if (
                  activeScale !== 'earth_orbit' &&
                  targetObj &&
                  targetObj.id !== 'planet-earth' &&
                  (targetObj.category === 'planet' ||
                    targetObj.category === 'moon' ||
                    targetObj.category === 'dwarf_planet')
                ) {
                  const firstLm = (PLANETARY_SURFACE_LANDMARKS[targetObj.id] ?? [])[0];
                  standHere({
                    bodyId: targetObj.id,
                    label: firstLm ? `${targetObj.name} · ${firstLm.name}` : targetObj.name,
                    latDeg: firstLm?.latDeg ?? 18.0,
                    lonDeg: firstLm?.lonDeg ?? 0.0,
                  });
                } else {
                  standHere(null);
                }
              }}
              className={`border px-1.5 py-0.5 transition ${
                flightMode === 'horizon'
                  ? 'border-sky-400/70 bg-sky-500/25 text-sky-100'
                  : 'border-sky-500/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20'
              }`}
            >
              STAND HERE
            </button>

            <button
              type="button"
              data-testid="share-view-btn"
              onClick={() => {
                const pose = {
                  yawDeg: cameraCurrRef.current.yawDeg,
                  pitchDeg: cameraCurrRef.current.pitchDeg,
                  distance: cameraCurrRef.current.distance,
                };
                setShareCameraPose(pose);
                const fullUrl =
                  typeof window !== 'undefined'
                    ? buildShareUrl(window.location.origin + window.location.pathname, pose)
                    : '';
                if (typeof navigator !== 'undefined' && navigator.clipboard && fullUrl) {
                  void navigator.clipboard.writeText(fullUrl).catch(() => undefined);
                }
                setShareCopied(true);
                setTimeout(() => setShareCopied(false), 1800);
              }}
              className="border border-slate-800 bg-black/70 px-1.5 py-0.5 text-slate-300 transition hover:border-cyan-400/50 hover:text-white"
            >
              {shareCopied ? 'LINK COPIED' : 'SHARE'}
            </button>
          </div>
        );
      })()}

      {inFocusedExoSystem && focusedHostObj && (
        <div
          data-testid="system-worlds-strip"
          className="telemetry-panel pointer-events-auto absolute top-20 left-3 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-2 overflow-x-auto border-emerald-500/35 px-2.5 py-1.5 font-mono text-[9px]"
        >
          <span className="shrink-0 font-semibold text-emerald-300 uppercase">
            {focusedHostObj.name} Worlds:
          </span>
          {[focusedHostObj, ...focusedSystemPlanets].map((wObj) => {
            const isSel = wObj.id === selectedObjectId;
            return (
              <button
                key={wObj.id}
                type="button"
                onClick={() => requestFlyTo(wObj.id)}
                className={`flex shrink-0 items-center gap-1.5 border px-1.5 py-0.5 transition ${
                  isSel
                    ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-100'
                    : 'border-slate-800 bg-black/75 text-slate-300 hover:border-slate-600 hover:text-white'
                }`}
              >
                {wObj.imageUrl && (
                  <img
                    src={wObj.imageUrl}
                    alt={wObj.name}
                    referrerPolicy="no-referrer"
                    className="h-4 w-4 rounded-full object-cover"
                  />
                )}
                <span>{wObj.name.replace(/^.*\s(?=[a-z]$)/i, '')}</span>
                {typeof wObj.metrics.orbitalPeriodDays === 'number' && (
                  <span className="text-[8px] text-slate-400">
                    {wObj.metrics.orbitalPeriodDays.toFixed(1)}d
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {(flightMode === 'freefly' || flightMode === 'horizon') && (
        <div
          data-testid="flight-mode-hud"
          className="telemetry-panel pointer-events-auto absolute bottom-12 left-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2.5 border-cyan-500/40 px-2.5 py-1.5 font-mono text-[10px] text-cyan-100"
        >
          {flightMode === 'freefly' ? (
            <>
              <span className="font-semibold text-emerald-300">FREE-FLY COCKPIT</span>
              <span className="text-slate-300 tabular-nums">
                THRUST {freeflySpeed} u/s · WASD + Q/E · SCROLL THROTTLE · G FLY TO
              </span>
            </>
          ) : (
            (() => {
              const bodyId = horizonSky?.bodyId ?? 'planet-earth';
              const bodyLandmarks = PLANETARY_SURFACE_LANDMARKS[bodyId] ?? [];
              const env = PLANETARY_SURFACE_ENVIRONMENTS[bodyId];
              const rotHours = Math.abs(getWorldRotationHours(bodyId));
              const hasRealTexture = loadedRealBodySet.includes(bodyId);

              const jumpToSolarPhase = (phase: 'dawn' | 'noon' | 'sunset' | 'midnight') => {
                const baseMs = clockStore.getSnapshot().timeMs;
                const stepMs = (rotHours / 24) * 3_600_000;
                const evalAlt = (tMs: number): number => {
                  if (!horizonSky) return 0;
                  return computeWorldHorizonSkyBodies(
                    bodyId,
                    horizonSky.latDeg,
                    horizonSky.lonDeg,
                    tMs,
                    objects,
                  ).solarAltitudeDeg;
                };

                let bestMs = baseMs;
                let bestScore = phase === 'noon' ? -999 : 999;
                for (let k = 0; k < 24; k++) {
                  const candMs = baseMs + k * stepMs;
                  const alt = evalAlt(candMs);
                  const nextAlt = evalAlt(candMs + stepMs * 0.25);
                  if (phase === 'noon') {
                    if (alt > bestScore) {
                      bestScore = alt;
                      bestMs = candMs;
                    }
                  } else if (phase === 'midnight') {
                    if (alt < bestScore) {
                      bestScore = alt;
                      bestMs = candMs;
                    }
                  } else if (phase === 'dawn') {
                    const score = Math.abs(alt - 5) + (nextAlt > alt ? 0 : 90);
                    if (score < bestScore) {
                      bestScore = score;
                      bestMs = candMs;
                    }
                  } else {
                    const score = Math.abs(alt - 4) + (nextAlt < alt ? 0 : 90);
                    if (score < bestScore) {
                      bestScore = score;
                      bestMs = candMs;
                    }
                  }
                }
                clockStore.setTimeMs(Math.round(bestMs));
                sceneDirtyRef.current = true;
              };

              return (
                <>
                  <span className="font-semibold text-sky-300">
                    SURFACE HORIZON ({horizonSky?.locationLabel ?? activeCity?.label ?? 'Earth'})
                  </span>

                  {(bodyLandmarks.length > 0 || bodyId === 'planet-earth') && (
                    <select
                      aria-label="Select explored landing site"
                      data-testid="horizon-site-select"
                      value={horizonSky?.locationLabel ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (bodyId === 'planet-earth') {
                          const cityMatch = cities.find((c) => c.label === val);
                          if (cityMatch) {
                            standHere({
                              bodyId: 'planet-earth',
                              label: cityMatch.label,
                              latDeg: cityMatch.lat,
                              lonDeg: cityMatch.lon,
                            });
                            return;
                          }
                        }
                        const site = bodyLandmarks.find(
                          (l) => `${objectsById.get(bodyId)?.name ?? bodyId} · ${l.name}` === val || l.name === val,
                        );
                        if (site) {
                          const worldName = objectsById.get(bodyId)?.name ?? 'World';
                          standHere({
                            bodyId,
                            label: bodyId === 'planet-earth' ? site.name : `${worldName} · ${site.name}`,
                            latDeg: site.latDeg,
                            lonDeg: site.lonDeg,
                          });
                        }
                      }}
                      className="max-w-[185px] border border-sky-500/40 bg-black/80 px-1.5 py-0.5 text-[9px] text-sky-100 outline-none"
                    >
                      {bodyId === 'planet-earth' &&
                        cities.map((c) => (
                          <option key={c.id} value={c.label}>
                            {c.label} ({c.lat.toFixed(1)}°, {c.lon.toFixed(1)}°)
                          </option>
                        ))}
                      {bodyLandmarks.map((lm) => {
                        const worldName = objectsById.get(bodyId)?.name ?? 'World';
                        const val = bodyId === 'planet-earth' ? lm.name : `${worldName} · ${lm.name}`;
                        return (
                          <option key={lm.name} value={val}>
                            {lm.name} ({lm.latDeg.toFixed(1)}°, {lm.lonDeg.toFixed(1)}°)
                          </option>
                        );
                      })}
                    </select>
                  )}

                  <span className="text-slate-300 tabular-nums">
                    AZ {horizonViewDeg.az}° · EL {horizonViewDeg.el}° · SUN{' '}
                    {horizonSky ? `${horizonSky.report.solarAltitudeDeg.toFixed(1)}°` : '—'}
                    {horizonSky
                      ? ` · [${horizonSky.latDeg.toFixed(1)}°, ${horizonSky.lonDeg.toFixed(1)}°]`
                      : ''}
                  </span>

                  {env && (
                    <span className="border border-slate-800 bg-black/70 px-1.5 py-0.5 text-[9px] text-slate-300">
                      {env.gravityMs2} m/s² ({env.gravityEarthG}g) · {env.surfacePressure} · {env.avgTempK}
                      {hasRealTexture ? ' · NASA IMG' : ''}
                    </span>
                  )}
                  <button
                    type="button"
                    data-testid="toggle-horizon-details-btn"
                    onClick={() => setHorizonDetailsOpen((v) => !v)}
                    className="border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-[9px] text-cyan-200 hover:bg-cyan-500/20"
                  >
                    {horizonDetailsOpen ? 'HIDE SKY DATA' : 'SKY & WORLD DATA'}
                  </button>

                  <span className="flex items-center gap-1" data-testid="horizon-time-controls">
                    {(
                      [
                        ['DAWN', 'dawn'],
                        ['NOON', 'noon'],
                        ['SUNSET', 'sunset'],
                        ['MIDNIGHT', 'midnight'],
                      ] as const
                    ).map(([label, ph]) => (
                      <button
                        key={ph}
                        type="button"
                        onClick={() => jumpToSolarPhase(ph)}
                        className="border border-amber-500/40 bg-black/70 px-1 py-0.5 text-[9px] text-amber-200 hover:bg-amber-500/20"
                      >
                        {label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        clockStore.setTimeMs(clockStore.getSnapshot().timeMs + 12 * 3600_000);
                        sceneDirtyRef.current = true;
                      }}
                      className="border border-amber-500/40 bg-black/70 px-1 py-0.5 text-[9px] text-amber-200 hover:bg-amber-500/20"
                    >
                      {horizonSky && horizonSky.report.solarAltitudeDeg <= -6 ? 'DAY' : 'NIGHT'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clockStore.setTimeMs(clockStore.getSnapshot().timeMs + Math.round((rotHours / 8) * 3_600_000));
                        sceneDirtyRef.current = true;
                      }}
                      className="border border-slate-700 bg-black/70 px-1 py-0.5 text-[9px] text-slate-300 hover:text-white"
                      title="Advance 3 local hours on this world"
                    >
                      +3H
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clockStore.resetToLive();
                        sceneDirtyRef.current = true;
                      }}
                      className="border border-slate-600/60 bg-black/70 px-1 py-0.5 text-[9px] text-slate-300 hover:text-white"
                      title="Reset time to live clock"
                    >
                      NOW
                    </button>
                  </span>
                  <span className="flex items-center gap-1">
                    {(
                      [
                        ['GROUND', -14],
                        ['HORIZON', 4],
                        ['SKY', 28],
                      ] as const
                    ).map(([lbl, elDeg]) => (
                      <button
                        key={lbl}
                        type="button"
                        onClick={() => {
                          horizonPoseRef.current.el = elDeg;
                          setHorizonViewDeg((p) => ({ ...p, el: elDeg }));
                          sceneDirtyRef.current = true;
                        }}
                        className="border border-emerald-500/40 bg-black/70 px-1 py-0.5 text-[9px] text-emerald-200 hover:bg-emerald-500/20"
                      >
                        {lbl}
                      </button>
                    ))}
                  </span>
                  <span className="flex items-center gap-1">
                    {(
                      [
                        ['N', 0],
                        ['E', 90],
                        ['S', 180],
                        ['W', 270],
                      ] as const
                    ).map(([dir, azDeg]) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => {
                          horizonPoseRef.current.az = azDeg;
                          setHorizonViewDeg((p) => ({ ...p, az: azDeg }));
                          sceneDirtyRef.current = true;
                        }}
                        className="border border-sky-500/40 bg-black/70 px-1 py-0.5 text-[9px] text-sky-200 hover:bg-sky-500/20"
                      >
                        {dir}
                      </button>
                    ))}
                  </span>
                </>
              );
            })()
          )}
          <button
            type="button"
            onClick={() => setFlightMode('orbit')}
            className="border border-slate-700 bg-black/70 px-1.5 py-0.5 text-[9px] text-slate-300 hover:text-white"
          >
            EXIT
          </button>

          {flightMode === 'horizon' && horizonSky && horizonDetailsOpen && (() => {
            const hBodyId = horizonSky.bodyId;
            const hObj = objectsById.get(hBodyId);
            const hEnv = PLANETARY_SURFACE_ENVIRONMENTS[hBodyId];
            const hSites = PLANETARY_SURFACE_LANDMARKS[hBodyId] ?? [];
            const hSite = hSites.find(
              (l) =>
                horizonSky.locationLabel === l.name ||
                horizonSky.locationLabel === `${hObj?.name ?? ''} · ${l.name}`,
            );
            const thumbUrl = hEnv?.realSurfaceImageUrl ?? hObj?.imageUrl;
            const fmtDist = (km: number, au: number) =>
              km < 1_000_000 ? `${km.toLocaleString()} km` : au < 0.05 ? `${(km / 1e6).toFixed(2)}M km` : `${au.toFixed(3)} AU`;
            const fmtAng = (deg: number) =>
              deg >= 1 ? `${deg.toFixed(2)}°` : deg >= 0.05 ? `${(deg * 60).toFixed(1)}'` : `${(deg * 3600).toFixed(1)}"`;

            return (
              <div
                data-testid="horizon-details-panel"
                className="mt-1 grid w-full grid-cols-1 gap-1.5 border-t border-slate-800/90 pt-1.5 text-[8.5px] md:grid-cols-12"
              >
                <div className="flex gap-2 md:col-span-5">
                  {thumbUrl && (
                    <img
                      src={thumbUrl}
                      alt={hObj?.name ?? hBodyId}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        const imgEl = e.currentTarget;
                        if (!imgEl.dataset.proxied && thumbUrl.startsWith('https://')) {
                          imgEl.dataset.proxied = '1';
                          imgEl.src = `/api/v1/proxy/image?url=${encodeURIComponent(thumbUrl)}`;
                        } else {
                          imgEl.style.display = 'none';
                        }
                      }}
                      className="h-14 w-16 shrink-0 border border-slate-700 bg-black object-cover"
                    />
                  )}
                  <div className="min-w-0 space-y-0.5 text-slate-300">
                    <div className="truncate font-semibold text-cyan-200 uppercase">
                      {hObj?.name ?? hBodyId} // {hSite ? `${hSite.name} (${hSite.agency}, ${hSite.year})` : horizonSky.locationLabel}
                    </div>
                    {hSite && <div className="truncate text-amber-200/90">{hSite.notes}</div>}
                    {hEnv && (
                      <div className="grid grid-cols-3 gap-x-1.5 text-[8px] text-slate-400">
                        <span>R: <strong className="text-slate-200">{hEnv.radiusKm.toLocaleString()}km</strong></span>
                        <span>G: <strong className="text-slate-200">{hEnv.gravityMs2} m/s²</strong></span>
                        <span>DAY: <strong className="text-slate-200">{Math.abs(hEnv.rotationPeriodHours).toFixed(1)}h</strong></span>
                        <span>P: <strong className="text-slate-200">{hEnv.surfacePressure}</strong></span>
                        <span>FLUX: <strong className="text-amber-200">{horizonSky.report.solarConstantWm2} W/m²</strong></span>
                        <span>TILT: <strong className="text-slate-200">{hEnv.axialTiltDeg.toFixed(1)}°</strong></span>
                        <span className="col-span-3 truncate">ATMOS: <strong className="text-slate-200">{hEnv.atmosphereComposition}</strong> · {hEnv.skyNote}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="max-h-16 overflow-y-auto border border-slate-800/80 bg-black/60 md:col-span-7" data-testid="horizon-ephemeris-list">
                  <div className="sticky top-0 grid grid-cols-12 border-b border-slate-800 bg-slate-950/95 px-1.5 py-0.5 text-[7.5px] font-semibold text-slate-400 uppercase">
                    <span className="col-span-3">SKY OBJECT</span>
                    <span className="col-span-3 text-right">ALT / AZ</span>
                    <span className="col-span-3 text-right">DISTANCE</span>
                    <span className="col-span-1 text-right">SIZE</span>
                    <span className="col-span-2 text-right">MAG / ILL</span>
                  </div>
                  {horizonSky.report.bodies.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => {
                        const targetEl = Math.max(-25, Math.min(82, Math.round(b.altitudeDeg)));
                        horizonPoseRef.current.az = Math.round(b.azimuthDeg);
                        horizonPoseRef.current.el = targetEl;
                        setHorizonViewDeg({ az: Math.round(b.azimuthDeg), el: targetEl });
                        sceneDirtyRef.current = true;
                      }}
                      className={`grid w-full grid-cols-12 px-1.5 py-0.5 text-left tabular-nums transition hover:bg-sky-500/15 ${
                        b.altitudeDeg >= 0 ? 'text-slate-200' : 'text-slate-500'
                      }`}
                    >
                      <span className="col-span-3 truncate font-semibold text-sky-200">{b.name}</span>
                      <span className="col-span-3 text-right">
                        {b.altitudeDeg.toFixed(0)}° / {b.azimuthDeg.toFixed(0)}°
                      </span>
                      <span className="col-span-3 text-right text-cyan-200">
                        {fmtDist(b.distanceKm, b.distanceAu)}
                      </span>
                      <span className="col-span-1 text-right text-amber-200">
                        {fmtAng(b.angularDiameterDeg)}
                      </span>
                      <span className="col-span-2 text-right">
                        {b.magnitude.toFixed(1)} · {b.illuminationPct.toFixed(0)}%
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Interactive 3D Distance & Light-Time Meter HUD */}
      {distanceMeasureMode &&
        (() => {
          const objA =
            (selectedObjectId ? objectsById.get(selectedObjectId) : undefined) ??
            objectsById.get('planet-earth') ??
            visibleObjects[0];
          const fallbackB =
            visibleObjects.find((o) => o.id !== objA?.id) ??
            objectsById.get('planet-mars') ??
            objectsById.get('sol');
          const objB =
            (distanceMeasureTargetId ? objectsById.get(distanceMeasureTargetId) : undefined) ??
            fallbackB;
          const cmp = objA && objB ? compareSpaceObjects(objA, objB, simTimeMs) : null;
          const sepAu = cmp?.separationAu ?? null;
          const sepKm = sepAu !== null ? sepAu * AU_IN_KM : null;
          const sepMly =
            objA?.position &&
            objB?.position &&
            objA.position.unit === 'pc' &&
            objB.position.unit === 'pc'
              ? Math.hypot(
                  objA.position.x - objB.position.x,
                  objA.position.y - objB.position.y,
                  objA.position.z - objB.position.z,
                ) * 3.26156
              : null;

          return (
            <div
              data-testid="viewport-distance-hud"
              className="telemetry-panel pointer-events-auto absolute top-16 left-3 z-20 flex flex-wrap items-center gap-3 border-cyan-500/40 px-3 py-2 font-mono text-[10px]"
            >
              <div>
                <div className="font-bold text-cyan-300 uppercase">
                  3D Distance Meter: {objA?.name ?? 'Origin'} ↔ {objB?.name ?? 'Target'}
                </div>
                <div className="mt-0.5 text-slate-200 tabular-nums">
                  {sepAu !== null && sepKm !== null ? (
                    <>
                      {sepAu.toFixed(4)} AU · {Math.round(sepKm).toLocaleString()} km ·{' '}
                      <span className="text-emerald-300">{formatLightTimeFromKm(sepKm)} @ c</span>
                    </>
                  ) : sepMly !== null ? (
                    <>
                      {sepMly >= 1000
                        ? `${sepMly.toFixed(0)} ly (${(sepMly / 1_000_000).toFixed(2)} Mly)`
                        : `${sepMly.toFixed(2)} light-years`}
                    </>
                  ) : (
                    'Click any body in 3D scene or choose target →'
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Distance measurement target"
                  value={objB?.id ?? ''}
                  onChange={(e) => setDistanceMeasureTargetId(e.target.value)}
                  className="border border-slate-700 bg-black px-1.5 py-0.5 text-[10px] text-slate-100"
                >
                  {visibleObjects
                    .filter((o) => o.id !== objA?.id)
                    .slice(0, 60)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                </select>
                {objA && objB && (
                  <button
                    type="button"
                    onClick={() => {
                      selectObject(objB.id);
                      setDistanceMeasureTargetId(objA.id);
                    }}
                    className="border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 text-[9px] text-cyan-200 hover:bg-cyan-500/25"
                  >
                    SWAP
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDistanceMeasureMode(false)}
                  className="border border-slate-700 bg-black px-1.5 py-0.5 text-[9px] text-slate-300 hover:text-white"
                >
                  CLOSE
                </button>
              </div>
            </div>
          );
        })()}

      {/* Active Hohmann Transfer HUD Overlay */}
      {activeHohmann && (
        <div
          className="telemetry-panel pointer-events-auto absolute top-16 left-3 z-20 flex items-center gap-3 px-3 py-2 font-mono text-[10px]"
          data-testid="viewport-transfer-hud"
        >
          <div>
            <div className="font-bold text-amber-300 uppercase">
              Hohmann Transfer: {activeHohmann.originName} &rarr; {activeHohmann.targetName}
            </div>
            <div className="mt-0.5 text-slate-300 tabular-nums">
              &Delta;v {activeHohmann.totalDeltaVKmS} km/s • Flight {activeHohmann.transferDays}d •
              Next Window {activeHohmann.nextWindowIso?.slice(0, 10) ?? 'Open'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTransferMission(null)}
            className="border border-slate-700 bg-black px-2 py-0.5 text-[9px] text-slate-300 hover:text-white"
          >
            CLEAR
          </button>
        </div>
      )}

      {/* Active NEO Close-Flyby Encounter HUD Overlay */}
      {flybyEncounter && activeScale === 'solar_system' && (
        <div
          className="telemetry-panel pointer-events-auto absolute top-3 right-3 z-20 flex flex-wrap items-center gap-3 px-3 py-2 font-mono text-[10px]"
          data-testid="viewport-flyby-hud"
        >
          <div>
            <div className="flex items-center gap-2 font-bold text-rose-300 uppercase">
              <span>Close-Flyby Encounter: {flybyEncounter.name}</span>
              {flybyEncounter.missDistanceLd <= 0.11 && (
                <span className="border border-rose-500/50 bg-rose-500/20 px-1.5 py-0.5 text-[9px] text-rose-200">
                  INSIDE GEO (42,164 KM)
                </span>
              )}
            </div>
            <div className="mt-0.5 text-slate-300 tabular-nums">
              Miss {flybyEncounter.missDistanceLd} LD (
              {Math.round(flybyEncounter.missDistanceLd * 384_400).toLocaleString()} km) •{' '}
              {flybyEncounter.velocityKmS} km/s • Cyan GEO 0.11 LD / Slate Moon 1.0 LD
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                clockStore.setTimeMs(Date.parse(flybyEncounter.approachIso) - 3 * 3_600_000);
                clockStore.setPlaybackRate(3600);
                clockStore.setPlaying(true);
              }}
              className="border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[9px] text-cyan-300 hover:bg-cyan-500/25"
            >
              PLAY FLYBY
            </button>
            <button
              type="button"
              onClick={() => setFlybyEncounter(null)}
              className="border border-slate-700 bg-black px-2 py-0.5 text-[9px] text-slate-300 hover:text-white"
            >
              CLEAR
            </button>
          </div>
        </div>
      )}

      {/* Telemetry Scale & Legend Strip */}
      <div className="telemetry-panel pointer-events-auto absolute right-3 bottom-3 left-3 z-10 hidden w-auto flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 font-mono text-[10px] text-slate-300 md:flex">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-3.5 bg-sky-400" /> PAST
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-3.5 bg-emerald-400" /> FUTURE
        </span>
        {activeScale === 'earth_orbit' && (
          <>
            <span className="flex items-center gap-1.5 text-amber-300">
              <span className="h-0.5 w-3.5 bg-amber-400" /> SUNLIT
            </span>
            <span className="flex items-center gap-1.5 text-slate-400">
              <span className="h-0.5 w-3.5 bg-slate-500" /> ECLIPSED
            </span>
            <span className="flex items-center gap-1.5 text-emerald-300">
              <span className="h-0.5 w-3.5 bg-emerald-400" /> AURORA Kp {auroraOval.kpIndex} (
              {auroraOval.equatorwardBoundaryDeg}°)
            </span>
            <span className="flex items-center gap-1.5 text-rose-300">
              <span className="h-2 w-2 rounded-full border border-rose-400" /> ECLIPSE{' '}
              {eclipseShadow.peakTimeIso.slice(0, 10)}
              <button
                type="button"
                onClick={() => {
                  clockStore.setTimeMs(Date.parse(eclipseShadow.peakTimeIso) - 45 * 60_000);
                  clockStore.setPlaybackRate(600);
                  clockStore.setPlaying(true);
                }}
                className="ml-1 border border-rose-500/50 bg-rose-500/15 px-1 py-0.5 text-[8px] text-rose-200 hover:bg-rose-500/25"
              >
                ANIMATE
              </button>
            </span>
            <span className="flex items-center gap-1">
              {(
                [
                  ['gps-ops', 'GPS'],
                  ['galileo', 'GALILEO'],
                  ['starlink', 'STARLINK'],
                  ['amateur', 'AMATEUR'],
                ] as Array<[SatelliteConstellationGroup, string]>
              ).map(([gid, label]) => (
                <button
                  key={gid}
                  type="button"
                  onClick={() =>
                    setActiveConstellation(activeConstellation === gid ? 'none' : gid)
                  }
                  className={`border px-1.5 py-0.5 text-[8px] transition ${
                    activeConstellation === gid
                      ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                      : 'border-slate-800 bg-black/70 text-slate-400 hover:text-white'
                  }`}
                >
                  +{label}
                </button>
              ))}
            </span>
            <button
              type="button"
              data-testid="toggle-gibs-earth-btn"
              onClick={() => setEarthTextureMode((m) => (m === 'vector' ? 'gibs' : 'vector'))}
              className={`border px-1.5 py-0.5 text-[8px] transition ${
                earthTextureMode === 'gibs'
                  ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                  : 'border-slate-800 bg-black/70 text-slate-400 hover:text-white'
              }`}
            >
              {earthTextureMode === 'gibs' ? 'EARTH: NASA VIIRS' : 'EARTH: VECTOR'}
            </button>
          </>
        )}
        {activeScale === 'interstellar' && (
          <button
            type="button"
            onClick={toggleSkyGrid}
            className={`border px-1.5 py-0.5 text-[9px] transition ${
              showSkyGrid
                ? 'border-violet-400/50 bg-violet-500/15 text-violet-300'
                : 'border-slate-800 bg-black/70 text-slate-500'
            }`}
          >
            {showSkyGrid ? 'RA/DEC + ECLIPTIC + MW ON' : 'SKY GRID OFF'}
          </button>
        )}
        <span className="text-slate-600">|</span>
        <span className="text-slate-400 tabular-nums">{renderedNodes.length} TRACKED · 3D WEBGL2</span>
      </div>
    </>
  );

  return (
    <div
      ref={containerRef}
      className="telemetry-grid-bg relative h-full w-full overflow-hidden bg-[#010308]"
      data-testid="space-viewport"
    >
      {webglOk ? (
        <canvas
          ref={canvasRef}
          data-testid="space-3d-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          onContextMenu={(e) => e.preventDefault()}
          className={`block h-full w-full select-none ${
            isDragging ? 'cursor-grabbing' : hoverInfo ? 'cursor-pointer' : 'cursor-grab'
          }`}
        />
      ) : (
        <div
          className="flex h-full w-full flex-col items-center justify-center p-8 text-center text-slate-300"
          data-testid="webgl-fallback"
        >
          <p className="font-mono text-xs font-semibold tracking-wider text-cyan-400 uppercase">
            WebGL2 Renderer Unavailable in Current Environment
          </p>
          <p className="mt-2 max-w-md text-xs text-slate-400">
            Observatory telemetry, search, object dossiers, and trajectory feeds remain active.
          </p>
        </div>
      )}

      {/* Projected 3D Celestial HUD Labels */}
      {webglOk && showLabels && (
        <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
          {projectedLabels.map((lbl) => (
            <button
              key={lbl.id}
              type="button"
              onClick={() => {
                if (lbl.id.startsWith('__compass_')) {
                  const mapAz: Record<string, number> = {
                    __compass_n__: 0,
                    __compass_ne__: 45,
                    __compass_e__: 90,
                    __compass_se__: 135,
                    __compass_s__: 180,
                    __compass_sw__: 225,
                    __compass_w__: 270,
                    __compass_nw__: 315,
                  };
                  const az = mapAz[lbl.id];
                  if (az !== undefined) {
                    horizonPoseRef.current.az = az;
                    setHorizonViewDeg((p) => ({ ...p, az }));
                    sceneDirtyRef.current = true;
                  }
                  return;
                }
                if (distanceMeasureMode && selectedObjectId && lbl.id !== selectedObjectId) {
                  setDistanceMeasureTargetId(lbl.id);
                } else {
                  selectObject(lbl.id);
                }
              }}
              style={{
                transform: `translate3d(${lbl.x}px, ${lbl.y - 14}px, 0) translate(-50%, -100%)`,
              }}
              className={`pointer-events-auto absolute top-0 left-0 whitespace-nowrap rounded px-1 py-0.5 font-sans text-[10px] font-medium transition-colors ${
                lbl.selected
                  ? 'border border-cyan-400/50 bg-cyan-950/75 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.28)]'
                  : 'text-slate-300/85 hover:bg-slate-900/70 hover:text-white'
              }`}
            >
              {lbl.label}
            </button>
          ))}
        </div>
      )}

      {hudPortalEl ? createPortal(viewportOverlays, hudPortalEl) : viewportOverlays}

      {/* Hover Tooltip */}
      {hoverInfo && (
        <div
          className="telemetry-panel pointer-events-none absolute z-30 px-2.5 py-2 text-xs shadow-2xl"
          style={{ left: hoverInfo.x + 14, top: hoverInfo.y + 14 }}
        >
          <div className="font-semibold text-slate-100">{hoverInfo.node.object.name}</div>
          <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-slate-400">
            <span className="uppercase text-cyan-400">
              {hoverInfo.node.object.category.replace('_', ' ')}
            </span>
            {hoverInfo.node.speedKmS !== undefined && (
              <span className="tabular-nums">{hoverInfo.node.speedKmS.toFixed(2)} km/s</span>
            )}
            {hoverInfo.node.altKm !== undefined && (
              <span className="tabular-nums">{hoverInfo.node.altKm.toFixed(0)} km</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default SpaceViewport;
