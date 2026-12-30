import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import DeckGL from '@deck.gl/react';
import { _GlobeView as GlobeView, OrbitView, type Layer } from '@deck.gl/core';
import {
  BitmapLayer,
  GeoJsonLayer,
  PathLayer,
  ScatterplotLayer,
  SolidPolygonLayer,
  TextLayer,
} from '@deck.gl/layers';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import landTopoJson from 'world-atlas/land-110m.json';
import {
  AU_IN_KM,
  CONSTELLATION_DEFINITIONS,
  CONSTELLATION_PAIRS,
  buildCloseFlybyEncounterPath,
  buildEclipticPlanePoints,
  buildGalacticPlanePoints,
  buildSatelliteFootprintCircle,
  buildTerminatorPolygon,
  compareSpaceObjects,
  computeAuroraOvalRings,
  computeHohmannTransfer,
  computeSolarEclipseShadowInfo,
  equatorialToCartesian,
  formatLightTimeFromKm,
  interpolateFlybyPositionLd,
  isSatelliteSunlitAt,
  propagateKeplerianAu,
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
  buildStellarCoronaAndSpikes,
  type CloudParticlePoint,
  type DiffractionSpikeSegment,
  type SpectralStarPoint,
} from './spaceEngineLayers.js';

const MAIN_ASTEROID_BELT_PTS = buildSolarBeltPoints(2.15, 3.25, 340, 11, 'schematic');
const MAIN_ASTEROID_BELT_PTS_LINEAR = buildSolarBeltPoints(2.15, 3.25, 340, 11, 'true_proportions');
const KUIPER_BELT_PTS = buildSolarBeltPoints(30.5, 48.0, 380, 29, 'schematic');
const KUIPER_BELT_PTS_LINEAR = buildSolarBeltPoints(30.5, 48.0, 380, 29, 'true_proportions');
const HELIOPAUSE_RING = buildCirclePath(Math.pow(121, 0.68) * 110, 128);
const HELIOPAUSE_RING_LINEAR = buildCirclePath(121 * 42, 128);
const LOCAL_GROUP_RING = buildCirclePath(Math.log10(1 + 1.5) * 90, 96);
const VIRGO_SUPERCLUSTER_RING = buildCirclePath(Math.log10(1 + 16.5) * 90, 96);
const SATURN_C_RING = buildCirclePath(3.2, 48);
const SATURN_INNER_RING = buildCirclePath(3.9, 56);
const SATURN_B_RING = buildCirclePath(4.7, 56);
const SATURN_OUTER_RING = buildCirclePath(5.6, 64);
const URANUS_RING = buildCirclePath(3.1, 40);

function mapExoAuToScene(xAu: number, yAu: number, zAu: number): [number, number, number] {
  const r = Math.hypot(xAu, yAu, zAu);
  if (r < 1e-6) return [0, 0, 0];
  const mappedR = Math.log10(1 + r * 35) * 95;
  const s = mappedR / r;
  return [xAu * s, yAu * s, zAu * s];
}
const SPECTRAL_STARFIELD_PTS = buildSpectralStarfield(650);
const GALACTIC_NEBULA_BAND_PTS = buildGalacticNebulaBand(140);
const MILKY_WAY_SPINE_PTS = buildMilkyWayDustSpine();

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

const GLOBE_OCEAN_POLYGON: Array<Array<[number, number]>> = [
  [
    [-180, -85],
    [180, -85],
    [180, 85],
    [-180, 85],
  ],
];

const INITIAL_ORBIT_VIEW_STATE = {
  target: [0, 0, 0] as [number, number, number],
  rotationX: 38,
  rotationOrbit: -28,
  zoom: 0.4,
  minZoom: -3.5,
  maxZoom: 8,
};

const INITIAL_GLOBE_VIEW_STATE = {
  longitude: 20,
  latitude: 18,
  zoom: 0.85,
  minZoom: 0.2,
  maxZoom: 6,
};

function hasWebGLSupport(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

export const SpaceViewport: React.FC<SpaceViewportProps> = ({
  objects,
  selectedTrajectory,
  weather = [],
  telescopePointings = [],
  hudPortalEl,
}) => {
  const activeScale = useUiStore((s) => s.activeScale);
  const selectedObjectId = useUiStore((s) => s.selectedObjectId);
  const trackedObjectId = useUiStore((s) => s.trackedObjectId);
  const categoryFilter = useUiStore((s) => s.categoryFilter);
  const showOrbits = useUiStore((s) => s.showOrbits);
  const showLabels = useUiStore((s) => s.showLabels);
  const selectObject = useUiStore((s) => s.selectObject);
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
  const setActiveScale = useUiStore((s) => s.setActiveScale);
  const constellationQuery = useSatelliteConstellation(
    activeScale === 'earth_orbit' ? activeConstellation : 'none',
  );
  const fireballsQuery = useFireballs(activeScale === 'earth_orbit');
  const cities = useCityStore((s) => s.cities);
  const activeCityId = useCityStore((s) => s.activeCityId);
  const activeCity = cities.find((c) => c.id === activeCityId) ?? cities[0];

  const [simTimeMs, setSimTimeMs] = useState(() => clockStore.getSnapshot().timeMs);
  const [pulsePhase, setPulsePhase] = useState(0);
  const [liveMap, setLiveMap] = useState<Map<string, PropagatedBodyOutput>>(() => new Map());
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    node: RenderedNode;
  } | null>(null);
  const [fireballHover, setFireballHover] = useState<{
    x: number;
    y: number;
    dateUtc: string;
    impactEnergyKt: number;
    velocityKmS?: number;
  } | null>(null);
  const [orbitViewState, setOrbitViewState] = useState(INITIAL_ORBIT_VIEW_STATE);
  const [globeViewState, setGlobeViewState] = useState(INITIAL_GLOBE_VIEW_STATE);
  const [earthTextureMode, setEarthTextureMode] = useState<'vector' | 'gibs'>('vector');
  const [webglOk] = useState(() => hasWebGLSupport());

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);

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

  // Subscribe to simulation clock at ~10Hz for positions + ~12Hz pulse only when an object is selected
  useEffect(() => {
    let lastPosPush = 0;
    let lastPulsePush = 0;
    return clockStore.subscribeTime((t) => {
      const now = performance.now();
      if (now - lastPosPush >= 100) {
        lastPosPush = now;
        setSimTimeMs(t);
      }
      if (now - lastPulsePush >= 80) {
        lastPulsePush = now;
        setPulsePhase((now % 1600) / 1600);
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

  // Initialize worker catalog once per objects update (avoids re-serializing TLE/Kepler arrays at 10Hz)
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

  // Propagate only the active scale's bodies off-thread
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
  }, [inFocusedExoSystem, focusedHostObj, focusedSystemPlanets, mergedObjects, activeScale, categoryFilter]);

  const renderedNodes = useMemo<RenderedNode[]>(() => {
    const nodes: RenderedNode[] = [];
    if (inFocusedExoSystem && focusedHostObj) {
      nodes.push({
        id: focusedHostObj.id,
        object: focusedHostObj,
        scenePos: [0, 0, 0],
        radiusPx: 13,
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
          radiusPx: isSel ? 9.5 : 5.8,
          color: [...hexToRgb(planet.colorHex), isSel ? 255 : 230],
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
          radiusPx: isSel ? 12 : 8.5,
          color: [...hexToRgb(solObj.colorHex), 255],
        });
      }
    }

    for (const obj of visibleObjects) {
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
            ? 6.5
            : obj.category === 'moon'
              ? 3.2
              : obj.category === 'galaxy'
                ? 8.5
                : obj.category === 'deep_sky'
                  ? 6.2
                  : obj.category === 'spacecraft' || obj.category === 'satellite'
                    ? 5.5
                    : obj.category === 'star'
                      ? Math.max(2.6, Math.min(7.5, 5.2 - (obj.magnitude ?? 3) * 0.45))
                      : 4.5;

      const live = liveMap.get(obj.id);
      nodes.push({
        id: obj.id,
        object: obj,
        scenePos: pos,
        radiusPx: isSelected ? baseRadius + 4 : baseRadius,
        color: [...rgb, isSelected ? 255 : 230],
        speedKmS: live?.speedKmS,
        lonDeg: live?.lonDeg,
        latDeg: live?.latDeg,
        altKm: live?.altKm,
      });
    }
    return nodes;
  }, [
    visibleObjects,
    selectedObjectId,
    selectedTrajectory,
    simTimeMs,
    activeScale,
    liveMap,
    objectsById,
    inFocusedExoSystem,
    focusedHostObj,
    focusedSystemPlanets,
    categoryFilter,
    solarScaleMode,
  ]);

  const nodesById = useMemo(
    () => new Map(renderedNodes.map((n) => [n.id, n])),
    [renderedNodes],
  );

  // Camera lock onto tracked object
  useEffect(() => {
    if (!trackedObjectId) return;
    const targetNode = nodesById.get(trackedObjectId);
    if (!targetNode) return;

    if (activeScale === 'earth_orbit') {
      setGlobeViewState((prev) => ({
        ...prev,
        longitude: targetNode.scenePos[0],
        latitude: targetNode.scenePos[1],
      }));
    } else {
      setOrbitViewState((prev) => ({
        ...prev,
        target: targetNode.scenePos,
      }));
    }
  }, [trackedObjectId, activeScale, nodesById]);

  useEffect(() => {
    if (activeScale === 'earth_orbit') {
      setGlobeViewState(INITIAL_GLOBE_VIEW_STATE);
    } else {
      setOrbitViewState({
        ...INITIAL_ORBIT_VIEW_STATE,
        zoom: activeScale === 'solar_system' ? 0.15 : 1.1,
      });
    }
  }, [activeScale]);

  useEffect(() => {
    if (!flybyEncounter || activeScale !== 'solar_system') return;
    const earthObj = objects.find((o) => o.id === 'planet-earth');
    const eState = earthObj?.kepler
      ? propagateKeplerianAu(earthObj.kepler, Date.parse(flybyEncounter.approachIso) || simTimeMs)
      : null;
    const ePos: [number, number, number] = eState
      ? mapSolarAuToScene(eState.xAu, eState.yAu, eState.zAu, solarScaleMode)
      : [110, 0, 0];
    setOrbitViewState((prev) => ({
      ...prev,
      target: ePos,
      zoom: 2.3,
    }));
  }, [flybyEncounter, activeScale, objects, simTimeMs, solarScaleMode]);

  useEffect(() => {
    if (!focusZoomRequest || activeScale !== 'solar_system') return;
    const node = nodesById.get(focusZoomRequest.id);
    if (!node) return;
    setOrbitViewState((prev) => ({
      ...prev,
      target: node.scenePos,
      zoom: focusZoomRequest.zoom,
    }));
  }, [focusZoomRequest, activeScale, nodesById]);

  useEffect(() => {
    if (inFocusedExoSystem) {
      setOrbitViewState({
        ...INITIAL_ORBIT_VIEW_STATE,
        target: [0, 0, 0],
        zoom: 0.55,
      });
    }
  }, [inFocusedExoSystem, focusedSystemId]);

  // Quantized epochs for slow-changing background geometry (terminator, orbits, satellite trails)
  const slowEpochBucket = Math.floor(simTimeMs / 60_000);
  const trailEpochBucket = Math.floor(simTimeMs / 15_000);

  // Geomagnetic Aurora Oval computed from live space weather Kp index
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

  // Pre-cache closed Keplerian orbit paths independently of simTimeMs so scrubbing/playback never recomputes trig ellipses
  const cachedSolarOrbitPaths = useMemo(() => {
    if (!showOrbits || activeScale !== 'solar_system') return [];
    const anchorMs = Date.UTC(2026, 0, 1);
    return visibleObjects.flatMap((o) => {
      if (!o.kepler || o.category === 'moon') return [];
      const pts = sampleKeplerOrbitAu(o.kepler, anchorMs, 72).map((p) =>
        mapSolarAuToScene(p.x, p.y, p.z, solarScaleMode),
      );
      return [
        {
          id: o.id,
          path: pts,
          color: [...hexToRgb(o.colorHex), o.category === 'planet' ? 95 : 42] as [
            number,
            number,
            number,
            number,
          ],
        },
      ];
    });
  }, [visibleObjects, showOrbits, activeScale, solarScaleMode]);

  // 1. STATIC / SLOW-CHANGING LAYERS (never rebuilt on animation ticks)
  const staticBackgroundLayers = useMemo<Layer[]>(() => {
    const result: Layer[] = [];

    if (activeScale === 'earth_orbit') {
      result.push(
        new SolidPolygonLayer({
          id: 'earth-sphere',
          data: [GLOBE_OCEAN_POLYGON],
          getPolygon: (d: Array<Array<[number, number]>>) => d,
          getFillColor: [4, 7, 13, 255],
          getLineColor: [24, 30, 42, 160],
          stroked: true,
        }),
      );

      if (earthTextureMode === 'gibs') {
        const gibsDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
        const gibsUrl = `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=VIIRS_SNPP_CorrectedReflectance_TrueColor&STYLES=&FORMAT=image/jpeg&CRS=EPSG:4326&BBOX=-90,-180,90,180&WIDTH=2048&HEIGHT=1024&TIME=${gibsDate}`;
        result.push(
          new BitmapLayer({
            id: 'earth-nasa-gibs-viirs',
            image: gibsUrl,
            bounds: [-180, -89.9, 180, 89.9],
            opacity: 0.78,
            onError: () => setEarthTextureMode('vector'),
          }),
        );
      }

      result.push(
        new GeoJsonLayer({
          id: 'earth-land',
          data: WORLD_LAND_GEOJSON as unknown as string,
          filled: true,
          stroked: true,
          getFillColor: [18, 22, 30, 255],
          getLineColor: [56, 189, 248, 85],
          lineWidthMinPixels: 1,
        }),
      );

      const graticule = buildEarthGraticulePaths();
      result.push(
        new PathLayer({
          id: 'earth-graticule',
          data: graticule,
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: (d: { isEquator: boolean }) =>
            d.isEquator ? [34, 211, 238, 80] : [20, 24, 32, 130],
          getWidth: (d: { isEquator: boolean }) => (d.isEquator ? 1.2 : 0.7),
          widthUnits: 'pixels',
        }),
      );

      const terminatorRing = buildTerminatorPolygon(slowEpochBucket * 60_000, 6);
      result.push(
        new SolidPolygonLayer({
          id: 'earth-solar-terminator',
          data: [[terminatorRing]],
          getPolygon: (d: Array<Array<[number, number]>>) => d,
          getFillColor: [0, 0, 0, 145],
          stroked: false,
        }),
      );

      result.push(
        new PathLayer({
          id: 'earth-aurora-oval',
          data: [
            { path: auroraOval.northernRing.map(([lon, lat]) => [lon, lat, 110_000]) },
            { path: auroraOval.southernRing.map(([lon, lat]) => [lon, lat, 110_000]) },
          ],
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: [52, 211, 153, 185],
          getWidth: 2,
          widthUnits: 'pixels',
        }),
      );

      result.push(
        new PathLayer({
          id: 'earth-eclipse-track',
          data: [{ path: eclipseShadow.eclipsePath.map(([lon, lat]) => [lon, lat, 6000]) }],
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: [251, 146, 60, 155],
          getWidth: 1.5,
          widthUnits: 'pixels',
        }),
      );
      result.push(
        new PathLayer({
          id: 'earth-eclipse-penumbra',
          data: [{ path: eclipseShadow.penumbraRing.map(([lon, lat]) => [lon, lat, 8000]) }],
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: [251, 146, 60, 140],
          getWidth: 1.4,
          widthUnits: 'pixels',
        }),
      );
      result.push(
        new PathLayer({
          id: 'earth-eclipse-umbra',
          data: [{ path: eclipseShadow.umbraRing.map(([lon, lat]) => [lon, lat, 12_000]) }],
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: [244, 63, 94, 230],
          getWidth: 2.4,
          widthUnits: 'pixels',
        }),
      );

      if (activeCity) {
        const obsHorizon = buildSatelliteFootprintCircle(activeCity.lat, activeCity.lon, 420, 48).map(
          ([lon, lat]) => [lon, lat, 4000] as [number, number, number],
        );
        result.push(
          new PathLayer({
            id: 'observer-city-horizon',
            data: [{ path: obsHorizon }],
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: [16, 185, 129, 130],
            getWidth: 1.2,
            widthUnits: 'pixels',
          }),
        );
        result.push(
          new ScatterplotLayer({
            id: 'observer-city-pin',
            data: [{ position: [activeCity.lon, activeCity.lat, 8000], label: activeCity.label }],
            radiusUnits: 'pixels',
            getPosition: (d: { position: [number, number, number] }) => d.position,
            getRadius: 4.5,
            getFillColor: [16, 185, 129, 255],
            getLineColor: [255, 255, 255, 220],
            getLineWidth: 1.2,
            lineWidthUnits: 'pixels',
            stroked: true,
          }),
        );
      }
      return result;
    }

    // Distance rings
    const rings =
      activeScale === 'solar_system'
        ? [1, 5.2, 10, 30, 100].map((au) => ({
            path: buildCirclePath(
              solarScaleMode === 'true_proportions' ? au * 42 : Math.pow(au, 0.68) * 110,
            ),
          }))
        : activeScale === 'interstellar'
          ? [5, 25, 100, 1000].map((pc) => ({
              path: buildCirclePath(Math.log10(1 + pc) * 35),
            }))
          : [1, 10, 50, 200].map((mpc) => ({
              path: buildCirclePath(Math.log10(1 + mpc) * 90),
            }));

    result.push(
      new PathLayer({
        id: 'scale-rings',
        data: rings,
        getPath: (d: { path: Array<[number, number, number]> }) => d.path,
        getColor: [22, 26, 34, 150],
        getWidth: 1,
        widthUnits: 'pixels',
      }),
    );

    if (activeScale === 'solar_system') {
      const asteroidPts =
        solarScaleMode === 'true_proportions'
          ? MAIN_ASTEROID_BELT_PTS_LINEAR
          : MAIN_ASTEROID_BELT_PTS;
      const kuiperPts =
        solarScaleMode === 'true_proportions' ? KUIPER_BELT_PTS_LINEAR : KUIPER_BELT_PTS;
      const heliopauseRing =
        solarScaleMode === 'true_proportions' ? HELIOPAUSE_RING_LINEAR : HELIOPAUSE_RING;
      result.push(
        new ScatterplotLayer({
          id: 'solar-asteroid-kuiper-belts',
          data: [
            ...asteroidPts.map((position) => ({ position, color: [148, 163, 184, 70] })),
            ...kuiperPts.map((position) => ({ position, color: [125, 211, 252, 52] })),
          ],
          radiusUnits: 'pixels',
          getPosition: (d: { position: [number, number, number] }) => d.position,
          getRadius: 1.4,
          getFillColor: (d: { color: [number, number, number, number] }) => d.color,
          stroked: false,
        }),
      );
      result.push(
        new PathLayer({
          id: 'solar-heliopause-boundary',
          data: [{ path: heliopauseRing }],
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: [167, 139, 250, 95],
          getWidth: 1.4,
          widthUnits: 'pixels',
        }),
      );
    }

    if (activeScale === 'solar_system' || activeScale === 'interstellar' || activeScale === 'extragalactic') {
      if (graphicsPreset === 'cinematic') {
        result.push(
          new ScatterplotLayer({
            id: 'spaceengine-spectral-starfield',
            data: SPECTRAL_STARFIELD_PTS,
            radiusUnits: 'pixels',
            getPosition: (d: SpectralStarPoint) => d.position,
            getRadius: (d: SpectralStarPoint) => d.radiusPx,
            getFillColor: (d: SpectralStarPoint) => d.color,
            stroked: false,
          }),
        );
        result.push(
          new ScatterplotLayer({
            id: 'spaceengine-galactic-nebula-band',
            data:
              activeScale === 'interstellar'
                ? [...GALACTIC_NEBULA_BAND_PTS, ...MILKY_WAY_SPINE_PTS]
                : GALACTIC_NEBULA_BAND_PTS,
            radiusUnits: 'pixels',
            getPosition: (d: CloudParticlePoint) => d.position,
            getRadius: (d: CloudParticlePoint) => d.radiusPx,
            getFillColor: (d: CloudParticlePoint) => d.color,
            stroked: false,
          }),
        );
      }
    }

    if (activeScale === 'extragalactic') {
      result.push(
        new PathLayer({
          id: 'extragalactic-landmarks',
          data: [
            { path: LOCAL_GROUP_RING, color: [56, 189, 248, 95] as [number, number, number, number] },
            { path: VIRGO_SUPERCLUSTER_RING, color: [251, 146, 60, 85] as [number, number, number, number] },
          ],
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: (d: { color: [number, number, number, number] }) => d.color,
          getWidth: 1.4,
          widthUnits: 'pixels',
        }),
      );
    }

    if (showOrbits && activeScale === 'solar_system' && cachedSolarOrbitPaths.length > 0) {
      const orbitPaths = cachedSolarOrbitPaths.filter((p) => p.id !== selectedObjectId);
      result.push(
        new PathLayer({
          id: 'ambient-orbits',
          data: orbitPaths,
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: (d: { color: [number, number, number, number] }) => d.color,
          getWidth: 1.1,
          widthUnits: 'pixels',
        }),
      );
    }

    if (activeScale === 'interstellar') {
      const constellationSegments: Array<{
        path: Array<[number, number, number]>;
        selected: boolean;
      }> = CONSTELLATION_PAIRS.flatMap(([aId, bId]) => {
        const a = objectsById.get(aId);
        const b = objectsById.get(bId);
        if (!a?.position || !b?.position) return [];
        return [
          {
            selected: false,
            path: [
              mapDeepSpaceToScene(a.position.x, a.position.y, a.position.z, 'interstellar'),
              mapDeepSpaceToScene(b.position.x, b.position.y, b.position.z, 'interstellar'),
            ],
          },
        ];
      });

      const constellationStarNodes: Array<{
        position: [number, number, number];
        selected: boolean;
      }> = [];

      for (const con of CONSTELLATION_DEFINITIONS) {
        const isSelectedCon = con.id === selectedObjectId;
        const projectedStars = con.stars.map((s) => {
          const cart = equatorialToCartesian(s.raDeg, s.decDeg, con.distancePc);
          const scene = mapDeepSpaceToScene(cart.x, cart.y, cart.z, 'interstellar');
          constellationStarNodes.push({ position: scene, selected: isSelectedCon });
          return scene;
        });
        for (const [idxA, idxB] of con.edges) {
          const pA = projectedStars[idxA];
          const pB = projectedStars[idxB];
          if (pA && pB) {
            constellationSegments.push({
              selected: isSelectedCon,
              path: [pA, pB],
            });
          }
        }
      }

      if (constellationSegments.length > 0) {
        result.push(
          new PathLayer({
            id: 'constellation-lines',
            data: constellationSegments,
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: (d: { selected: boolean }) =>
              d.selected ? [250, 204, 21, 210] : [56, 189, 248, 95],
            getWidth: (d: { selected: boolean }) => (d.selected ? 2 : 1.1),
            widthUnits: 'pixels',
          }),
        );
      }

      if (constellationStarNodes.length > 0) {
        result.push(
          new ScatterplotLayer({
            id: 'constellation-star-nodes',
            data: constellationStarNodes,
            radiusUnits: 'pixels',
            getPosition: (d: { position: [number, number, number] }) => d.position,
            getRadius: (d: { selected: boolean }) => (d.selected ? 3.2 : 1.8),
            getFillColor: (d: { selected: boolean }) =>
              d.selected ? [254, 240, 138, 255] : [224, 242, 254, 175],
            stroked: false,
          }),
        );
      }

      if (showSkyGrid) {
        const mwPts = buildGalacticPlanePoints(120, 96).map((p) =>
          mapDeepSpaceToScene(p.x, p.y, p.z, 'interstellar'),
        );
        const eclipticPts = buildEclipticPlanePoints(120, 96).map((p) =>
          mapDeepSpaceToScene(p.x, p.y, p.z, 'interstellar'),
        );
        const eqGridPaths: Array<{ path: Array<[number, number, number]> }> = [];
        for (let raH = 0; raH < 12; raH++) {
          const ra = raH * 15;
          const meridian: Array<[number, number, number]> = [];
          for (let dec = -80; dec <= 80; dec += 20) {
            const c = equatorialToCartesian(ra, dec, 140);
            meridian.push(mapDeepSpaceToScene(c.x, c.y, c.z, 'interstellar'));
          }
          eqGridPaths.push({ path: meridian });
        }

        const decCirclePaths: Array<{ path: Array<[number, number, number]>; isEquator: boolean }> =
          [];
        for (const dec of [-60, -30, 0, 30, 60]) {
          const ring: Array<[number, number, number]> = [];
          for (let ra = 0; ra <= 360; ra += 10) {
            const c = equatorialToCartesian(ra, dec, 140);
            ring.push(mapDeepSpaceToScene(c.x, c.y, c.z, 'interstellar'));
          }
          decCirclePaths.push({ path: ring, isEquator: dec === 0 });
        }

        result.push(
          new PathLayer({
            id: 'celestial-ra-grid',
            data: eqGridPaths,
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: [56, 189, 248, 34],
            getWidth: 0.8,
            widthUnits: 'pixels',
          }),
        );
        result.push(
          new PathLayer({
            id: 'celestial-dec-circles',
            data: decCirclePaths,
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: (d: { isEquator: boolean }) =>
              d.isEquator ? [34, 211, 238, 72] : [56, 189, 248, 30],
            getWidth: (d: { isEquator: boolean }) => (d.isEquator ? 1.2 : 0.7),
            widthUnits: 'pixels',
          }),
        );
        result.push(
          new PathLayer({
            id: 'celestial-ecliptic-line',
            data: [{ path: eclipticPts }],
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: [251, 191, 36, 125],
            getWidth: 1.5,
            widthUnits: 'pixels',
          }),
        );
        result.push(
          new PathLayer({
            id: 'milky-way-galactic-plane',
            data: [{ path: mwPts }],
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: [167, 139, 250, 125],
            getWidth: 2,
            widthUnits: 'pixels',
          }),
        );
      }
    }

    return result;
  }, [
    activeScale,
    slowEpochBucket,
    showOrbits,
    cachedSolarOrbitPaths,
    selectedObjectId,
    objectsById,
    auroraOval,
    eclipseShadow,
    showSkyGrid,
    activeCity,
    earthTextureMode,
    solarScaleMode,
    graphicsPreset,
  ]);

  // Satellite motion trails colored Gold when Sunlit vs Slate inside Earth's Shadow
  const satelliteTrailLayer = useMemo<Layer | null>(() => {
    if (activeScale !== 'earth_orbit' || !showOrbits) return null;
    const anchorMs = trailEpochBucket * 15_000;
    const trailTargets: SpaceObject[] = [];
    let count = 0;
    for (const o of visibleObjects) {
      if (!o.tle) continue;
      if (o.id === selectedObjectId || count < 8) {
        trailTargets.push(o);
        count += 1;
      }
    }

    const satTrails = trailTargets.flatMap((o) => {
      if (!o.tle) return [];
      const pts = sampleSatelliteOrbit(o.tle, anchorMs, 24, 0, 2);
      const segments: Array<{
        path: Array<[number, number, number]>;
        color: [number, number, number, number];
      }> = [];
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
        // Skip antimeridian wrap seam
        if (Math.abs(p2.lonDeg - p1.lonDeg) > 180) continue;
        const sunlit = isSatelliteSunlitAt({ x: p1.x, y: p1.y, z: p1.z }, p1.timestampMs);
        const alpha = o.id === selectedObjectId ? 235 : 130;
        segments.push({
          path: [
            [p1.lonDeg, p1.latDeg, (p1.altKm ?? 420) * 1000],
            [p2.lonDeg, p2.latDeg, (p2.altKm ?? 420) * 1000],
          ],
          color: sunlit ? [250, 204, 21, alpha] : [100, 116, 139, Math.round(alpha * 0.72)],
        });
      }
      return segments;
    });

    return new PathLayer({
      id: 'satellite-live-trails',
      data: satTrails,
      getPath: (d: { path: Array<[number, number, number]> }) => d.path,
      getColor: (d: { color: [number, number, number, number] }) => d.color,
      getWidth: 2,
      widthUnits: 'pixels',
    });
  }, [activeScale, showOrbits, trailEpochBucket, visibleObjects, selectedObjectId]);

  // 2. DYNAMIC / HIGH-FREQUENCY LAYERS
  const dynamicLayers = useMemo<Layer[]>(() => {
    const result: Layer[] = [];

    if (satelliteTrailLayer) {
      result.push(satelliteTrailLayer);
    }

    if (activeScale === 'earth_orbit' && showOrbits) {
      // Selected satellite ground visibility footprint cone + nadir surface ground-track polyline
      const selectedSat = selectedObjectId ? nodesById.get(selectedObjectId) : undefined;
      if (
        selectedSat &&
        selectedSat.latDeg !== undefined &&
        selectedSat.lonDeg !== undefined &&
        selectedSat.altKm !== undefined
      ) {
        const footprint = buildSatelliteFootprintCircle(
          selectedSat.latDeg,
          selectedSat.lonDeg,
          selectedSat.altKm,
        ).map(([lon, lat]) => [lon, lat, 2000] as [number, number, number]);

        result.push(
          new PathLayer({
            id: 'satellite-footprint',
            data: [{ path: footprint }],
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: [34, 211, 238, 175],
            getWidth: 1.5,
            widthUnits: 'pixels',
          }),
        );

        if (selectedSat.object.tle) {
          const gtSamples = sampleSatelliteGroundTrack(
            selectedSat.object.tle,
            slowEpochBucket * 60_000,
            20,
            60,
            2,
          );
          const gtSegments: Array<{ path: Array<[number, number, number]> }> = [];
          for (let i = 0; i < gtSamples.length - 1; i++) {
            const p1 = gtSamples[i];
            const p2 = gtSamples[i + 1];
            if (!p1 || !p2 || Math.abs(p2.lonDeg - p1.lonDeg) > 180) continue;
            gtSegments.push({
              path: [
                [p1.lonDeg, p1.latDeg, 2500],
                [p2.lonDeg, p2.latDeg, 2500],
              ],
            });
          }
          if (gtSegments.length > 0) {
            result.push(
              new PathLayer({
                id: 'satellite-surface-groundtrack',
                data: gtSegments,
                getPath: (d: { path: Array<[number, number, number]> }) => d.path,
                getColor: [45, 212, 191, 210],
                getWidth: 2,
                widthUnits: 'pixels',
              }),
            );
          }
        }
      }
    }

    if (activeScale === 'earth_orbit') {
      // Live JPL CNEOS Atmospheric Fireballs / Bolides plotted on Earth
      const fireballs = fireballsQuery.data?.items ?? [];
      if (fireballs.length > 0) {
        result.push(
          new ScatterplotLayer({
            id: 'cneos-fireball-markers',
            data: fireballs.map((fb) => ({
              position: [fb.lonDeg, fb.latDeg, 35_000] as [number, number, number],
              radius: Math.max(4, Math.min(11, 4 + Math.log10(1 + fb.impactEnergyKt * 10) * 3.2)),
              fb,
            })),
            pickable: true,
            radiusUnits: 'pixels',
            getPosition: (d: { position: [number, number, number] }) => d.position,
            getRadius: (d: { radius: number }) => d.radius,
            getFillColor: [251, 146, 60, 210],
            getLineColor: [254, 240, 138, 255],
            getLineWidth: 1.3,
            lineWidthUnits: 'pixels',
            stroked: true,
            onHover: (info: {
              object?: { fb: { dateUtc: string; impactEnergyKt: number; velocityKmS?: number } };
              x: number;
              y: number;
            }) => {
              if (info.object) {
                setFireballHover({ x: info.x, y: info.y, ...info.object.fb });
              } else {
                setFireballHover(null);
              }
            },
          }),
        );
      }
    }

    if (inFocusedExoSystem) {
      const exoOrbitPaths = focusedSystemPlanets.flatMap((planet) => {
        if (!planet.kepler) return [];
        const pts = sampleKeplerOrbitAu(planet.kepler, simTimeMs, 72).map((p) =>
          mapExoAuToScene(p.x, p.y, p.z),
        );
        return [
          {
            path: pts,
            color: [...hexToRgb(planet.colorHex), planet.id === selectedObjectId ? 230 : 120] as [
              number,
              number,
              number,
              number,
            ],
          },
        ];
      });
      if (exoOrbitPaths.length > 0) {
        result.push(
          new PathLayer({
            id: 'focused-exoplanet-orbits',
            data: exoOrbitPaths,
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: (d: { color: [number, number, number, number] }) => d.color,
            getWidth: 1.5,
            widthUnits: 'pixels',
          }),
        );
      }
    }

    if (activeScale === 'solar_system') {
      const saturnNode = nodesById.get('planet-saturn');
      if (saturnNode) {
        const [sx, sy, sz] = saturnNode.scenePos;
        const ringBand = (ring: Array<[number, number, number]>) =>
          ring.map(([dx, dy, dz]) => [sx + dx, sy + dy * 0.88, sz + dz + dx * 0.25] as [number, number, number]);
        result.push(
          new PathLayer({
            id: 'saturn-rings',
            data:
              graphicsPreset === 'cinematic'
                ? [
                    { path: ringBand(SATURN_C_RING), color: [180, 165, 135, 85], width: 1.8 },
                    { path: ringBand(SATURN_INNER_RING), color: [253, 224, 71, 155], width: 2.2 },
                    { path: ringBand(SATURN_B_RING), color: [254, 240, 138, 175], width: 2.6 },
                    { path: ringBand(SATURN_OUTER_RING), color: [226, 200, 150, 120], width: 1.7 },
                  ]
                : [
                    { path: ringBand(SATURN_INNER_RING), color: [253, 224, 71, 130], width: 1.4 },
                    { path: ringBand(SATURN_OUTER_RING), color: [253, 224, 71, 130], width: 1.4 },
                  ],
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: (d: { color: [number, number, number, number] }) => d.color,
            getWidth: (d: { width: number }) => d.width,
            widthUnits: 'pixels',
          }),
        );
      }
      const uranusNode = nodesById.get('planet-uranus');
      if (uranusNode) {
        const [ux, uy, uz] = uranusNode.scenePos;
        result.push(
          new PathLayer({
            id: 'uranus-rings',
            data: [
              { path: URANUS_RING.map(([dx, dy, dz]) => [ux + dx * 0.15, uy + dy, uz + dz + dx * 0.95]) },
            ],
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: [103, 232, 249, 115],
            getWidth: 1.2,
            widthUnits: 'pixels',
          }),
        );
      }

      // Render planetocentric moon orbit rings around the host planet when a moon or its host planet is selected
      const selectedObj = selectedObjectId ? objectsById.get(selectedObjectId) : undefined;
      const activeMoonParentId =
        selectedObj?.category === 'moon' ? selectedObj.parentId : selectedObj?.id;
      if (showOrbits && activeMoonParentId) {
        const parentScene = resolveParentScenePosition(
          activeMoonParentId,
          simTimeMs,
          liveMap,
          objectsById,
        );
        if (parentScene) {
          const moonRings = visibleObjects.flatMap((m) => {
            if (m.category !== 'moon' || m.parentId !== activeMoonParentId || !m.kepler || m.id === selectedObjectId) {
              return [];
            }
            const pts = sampleKeplerOrbitAu(m.kepler, simTimeMs, 48).map((p) => {
              const off = mapMoonOffsetToScene(p.x, p.y, p.z);
              return [
                parentScene[0] + off[0],
                parentScene[1] + off[1],
                parentScene[2] + off[2],
              ] as [number, number, number];
            });
            return [{ path: pts, color: [...hexToRgb(m.colorHex), 85] as [number, number, number, number] }];
          });
          if (moonRings.length > 0) {
            result.push(
              new PathLayer({
                id: 'selected-host-moon-orbits',
                data: moonRings,
                getPath: (d: { path: Array<[number, number, number]> }) => d.path,
                getColor: (d: { color: [number, number, number, number] }) => d.color,
                getWidth: 1,
                widthUnits: 'pixels',
              }),
            );
          }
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
        result.push(
          new PathLayer({
            id: 'selected-past-path',
            data: [{ path: past }],
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: [56, 189, 248, 225],
            getWidth: 2.5,
            widthUnits: 'pixels',
          }),
        );
      }
      if (future.length > 1) {
        result.push(
          new PathLayer({
            id: 'selected-future-path',
            data: [{ path: future }],
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: [52, 211, 153, 210],
            getWidth: 2.2,
            widthUnits: 'pixels',
          }),
        );
      }
    }

    if (
      activeScale === 'solar_system' &&
      selectedObjectId &&
      selectedObjectId !== 'planet-earth' &&
      selectedObjectId !== 'sol'
    ) {
      const targetNode = nodesById.get(selectedObjectId);
      const earthLive = liveMap.get('planet-earth');
      const earthObj = objectsById.get('planet-earth');
      const ePos = earthLive
        ? mapSolarAuToScene(earthLive.x, earthLive.y, earthLive.z, solarScaleMode)
        : earthObj?.kepler
          ? (() => {
              const eState = propagateKeplerianAu(earthObj.kepler, simTimeMs);
              return mapSolarAuToScene(eState.xAu, eState.yAu, eState.zAu, solarScaleMode);
            })()
          : null;
      if (ePos && targetNode) {
        result.push(
          new PathLayer({
            id: 'earth-target-range',
            data: [{ path: [ePos, targetNode.scenePos] }],
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: [250, 204, 21, 110],
            getWidth: 1.2,
            widthUnits: 'pixels',
          }),
        );
      }
    }

    if (graphicsPreset === 'cinematic') {
      const { halos, spikes } = buildStellarCoronaAndSpikes(renderedNodes);
      const deepClouds =
        activeScale === 'interstellar' || activeScale === 'extragalactic'
          ? buildDeepSkyVolumetricClouds(renderedNodes)
          : [];
      const allHalos = deepClouds.length > 0 ? [...deepClouds, ...halos] : halos;
      if (allHalos.length > 0) {
        result.push(
          new ScatterplotLayer({
            id: 'spaceengine-bloom-coronas',
            data: allHalos,
            radiusUnits: 'pixels',
            getPosition: (d: CloudParticlePoint) => d.position,
            getRadius: (d: CloudParticlePoint) => d.radiusPx,
            getFillColor: (d: CloudParticlePoint) => d.color,
            stroked: false,
            updateTriggers: {
              getPosition: [simTimeMs, activeScale, solarScaleMode],
            },
          }),
        );
      }
      const bhJets = activeScale === 'extragalactic' ? buildExtragalacticJetPaths(renderedNodes) : [];
      const allSpikes = bhJets.length > 0 ? [...spikes, ...bhJets] : spikes;
      if (allSpikes.length > 0) {
        result.push(
          new PathLayer({
            id: 'spaceengine-diffraction-spikes',
            data: allSpikes,
            getPath: (d: DiffractionSpikeSegment) => d.path,
            getColor: (d: DiffractionSpikeSegment) => d.color,
            getWidth: 1.1,
            widthUnits: 'pixels',
          }),
        );
      }
    }

    result.push(
      new ScatterplotLayer({
        id: 'space-objects-scatter',
        data: renderedNodes,
        pickable: true,
        radiusUnits: 'pixels',
        getPosition: (d: RenderedNode) => d.scenePos,
        getRadius: (d: RenderedNode) => d.radiusPx,
        getFillColor: (d: RenderedNode) => d.color,
        getLineColor: (d: RenderedNode) =>
          d.id === selectedObjectId ? [255, 255, 255, 255] : [15, 23, 42, 200],
        getLineWidth: (d: RenderedNode) => (d.id === selectedObjectId ? 2 : 1),
        lineWidthUnits: 'pixels',
        stroked: true,
        onHover: (info: { object?: RenderedNode; x: number; y: number }) => {
          if (info.object) {
            setHoverInfo({ x: info.x, y: info.y, node: info.object });
          } else {
            setHoverInfo(null);
          }
        },
        onClick: (info: { object?: RenderedNode }) => {
          if (info.object) {
            if (distanceMeasureMode && selectedObjectId && info.object.id !== selectedObjectId) {
              setDistanceMeasureTargetId(info.object.id);
            } else {
              selectObject(info.object.id);
            }
          }
        },
        updateTriggers: {
          getPosition: [simTimeMs, activeScale, selectedObjectId],
          getRadius: [selectedObjectId],
        },
      }),
    );

    if (showLabels) {
      const selectedObj = selectedObjectId ? objectsById.get(selectedObjectId) : undefined;
      const activeMoonParentId =
        selectedObj?.category === 'moon' ? selectedObj.parentId : selectedObj?.id;

      // Avoid crowding labels on dim interstellar stars or unexpanded moons
      const labeledNodes =
        activeScale === 'interstellar'
          ? renderedNodes.filter(
              (n) =>
                n.id === selectedObjectId ||
                n.object.category !== 'star' ||
                (n.object.magnitude ?? 5) < 1.5,
            )
          : activeScale === 'solar_system'
            ? renderedNodes.filter(
                (n) =>
                  n.object.category !== 'moon' ||
                  n.id === selectedObjectId ||
                  n.object.parentId === activeMoonParentId,
              )
            : renderedNodes;

      result.push(
        new TextLayer({
          id: 'space-objects-labels',
          data: labeledNodes,
          getPosition: (d: RenderedNode) => d.scenePos,
          getText: (d: RenderedNode) => d.object.name.replace(/\s*\(.*?\)\s*/g, ''),
          getSize: 10.5,
          getColor: (d: RenderedNode) =>
            d.id === selectedObjectId ? [248, 250, 252, 255] : [148, 163, 184, 210],
          getPixelOffset: [0, -13],
          fontFamily: "'IBM Plex Sans', Inter, system-ui, sans-serif",
          fontWeight: 600,
          billboard: true,
          updateTriggers: {
            getPosition: [simTimeMs, activeScale, selectedObjectId],
            getColor: [selectedObjectId],
          },
        }),
      );
    }

    if (activeScale === 'interstellar' || activeScale === 'extragalactic') {
      const rays = telescopePointings
        .filter((tp) => tp.scale === activeScale)
        .map((tp) => {
          const matchedTarget = tp.targetObjectId
            ? objectsById.get(tp.targetObjectId)
            : undefined;
          const pos =
            matchedTarget?.position ??
            equatorialToCartesian(tp.raDeg, tp.decDeg, activeScale === 'interstellar' ? 120 : 12);
          const endScene = mapDeepSpaceToScene(pos.x, pos.y, pos.z, activeScale);
          return {
            label: `${tp.telescopeId === 'probe-jwst' ? 'JWST' : 'HST'} → ${tp.constellation}`,
            path: [[0, 0, 0] as [number, number, number], endScene],
            endScene,
          };
        });

      if (rays.length > 0) {
        result.push(
          new PathLayer({
            id: 'telescope-pointing-rays',
            data: rays,
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: [232, 121, 249, 195],
            getWidth: 2,
            widthUnits: 'pixels',
          }),
        );
        result.push(
          new TextLayer({
            id: 'telescope-pointing-labels',
            data: rays,
            getPosition: (d: { endScene: [number, number, number] }) => d.endScene,
            getText: (d: { label: string }) => d.label,
            getSize: 10,
            getColor: [240, 171, 252, 235],
            getPixelOffset: [0, 12],
            fontFamily: "'JetBrains Mono', monospace",
            billboard: true,
          }),
        );
      }
    }

    if (activeHohmann) {
      const arcScene = activeHohmann.pointsAu.map((p) =>
        mapSolarAuToScene(p.x, p.y, p.z, solarScaleMode),
      );
      result.push(
        new PathLayer({
          id: 'hohmann-transfer-arc',
          data: [{ path: arcScene }],
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: [250, 204, 21, 235],
          getWidth: 2.6,
          widthUnits: 'pixels',
        }),
      );
    }

    if (activeScale === 'solar_system' && flybyEncounter) {
      const earthObj = objects.find((o) => o.id === 'planet-earth');
      const eState = earthObj?.kepler ? propagateKeplerianAu(earthObj.kepler, simTimeMs) : null;
      const ePos: [number, number, number] = eState
        ? mapSolarAuToScene(eState.xAu, eState.yAu, eState.zAu, solarScaleMode)
        : [110, 0, 0];
      const ldUnitScale = 22;
      const geoRadius = ldUnitScale * (42_164 / 384_400);
      const geoRing = buildCirclePath(geoRadius).map(
        ([dx, dy, dz]) => [ePos[0] + dx, ePos[1] + dy, ePos[2] + dz] as [number, number, number],
      );
      const lunarRing = buildCirclePath(ldUnitScale).map(
        ([dx, dy, dz]) => [ePos[0] + dx, ePos[1] + dy, ePos[2] + dz] as [number, number, number],
      );
      const flybyGeom = buildCloseFlybyEncounterPath(
        flybyEncounter.missDistanceLd,
        flybyEncounter.velocityKmS,
        flybyEncounter.approachIso,
      );
      const flybyScene = flybyGeom.pointsLd.map(
        (p) =>
          [
            ePos[0] + p.x * ldUnitScale,
            ePos[1] + p.y * ldUnitScale,
            ePos[2] + p.z * ldUnitScale,
          ] as [number, number, number],
      );
      const liveAst = interpolateFlybyPositionLd(flybyGeom, simTimeMs);
      const astPos: [number, number, number] = [
        ePos[0] + liveAst.x * ldUnitScale,
        ePos[1] + liveAst.y * ldUnitScale,
        ePos[2] + liveAst.z * ldUnitScale,
      ];

      result.push(
        new PathLayer({
          id: 'flyby-geo-ring',
          data: [{ path: geoRing }],
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: [34, 211, 238, 220],
          getWidth: 1.8,
          widthUnits: 'pixels',
        }),
      );
      result.push(
        new PathLayer({
          id: 'flyby-lunar-orbit-ring',
          data: [{ path: lunarRing }],
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: [148, 163, 184, 150],
          getWidth: 1.2,
          widthUnits: 'pixels',
        }),
      );
      result.push(
        new PathLayer({
          id: 'flyby-encounter-arc',
          data: [{ path: flybyScene }],
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: [244, 63, 94, 240],
          getWidth: 2.6,
          widthUnits: 'pixels',
        }),
      );
      result.push(
        new ScatterplotLayer({
          id: 'flyby-asteroid-marker',
          data: [{ position: astPos }],
          radiusUnits: 'pixels',
          getPosition: (d: { position: [number, number, number] }) => d.position,
          getRadius: 6,
          getFillColor: [251, 113, 133, 255],
          getLineColor: [255, 255, 255, 255],
          getLineWidth: 1.5,
          lineWidthUnits: 'pixels',
          stroked: true,
        }),
      );
    }

    if (distanceMeasureMode && selectedObjectId && distanceMeasureTargetId) {
      const nodeA = nodesById.get(selectedObjectId);
      const nodeB = nodesById.get(distanceMeasureTargetId);
      if (nodeA && nodeB && nodeA.id !== nodeB.id) {
        result.push(
          new PathLayer({
            id: 'distance-meter-ruler',
            data: [{ path: [nodeA.scenePos, nodeB.scenePos] }],
            getPath: (d: { path: Array<[number, number, number]> }) => d.path,
            getColor: [34, 211, 238, 240],
            getWidth: 2.5,
            widthUnits: 'pixels',
          }),
        );
      }
    }

    return result;
  }, [
    activeScale,
    objects,
    objectsById,
    nodesById,
    liveMap,
    showOrbits,
    showLabels,
    satelliteTrailLayer,
    selectedObjectId,
    selectedTrajectory,
    simTimeMs,
    renderedNodes,
    selectObject,
    telescopePointings,
    activeHohmann,
    flybyEncounter,
    slowEpochBucket,
    fireballsQuery.data,
    inFocusedExoSystem,
    focusedSystemPlanets,
    solarScaleMode,
    graphicsPreset,
    distanceMeasureMode,
    distanceMeasureTargetId,
    setDistanceMeasureTargetId,
  ]);

  // 3. ISOLATED PULSE LAYERS (only these layers update on pulsePhase ticks)
  const pulseLayers = useMemo<Layer[]>(() => {
    const result: Layer[] = [];
    if (activeScale === 'solar_system') {
      const hasSolarStorm = weather.some((w) => w.eventType === 'CME' || w.eventType === 'FLR');
      if (hasSolarStorm) {
        const cmeRadius = 12 + pulsePhase * 98;
        const cmeAlpha = Math.round((1 - pulsePhase) * 145);
        result.push(
          new ScatterplotLayer({
            id: 'donki-cme-shockwave',
            data: [{ position: [0, 0, 0] as [number, number, number] }],
            radiusUnits: 'pixels',
            getPosition: (d: { position: [number, number, number] }) => d.position,
            getRadius: cmeRadius,
            getFillColor: [0, 0, 0, 0],
            getLineColor: [251, 146, 60, cmeAlpha],
            getLineWidth: 1.6,
            lineWidthUnits: 'pixels',
            stroked: true,
            filled: false,
            updateTriggers: { getRadius: [pulsePhase], getLineColor: [pulsePhase] },
          }),
        );
      }
    }

    const selectedNode = selectedObjectId ? nodesById.get(selectedObjectId) : undefined;
    if (selectedNode) {
      const pulseRadius = selectedNode.radiusPx + 6 + pulsePhase * 12;
      const pulseAlpha = Math.round((1 - pulsePhase) * 210);
      result.push(
        new ScatterplotLayer({
          id: 'selected-live-pulse',
          data: [selectedNode],
          radiusUnits: 'pixels',
          getPosition: (d: RenderedNode) => d.scenePos,
          getRadius: pulseRadius,
          getFillColor: [0, 0, 0, 0],
          getLineColor: [34, 211, 238, pulseAlpha],
          getLineWidth: 1.8,
          lineWidthUnits: 'pixels',
          stroked: true,
          filled: false,
          updateTriggers: {
            getPosition: [simTimeMs, activeScale, selectedObjectId],
            getRadius: [pulsePhase, selectedObjectId],
            getLineColor: [pulsePhase],
          },
        }),
      );
    }
    return result;
  }, [selectedObjectId, nodesById, pulsePhase, simTimeMs, activeScale, weather]);

  const layers = useMemo(
    () => [...staticBackgroundLayers, ...dynamicLayers, ...pulseLayers],
    [staticBackgroundLayers, dynamicLayers, pulseLayers],
  );

  const view = useMemo(() => {
    if (activeScale === 'earth_orbit') {
      return new GlobeView({ id: 'globe', controller: true, resolution: 10 });
    }
    return new OrbitView({ id: 'orbit', controller: true, orbitAxis: 'Z' });
  }, [activeScale]);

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
                  : 'border-slate-800 bg-black text-slate-400 hover:text-white'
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
                  : 'border-slate-800 bg-black text-slate-400 hover:text-white'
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
                  : 'border-slate-800 bg-black text-slate-400 hover:text-white'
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
                  className="border border-slate-700 bg-black px-1.5 py-0.5 text-slate-300 hover:text-white"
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
                ZOOM INTO MILKY WAY &rarr;
              </button>
            )}

            {!inFocusedExoSystem && selectedObj?.id === 'sol' && activeScale === 'interstellar' && (
              <button
                type="button"
                data-testid="enter-sol-system-btn"
                onClick={() => setActiveScale('solar_system')}
                className="border border-amber-500/50 bg-amber-500/15 px-1.5 py-0.5 text-amber-200 hover:bg-amber-500/25"
              >
                ZOOM INTO SOL SYSTEM &rarr;
              </button>
            )}

            {!inFocusedExoSystem && diveCandidateHostId && (
              <button
                type="button"
                data-testid="enter-exo-system-btn"
                onClick={() => enterSolarSystem(diveCandidateHostId)}
                className="border border-emerald-500/50 bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300 hover:bg-emerald-500/25"
              >
                ZOOM INTO 3D SYSTEM →
              </button>
            )}

            <div className="ml-1 flex items-center gap-0.5 border-l border-slate-800 pl-1.5">
              <button
                type="button"
                aria-label="Zoom in viewport"
                data-testid="viewport-zoom-in"
                onClick={() => {
                  if (activeScale === 'earth_orbit') {
                    setGlobeViewState((v) => ({ ...v, zoom: Math.min(6, v.zoom + 0.6) }));
                  } else {
                    setOrbitViewState((v) => ({ ...v, zoom: Math.min(8, v.zoom + 0.7) }));
                  }
                }}
                className="border border-slate-800 bg-black px-1.5 py-0.5 text-slate-300 hover:border-cyan-500/50 hover:text-white"
              >
                +
              </button>
              <button
                type="button"
                aria-label="Zoom out viewport"
                data-testid="viewport-zoom-out"
                onClick={() => {
                  if (activeScale === 'earth_orbit') {
                    setGlobeViewState((v) => ({ ...v, zoom: Math.max(0.2, v.zoom - 0.6) }));
                  } else {
                    setOrbitViewState((v) => ({ ...v, zoom: Math.max(-3.5, v.zoom - 0.7) }));
                  }
                }}
                className="border border-slate-800 bg-black px-1.5 py-0.5 text-slate-300 hover:border-cyan-500/50 hover:text-white"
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
                  : 'border-slate-800 bg-black text-slate-400 hover:text-white'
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
                    : 'border-slate-800 bg-black text-slate-400 hover:text-white'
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
                  : 'border-slate-800 bg-black text-slate-400 hover:text-white'
              }`}
            >
              {graphicsPreset === 'cinematic' ? 'GFX: SPACEENGINE' : 'GFX: RADAR'}
            </button>
          </div>
        );
      })()}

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
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full border border-cyan-400" /> HORIZON CONE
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
                      : 'border-slate-800 bg-black text-slate-400 hover:text-white'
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
                  : 'border-slate-800 bg-black text-slate-400 hover:text-white'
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
                : 'border-slate-800 bg-black text-slate-500'
            }`}
          >
            {showSkyGrid ? 'RA/DEC + ECLIPTIC + MW ON' : 'SKY GRID OFF'}
          </button>
        )}
        <span className="text-slate-600">|</span>
        <span className="text-slate-400 tabular-nums">{renderedNodes.length} TRACKED</span>
      </div>
    </>
  );

  return (
    <div
      className="telemetry-grid-bg relative h-full w-full overflow-hidden bg-[#010308]"
      data-testid="space-viewport"
    >
      {webglOk ? (
        <DeckGL
          views={view}
          viewState={activeScale === 'earth_orbit' ? globeViewState : orbitViewState}
          onViewStateChange={(params) => {
            if (activeScale === 'earth_orbit') {
              setGlobeViewState(params.viewState as typeof INITIAL_GLOBE_VIEW_STATE);
            } else {
              setOrbitViewState(params.viewState as typeof INITIAL_ORBIT_VIEW_STATE);
            }
          }}
          layers={layers}
          getCursor={({ isHovering }) => (isHovering ? 'pointer' : 'grab')}
        />
      ) : (
        <div
          className="flex h-full w-full flex-col items-center justify-center p-8 text-center text-slate-300"
          data-testid="webgl-fallback"
        >
          <p className="font-mono text-xs font-semibold tracking-wider text-cyan-400 uppercase">
            WebGL Renderer Unavailable in Current Environment
          </p>
          <p className="mt-2 max-w-md text-xs text-slate-400">
            Observatory telemetry, search, object dossiers, and trajectory feeds remain active.
          </p>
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

      {/* Fireball Hover Tooltip */}
      {fireballHover && (
        <div
          className="telemetry-panel pointer-events-none absolute z-30 border-orange-500/50 px-2.5 py-2 text-xs shadow-2xl"
          style={{ left: fireballHover.x + 14, top: fireballHover.y + 14 }}
        >
          <div className="font-semibold text-orange-300">CNEOS Atmospheric Bolide</div>
          <div className="mt-0.5 font-mono text-[10px] text-slate-300 tabular-nums">
            {fireballHover.dateUtc} UTC • {fireballHover.impactEnergyKt} kt
            {fireballHover.velocityKmS ? ` • ${fireballHover.velocityKmS} km/s` : ''}
          </div>
        </div>
      )}
    </div>
  );
};

export default SpaceViewport;
