import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  Radio,
  Sun,
  Users,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  AU_IN_KM,
  BASELINE_SPACE_OBJECTS,
  PLANETARY_SURFACE_LANDMARKS,
  computeCosmologySnapshot,
  computeTargetAltitudeCurve,
  formatLightTimeFromKm,
  getBodyInteriorProfile,
  interpolateTrajectory,
  propagateKeplerianAu,
  propagateTleAt,
  resolveObjectHeliocentricAu,
  type SpaceObject,
  type TrajectoryResponse,
} from '@helios/astro-core';
import { ExoplanetSystemOrrery } from './ExoplanetSystemOrrery.js';
import {
  useLaunchesAndCrew,
  useObjectCaptures,
  useObjectDossier,
  useObjectMedia,
  useSolarLive,
  useTelescopePointing,
} from '../state/apiHooks.js';
import { clockStore } from '../state/clockStore.js';
import { useCityStore } from '../state/cityStore.js';
import { useUiStore, type DossierTab } from '../state/uiStore.js';
import { useWatchlistStore } from '../state/watchlistStore.js';
import { ObjectVisualCard } from './ObjectVisualCard.js';
import { playPulsarSound } from '../utils/audioSonification.js';

interface ObjectDossierDrawerProps {
  trajectory?: TrajectoryResponse;
  objects?: SpaceObject[];
}

const TABS: Array<{ id: DossierTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'media', label: 'Media' },
  { id: 'provenance', label: 'Source' },
];

const BASELINE_LOOKUP = new Map(BASELINE_SPACE_OBJECTS.map((o) => [o.id, o]));

export const ObjectDossierDrawer: React.FC<ObjectDossierDrawerProps> = ({
  trajectory,
  objects = BASELINE_SPACE_OBJECTS,
}) => {
  const selectedObjectId = useUiStore((s) => s.selectedObjectId);
  const trackedObjectId = useUiStore((s) => s.trackedObjectId);
  const dossierTab = useUiStore((s) => s.dossierTab);
  const selectObject = useUiStore((s) => s.selectObject);
  const setTrackedObjectId = useUiStore((s) => s.setTrackedObjectId);
  const openCompareWith = useUiStore((s) => s.openCompareWith);
  const setDossierTab = useUiStore((s) => s.setDossierTab);
  const requestFocusZoom = useUiStore((s) => s.requestFocusZoom);
  const requestFlyTo = useUiStore((s) => s.requestFlyTo);
  const enterSolarSystem = useUiStore((s) => s.enterSolarSystem);
  const setActiveScale = useUiStore((s) => s.setActiveScale);
  const standHere = useUiStore((s) => s.standHere);
  const cutawayMode = useUiStore((s) => s.cutawayMode);
  const toggleCutawayMode = useUiStore((s) => s.toggleCutawayMode);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const pinnedIds = useWatchlistStore((s) => s.pinnedIds);
  const togglePin = useWatchlistStore((s) => s.togglePin);

  const dossier = useObjectDossier(selectedObjectId);
  // Fetch NASA imagery & spacecraft observations immediately on click
  const media = useObjectMedia(selectedObjectId, Boolean(selectedObjectId));
  const captures = useObjectCaptures(selectedObjectId, Boolean(selectedObjectId));
  const isCrewStation = selectedObjectId === 'sat-iss' || selectedObjectId === 'sat-tiangong';
  const launchesCrew = useLaunchesAndCrew(isCrewStation);
  const pointingQuery = useTelescopePointing();
  const isSolarTarget =
    selectedObjectId === 'sol' ||
    selectedObjectId === 'probe-psp' ||
    selectedObjectId === 'probe-aditya-l1';
  const solarLive = useSolarLive(isSolarTarget);
  const cities = useCityStore((s) => s.cities);
  const activeCityId = useCityStore((s) => s.activeCityId);
  const activeCity = cities.find((c) => c.id === activeCityId) ?? cities[0];

  const [simTimeMs, setSimTimeMs] = useState(() => clockStore.getSnapshot().timeMs);
  const [clockState, setClockState] = useState(() => clockStore.getSnapshot());
  const [pingStation, setPingStation] = useState<'Goldstone' | 'Madrid' | 'Canberra'>('Goldstone');
  const [pingProgress, setPingProgress] = useState<number | null>(null);
  const [pingStartedAt, setPingStartedAt] = useState<number>(0);
  const [pulsarPlaying, setPulsarPlaying] = useState(false);
  const [selectedInteriorLayerId, setSelectedInteriorLayerId] = useState<string | null>(null);
  const stopAudioRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    setSelectedInteriorLayerId(null);
  }, [selectedObjectId]);

  useEffect(() => {
    setPingProgress(null);
    stopAudioRef.current?.();
    stopAudioRef.current = null;
    setPulsarPlaying(false);
  }, [selectedObjectId]);

  useEffect(() => () => stopAudioRef.current?.(), []);

  useEffect(() => {
    if (pingProgress === null) return;
    const timer = setInterval(() => {
      const elapsedSec = (Date.now() - pingStartedAt) / 1000;
      const pct = Math.min(100, Math.round((elapsedSec / 3.2) * 100));
      setPingProgress(pct);
      if (pct >= 100) clearInterval(timer);
    }, 80);
    return () => clearInterval(timer);
  }, [pingProgress, pingStartedAt]);

  const altitudeCurve = useMemo(() => {
    if (!dossier.data?.object) return [];
    const o = dossier.data.object;
    const isSkyTarget =
      o.category === 'planet' ||
      o.id === 'moon' ||
      o.id === 'moon-luna' ||
      o.category === 'constellation' ||
      o.category === 'star' ||
      o.category === 'galaxy' ||
      o.category === 'deep_sky';
    if (!isSkyTarget) return [];
    return computeTargetAltitudeCurve(
      { id: o.id, raDeg: o.raDeg, decDeg: o.decDeg },
      activeCity?.lat ?? 12.9716,
      activeCity?.lon ?? 77.5946,
      simTimeMs,
    );
  }, [dossier.data?.object, activeCity?.lat, activeCity?.lon, simTimeMs]);

  useEffect(() => {
    const unsubState = clockStore.subscribeState(() => {
      setClockState(clockStore.getSnapshot());
    });
    let last = 0;
    const unsubTime = clockStore.subscribeTime((t) => {
      const now = performance.now();
      if (now - last >= 100) {
        last = now;
        setSimTimeMs(t);
      }
    });
    return () => {
      unsubState();
      unsubTime();
    };
  }, []);

  if (!selectedObjectId || !dossier.data?.object) return null;

  const obj = dossier.data.object;
  const activeDsn = dossier.data.activeDsnLinks;
  const activePointing = (pointingQuery.data?.items ?? []).find((p) => p.telescopeId === obj.id);
  const isTracked = trackedObjectId === obj.id;
  const isPinned = pinnedIds.includes(obj.id);

  let liveCoordsText = 'Catalog Position';
  let liveSpeedText: string | null = null;
  let lightTimeText: string | null = null;
  let distanceEarthText: string | null = null;
  let distanceSunText: string | null = null;
  let rtltDistKm: number | null = null;

  const earthObj = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'planet-earth');
  const earthState = earthObj?.kepler ? propagateKeplerianAu(earthObj.kepler, simTimeMs) : null;

  if (obj.tle) {
    const sat = propagateTleAt(obj.tle, simTimeMs);
    if (sat) {
      liveCoordsText = `${sat.latDeg.toFixed(4)}° LAT, ${sat.lonDeg.toFixed(4)}° LON`;
      distanceEarthText = `${sat.altKm.toFixed(2)} km ALT`;
      rtltDistKm = sat.altKm;
      liveSpeedText = `${sat.speedKmS.toFixed(3)} km/s (${Math.round(sat.speedKmS * 3600).toLocaleString()} km/h)`;
      lightTimeText = formatLightTimeFromKm(sat.altKm);
    }
  } else if (obj.category === 'moon' && obj.parentId && obj.kepler) {
    const lookup = new Map(BASELINE_LOOKUP);
    for (const item of objects) lookup.set(item.id, item);
    lookup.set(obj.id, obj);
    const resolved = resolveObjectHeliocentricAu(obj, lookup, simTimeMs);
    if (resolved) {
      liveCoordsText = `(${resolved.xAu.toFixed(6)}, ${resolved.yAu.toFixed(6)}, ${resolved.zAu.toFixed(6)}) AU`;
      if (resolved.speedKmS !== null) {
        liveSpeedText = `${resolved.speedKmS.toFixed(3)} km/s (${Math.round(resolved.speedKmS * 3600).toLocaleString()} km/h)`;
      }
      distanceSunText = `${resolved.distanceSunAu.toFixed(6)} AU`;
      if (earthState) {
        const distEarthKm =
          Math.hypot(resolved.xAu - earthState.xAu, resolved.yAu - earthState.yAu, resolved.zAu - earthState.zAu) *
          AU_IN_KM;
        rtltDistKm = distEarthKm;
        distanceEarthText = `${Math.round(distEarthKm).toLocaleString()} km`;
        lightTimeText = formatLightTimeFromKm(distEarthKm);
      }
    }
  } else if (trajectory && trajectory.points.length > 1) {
    const pt = interpolateTrajectory(trajectory.points, simTimeMs);
    if (pt) {
      const rAu = Math.hypot(pt.x, pt.y, pt.z);
      liveCoordsText = `(${pt.x.toFixed(6)}, ${pt.y.toFixed(6)}, ${pt.z.toFixed(6)}) ${trajectory.unit.toUpperCase()}`;
      if (trajectory.unit === 'au') {
        distanceSunText = `${rAu.toFixed(6)} AU`;
        if (earthState) {
          const distEarthKm =
            Math.hypot(pt.x - earthState.xAu, pt.y - earthState.yAu, pt.z - earthState.zAu) *
            AU_IN_KM;
          rtltDistKm = distEarthKm;
          distanceEarthText = `${Math.round(distEarthKm).toLocaleString()} km`;
          lightTimeText = formatLightTimeFromKm(distEarthKm);
        } else {
          lightTimeText = formatLightTimeFromKm(rAu * AU_IN_KM);
        }
      }
      if (pt.vx !== undefined && pt.vy !== undefined && pt.vz !== undefined) {
        const speedAuDay = Math.hypot(pt.vx, pt.vy, pt.vz);
        const speedKmS = (speedAuDay * AU_IN_KM) / 86_400;
        liveSpeedText = `${speedKmS.toFixed(3)} km/s (${Math.round(speedKmS * 3600).toLocaleString()} km/h)`;
      }
    }
  } else if (obj.kepler) {
    const st = propagateKeplerianAu(obj.kepler, simTimeMs);
    liveCoordsText = `(${st.xAu.toFixed(6)}, ${st.yAu.toFixed(6)}, ${st.zAu.toFixed(6)}) AU`;
    liveSpeedText = `${st.speedKmS.toFixed(3)} km/s (${Math.round(st.speedKmS * 3600).toLocaleString()} km/h)`;
    distanceSunText = `${st.distanceSunAu.toFixed(6)} AU`;
    if (earthState && obj.id !== 'planet-earth') {
      const distEarthKm =
        Math.hypot(st.xAu - earthState.xAu, st.yAu - earthState.yAu, st.zAu - earthState.zAu) *
        AU_IN_KM;
      rtltDistKm = distEarthKm;
      distanceEarthText = `${Math.round(distEarthKm).toLocaleString()} km`;
      lightTimeText = formatLightTimeFromKm(distEarthKm);
    } else {
      lightTimeText = formatLightTimeFromKm(st.distanceSunAu * AU_IN_KM);
    }
  } else if (obj.position) {
    liveCoordsText = `(${obj.position.x.toFixed(3)}, ${obj.position.y.toFixed(3)}, ${obj.position.z.toFixed(3)}) ${obj.position.unit.toUpperCase()}`;
    if (obj.position.unit === 'au') {
      const rAu = Math.hypot(obj.position.x, obj.position.y, obj.position.z);
      distanceSunText = `${rAu.toFixed(4)} AU`;
      const speedMetric =
        typeof obj.metrics.speedKmS === 'number' ? obj.metrics.speedKmS : null;
      if (speedMetric !== null) {
        liveSpeedText = `${speedMetric.toFixed(3)} km/s (${Math.round(speedMetric * 3600).toLocaleString()} km/h)`;
      }
      if (earthState) {
        const distEarthKm =
          Math.hypot(
            obj.position.x - earthState.xAu,
            obj.position.y - earthState.yAu,
            obj.position.z - earthState.zAu,
          ) * AU_IN_KM;
        rtltDistKm = distEarthKm;
        distanceEarthText = `${Math.round(distEarthKm).toLocaleString()} km`;
        lightTimeText = formatLightTimeFromKm(distEarthKm);
      } else {
        lightTimeText = formatLightTimeFromKm(rAu * AU_IN_KM);
      }
    } else if (obj.position.unit === 'pc') {
      const distPc =
        typeof obj.distancePc === 'number'
          ? obj.distancePc
          : Math.hypot(obj.position.x, obj.position.y, obj.position.z);
      const distLy = distPc * 3.26156;
      distanceEarthText =
        distLy >= 1_000_000
          ? `${(distPc / 1_000_000).toFixed(2)} Mpc (${(distLy / 1_000_000).toFixed(2)} Mly)`
          : distLy >= 1000
            ? `${(distPc / 1000).toFixed(2)} kpc (${(distLy / 1000).toFixed(1)} kly)`
            : `${distPc.toFixed(2)} pc (${distLy.toFixed(2)} ly)`;
      lightTimeText =
        distLy >= 1_000_000
          ? `${(distLy / 1_000_000).toFixed(2)} million years`
          : distLy >= 1000
            ? `${(distLy / 1000).toFixed(1)} thousand years`
            : `${distLy.toFixed(2)} years`;
    }
  }

  return (
    <aside
      aria-label="Object dossier"
      data-testid="object-dossier"
      className="se-hud-panel pointer-events-auto z-20 flex flex-col overflow-hidden md:my-2.5 md:mr-2.5 md:h-[calc(100%-1.25rem)] md:w-96 max-md:fixed max-md:inset-x-0 max-md:bottom-14 max-md:max-h-[54vh] max-md:border-t max-md:border-l-0"
    >
      {/* Instrument Header */}
      <div className="border-b border-slate-800/90 px-3.5 pt-3 pb-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-slate-100">{obj.name}</h2>
            <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400 uppercase">
              {[obj.agency, obj.category.replace('_', ' '), obj.designation]
                .filter(Boolean)
                .join(' // ')}
            </div>
          </div>

          <button
            type="button"
            onClick={() => selectObject(null)}
            aria-label="Close dossier"
            className="p-1 text-slate-500 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Hairline Command Strip */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1 font-mono text-[10px]">
          <button
            type="button"
            onClick={() => setTrackedObjectId(isTracked ? null : obj.id)}
            className={`border px-2 py-0.5 transition ${isTracked
              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
              : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
              }`}
          >
            {isTracked ? 'LOCKED' : 'TRACK'}
          </button>
          <button
            type="button"
            onClick={() => togglePin(obj.id)}
            className={`border px-2 py-0.5 transition ${isPinned
              ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
              : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
              }`}
          >
            {isPinned ? 'PINNED' : 'PIN'}
          </button>
          <button
            type="button"
            onClick={() => openCompareWith(obj.id)}
            className="border border-slate-800 bg-slate-950 px-2 py-0.5 text-slate-400 transition hover:text-white"
          >
            COMPARE
          </button>
          <button
            type="button"
            data-testid="fly-to-object-btn"
            onClick={() => requestFlyTo(obj.id)}
            className="border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 text-cyan-200 transition hover:bg-cyan-500/20"
          >
            FLY TO
          </button>
          {(() => {
            const matchesCoords = (a: SpaceObject, b: SpaceObject) =>
              a.raDeg !== undefined &&
              b.raDeg !== undefined &&
              a.decDeg !== undefined &&
              b.decDeg !== undefined &&
              Math.abs(a.raDeg - b.raDeg) < 0.01 &&
              Math.abs(a.decDeg - b.decDeg) < 0.01;
            const exoHostId =
              obj.category === 'exoplanet'
                ? (obj.parentId ??
                  objects.find((o) => o.category === 'star' && matchesCoords(o, obj))?.id ??
                  null)
                : null;
            const hasExoChildren =
              obj.category === 'star' &&
              objects.some(
                (o) => o.category === 'exoplanet' && (o.parentId === obj.id || matchesCoords(o, obj)),
              );
            const hasGalaxyChildren =
              obj.category === 'galaxy' &&
              (obj.id === 'gal-milky-way' || objects.some((o) => o.parentId === obj.id));
            const hasMoons =
              obj.category === 'moon' ||
              objects.some((o) => o.category === 'moon' && o.parentId === obj.id);
            const canFlyIntoSystem =
              hasMoons || obj.id === 'sol' || hasGalaxyChildren || Boolean(exoHostId) || hasExoChildren;
            if (!canFlyIntoSystem) return null;
            return (
              <button
                type="button"
                onClick={() => {
                  if (obj.id === 'gal-milky-way') {
                    setActiveScale('interstellar');
                  } else if (hasGalaxyChildren) {
                    enterSolarSystem(obj.id);
                  } else if (obj.id === 'sol') {
                    setActiveScale('solar_system');
                  } else if (exoHostId) {
                    enterSolarSystem(exoHostId);
                  } else if (hasExoChildren) {
                    enterSolarSystem(obj.id);
                  } else {
                    const targetSysId = obj.parentId ?? obj.id;
                    requestFocusZoom(targetSysId, 3.2);
                    requestFlyTo(targetSysId);
                  }
                }}
                data-testid="focus-system-btn"
                className="inline-flex items-center gap-1 border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-emerald-300 transition hover:bg-emerald-500/20"
              >
                <ZoomIn className="h-2.5 w-2.5" /> FLY INTO SYSTEM
              </button>
            );
          })()}
          {(obj.category === 'planet' ||
            obj.category === 'moon' ||
            obj.category === 'dwarf_planet') && (
            <button
              type="button"
              data-testid="dossier-stand-here-btn"
              onClick={() => {
                if (obj.id === 'planet-earth') {
                  standHere(null);
                  return;
                }
                const firstSite = (PLANETARY_SURFACE_LANDMARKS[obj.id] ?? [])[0];
                standHere({
                  bodyId: obj.id,
                  label: firstSite ? `${obj.name} · ${firstSite.name}` : obj.name,
                  latDeg: firstSite?.latDeg ?? 18.0,
                  lonDeg: firstSite?.lonDeg ?? 0.0,
                });
              }}
              className="border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-sky-200 transition hover:bg-sky-500/20"
            >
              STAND HERE
            </button>
          )}
          {obj.parentId && (
            <button
              type="button"
              onClick={() => selectObject(obj.parentId as string)}
              className="border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 text-cyan-300 transition hover:bg-cyan-500/20"
            >
              HOST
            </button>
          )}
          {(typeof obj.metrics.spinFrequencyHz === 'number' ||
            typeof obj.metrics.spinPeriodMs === 'number' ||
            obj.id === 'ds-crab-pulsar' ||
            obj.id === 'ds-vela-pulsar' ||
            obj.id === 'ds-magnetar-sgr1806') && (
              <button
                type="button"
                data-testid="listen-pulsar-btn"
                onClick={() => {
                  if (pulsarPlaying) {
                    stopAudioRef.current?.();
                    stopAudioRef.current = null;
                    setPulsarPlaying(false);
                  } else {
                    const freq =
                      typeof obj.metrics.spinFrequencyHz === 'number'
                        ? obj.metrics.spinFrequencyHz
                        : typeof obj.metrics.spinPeriodMs === 'number' && obj.metrics.spinPeriodMs > 0
                          ? Math.min(44, 1000 / obj.metrics.spinPeriodMs)
                          : 11.2;
                    setPulsarPlaying(true);
                    stopAudioRef.current = playPulsarSound(freq, 4, () => {
                      stopAudioRef.current = null;
                      setPulsarPlaying(false);
                    });
                  }
                }}
                className={`inline-flex items-center gap-1 border px-2 py-0.5 transition ${pulsarPlaying
                  ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                  : 'border-violet-500/40 bg-violet-500/10 text-violet-300 hover:bg-violet-500/20'
                  }`}
              >
                {pulsarPlaying ? (
                  <>
                    <VolumeX className="h-2.5 w-2.5" /> STOP
                  </>
                ) : (
                  <>
                    <Volume2 className="h-2.5 w-2.5" /> SONIFY
                  </>
                )}
              </button>
            )}
        </div>

        {/* Flat Underline Tabs */}
        <div className="mt-2.5 flex border-t border-slate-800/70 font-mono text-[10px] uppercase">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setDossierTab(t.id)}
              className={`flex-1 border-b-2 py-2 transition ${dossierTab === t.id
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent text-slate-500 hover:text-slate-300'
                }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5 text-xs">
        {dossierTab === 'overview' && (
          <div className="space-y-3">
            <ObjectVisualCard
              key={obj.id}
              object={obj}
              mediaItems={media.data?.items ?? []}
              isLoadingMedia={media.isLoading}
              onOpenGallery={() => setDossierTab('media')}
            />

            {(captures.data?.items.length ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => setDossierTab('media')}
                className="flex w-full items-center justify-between border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1.5 font-mono text-[10px] text-cyan-300 transition hover:bg-cyan-500/20"
              >
                <span>PHOTOS COLLECTED BY THIS CRAFT ({captures.data?.items.length})</span>
                <span>VIEW &rarr;</span>
              </button>
            )}

            <p className="leading-relaxed text-slate-300">{obj.summary}</p>

            {/* Live State Readout Sheet */}
            <div
              className="border border-slate-800 bg-[#04070d]"
              data-testid="live-location-telemetry"
            >
              <div className="flex items-center justify-between border-b border-slate-800 px-2.5 py-1.5 font-mono text-[10px]">
                <span className="font-semibold text-cyan-400 uppercase">
                  Live Location &amp; Movement
                </span>
                <span className={clockState.playing ? 'text-emerald-400' : 'text-amber-400'}>
                  {clockState.playing ? 'UPDATING' : 'PAUSED'}
                </span>
              </div>
              <dl className="divide-y divide-slate-800/60 font-mono text-[11px] tabular-nums">
                <div className="px-2.5 py-1.5">
                  <dt className="text-[9px] text-slate-500 uppercase">State Vector</dt>
                  <dd className="text-slate-100">{liveCoordsText}</dd>
                </div>
                {distanceEarthText && (
                  <div className="flex justify-between px-2.5 py-1.5">
                    <dt className="text-slate-500">From Earth:</dt>
                    <dd className="text-slate-200">{distanceEarthText}</dd>
                  </div>
                )}
                {distanceSunText && (
                  <div className="flex justify-between px-2.5 py-1.5">
                    <dt className="text-slate-500">From Sun:</dt>
                    <dd className="text-slate-200">{distanceSunText}</dd>
                  </div>
                )}
                {liveSpeedText && (
                  <div className="flex justify-between px-2.5 py-1.5">
                    <dt className="text-slate-500">Velocity:</dt>
                    <dd className="text-slate-200">{liveSpeedText}</dd>
                  </div>
                )}
                {lightTimeText && (
                  <div className="flex justify-between px-2.5 py-1.5">
                    <dt className="text-slate-500">Light-Time:</dt>
                    <dd className="text-slate-200">{lightTimeText}</dd>
                  </div>
                )}
              </dl>
            </div>

            {/* Interactive DSN Round-Trip Light-Time (RTLT) Radio Ping Simulator */}
            {rtltDistKm !== null && (
              <div
                className="border border-slate-800 bg-[#04070d] p-2.5 font-mono text-[10px]"
                data-testid="rtlt-ping-simulator"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-cyan-300 uppercase">
                    <Radio className="h-3.5 w-3.5" /> DSN Radio Ping (RTLT)
                  </span>
                  <select
                    aria-label="DSN ping station"
                    value={pingStation}
                    onChange={(e) =>
                      setPingStation(e.target.value as 'Goldstone' | 'Madrid' | 'Canberra')
                    }
                    className="border border-slate-700 bg-black px-1.5 py-0.5 text-[9px] text-slate-200 outline-none"
                  >
                    <option value="Goldstone">Goldstone (GDSCC)</option>
                    <option value="Madrid">Madrid (MDSCC)</option>
                    <option value="Canberra">Canberra (CDSCC)</option>
                  </select>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-slate-300 tabular-nums">
                  <span>Two-Way RTLT: {formatLightTimeFromKm(rtltDistKm * 2)}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPingStartedAt(Date.now());
                      setPingProgress(5);
                    }}
                    className="border border-cyan-500/45 bg-cyan-500/15 px-2 py-0.5 text-[9px] text-cyan-300 hover:bg-cyan-500/25"
                  >
                    SEND DSN PING
                  </button>
                </div>
                {pingProgress !== null && (
                  <div className="mt-2 space-y-1">
                    <div className="h-1.5 w-full overflow-hidden bg-slate-900">
                      <div
                        className="h-full bg-emerald-400 transition-all duration-75"
                        style={{ width: `${pingProgress}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[9px] text-emerald-300">
                      <span>
                        {pingProgress < 50
                          ? `Outbound beam ${pingStation} → ${obj.name.split(' ')[0]}`
                          : pingProgress < 100
                            ? `Echo returning → ${pingStation}`
                            : `ACK RECEIVED (${formatLightTimeFromKm(rtltDistKm * 2)} RTLT)`}
                      </span>
                      <span>{pingProgress}%</span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Live Solar Observatory Drawer (NOAA SWPC X-Ray + Solar Wind + IMF Bz + SDO EUV) */}
            {isSolarTarget && solarLive.data && (
              <div
                className="border border-amber-500/40 bg-amber-500/5 p-2.5 font-mono text-[10px]"
                data-testid="solar-live-drawer"
              >
                <div className="flex items-center justify-between border-b border-amber-500/25 pb-1.5">
                  <span className="flex items-center gap-1.5 font-bold text-amber-300 uppercase">
                    <Sun className="h-3.5 w-3.5" /> Solar Live Telemetry (SWPC / SDO)
                  </span>
                  <span className="text-rose-300">{solarLive.data.xrayClass}</span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-1.5 tabular-nums">
                  <div>
                    <div className="text-[8px] text-slate-500 uppercase">Solar Wind</div>
                    <div className="text-slate-100">{solarLive.data.solarWindSpeedKmS} km/s</div>
                  </div>
                  <div>
                    <div className="text-[8px] text-slate-500 uppercase">IMF Bz</div>
                    <div
                      className={
                        solarLive.data.imfBzNt <= -4 ? 'font-bold text-emerald-300' : 'text-slate-100'
                      }
                    >
                      {solarLive.data.imfBzNt} nT
                    </div>
                  </div>
                  <div>
                    <div className="text-[8px] text-slate-500 uppercase">Kp Index</div>
                    <div className="text-cyan-300">{solarLive.data.kpIndex}</div>
                  </div>
                </div>
                <div className="mt-1.5 text-[9px] text-amber-200">{solarLive.data.auroraAlertLabel}</div>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {solarLive.data.sdoEuvImages.map((img) => (
                    <div key={img.wavelength} className="border border-slate-800 bg-black p-1">
                      <img
                        src={img.imageUrl}
                        alt={img.label}
                        referrerPolicy="no-referrer"
                        className="h-16 w-full object-cover"
                      />
                      <div className="mt-0.5 truncate text-[8px] text-amber-300">
                        SDO {img.wavelength}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(obj.category === 'exoplanet' || obj.id === 'star-proxima') && (
              <ExoplanetSystemOrrery
                object={obj}
                objects={objects}
                simTimeMs={simTimeMs}
                onSelectObject={selectObject}
              />
            )}

            {/* Tonight's Target Altitude Curve (18:00 -> 06:00 Local) */}
            {altitudeCurve.length > 0 && (
              <div
                className="border border-slate-800 bg-[#04070d] p-2.5 font-mono text-[10px]"
                data-testid="target-altitude-curve"
              >
                <div className="flex items-center justify-between text-[9px] text-slate-400 uppercase">
                  <span>Tonight&apos;s Altitude Curve ({activeCity?.label ?? 'City'})</span>
                  <span className="text-emerald-300">
                    Peak {Math.max(...altitudeCurve.map((p) => p.altitudeDeg)).toFixed(0)}°
                  </span>
                </div>
                <svg viewBox="0 0 260 66" className="mt-1.5 h-16 w-full bg-black">
                  <line x1="0" y1="54" x2="260" y2="54" stroke="#334155" strokeWidth="0.7" />
                  <polyline
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="1.6"
                    points={altitudeCurve
                      .map((p, idx) => {
                        const x = 10 + (idx / 12) * 240;
                        const y = 54 - (Math.max(-10, p.altitudeDeg) / 90) * 46;
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ')}
                  />
                  <text x="6" y="64" fill="#64748b" fontSize="7">
                    18:00
                  </text>
                  <text x="122" y="64" fill="#64748b" fontSize="7">
                    00:00
                  </text>
                  <text x="234" y="64" fill="#64748b" fontSize="7">
                    06:00
                  </text>
                </svg>
              </div>
            )}

            {/* Active Telescope Observing Target (STScI Feed) */}
            {activePointing && (
              <div
                className="border border-fuchsia-500/35 bg-fuchsia-500/10 px-2.5 py-2 font-mono text-[11px]"
                data-testid="telescope-live-pointing"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-fuchsia-300 uppercase">
                    CURRENT OBSERVING TARGET
                  </span>
                  <span className="text-[9px] text-fuchsia-200">{activePointing.instrument}</span>
                </div>
                <div className="mt-1 font-sans text-xs font-semibold text-slate-100">
                  {activePointing.targetName}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-300">
                  {activePointing.constellation} • RA {activePointing.raDeg}° DEC{' '}
                  {activePointing.decDeg}° • {activePointing.distanceLabel}
                </div>
                <div className="mt-1 font-sans text-[11px] text-slate-400">
                  {activePointing.programTitle}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    selectObject(activePointing.targetObjectId ?? obj.id, activePointing.scale)
                  }
                  className="mt-2 w-full border border-fuchsia-400/50 bg-fuchsia-500/15 py-1 text-[10px] text-fuchsia-200 hover:bg-fuchsia-500/25"
                >
                  VIEW POINTING RAY IN 3D
                </button>
              </div>
            )}

            {/* Crew-Linked Station Roster (ISS / Tiangong) */}
            {(obj.id === 'sat-iss' || obj.id === 'sat-tiangong') && (
              <div
                data-testid="station-live-crew-card"
                className="border border-cyan-500/30 bg-cyan-500/5 px-2.5 py-2 font-mono text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-cyan-300 uppercase">
                    <Users className="h-3.5 w-3.5" /> Live Orbital Crew
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveView('launches')}
                    className="border border-cyan-500/40 bg-black/60 px-1.5 py-0.5 text-[9px] text-cyan-300 hover:bg-cyan-500/20"
                  >
                    CREW CONSOLE
                  </button>
                </div>
                {(() => {
                  const targetStation = obj.id === 'sat-iss' ? 'iss' : 'tiangong';
                  const crewMembers = (launchesCrew.data?.astronauts ?? []).filter((a) =>
                    (a.craft ?? '').toLowerCase().includes(targetStation),
                  );
                  if (launchesCrew.isLoading) {
                    return (
                      <div className="mt-1.5 text-[10px] text-slate-400">
                        Querying onboard expedition roster...
                      </div>
                    );
                  }
                  if (crewMembers.length === 0) {
                    return (
                      <div className="mt-1.5 text-[10px] text-slate-400">
                        Open Crew Console for current orbital manifest.
                      </div>
                    );
                  }
                  return (
                    <div className="mt-2 space-y-1">
                      {crewMembers.map((member) => (
                        <div
                          key={`${member.name}-${member.craft}`}
                          className="flex items-center justify-between gap-2 border border-slate-800/80 bg-black/70 px-2 py-1 text-[10px]"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-sans font-medium text-slate-100">
                              {member.name}
                            </div>
                            <div className="truncate text-[9px] text-slate-400">
                              {member.role ?? 'Flight Engineer'}
                            </div>
                          </div>
                          <span className="shrink-0 border border-slate-700 px-1 py-0.5 text-[9px] text-cyan-300">
                            {member.agency ?? 'Crew'}
                          </span>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Extragalactic Cosmology & Lookback Time */}
            {obj.scale === 'extragalactic' &&
              obj.distancePc !== undefined &&
              (() => {
                const explicitZ =
                  typeof obj.metrics.redshift === 'number'
                    ? obj.metrics.redshift
                    : typeof obj.metrics.redshiftZ === 'number'
                      ? obj.metrics.redshiftZ
                      : undefined;
                const cosmo = computeCosmologySnapshot(obj.distancePc, explicitZ);
                return (
                  <div
                    data-testid="cosmology-metrics-card"
                    className="border border-purple-500/30 bg-purple-500/5 px-2.5 py-2 font-mono text-[11px]"
                  >
                    <div className="font-semibold text-purple-300 uppercase">
                      COSMOLOGY &amp; LOOKBACK TIME
                    </div>
                    <dl className="mt-1.5 divide-y divide-slate-800/60 tabular-nums">
                      <div className="flex justify-between py-1">
                        <dt className="text-slate-500">Luminosity Distance</dt>
                        <dd className="text-slate-100">
                          {cosmo.distanceMly >= 1
                            ? `${(obj.distancePc / 1_000_000).toFixed(2)} Mpc (${cosmo.distanceMly.toFixed(1)} Mly)`
                            : `${(obj.distancePc / 1000).toFixed(1)} kpc (${(cosmo.distanceMly * 1000).toFixed(1)} kly)`}
                        </dd>
                      </div>
                      <div className="flex justify-between py-1">
                        <dt className="text-slate-500">Lookback Time</dt>
                        <dd className="text-cyan-300">{cosmo.lookbackLabel}</dd>
                      </div>
                      <div className="flex justify-between py-1">
                        <dt className="text-slate-500">Redshift (z)</dt>
                        <dd className="text-slate-100">{cosmo.redshiftZ.toFixed(4)}</dd>
                      </div>
                      <div className="flex justify-between py-1">
                        <dt className="text-slate-500">Hubble Recession</dt>
                        <dd className="text-slate-100">
                          {cosmo.hubbleRecessionKmS.toLocaleString()} km/s
                        </dd>
                      </div>
                    </dl>
                  </div>
                );
              })()}

            {/* Planetary & Moon Surface Landmarks, Axial & Ring Explorer */}
            {(obj.category === 'planet' || obj.category === 'moon') &&
              (() => {
                const landmarks = PLANETARY_SURFACE_LANDMARKS[obj.id] ?? [];
                const axialTilt =
                  typeof obj.metrics.axialTiltDeg === 'number'
                    ? `${obj.metrics.axialTiltDeg}°`
                    : obj.id === 'planet-uranus'
                      ? '97.77° (Sideways)'
                      : obj.id === 'planet-saturn'
                        ? '26.73°'
                        : obj.id === 'planet-earth'
                          ? '23.44°'
                          : obj.id === 'planet-mars'
                            ? '25.19°'
                            : null;
                if (landmarks.length === 0 && !axialTilt && !obj.metrics.hasRings) return null;
                return (
                  <div
                    data-testid="planetary-landmarks-card"
                    className="border border-amber-500/30 bg-amber-500/5 px-2.5 py-2 font-mono text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-amber-300 uppercase">
                        SURFACE LANDMARKS &amp; AXIAL PROFILE
                      </span>
                      {axialTilt && <span className="text-[10px] text-slate-300">Tilt {axialTilt}</span>}
                    </div>
                    {landmarks.length > 0 && (
                      <div className="mt-1.5 space-y-1">
                        {landmarks.map((site) => (
                          <div
                            key={site.name}
                            className="border border-slate-800/80 bg-black/70 px-2 py-1 text-[10px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-sans font-medium text-slate-100">{site.name}</span>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[9px] text-amber-300">
                                  {site.agency} • {site.year}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    standHere({
                                      bodyId: obj.id,
                                      label: `${obj.name} · ${site.name}`,
                                      latDeg: site.latDeg,
                                      lonDeg: site.lonDeg,
                                    })
                                  }
                                  className="border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[8px] text-sky-200 hover:bg-sky-500/25"
                                >
                                  STAND HERE
                                </button>
                              </div>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between text-[9px] text-slate-400">
                              <span>{site.notes}</span>
                              <span className="shrink-0 tabular-nums text-cyan-300">
                                {site.latDeg.toFixed(2)}°, {site.lonDeg.toFixed(2)}°
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

            {/* Interactive Planetary / Solar / Exoplanet Interior Structure Cutaway */}
            {(() => {
              const interior = getBodyInteriorProfile(obj);
              if (!interior) return null;
              const sortedDesc = [...interior.layers].sort(
                (a, b) => b.outerRadiusFrac - a.outerRadiusFrac,
              );
              const activeLayer =
                interior.layers.find((l) => l.id === selectedInteriorLayerId) ??
                interior.layers[0];
              if (!activeLayer) return null;
              const maxR = 54;
              const cx = 66;
              const cy = 66;

              return (
                <div
                  data-testid="planetary-interior-card"
                  className="border border-cyan-500/30 bg-cyan-500/5 px-2.5 py-2 font-mono text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-cyan-300 uppercase">
                      INTERIOR STRUCTURE CUTAWAY
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] text-slate-400">
                        R {interior.radiusKm.toLocaleString()} km • {interior.bulkDensityGcm3} g/cm³
                      </span>
                      <button
                        type="button"
                        data-testid="toggle-3d-cutaway-btn"
                        onClick={toggleCutawayMode}
                        className={`border px-1.5 py-0.5 text-[9px] transition ${
                          cutawayMode
                            ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                            : 'border-cyan-500/40 bg-black/70 text-cyan-300 hover:bg-cyan-500/20'
                        }`}
                      >
                        {cutawayMode ? '3D CUTAWAY: ON' : '3D CUTAWAY'}
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 font-sans text-[10px] leading-snug text-slate-300">
                    {interior.summary}
                  </p>

                  <div className="mt-2 grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2.5">
                    <svg
                      viewBox="0 0 132 132"
                      className="h-28 w-28 shrink-0"
                      aria-label={`${obj.name} interior cross-section`}
                    >
                      {sortedDesc.map((layer) => {
                        const r = Math.max(4, layer.outerRadiusFrac * maxR);
                        const isSel = layer.id === activeLayer.id;
                        return (
                          <g
                            key={layer.id}
                            onClick={() => setSelectedInteriorLayerId(layer.id)}
                            className="cursor-pointer"
                          >
                            <title>
                              {layer.name}: {layer.depthRangeKm} ({layer.temperatureK})
                            </title>
                            <circle
                              cx={cx}
                              cy={cy}
                              r={r}
                              fill={layer.colorHex}
                              fillOpacity={isSel ? 0.95 : 0.72}
                              stroke={isSel ? '#ffffff' : '#020617'}
                              strokeWidth={isSel ? 1.8 : 0.9}
                            />
                          </g>
                        );
                      })}
                      {/* Quadrant cutaway highlight wedge for 3D cross-section depth */}
                      <path
                        d={`M ${cx} ${cy} L ${cx + maxR} ${cy} A ${maxR} ${maxR} 0 0 0 ${cx} ${cy - maxR} Z`}
                        fill="#020617"
                        fillOpacity="0.28"
                        pointerEvents="none"
                      />
                      <line
                        x1={cx}
                        y1={cy}
                        x2={cx + maxR}
                        y2={cy}
                        stroke="#f8fafc"
                        strokeOpacity="0.45"
                        strokeWidth="0.9"
                        pointerEvents="none"
                      />
                      <line
                        x1={cx}
                        y1={cy}
                        x2={cx}
                        y2={cy - maxR}
                        stroke="#f8fafc"
                        strokeOpacity="0.45"
                        strokeWidth="0.9"
                        pointerEvents="none"
                      />
                    </svg>

                    <div className="space-y-1">
                      <div className="flex flex-wrap gap-1">
                        {interior.layers.map((layer) => (
                          <button
                            key={layer.id}
                            type="button"
                            onClick={() => setSelectedInteriorLayerId(layer.id)}
                            className={`flex items-center gap-1 border px-1.5 py-0.5 text-[9px] transition ${layer.id === activeLayer.id
                              ? 'border-cyan-400 bg-cyan-500/20 text-white'
                              : 'border-slate-800 bg-black/70 text-slate-400 hover:text-slate-200'
                              }`}
                          >
                            <span
                              className="inline-block h-2 w-2 rounded-full"
                              style={{ backgroundColor: layer.colorHex }}
                            />
                            <span>{layer.name.split(' ')[0]}</span>
                          </button>
                        ))}
                      </div>
                      <div className="border border-slate-800 bg-black/75 p-2 text-[10px]">
                        <div className="font-semibold text-cyan-200">{activeLayer.name}</div>
                        <div className="text-[9px] text-slate-400">{activeLayer.state}</div>
                        <div className="mt-0.5 text-[9px] text-slate-400">
                          Depth {activeLayer.depthRangeKm} · Temp{' '}
                          <span className="text-amber-300">{activeLayer.temperatureK}</span>
                        </div>
                        <div className="mt-0.5 text-[9px] text-emerald-300">
                          {activeLayer.composition}
                        </div>
                        <div className="mt-0.5 font-sans text-[9px] leading-snug text-slate-300">
                          {activeLayer.summary}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Active DSN Connection */}
            {activeDsn.length > 0 && (
              <div className="border border-emerald-500/30 bg-emerald-500/5 px-2.5 py-2 font-mono text-[11px]">
                <div className="font-semibold text-emerald-400 uppercase">ACTIVE DSN LINK</div>
                {activeDsn.map((link, idx) => (
                  <div key={idx} className="mt-1 text-slate-200">
                    {link.complexName} ({link.dishName}) • {link.frequencyBand}
                  </div>
                ))}
              </div>
            )}

            {/* Engineering Key-Value Spec Sheet */}
            <div className="border border-slate-800 bg-[#04070d]">
              <div className="border-b border-slate-800 px-2.5 py-1.5 font-mono text-[10px] font-semibold text-slate-400 uppercase">
                Specifications &amp; Metrics
              </div>
              <dl className="divide-y divide-slate-800/60 font-mono text-[11px] tabular-nums">
                {obj.missionStatus && (
                  <div className="flex justify-between gap-3 px-2.5 py-1.5">
                    <dt className="text-slate-500">status</dt>
                    <dd className="text-right text-slate-200">{obj.missionStatus}</dd>
                  </div>
                )}
                {Object.entries(obj.metrics).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3 px-2.5 py-1.5">
                    <dt className="truncate text-slate-500">{k}</dt>
                    <dd className="truncate text-right text-slate-200">{String(v)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        )}

        {dossierTab === 'orbit' && (
          <div className="space-y-3 font-mono text-[11px]">
            <div className="border border-slate-800 bg-[#04070d]">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-2.5 py-1.5 text-[10px] text-slate-400 uppercase">
                <span>Trajectory Buffer</span>
                <div className="flex items-center gap-1">
                  {(['csv', 'json'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      data-testid={`export-orbit-${fmt}`}
                      onClick={() => {
                        const lookupMap = new Map(objects.map((o) => [o.id, o]));
                        const unitLabel = trajectory?.unit ?? (obj.tle ? 'km' : 'au');
                        const rows: Array<{
                          iso: string;
                          x: number;
                          y: number;
                          z: number;
                          speedKmS: number;
                        }> =
                          trajectory?.points && trajectory.points.length > 0
                            ? trajectory.points.map((pt) => {
                              const vAuDay =
                                pt.vx !== undefined && pt.vy !== undefined && pt.vz !== undefined
                                  ? Math.hypot(pt.vx, pt.vy, pt.vz)
                                  : 0;
                              const speedKmS =
                                unitLabel === 'au' ? (vAuDay * AU_IN_KM) / 86_400 : vAuDay;
                              return {
                                iso: new Date(pt.timestampMs).toISOString(),
                                x: Number(pt.x.toFixed(6)),
                                y: Number(pt.y.toFixed(6)),
                                z: Number(pt.z.toFixed(6)),
                                speedKmS: Number(speedKmS.toFixed(3)),
                              };
                            })
                            : Array.from({ length: 24 }, (_, idx) => {
                              const tMs = simTimeMs + idx * 3600_000;
                              if (obj.tle) {
                                const sat = propagateTleAt(obj.tle, tMs);
                                return {
                                  iso: new Date(tMs).toISOString(),
                                  x: Number((sat?.xKm ?? 0).toFixed(3)),
                                  y: Number((sat?.yKm ?? 0).toFixed(3)),
                                  z: Number((sat?.zKm ?? 0).toFixed(3)),
                                  speedKmS: Number((sat?.speedKmS ?? 0).toFixed(3)),
                                };
                              }
                              if (obj.kepler && !obj.parentId) {
                                const kep = propagateKeplerianAu(obj.kepler, tMs);
                                return {
                                  iso: new Date(tMs).toISOString(),
                                  x: Number(kep.xAu.toFixed(6)),
                                  y: Number(kep.yAu.toFixed(6)),
                                  z: Number(kep.zAu.toFixed(6)),
                                  speedKmS: Number(kep.speedKmS.toFixed(3)),
                                };
                              }
                              const resolved = resolveObjectHeliocentricAu(obj, lookupMap, tMs);
                              return {
                                iso: new Date(tMs).toISOString(),
                                x: Number((resolved?.xAu ?? 0).toFixed(6)),
                                y: Number((resolved?.yAu ?? 0).toFixed(6)),
                                z: Number((resolved?.zAu ?? 0).toFixed(6)),
                                speedKmS: Number((resolved?.speedKmS ?? 0).toFixed(3)),
                              };
                            });

                        const content =
                          fmt === 'json'
                            ? JSON.stringify(
                              {
                                objectId: obj.id,
                                name: obj.name,
                                unit: unitLabel,
                                source: trajectory?.source ?? obj.source,
                                samples: rows,
                              },
                              null,
                              2,
                            )
                            : [
                              `timestamp_utc,x_${unitLabel},y_${unitLabel},z_${unitLabel},speed_km_s`,
                              ...rows.map((r) => `${r.iso},${r.x},${r.y},${r.z},${r.speedKmS}`),
                            ].join('\n');
                        const blob = new Blob([content], {
                          type: fmt === 'json' ? 'application/json' : 'text/csv;charset=utf-8;',
                        });
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement('a');
                        link.href = url;
                        link.download = `${obj.id}-ephemeris.${fmt}`;
                        document.body.appendChild(link);
                        link.click();
                        document.body.removeChild(link);
                        URL.revokeObjectURL(url);
                      }}
                      className="inline-flex items-center gap-1 border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-[9px] text-cyan-300 transition hover:bg-cyan-500/20"
                    >
                      <Download className="h-2.5 w-2.5" /> {fmt.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
              <dl className="divide-y divide-slate-800/60">
                <div className="flex justify-between px-2.5 py-1.5">
                  <dt className="text-slate-500">Trajectory Points:</dt>
                  <dd className="text-cyan-300">{trajectory?.points.length ?? 0}</dd>
                </div>
                <div className="flex justify-between gap-2 px-2.5 py-1.5">
                  <dt className="text-slate-500">Frame:</dt>
                  <dd className="text-right text-slate-200">
                    {trajectory?.frame ?? 'Catalog Coordinates'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2 px-2.5 py-1.5">
                  <dt className="text-slate-500">Source:</dt>
                  <dd className="text-right text-slate-200">{trajectory?.source ?? obj.source}</dd>
                </div>
              </dl>
            </div>

            {obj.kepler && (
              <dl className="divide-y divide-slate-800/60 border border-slate-800 bg-[#04070d] tabular-nums">
                <div className="flex justify-between px-2.5 py-1.5">
                  <dt className="text-slate-500">Semi-Major Axis</dt>
                  <dd className="text-slate-200">{obj.kepler.semiMajorAxisAu} AU</dd>
                </div>
                <div className="flex justify-between px-2.5 py-1.5">
                  <dt className="text-slate-500">Eccentricity</dt>
                  <dd className="text-slate-200">{obj.kepler.eccentricity}</dd>
                </div>
                <div className="flex justify-between px-2.5 py-1.5">
                  <dt className="text-slate-500">Inclination</dt>
                  <dd className="text-slate-200">{obj.kepler.inclinationDeg}°</dd>
                </div>
                <div className="flex justify-between px-2.5 py-1.5">
                  <dt className="text-slate-500">Orbital Period</dt>
                  <dd className="text-slate-200">{obj.kepler.orbitalPeriodDays} d</dd>
                </div>
              </dl>
            )}

            {obj.tle && (
              <div className="border border-slate-800 bg-[#04070d] p-2.5">
                <div className="text-[10px] text-slate-400 uppercase">NORAD TLE (SGP4)</div>
                <pre className="mt-1 overflow-x-auto text-[10px] text-cyan-300">
                  {obj.tle.line1}
                  {'\n'}
                  {obj.tle.line2}
                </pre>
              </div>
            )}
          </div>
        )}

        {dossierTab === 'media' && (
          <div className="space-y-4">
            {(captures.data?.items.length ?? 0) > 0 && (
              <div className="space-y-2.5">
                <div className="border-b border-slate-800 pb-1 font-mono text-[10px] font-semibold tracking-wider text-cyan-400 uppercase">
                  Photos Collected By {obj.name} ({captures.data?.items.length})
                </div>
                {captures.data?.items.map((cap) => (
                  <article key={cap.id} className="border border-slate-800 bg-[#04070d]">
                    <img
                      src={cap.imageUrl}
                      alt={cap.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-40 w-full bg-black object-cover"
                    />
                    <div className="p-2.5">
                      <div className="font-mono text-[9px] text-amber-300 uppercase">
                        Target: {cap.target} • {cap.instrument}
                      </div>
                      <h3 className="mt-0.5 font-medium text-slate-100">{cap.title}</h3>
                      <p className="mt-1 line-clamp-3 text-[11px] text-slate-400">
                        {cap.description}
                      </p>
                    </div>
                  </article>
                ))}
              </div>
            )}

            <div className="space-y-2.5">
              <div className="border-b border-slate-800 pb-1 font-mono text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                Archive &amp; Reference Imagery
              </div>
              {media.isLoading && (
                <div className="py-6 text-center font-mono text-slate-400">
                  QUERYING NASA IMAGE LIBRARY...
                </div>
              )}
              {media.data && media.data.items.length === 0 && (
                <div className="border border-slate-800 bg-[#04070d] p-4 text-center text-slate-400">
                  No additional NASA archive images cached for this object yet.
                </div>
              )}
              {media.data?.items.map((item) => (
                <article key={item.nasaId} className="border border-slate-800 bg-[#04070d]">
                  <img
                    src={item.thumbUrl}
                    alt={item.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="h-36 w-full bg-black object-cover"
                  />
                  <div className="p-2.5">
                    <h3 className="font-medium text-slate-100">{item.title}</h3>
                    <p className="mt-1 line-clamp-3 text-[11px] text-slate-400">
                      {item.description}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}

        {dossierTab === 'provenance' && (
          <dl className="divide-y divide-slate-800/60 border border-slate-800 bg-[#04070d] font-mono text-[11px]">
            <div className="px-2.5 py-2">
              <dt className="text-[9px] text-slate-500 uppercase">Dataset Source</dt>
              <dd className="mt-0.5 text-slate-100">{obj.source}</dd>
            </div>
            <div className="px-2.5 py-2">
              <dt className="text-[9px] text-slate-500 uppercase">Agency</dt>
              <dd className="mt-0.5 text-slate-200">{obj.agency ?? 'International'}</dd>
            </div>
            <div className="px-2.5 py-2">
              <dt className="text-[9px] text-slate-500 uppercase">Epistemic Classification</dt>
              <dd className="mt-0.5 text-cyan-300">{obj.epistemicClass}</dd>
            </div>
            <div className="px-2.5 py-2">
              <dt className="text-[9px] text-slate-500 uppercase">Last Updated</dt>
              <dd className="mt-0.5 text-slate-300">{obj.updatedAtIso}</dd>
            </div>
            {obj.sourceUrl && (
              <div className="px-2.5 py-2">
                <a
                  href={obj.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-cyan-400 hover:underline"
                >
                  Official Reference <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            )}
          </dl>
        )}
      </div>
    </aside>
  );
};
