import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  Calendar,
  CalendarPlus,
  Clock,
  CloudSun,
  Compass,
  Download,
  LocateFixed,
  Moon,
  Plus,
  Radio,
  Satellite,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  BASELINE_SPACE_OBJECTS,
  buildIcsCalendarEvent,
  buildMultiEventIcsCalendar,
  computeCometVisibilityCurve,
  computeMeridianFlipCountdown,
  computePlanetaryEventsCalendar,
  computePolarisHourAngleClock,
  getActiveMeteorShowers,
  queryTonightSkyPlanner,
  sampleSatelliteGroundTrack,
  sampleSatellitePassArc,
  type AstronomicalEvent,
  type ConstellationSkyStatus,
  type SatellitePassWindow,
  type SpaceObject,
} from '@helios/astro-core';
import {
  useCityLookup,
  useCreateObservationLog,
  useDeleteObservationLog,
  useFireballs,
  useObservationLogs,
  useSkyReport,
} from '../state/apiHooks.js';
import { useCityStore } from '../state/cityStore.js';
import { useUiStore } from '../state/uiStore.js';
import { PolarSkyDome } from './PolarSkyDome.js';
import { playDopplerSweep } from '../utils/audioSonification.js';

interface SkyPassPanelProps {
  objects?: SpaceObject[];
}

export const SkyPassPanel: React.FC<SkyPassPanelProps> = ({ objects = BASELINE_SPACE_OBJECTS }) => {
  const selectObject = useUiStore((s) => s.selectObject);
  const setFlightMode = useUiStore((s) => s.setFlightMode);
  const cities = useCityStore((s) => s.cities);
  const activeCityId = useCityStore((s) => s.activeCityId);
  const selectCity = useCityStore((s) => s.selectCity);
  const addCity = useCityStore((s) => s.addCity);
  const removeCity = useCityStore((s) => s.removeCity);

  const activeCity = cities.find((c) => c.id === activeCityId) ?? cities[0];
  const lat = activeCity?.lat ?? 12.9716;
  const lon = activeCity?.lon ?? 77.5946;
  const cityLabel = activeCity?.label ?? 'Bengaluru';

  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [selectedPass, setSelectedPass] = useState<SatellitePassWindow | null>(null);
  const [addCityOpen, setAddCityOpen] = useState(false);
  const [citySearch, setCitySearch] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualLat, setManualLat] = useState('');
  const [manualLon, setManualLon] = useState('');
  const [eventFilter, setEventFilter] = useState<AstronomicalEvent['type'] | 'all'>('all');
  const [bortleClass, setBortleClass] = useState<number>(5);
  const [constellationFilter, setConstellationFilter] = useState<
    'visible' | 'all' | 'circumpolar'
  >('visible');
  const [failedConImages, setFailedConImages] = useState<string[]>([]);
  const [logTarget, setLogTarget] = useState('International Space Station (ISS)');
  const [logCategory, setLogCategory] = useState('satellite');
  const [logOptics, setLogOptics] = useState('10x50 Binoculars');
  const [logSeeing, setLogSeeing] = useState(4);
  const [logNotes, setLogNotes] = useState('');
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [alertStatusMsg, setAlertStatusMsg] = useState<string | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [meridianTargetId, setMeridianTargetId] = useState('con-orion');
  const [nlSkyQuery, setNlSkyQuery] = useState('best targets > 25° after 10 PM');
  const [observingQueue, setObservingQueue] = useState<
    Array<{ id: string; title: string; subtitle: string; altitudeDeg: number; compassDir: string }>
  >([]);
  const [dopplerPlaying, setDopplerPlaying] = useState(false);
  const stopDopplerRef = useRef<(() => void) | null>(null);
  const firedAlertsRef = useRef<Set<string>>(new Set());

  useEffect(() => () => stopDopplerRef.current?.(), []);

  const toggleObservingQueue = (item: {
    id: string;
    title: string;
    subtitle: string;
    altitudeDeg: number;
    compassDir: string;
  }) => {
    setObservingQueue((prev) =>
      prev.some((q) => q.id === item.id) ? prev.filter((q) => q.id !== item.id) : [...prev, item],
    );
  };

  const nlPlannerResult = useMemo(
    () => queryTonightSkyPlanner(nlSkyQuery, objects, lat, lon, Date.now()),
    [nlSkyQuery, objects, lat, lon],
  );

  const sky = useSkyReport(lat, lon, true, bortleClass);
  const fireballsQuery = useFireballs(true);
  const cityLookup = useCityLookup(citySearch);
  const logsQuery = useObservationLogs();
  const createLog = useCreateObservationLog();
  const deleteLog = useDeleteObservationLog();

  const { groundTrackPoints, issNadirNow } = useMemo(() => {
    const issObj = objects.find((o) => o.id === 'sat-iss');
    if (!issObj?.tle) return { groundTrackPoints: [], issNadirNow: null };
    const now = Date.now();
    const pts = sampleSatelliteGroundTrack(issObj.tle, now, 25, 65, 3);
    const nowPt = sampleSatelliteGroundTrack(issObj.tle, now, 0, 0, 1)[0] ?? null;
    return { groundTrackPoints: pts, issNadirNow: nowPt };
  }, [objects]);

  const meteorShowers = useMemo(() => getActiveMeteorShowers(lat, Date.now()), [lat]);

  const cometVisibilityCards = useMemo(() => {
    const trackedComets = objects
      .filter((o) => o.category === 'comet' && Boolean(o.kepler))
      .slice(0, 5);
    return trackedComets.map((c) => {
      const curve = computeCometVisibilityCurve(c, Date.now(), 90, 10);
      const minMag = curve.reduce((m, s) => Math.min(m, s.magV), 99);
      return { comet: c, curve, minMag };
    });
  }, [objects]);

  const planetaryCalendar = useMemo(
    () => computePlanetaryEventsCalendar(Date.now(), 365),
    [],
  );

  const meridianTargets = useMemo(
    () => objects.filter((o) => o.raDeg !== undefined && o.decDeg !== undefined),
    [objects],
  );
  const activeMeridianTarget =
    meridianTargets.find((o) => o.id === meridianTargetId) ?? meridianTargets[0];

  const polarisClock = useMemo(() => computePolarisHourAngleClock(lon, Date.now()), [lon]);
  const meridianPreview = useMemo(
    () => computeMeridianFlipCountdown(activeMeridianTarget?.raDeg ?? 83.5, lon, Date.now()),
    [activeMeridianTarget?.raDeg, lon],
  );

  const dispatchWebhook = async (
    title: string,
    message: string,
    eventType: 'iss_pass' | 'aurora_kp6' | 'test',
  ) => {
    const trimmed = webhookUrl.trim();
    if (!trimmed) return;
    try {
      await fetch('/api/v1/alerts/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webhookUrl: trimmed, title, message, eventType }),
      });
    } catch {
      // Non-fatal in client alert runner
    }
  };

  useEffect(() => {
    if (!alertsEnabled) return;

    const evaluateAlerts = () => {
      const now = Date.now();
      const darkHighPasses = (sky.data?.issPasses ?? []).filter(
        (p) => p.maxElevationDeg >= 45 && p.visibilityCondition === 'visible_dark_sky',
      );
      for (const pass of darkHighPasses) {
        const minsUntil = (Date.parse(pass.aosIso) - now) / 60_000;
        if (minsUntil > 0 && minsUntil <= 15 && !firedAlertsRef.current.has(pass.aosIso)) {
          firedAlertsRef.current.add(pass.aosIso);
          const title = `ISS ≥45° Dark-Sky Pass in ${Math.round(minsUntil)}m`;
          const msg = `ISS rises at ${pass.aosIso.slice(11, 16)} UTC (${pass.maxElevationDeg}° peak ${pass.maxElCompass ?? ''}) over ${cityLabel}.`;
          setAlertStatusMsg(`FIRED: ${msg}`);
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification(title, { body: msg });
          }
          void dispatchWebhook(title, msg, 'iss_pass');
        }
      }

      const kp = sky.data?.aurora?.kpIndex ?? 0;
      const kpKey = `kp-${new Date(now).toISOString().slice(0, 13)}`;
      if (kp >= 6 && !firedAlertsRef.current.has(kpKey)) {
        firedAlertsRef.current.add(kpKey);
        const title = `Geomagnetic Storm Kp ${kp}`;
        const msg = `Kp ${kp} geomagnetic storm active — Aurora boundary at ${sky.data?.aurora?.equatorwardBoundaryDeg ?? 52}° lat.`;
        setAlertStatusMsg(`FIRED: ${msg}`);
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(title, { body: msg });
        }
        void dispatchWebhook(title, msg, 'aurora_kp6');
      }
    };

    evaluateAlerts();
    const timer = setInterval(evaluateAlerts, 30_000);
    return () => clearInterval(timer);
  });

  const togglePassAlerts = async () => {
    if (alertsEnabled) {
      setAlertsEnabled(false);
      setAlertStatusMsg('Sky & Aurora push alerts paused.');
      return;
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // Ignore headless permission failure
      }
    }
    setAlertsEnabled(true);
    const qualifying = issPasses.filter(
      (p) => p.maxElevationDeg >= 45 && p.visibilityCondition === 'visible_dark_sky',
    ).length;
    setAlertStatusMsg(
      `Armed: 15-min pre-AOS alerts for ≥45° dark-sky ISS passes (${qualifying} queued) & Kp ≥6 storms.`,
    );
  };

  const triggerTestAlert = () => {
    const nextIss =
      issPasses.find(
        (p) => p.maxElevationDeg >= 45 && p.visibilityCondition === 'visible_dark_sky',
      ) ?? issPasses[0];
    const msg = nextIss
      ? `ALERT (15m Lead Preview): ${nextIss.satelliteName} reaches ${nextIss.maxElevationDeg}° ${nextIss.maxElCompass ?? ''} over ${cityLabel} at ${nextIss.aosIso.slice(11, 16)} UTC.`
      : `ALERT (Kp ≥6 / Observing Preview): Sky score ${sky.data?.conditions?.observingScore ?? 80}/100 over ${cityLabel}.`;
    setAlertStatusMsg(msg);
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification('Helios Atlas Sky Alert', { body: msg });
      } catch {
        // Headless fallback
      }
    }
    void dispatchWebhook('Helios Atlas Sky Alert Preview', msg, 'test');
  };

  const downloadBlob = (filename: string, mimeType: string, content: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const downloadIcs = (filename: string, icsBody: string) => {
    downloadBlob(filename, 'text/calendar;charset=utf-8', icsBody);
  };

  const handleLogSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!logTarget.trim()) return;
    createLog.mutate({
      cityLabel,
      objectName: logTarget.trim(),
      category: logCategory,
      optics: logOptics.trim() || 'Naked Eye',
      seeingRating: logSeeing,
      notes: logNotes.trim() || `Observed from ${cityLabel}.`,
    });
    setLogNotes('');
  };

  const exportLogsJson = () => {
    downloadBlob(
      'helios-observation-log.json',
      'application/json;charset=utf-8',
      JSON.stringify(logsQuery.data?.items ?? [], null, 2),
    );
  };

  const exportLogsCsv = () => {
    const rows = logsQuery.data?.items ?? [];
    const header = 'observedAtIso,cityLabel,objectName,category,optics,seeingRating,notes';
    const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const body = rows.map((r) =>
      [
        r.observedAtIso,
        r.cityLabel,
        r.objectName,
        r.category,
        r.optics,
        String(r.seeingRating),
        r.notes,
      ]
        .map(csvCell)
        .join(','),
    );
    downloadBlob('helios-observation-log.csv', 'text/csv;charset=utf-8', [header, ...body].join('\n'));
  };

  const exportPassIcs = (pass: SatellitePassWindow) => {
    const ics = buildIcsCalendarEvent({
      uid: `pass-${pass.satelliteId}-${pass.aosIso}`,
      title: `${pass.satelliteName} Overhead Pass (${pass.maxElevationDeg}° peak)`,
      startIso: pass.aosIso,
      durationMin: Math.max(1, Math.ceil(pass.durationSec / 60)),
      description: `Rises ${pass.aosCompass ?? ''} (${pass.aosAzimuthDeg}°), peaks ${pass.maxElevationDeg}° ${pass.maxElCompass ?? ''}, sets ${pass.losCompass ?? ''}. ${pass.visibilityLabel ?? ''}`,
      location: `${cityLabel} (${lat.toFixed(2)}, ${lon.toFixed(2)})`,
    });
    downloadIcs(`${pass.satelliteId}-${pass.aosIso.slice(0, 10)}.ics`, ics);
  };

  const exportEventIcs = (ev: AstronomicalEvent) => {
    const ics = buildIcsCalendarEvent({
      uid: ev.id,
      title: ev.title,
      startIso: ev.dateIso,
      durationMin: 60,
      description: `${ev.details} (${ev.visibilityFromCity})`,
      location: `${cityLabel} (${lat.toFixed(2)}, ${lon.toFixed(2)})`,
    });
    downloadIcs(`${ev.id}.ics`, ics);
  };

  const issNow = sky.data?.issNow ?? null;
  const issPasses = sky.data?.issPasses ?? [];
  const activePass = selectedPass ?? issPasses[0] ?? sky.data?.upcomingPasses[0] ?? null;

  const selectedArc = useMemo(() => {
    if (!activePass) return [];
    const sat = objects.find((o) => o.id === activePass.satelliteId);
    if (!sat?.tle) return [];
    return sampleSatellitePassArc(sat.tle, lat, lon, activePass.aosIso, activePass.losIso, 24);
  }, [activePass, objects, lat, lon]);

  const filteredEvents = useMemo(() => {
    const evs = sky.data?.events ?? [];
    if (eventFilter === 'all') return evs;
    return evs.filter((e) => e.type === eventFilter);
  }, [sky.data?.events, eventFilter]);

  const allConstellations: ConstellationSkyStatus[] = sky.data?.constellations ?? [];
  const visibleConstellationCount = allConstellations.filter((c) => c.isAboveHorizon).length;
  const filteredConstellations = useMemo(() => {
    if (constellationFilter === 'visible') {
      return allConstellations.filter((c) => c.isAboveHorizon);
    }
    if (constellationFilter === 'circumpolar') {
      return allConstellations.filter((c) => c.isCircumpolar);
    }
    return allConstellations;
  }, [allConstellations, constellationFilter]);

  const requestGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoStatus('Browser geolocation unavailable; add or select a city.');
      return;
    }
    setGeoStatus('Acquiring browser coordinates...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        addCity({
          label: 'GPS Position',
          lat: Number(pos.coords.latitude.toFixed(4)),
          lon: Number(pos.coords.longitude.toFixed(4)),
        });
        setGeoStatus('Locked to browser geolocation.');
      },
      () => {
        setGeoStatus('Location permission denied; using selected city.');
      },
      { timeout: 6000 },
    );
  };

  const handleManualAddCity = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedLat = Number.parseFloat(manualLat);
    const parsedLon = Number.parseFloat(manualLon);
    if (
      !manualName.trim() ||
      !Number.isFinite(parsedLat) ||
      parsedLat < -90 ||
      parsedLat > 90 ||
      !Number.isFinite(parsedLon) ||
      parsedLon < -180 ||
      parsedLon > 180
    ) {
      return;
    }
    addCity({ label: manualName.trim(), lat: parsedLat, lon: parsedLon });
    setManualName('');
    setManualLat('');
    setManualLon('');
    setAddCityOpen(false);
  };

  return (
    <section
      aria-label="Over Your Sky Right Now Pass Predictor"
      data-testid="sky-pass-panel"
      className="telemetry-grid-bg flex-1 overflow-y-auto bg-black p-4 md:p-6"
    >
      <div className="mx-auto max-w-6xl space-y-5">
        {/* City Header & Add City Controls */}
        <div className="telemetry-panel space-y-3 p-4">
          <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
            <div>
              <h1 className="flex items-center gap-2 font-mono text-sm font-bold tracking-wider text-slate-100 uppercase">
                <Compass className="h-4 w-4 text-cyan-400" /> Over Your Sky Right Now —{' '}
                {cityLabel}
              </h1>
              <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                OBSERVER [{lat.toFixed(4)}°, {lon.toFixed(4)}°] • ISS Overhead Passes, Global
                Satellites &amp; City Astronomical Events
              </p>
              {geoStatus && (
                <p className="mt-1 font-mono text-[11px] text-emerald-400">{geoStatus}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={requestGps}
                className="inline-flex items-center gap-1.5 border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 font-mono text-[11px] text-cyan-300 hover:bg-cyan-500/25"
              >
                <LocateFixed className="h-3.5 w-3.5" /> GPS
              </button>
              <button
                type="button"
                onClick={() => setAddCityOpen(!addCityOpen)}
                aria-expanded={addCityOpen}
                className="inline-flex items-center gap-1 border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] text-emerald-300 hover:bg-emerald-500/25"
              >
                <Plus className="h-3.5 w-3.5" /> Add City
              </button>
            </div>
          </div>

          {/* Saved Cities Strip */}
          <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-800/70 pt-2.5">
            {cities.map((city) => {
              const active = city.id === activeCity?.id;
              return (
                <div
                  key={city.id}
                  className={`inline-flex items-center border font-mono text-[11px] ${
                    active
                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-950 text-slate-400'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      selectCity(city.id);
                      setSelectedPass(null);
                    }}
                    className="px-2.5 py-1 hover:text-white"
                  >
                    {city.label}
                  </button>
                  {!city.isDefault && (
                    <button
                      type="button"
                      onClick={() => removeCity(city.id)}
                      aria-label={`Remove ${city.label}`}
                      className="border-l border-slate-800 px-1.5 py-1 text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Add City Panel (Search or Manual Coordinates) */}
          {addCityOpen && (
            <div
              className="grid grid-cols-1 gap-4 border-t border-slate-800 pt-3 md:grid-cols-2"
              data-testid="add-city-form"
            >
              <div>
                <label className="block font-mono text-[10px] text-slate-400 uppercase">
                  Search City Name (Global Gazetteer)
                  <input
                    type="text"
                    value={citySearch}
                    onChange={(e) => setCitySearch(e.target.value)}
                    placeholder="e.g. Mumbai, Seattle, Munich, Paris..."
                    className="mt-1 w-full border border-slate-700 bg-[#04070d] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-500"
                  />
                </label>
                {cityLookup.data?.items && cityLookup.data.items.length > 0 && (
                  <ul className="mt-1.5 max-h-32 divide-y divide-slate-800 overflow-y-auto border border-slate-800 bg-[#04070d]">
                    {cityLookup.data.items.map((item, idx) => (
                      <li key={`${item.name}-${idx}`}>
                        <button
                          type="button"
                          onClick={() => {
                            addCity({
                              label: item.name,
                              country: item.country,
                              lat: item.latDeg,
                              lon: item.lonDeg,
                            });
                            setCitySearch('');
                            setAddCityOpen(false);
                          }}
                          className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs hover:bg-slate-900"
                        >
                          <span className="text-slate-200">
                            {item.name}
                            {item.admin1 ? `, ${item.admin1}` : ''}{' '}
                            <span className="text-slate-500">{item.country}</span>
                          </span>
                          <span className="font-mono text-[10px] text-cyan-400">
                            {item.latDeg}, {item.lonDeg}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <form onSubmit={handleManualAddCity} className="space-y-2">
                <div className="font-mono text-[10px] text-slate-400 uppercase">
                  Or Add Custom Coordinates
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    placeholder="City Name"
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    className="border border-slate-700 bg-[#04070d] px-2 py-1.5 text-xs text-slate-100 outline-none"
                  />
                  <input
                    type="number"
                    step="any"
                    placeholder="Lat (-90..90)"
                    value={manualLat}
                    onChange={(e) => setManualLat(e.target.value)}
                    className="border border-slate-700 bg-[#04070d] px-2 py-1.5 font-mono text-xs text-slate-100 outline-none"
                  />
                  <input
                    type="number"
                    step="any"
                    placeholder="Lon (-180..180)"
                    value={manualLon}
                    onChange={(e) => setManualLon(e.target.value)}
                    className="border border-slate-700 bg-[#04070d] px-2 py-1.5 font-mono text-xs text-slate-100 outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 font-mono text-[11px] text-emerald-300 hover:bg-emerald-500/25"
                >
                  SAVE CITY
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Dedicated ISS Overhead Pass Briefing */}
        <div className="telemetry-panel p-4" data-testid="iss-city-briefing">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div>
              <h2 className="flex items-center gap-2 font-mono text-xs font-bold tracking-wider text-cyan-300 uppercase">
                <Satellite className="h-4 w-4" /> International Space Station (ISS) — {cityLabel}{' '}
                Pass Briefing
              </h2>
              {issNow && (
                <p className="mt-1 font-mono text-[11px] text-slate-300 tabular-nums">
                  LIVE NOW: {issNow.isAboveHorizon ? 'ABOVE HORIZON' : 'BELOW HORIZON'} • El{' '}
                  {issNow.elevationDeg}° • Az {issNow.azimuthDeg}° ({issNow.compassDir}) • Range{' '}
                  {issNow.rangeKm.toLocaleString()} km • Alt {issNow.altitudeKm} km •{' '}
                  {issNow.speedKmS} km/s
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => selectObject('sat-iss', 'earth_orbit')}
              className="border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 font-mono text-[10px] text-cyan-300 hover:bg-cyan-500/25"
            >
              TRACK ISS ON GLOBE
            </button>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-[#070b13] font-mono text-[10px] text-slate-400 uppercase">
                <tr>
                  <th className="px-3 py-2">Rise (Local / UTC)</th>
                  <th className="px-3 py-2">Peak Elevation</th>
                  <th className="px-3 py-2">Set</th>
                  <th className="px-3 py-2">Duration</th>
                  <th className="px-3 py-2">Min Range</th>
                  <th className="px-3 py-2">Visibility Condition</th>
                  <th className="px-3 py-2 text-right">Alert</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                {issPasses.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-4 text-center text-slate-400">
                      No ISS passes &ge;10° elevation in the next 48 hours for {cityLabel}.
                    </td>
                  </tr>
                ) : (
                  issPasses.slice(0, 6).map((pass, idx) => (
                    <tr
                      key={`iss-${pass.aosIso}-${idx}`}
                      onClick={() => setSelectedPass(pass)}
                      className={`cursor-pointer hover:bg-slate-900/70 ${
                        activePass?.aosIso === pass.aosIso ? 'bg-cyan-500/10' : ''
                      }`}
                    >
                      <td className="px-3 py-2">
                        <div className="text-slate-100">
                          {new Date(pass.aosIso).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {pass.aosIso.slice(11, 16)} UTC • {pass.aosCompass} ({pass.aosAzimuthDeg}
                          °)
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-bold text-emerald-400">
                          {pass.maxElevationDeg}° {pass.maxElCompass}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {new Date(pass.maxElIso).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        <div>
                          {new Date(pass.losIso).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {pass.losCompass} ({pass.losAzimuthDeg}°)
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {Math.floor(pass.durationSec / 60)}m {pass.durationSec % 60}s
                      </td>
                      <td className="px-3 py-2 text-slate-300">
                        {pass.minRangeKm ? `${pass.minRangeKm.toLocaleString()} km` : '—'}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`border px-1.5 py-0.5 text-[10px] ${
                            pass.visibilityCondition === 'visible_dark_sky'
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : pass.visibilityCondition === 'daylight_pass'
                                ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                                : 'border-slate-700 bg-slate-900 text-slate-400'
                          }`}
                        >
                          {pass.visibilityLabel ?? 'Overhead'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            exportPassIcs(pass);
                          }}
                          title="Export pass reminder (.ics calendar file)"
                          className="inline-flex items-center gap-1 border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[9px] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300"
                        >
                          <CalendarPlus className="h-3 w-3" /> ICS
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Polar Sky Dome, Polaris Alignment Clock & Horizon Planets */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="space-y-4">
            <div className="flex items-center justify-between border border-cyan-500/35 bg-cyan-500/10 px-3 py-2 font-mono text-[10px]">
              <div>
                <div className="font-semibold text-cyan-300 uppercase">3D Surface Planetarium</div>
                <div className="text-[9px] text-slate-400">
                  Stand in {cityLabel} &amp; look up at live 3D Milky Way &amp; satellites
                </div>
              </div>
              <button
                type="button"
                data-testid="open-horizon-3d-btn"
                onClick={() => setFlightMode('horizon')}
                className="border border-cyan-400/60 bg-cyan-500/20 px-2 py-1 text-[9px] font-semibold text-cyan-100 hover:bg-cyan-500/30"
              >
                STAND HERE (3D HORIZON)
              </button>
            </div>
            <PolarSkyDome
              planets={sky.data?.planets ?? []}
              constellations={sky.data?.polarConstellations ?? []}
              deepSkyTargets={sky.data?.deepSkyTargets ?? []}
              latDeg={activeCity?.lat ?? 12.97}
              lonDeg={activeCity?.lon ?? 77.59}
              selectedPassLabel={
                activePass
                  ? `${activePass.satelliteName} (${activePass.maxElevationDeg}° max)`
                  : undefined
              }
              selectedArc={selectedArc}
              onSelectObject={selectObject}
            />

            <div className="telemetry-panel p-3 font-mono text-[11px]" data-testid="polar-scope-clock">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2 text-[10px] text-slate-400 uppercase">
                <span className="flex items-center gap-1.5 text-cyan-300">
                  <Clock className="h-3.5 w-3.5" /> Polaris Reticle &amp; Flip Clock
                </span>
                <span className="text-slate-300">LST {polarisClock.lstHhMm}</span>
              </div>
              <div className="mt-2.5 flex items-center gap-3">
                {/* Circular Polar Scope Reticle SVG */}
                <svg
                  viewBox="0 0 100 100"
                  className="h-20 w-20 shrink-0"
                  data-testid="polar-reticle-svg"
                  aria-label="Polaris polar scope reticle position"
                >
                  <circle cx="50" cy="50" r="42" fill="#03050a" stroke="#1e293b" strokeWidth="1" />
                  <circle
                    cx="50"
                    cy="50"
                    r="30"
                    fill="none"
                    stroke="#334155"
                    strokeDasharray="2 2"
                    strokeWidth="1"
                  />
                  <line x1="8" y1="50" x2="92" y2="50" stroke="#1e293b" strokeWidth="0.8" />
                  <line x1="50" y1="8" x2="50" y2="92" stroke="#1e293b" strokeWidth="0.8" />
                  <text x="50" y="16" textAnchor="middle" fill="#64748b" fontSize="7">
                    12
                  </text>
                  <text x="86" y="52" textAnchor="middle" fill="#64748b" fontSize="7">
                    3
                  </text>
                  <text x="50" y="90" textAnchor="middle" fill="#64748b" fontSize="7">
                    6
                  </text>
                  <text x="14" y="52" textAnchor="middle" fill="#64748b" fontSize="7">
                    9
                  </text>
                  <circle
                    cx={50 + Math.sin((polarisClock.clockAngleDeg * Math.PI) / 180) * 30}
                    cy={50 - Math.cos((polarisClock.clockAngleDeg * Math.PI) / 180) * 30}
                    r="4"
                    fill="#34d399"
                    stroke="#022c22"
                    strokeWidth="1"
                  />
                </svg>
                <div className="min-w-0 flex-1 space-y-1.5 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[9px] text-slate-500 uppercase">Clock Pos:</span>
                    <span className="font-bold text-emerald-300">
                      {polarisClock.clockPositionLabel}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[9px] text-slate-500 uppercase">Polaris HA:</span>
                    <span className="font-bold text-slate-100">
                      {polarisClock.polarisHourAngleHours}h
                    </span>
                  </div>
                  <select
                    aria-label="Meridian flip target"
                    value={activeMeridianTarget?.id ?? ''}
                    onChange={(e) => setMeridianTargetId(e.target.value)}
                    className="w-full border border-slate-800 bg-black px-1.5 py-1 text-[10px] text-slate-200 outline-none"
                  >
                    {meridianTargets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <div className="text-[10px] text-sky-300">{meridianPreview.statusLabel}</div>
                </div>
              </div>
            </div>

            <div className="telemetry-panel p-3 font-mono text-[11px]" data-testid="sky-alert-controls">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[10px] text-amber-300 uppercase">
                  <Bell className="h-3.5 w-3.5" /> 15m Pass (&ge;45°) &amp; Kp&ge;6 Alerts
                </span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => void togglePassAlerts()}
                    className={`border px-2 py-0.5 text-[9px] uppercase ${
                      alertsEnabled
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-700 bg-black text-slate-300'
                    }`}
                  >
                    {alertsEnabled ? 'ALERTS ON' : 'ENABLE'}
                  </button>
                  <button
                    type="button"
                    onClick={triggerTestAlert}
                    className="border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 text-[9px] text-cyan-300"
                  >
                    PREVIEW
                  </button>
                </div>
              </div>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="Optional HTTPS Webhook URL (Slack / Discord)"
                aria-label="Alert webhook URL"
                className="mt-2 w-full border border-slate-800 bg-black px-2 py-1 text-[10px] text-slate-200 outline-none focus:border-cyan-500"
              />
              {alertStatusMsg && (
                <div className="mt-2 text-[10px] text-emerald-300" data-testid="sky-alert-status">
                  {alertStatusMsg}
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-2">
            <h2 className="mb-2 flex items-center gap-2 font-mono text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              <Moon className="h-3.5 w-3.5 text-amber-400" /> Solar System Horizon Telemetry
            </h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {(sky.data?.planets ?? []).map((p) => (
                <div key={p.id} className="telemetry-panel p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-slate-100">{p.name}</span>
                    <span
                      className={`border px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                        p.isAboveHorizon
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-slate-800 bg-slate-950 text-slate-500'
                      }`}
                    >
                      {p.isAboveHorizon ? 'ABOVE HORIZON' : 'BELOW'}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                    <div>
                      <div className="text-[9px] text-slate-500 uppercase">Alt</div>
                      <div className="text-slate-200">{p.altitudeDeg}°</div>
                    </div>
                    <div>
                      <div className="text-[9px] text-slate-500 uppercase">Azimuth</div>
                      <div className="text-slate-200">
                        {p.azimuthDeg}° {p.compassDir}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] text-slate-500 uppercase">Mag</div>
                      <div className="text-slate-200">{p.magnitude ?? '—'}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Natural-Language Tonight Sky Planner */}
        <div className="telemetry-panel p-4" data-testid="nl-sky-planner">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h2 className="flex items-center gap-2 font-mono text-xs font-bold tracking-wider text-cyan-300 uppercase">
                <Search className="h-4 w-4" /> Natural-Language Tonight Sky Planner
              </h2>
              <p className="mt-1 font-mono text-[11px] text-slate-400">
                Local ephemeris query engine ({nlPlannerResult.timeDesc}) • Zero latency across{' '}
                {objects.length} cataloged objects
              </p>
            </div>
            <div className="flex flex-wrap gap-1 font-mono text-[9px]">
              {[
                'best targets > 25° after 10 PM',
                'bright galaxies above 20°',
                'constellations overhead',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNlSkyQuery(preset)}
                  className="border border-slate-800 bg-black px-2 py-0.5 text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <input
            type="text"
            value={nlSkyQuery}
            onChange={(e) => setNlSkyQuery(e.target.value)}
            placeholder='Try "best targets > 35° east after 10 PM" or "galaxies overhead"'
            aria-label="Tonight sky planner query"
            className="mt-3 w-full border border-slate-700 bg-[#04070d] px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-cyan-500"
          />

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {nlPlannerResult.matches.slice(0, 6).map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-2 border border-slate-800/80 bg-[#050608] px-3 py-2 font-mono text-[10px]"
              >
                <div className="min-w-0">
                  <div className="truncate font-sans text-xs font-semibold text-slate-100">
                    {m.name}
                  </div>
                  <div className="truncate text-slate-400">{m.reason}</div>
                </div>
                <button
                  type="button"
                  onClick={() => selectObject(m.id, m.scale)}
                  className="shrink-0 border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 text-[9px] text-cyan-300 hover:bg-cyan-500/20"
                >
                  INSPECT
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Real-Time Satellite Radio Doppler Shift & Twilight Flare Predictor */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="telemetry-panel p-4 font-mono text-[11px]" data-testid="satellite-doppler-panel">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
              <span className="flex items-center gap-2 text-xs font-bold tracking-wider text-emerald-300 uppercase">
                <Radio className="h-4 w-4" /> Real-Time Satellite Radio &amp; Doppler Shift
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="listen-doppler-btn"
                  onClick={() => {
                    if (dopplerPlaying) {
                      stopDopplerRef.current?.();
                      stopDopplerRef.current = null;
                      setDopplerPlaying(false);
                    } else {
                      const firstDop = sky.data?.dopplerChannels?.[0];
                      setDopplerPlaying(true);
                      stopDopplerRef.current = playDopplerSweep(
                        firstDop?.dopplerShiftKhz ?? 3.4,
                        3.8,
                        () => {
                          stopDopplerRef.current = null;
                          setDopplerPlaying(false);
                        },
                      );
                    }
                  }}
                  className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[9px] transition ${
                    dopplerPlaying
                      ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                      : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20'
                  }`}
                >
                  {dopplerPlaying ? (
                    <>
                      <VolumeX className="h-2.5 w-2.5" /> STOP SWEEP
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-2.5 w-2.5" /> LISTEN DOPPLER
                    </>
                  )}
                </button>
                <span className="text-[10px] text-slate-400">SGP4 RANGE-RATE</span>
              </div>
            </div>
            <div className="mt-2.5 divide-y divide-slate-800/70">
              {(sky.data?.dopplerChannels ?? []).slice(0, 5).map((d) => (
                <div key={d.satelliteId} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-sans text-xs font-semibold text-slate-100">
                      {d.satelliteName}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Nominal {d.baseFreqMhz.toFixed(3)} MHz • El {d.elevationDeg}° • {d.phase}
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-bold text-cyan-300">{d.tunedFreqMhz.toFixed(5)} MHz</div>
                    <div
                      className={`text-[10px] ${
                        d.dopplerShiftKhz >= 0 ? 'text-sky-400' : 'text-amber-300'
                      }`}
                    >
                      &Delta;f {d.dopplerShiftKhz >= 0 ? '+' : ''}
                      {d.dopplerShiftKhz} kHz ({d.radialVelKmS} km/s)
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="telemetry-panel p-4 font-mono text-[11px]" data-testid="twilight-flare-panel">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <span className="flex items-center gap-2 text-xs font-bold tracking-wider text-amber-300 uppercase">
                <Sparkles className="h-4 w-4" /> Bright Twilight &amp; Flare Train Windows
              </span>
              <span className="text-[10px] text-slate-400">SUNLIT DARK SKY</span>
            </div>
            <div className="mt-2.5 divide-y divide-slate-800/70">
              {(sky.data?.twilightTrainWindows ?? []).length === 0 ? (
                <div className="py-4 text-center text-slate-500">
                  No sunlit dark-sky flare passes ≥20° queued in current 48h window.
                </div>
              ) : (
                (sky.data?.twilightTrainWindows ?? []).map((w, idx) => (
                  <div key={`${w.satelliteName}-${idx}`} className="flex items-center justify-between gap-2 py-2">
                    <div>
                      <div className="font-sans text-xs font-semibold text-slate-100">
                        {w.satelliteName}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {w.flareType} • {w.directionLabel}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="font-bold text-emerald-300">{w.maxElevationDeg}° peak</div>
                      <div className="text-[10px] text-slate-500">
                        {w.aosIso.slice(11, 16)} UTC
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* 2D Satellite Nadir Ground Track & CNEOS Fireballs / Meteor Showers */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="telemetry-panel p-4" data-testid="satellite-groundtrack-map">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2 font-mono text-xs font-bold text-slate-100 uppercase">
              <span className="flex items-center gap-2">
                <Satellite className="h-4 w-4 text-cyan-400" /> ISS 90-Min Surface Ground Track
              </span>
              <span className="text-[10px] font-normal text-slate-400">
                {cityLabel} ({lat.toFixed(1)}°, {lon.toFixed(1)}°)
              </span>
            </div>
            <svg
              viewBox="0 0 360 180"
              className="mt-3 h-44 w-full border border-slate-800 bg-[#03050a]"
              aria-label="Satellite ground track world projection"
            >
              {/* Latitude / Longitude Grid */}
              {[-60, -30, 0, 30, 60].map((gLat) => (
                <line
                  key={`lat-${gLat}`}
                  x1="0"
                  y1={90 - gLat}
                  x2="360"
                  y2={90 - gLat}
                  stroke={gLat === 0 ? '#1e293b' : '#0f172a'}
                  strokeWidth={gLat === 0 ? '1' : '0.6'}
                />
              ))}
              {[-120, -60, 0, 60, 120].map((gLon) => (
                <line
                  key={`lon-${gLon}`}
                  x1={180 + gLon}
                  y1="0"
                  x2={180 + gLon}
                  y2="180"
                  stroke={gLon === 0 ? '#1e293b' : '#0f172a'}
                  strokeWidth={gLon === 0 ? '1' : '0.6'}
                />
              ))}
              {/* Sub-satellite ground trace segments (skip antimeridian wraps) */}
              {groundTrackPoints.map((pt, i) => {
                const next = groundTrackPoints[i + 1];
                if (!next || Math.abs(next.lonDeg - pt.lonDeg) > 180) return null;
                return (
                  <line
                    key={`gt-${pt.timestampMs}`}
                    x1={180 + pt.lonDeg}
                    y1={90 - pt.latDeg}
                    x2={180 + next.lonDeg}
                    y2={90 - next.latDeg}
                    stroke="#22d3ee"
                    strokeWidth="1.8"
                    strokeOpacity="0.85"
                  />
                );
              })}
              {/* Fireball impact dots */}
              {(fireballsQuery.data?.items ?? []).slice(0, 10).map((fb) => (
                <circle
                  key={fb.id}
                  cx={180 + fb.lonDeg}
                  cy={90 - fb.latDeg}
                  r="2.8"
                  fill="#fb923c"
                  opacity="0.85"
                />
              ))}
              {/* City Observer Pin */}
              <circle
                cx={180 + lon}
                cy={90 - lat}
                r="4"
                fill="#10b981"
                stroke="#ffffff"
                strokeWidth="1"
              />
              {/* ISS Instantaneous Nadir Point */}
              {issNadirNow && (
                <circle
                  cx={180 + issNadirNow.lonDeg}
                  cy={90 - issNadirNow.latDeg}
                  r="4"
                  fill="#facc15"
                  stroke="#020617"
                  strokeWidth="1"
                />
              )}
            </svg>
            <div className="mt-2 flex flex-wrap gap-3 font-mono text-[10px] text-slate-400">
              <span className="flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full bg-yellow-400" /> ISS Nadir
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" /> {cityLabel}
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full bg-orange-400" /> CNEOS Bolides
              </span>
            </div>
          </div>

          {/* Live CNEOS Fireballs & Active Meteor Showers */}
          <div className="telemetry-panel p-4" data-testid="fireballs-meteors-panel">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2 font-mono text-xs font-bold text-slate-100 uppercase">
              <span className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-orange-400" /> Active Meteor Showers &amp; CNEOS Fireballs
              </span>
              <span className="text-[10px] font-normal text-amber-300">
                {fireballsQuery.data?.items.length ?? 0} Bolides
              </span>
            </div>
            <div className="mt-2.5 space-y-2 font-mono text-[10px]">
              <div className="text-[9px] text-slate-400 uppercase">
                Nearest Annual Meteor Shower Radiants ({cityLabel})
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {meteorShowers.slice(0, 4).map((sh) => (
                  <div
                    key={sh.id}
                    className={`border px-2 py-1.5 ${
                      sh.activeNow
                        ? 'border-emerald-500/40 bg-emerald-500/10'
                        : 'border-slate-800 bg-[#05070c]'
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold text-slate-100">
                      <span className="truncate">{sh.name.replace(' Meteor Shower', '')}</span>
                      <span className="text-amber-300">ZHR {sh.zhr}</span>
                    </div>
                    <div className="mt-0.5 text-[9px] text-slate-400">
                      Peak {sh.peakDateIso} • Max Alt {sh.radiantAltMaxDeg}° ({sh.parentBody})
                    </div>
                  </div>
                ))}
              </div>
              <div className="pt-1 text-[9px] text-slate-400 uppercase">
                Recent JPL CNEOS Atmospheric Fireball Detections
              </div>
              <div className="max-h-28 space-y-1 overflow-y-auto">
                {(fireballsQuery.data?.items ?? []).slice(0, 5).map((fb) => (
                  <div
                    key={fb.id}
                    className="flex items-center justify-between border border-slate-800/80 bg-[#05070c] px-2 py-1"
                  >
                    <span className="text-slate-200">{fb.dateUtc.slice(0, 16)} UTC</span>
                    <span className="text-slate-400 tabular-nums">
                      {fb.latDeg}°, {fb.lonDeg}°
                    </span>
                    <span className="text-orange-300 tabular-nums">{fb.impactEnergyKt} kt</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Comet Visibility Light-Curves & Planetary Oppositions / Conjunctions */}
        <div className="telemetry-panel p-4" data-testid="comet-conjunction-panel">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div>
              <h2 className="flex items-center gap-2 font-mono text-xs font-bold tracking-wider text-slate-100 uppercase">
                <Calendar className="h-4 w-4 text-cyan-400" /> Comet Light-Curves (90-Day) &amp;
                Planetary Opposition Calendar
              </h2>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-2 font-mono text-[10px]">
              <div className="text-[9px] text-slate-400 uppercase">
                Tracked Comets Apparent Magnitude Forecast
              </div>
              {cometVisibilityCards.map(({ comet, curve, minMag }) => {
                const nowSample = curve[0];
                return (
                  <div
                    key={comet.id}
                    className="flex items-center justify-between gap-2 border border-slate-800/80 bg-[#05070c] px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => selectObject(comet.id, 'solar_system')}
                        className="truncate font-sans text-xs font-semibold text-cyan-300 hover:underline"
                      >
                        {comet.name}
                      </button>
                      <div className="text-[9px] text-slate-400 tabular-nums">
                        r = {nowSample?.rSunAu ?? '—'} AU • Δ = {nowSample?.deltaEarthAu ?? '—'} AU
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-amber-300">Peak {minMag.toFixed(1)}m</div>
                      <div className="text-[9px] text-slate-500">
                        Now {nowSample ? `${nowSample.magV.toFixed(1)}m` : '—'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="space-y-2 font-mono text-[10px]">
              <div className="text-[9px] text-slate-400 uppercase">
                Upcoming Planetary Oppositions, Elongations &amp; Appulses
              </div>
              <div className="max-h-60 divide-y divide-slate-800/70 overflow-y-auto border border-slate-800/80 bg-[#05070c]">
                {planetaryCalendar.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 px-2.5 py-2">
                    <div className="min-w-0">
                      <span className="border border-slate-700 bg-black px-1 py-0.5 text-[8px] text-emerald-300 uppercase">
                        {item.kind}
                      </span>
                      <div className="mt-0.5 font-sans text-xs font-medium text-slate-100">
                        {item.title}
                      </div>
                      <div className="text-[9px] text-slate-400">
                        {item.dateIso.slice(0, 10)} • {item.details}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadIcs(
                          `${item.id}.ics`,
                          buildIcsCalendarEvent({
                            uid: `${item.id}@helios-atlas`,
                            title: item.title,
                            description: item.details,
                            startIso: item.dateIso,
                            durationMin: 60,
                            location: cityLabel,
                          }),
                        )
                      }
                      className="shrink-0 border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-[9px] text-cyan-300 hover:bg-cyan-500/20"
                    >
                      .ICS
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* City Astronomical Events & Almanac */}
        <div className="telemetry-panel p-4" data-testid="city-astronomical-events">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h2 className="flex items-center gap-2 font-mono text-xs font-bold tracking-wider text-slate-100 uppercase">
                <Calendar className="h-4 w-4 text-amber-400" /> Astronomical Events &amp; Sky
                Almanac — {cityLabel}
              </h2>
              {sky.data?.almanac && (
                <p className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                  Moon: {sky.data.almanac.moonPhaseName} ({sky.data.almanac.moonIlluminationPct}%) •
                  Sunset:{' '}
                  {sky.data.almanac.sunsetIso
                    ? new Date(sky.data.almanac.sunsetIso).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : '—'}{' '}
                  • Dark Window:{' '}
                  {sky.data.almanac.astronomicalDuskIso
                    ? new Date(sky.data.almanac.astronomicalDuskIso).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : '—'}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-1 font-mono text-[10px]">
              {(
                [
                  'all',
                  'iss_pass',
                  'planetary',
                  'conjunction',
                  'moon_phase',
                  'meteor_shower',
                  'eclipse',
                ] as const
              ).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setEventFilter(t)}
                  className={`border px-2 py-0.5 uppercase transition ${
                    eventFilter === t
                      ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 divide-y divide-slate-800/70">
            {filteredEvents.map((ev) => (
              <div
                key={ev.id}
                className="flex flex-col justify-between gap-2 py-2.5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[9px] uppercase text-cyan-300">
                      {ev.type.replace('_', ' ')}
                    </span>
                    <span className="text-xs font-semibold text-slate-100">{ev.title}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">{ev.details}</p>
                </div>
                <div className="flex shrink-0 items-center gap-3 font-mono text-[11px]">
                  <div className="text-left sm:text-right">
                    <div className="text-slate-200 tabular-nums">
                      {new Date(ev.dateIso).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                    <div
                      className={`text-[10px] ${
                        ev.isVisibleFromCity ? 'text-emerald-400' : 'text-slate-500'
                      }`}
                    >
                      {ev.visibilityFromCity}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => exportEventIcs(ev)}
                    aria-label={`Export ${ev.title} ICS`}
                    className="inline-flex items-center gap-1 border border-slate-800 bg-slate-950 px-2 py-1 text-[9px] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300"
                  >
                    <CalendarPlus className="h-3 w-3" /> ICS
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Observing Score (Cloud Cover + Seeing) & Aurora Activity Strip */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {sky.data?.conditions && (
            <div className="telemetry-panel p-3.5 font-mono text-[11px]" data-testid="city-observing-score">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-cyan-300 uppercase">
                  <CloudSun className="h-4 w-4" /> Tonight&apos;s Observing Score —{' '}
                  {sky.data.conditions.observingScore}/100
                </div>
                <span
                  className={`border px-2 py-0.5 text-[10px] uppercase ${
                    sky.data.conditions.observingScore >= 70
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                      : sky.data.conditions.observingScore >= 40
                        ? 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                        : 'border-rose-500/50 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {sky.data.conditions.transparencyLabel}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-slate-300 tabular-nums">
                <span>Cloud Cover: {sky.data.conditions.cloudCoverPct}%</span>
                <span>
                  Seeing: {sky.data.conditions.seeingArcsec}&quot; ({sky.data.conditions.seeingLabel})
                </span>
                <span>Humidity: {sky.data.conditions.humidityPct}%</span>
                <span>Wind: {sky.data.conditions.windSpeedKmH} km/h</span>
              </div>
            </div>
          )}

          {sky.data?.aurora && (
            <div
              className="telemetry-panel flex flex-wrap items-center justify-between gap-3 p-3.5 font-mono text-[11px]"
              data-testid="city-aurora-status"
            >
              <div>
                <div className="text-xs font-bold tracking-wider text-emerald-300 uppercase">
                  Aurora Geomagnetic Activity — Kp {sky.data.aurora.kpIndex} (
                  {sky.data.aurora.activityLevel})
                </div>
                <div className="mt-0.5 text-slate-400">
                  Oval Equatorward Edge: {sky.data.aurora.equatorwardBoundaryDeg}° Lat •{' '}
                  {sky.data.aurora.viewingLabel}
                </div>
              </div>
              <span
                className={`border px-2 py-0.5 text-[10px] uppercase ${
                  sky.data.aurora.visibleFromCity
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                {sky.data.aurora.visibleFromCity ? 'AURORA CHANCE AT CITY' : 'LOW LATITUDE FOR AURORA'}
              </span>
            </div>
          )}
        </div>

        {/* Constellations Visible From Your Location */}
        <div className="telemetry-panel p-4" data-testid="city-constellations">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
            <div>
              <h2 className="flex items-center gap-2 font-mono text-xs font-bold tracking-wider text-slate-100 uppercase">
                <Sparkles className="h-4 w-4 text-cyan-400" /> Constellations Visible From{' '}
                {cityLabel}
              </h2>
              <p className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                {visibleConstellationCount} of {allConstellations.length} major constellations
                currently above horizon (&gt;5° alt) • Limiting Magnitude:{' '}
                <span className="text-cyan-300">
                  {sky.data?.limitingMag ? `${sky.data.limitingMag} mag` : '—'}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
              <div className="flex items-center gap-1 border border-slate-800 bg-black p-0.5">
                {[
                  { id: 'visible' as const, label: `Visible Here (${visibleConstellationCount})` },
                  { id: 'all' as const, label: `All ${allConstellations.length}` },
                  { id: 'circumpolar' as const, label: 'Circumpolar' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setConstellationFilter(tab.id)}
                    className={`px-2 py-0.5 uppercase transition ${
                      constellationFilter === tab.id
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 border border-slate-800 bg-black p-0.5">
                <span className="px-1 text-slate-500 uppercase">Sky:</span>
                {[
                  { bortle: 2, label: 'Rural B2' },
                  { bortle: 5, label: 'Suburban B5' },
                  { bortle: 8, label: 'City B8' },
                ].map((opt) => (
                  <button
                    key={opt.bortle}
                    type="button"
                    onClick={() => setBortleClass(opt.bortle)}
                    className={`px-1.5 py-0.5 transition ${
                      bortleClass === opt.bortle
                        ? 'bg-cyan-500/20 text-cyan-300'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Nightly Multi-Target Observing Queue */}
          <div
            data-testid="nightly-observing-queue"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 border border-slate-800 bg-[#05080f] px-3 py-2 font-mono text-[10px]"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-cyan-300 uppercase">
                NIGHT QUEUE ({observingQueue.length}):
              </span>
              {observingQueue.length === 0 ? (
                <span className="text-slate-400">
                  Click + QUEUE on visible constellations below to build an exportable observing plan.
                </span>
              ) : (
                observingQueue.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => toggleObservingQueue(item)}
                    title="Remove from nightly queue"
                    className="inline-flex items-center gap-1 border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-cyan-200 hover:border-red-400/50 hover:text-red-300"
                  >
                    <span>{item.title}</span>
                    <span className="text-slate-400">×</span>
                  </button>
                ))
              )}
            </div>
            {observingQueue.length > 0 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="export-queue-ics"
                  onClick={() => {
                    const startBase = Date.now();
                    const ics = buildMultiEventIcsCalendar(
                      observingQueue.map((item, idx) => {
                        const start = new Date(startBase + idx * 1800_000);
                        return {
                          uid: `helios-queue-${item.id}-${start.getTime()}@helios-atlas`,
                          title: `Observe ${item.title} (${cityLabel})`,
                          description: `${item.subtitle} — ALT ${item.altitudeDeg}° ${item.compassDir}`,
                          location: cityLabel,
                          startIso: start.toISOString(),
                          durationMin: 30,
                        };
                      }),
                    );
                    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8;' });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `helios-night-queue-${cityLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.ics`;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                    URL.revokeObjectURL(url);
                  }}
                  className="inline-flex items-center gap-1 border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-emerald-300 hover:bg-emerald-500/20"
                >
                  <CalendarPlus className="h-3 w-3" /> EXPORT NIGHT PLAN (.ICS)
                </button>
                <button
                  type="button"
                  data-testid="export-queue-json"
                  onClick={() => {
                    const payload = JSON.stringify(
                      { city: cityLabel, lat, lon, targets: observingQueue },
                      null,
                      2,
                    );
                    const blob = new Blob([payload], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `helios-night-queue-${cityLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                    URL.revokeObjectURL(url);
                  }}
                  className="inline-flex items-center gap-1 border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 text-cyan-300 hover:bg-cyan-500/20"
                >
                  <Download className="h-3 w-3" /> JSON
                </button>
              </div>
            )}
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filteredConstellations.map((c) => {
              const imgFailed = failedConImages.includes(c.imageUrl);
              const isQueued = observingQueue.some((q) => q.id === c.id);
              return (
                <div
                  key={c.id}
                  className="flex flex-col justify-between border border-slate-800/80 bg-[#050608] font-mono text-[11px]"
                >
                  <div>
                    <div className="relative h-28 w-full overflow-hidden border-b border-slate-800/80 bg-black">
                      {!imgFailed ? (
                        <img
                          src={c.imageUrl}
                          alt={`${c.name} deep-sky imagery`}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedConImages((prev) =>
                              prev.includes(c.imageUrl) ? prev : [...prev, c.imageUrl],
                            )
                          }
                          className="h-full w-full object-cover opacity-85"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[10px] text-slate-500">
                          IAU {c.abbreviation.toUpperCase()} // {c.hemisphere}
                        </div>
                      )}
                      <span
                        className={`absolute top-2 right-2 border px-1.5 py-0.5 text-[9px] uppercase backdrop-blur-sm ${
                          c.visibilityRating === 'Optimal Overhead' ||
                          c.visibilityRating === 'Clearly Visible'
                            ? 'border-emerald-500/50 bg-black/80 text-emerald-300'
                            : c.visibilityRating === 'Low on Horizon'
                              ? 'border-amber-500/50 bg-black/80 text-amber-300'
                              : 'border-slate-700 bg-black/80 text-slate-400'
                        }`}
                      >
                        {c.visibilityRating}
                      </span>
                      <span className="absolute bottom-1.5 left-2 border border-slate-700/80 bg-black/80 px-1.5 py-0.5 text-[9px] text-cyan-300">
                        IAU {c.abbreviation} • {c.areaSqDeg} deg²
                      </span>
                    </div>

                    <div className="p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-sans text-xs font-bold text-slate-100">{c.name}</div>
                        <span
                          className={`shrink-0 text-[9px] uppercase ${
                            c.canSeeNakedEye ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {c.canSeeNakedEye ? 'Naked-Eye Clear' : 'Binoculars / Below'}
                        </span>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between text-[10px] text-cyan-300 tabular-nums">
                        <span>
                          ALT {c.altitudeDeg}° • AZ {c.azimuthDeg}° {c.compassDir}
                        </span>
                        <span className="text-slate-500">Peak: {c.bestMonth}</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-400 tabular-nums">
                        {c.riseSetSummary}
                      </div>

                      <div className="mt-2 space-y-1 border-t border-slate-800/70 pt-2 font-sans text-[11px]">
                        <div className="text-slate-300">
                          <span className="font-mono text-[9px] text-slate-500 uppercase">
                            Brightest:{' '}
                          </span>
                          {c.brightestStar} ({c.brightestStarMag}m)
                        </div>
                        <div className="line-clamp-2 text-slate-400">{c.mythology}</div>
                        <div className="text-[10px] text-sky-300">
                          <span className="font-mono text-[9px] text-slate-500 uppercase">
                            Deep Sky:{' '}
                          </span>
                          {c.deepSkyHighlights}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex gap-1.5 border-t border-slate-800/70 p-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => selectObject(c.id, 'interstellar')}
                      className="flex-1 border border-cyan-500/40 bg-cyan-500/10 py-1 text-[10px] text-cyan-300 hover:bg-cyan-500/20"
                    >
                      INSPECT IMAGE, STAR MAP &amp; FOV
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        toggleObservingQueue({
                          id: c.id,
                          title: c.name,
                          subtitle: c.deepSkyHighlights,
                          altitudeDeg: c.altitudeDeg,
                          compassDir: c.compassDir,
                        })
                      }
                      className={`border px-2 py-1 text-[10px] transition ${
                        isQueued
                          ? 'border-cyan-400 bg-cyan-500/25 text-cyan-200'
                          : 'border-slate-700 bg-black text-slate-300 hover:border-cyan-500/40 hover:text-cyan-300'
                      }`}
                    >
                      {isQueued ? 'QUEUED' : '+ QUEUE'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        createLog.mutate({
                          cityLabel,
                          objectId: c.id,
                          objectName: c.name,
                          category: 'constellation',
                          optics: 'Naked Eye / Binoculars',
                          seeingRating: 4,
                          notes: `Observed at ${c.altitudeDeg}° alt ${c.compassDir}. ${c.deepSkyHighlights}`,
                        })
                      }
                      className="border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-300 hover:bg-emerald-500/20"
                    >
                      LOG
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* All Multi-Agency Satellite Passes Table */}
        <div>
          <h2 className="mb-2 flex items-center gap-2 font-mono text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            <Satellite className="h-3.5 w-3.5 text-cyan-400" /> All Multi-Agency Satellite Passes
            (Next 48h, &ge;10° Peak Elevation)
          </h2>

          <div className="telemetry-panel overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-[#070b13] font-mono text-[10px] text-slate-400 uppercase">
                <tr>
                  <th className="px-4 py-2">Spacecraft</th>
                  <th className="px-4 py-2">Rise (UTC)</th>
                  <th className="px-4 py-2">Peak El</th>
                  <th className="px-4 py-2">Sweep</th>
                  <th className="px-4 py-2">Duration</th>
                  <th className="px-4 py-2 text-right">3D Orbit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono">
                {(sky.data?.upcomingPasses ?? []).slice(0, 15).map((pass, idx) => (
                  <tr
                    key={`${pass.satelliteId}-${idx}`}
                    onClick={() => setSelectedPass(pass)}
                    className="cursor-pointer hover:bg-slate-900/80"
                  >
                    <td className="px-4 py-2 font-sans font-medium text-slate-100">
                      {pass.satelliteName}
                    </td>
                    <td className="px-4 py-2 text-slate-300 tabular-nums">
                      {pass.aosIso.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="px-4 py-2 font-semibold text-emerald-400 tabular-nums">
                      {pass.maxElevationDeg}°
                    </td>
                    <td className="px-4 py-2 text-slate-300 tabular-nums">
                      {pass.aosCompass} &rarr; {pass.losCompass}
                    </td>
                    <td className="px-4 py-2 text-slate-400 tabular-nums">
                      {Math.round(pass.durationSec / 60)} min
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          selectObject(pass.satelliteId, 'earth_orbit');
                        }}
                        className="border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-0.5 text-[10px] text-cyan-300 hover:bg-cyan-500/25"
                      >
                        TRACK
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Personal Stargazing & Satellite Spotter Logbook */}
        <div className="telemetry-panel p-4" data-testid="observer-logbook">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h2 className="flex items-center gap-2 font-mono text-xs font-bold tracking-wider text-slate-100 uppercase">
                <BookOpen className="h-4 w-4 text-emerald-400" /> Personal Stargazing &amp; Satellite
                Spotter Logbook
              </h2>
              <p className="mt-1 font-mono text-[11px] text-slate-400">
                Persist sighting logs to local observatory SQLite database with JSON &amp; CSV backup
              </p>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-[10px]">
              <button
                type="button"
                onClick={exportLogsJson}
                className="inline-flex items-center gap-1 border border-slate-700 bg-slate-950 px-2 py-1 text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300"
              >
                <Download className="h-3 w-3" /> EXPORT JSON
              </button>
              <button
                type="button"
                onClick={exportLogsCsv}
                className="inline-flex items-center gap-1 border border-slate-700 bg-slate-950 px-2 py-1 text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300"
              >
                <Download className="h-3 w-3" /> EXPORT CSV
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1 border border-slate-700 bg-slate-950 px-2 py-1 text-slate-300 hover:border-amber-500/50 hover:text-amber-300">
                <Upload className="h-3 w-3" /> IMPORT JSON
                <input
                  type="file"
                  accept="application/json,.json"
                  data-testid="import-logbook-json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      try {
                        const raw = JSON.parse(String(reader.result ?? '[]'));
                        const list = Array.isArray(raw) ? raw : [];
                        for (const item of list.slice(0, 20)) {
                          if (item && typeof item.objectName === 'string') {
                            createLog.mutate({
                              cityLabel:
                                typeof item.cityLabel === 'string' ? item.cityLabel : cityLabel,
                              objectName: item.objectName,
                              category:
                                typeof item.category === 'string' ? item.category : 'deep_sky',
                              optics: typeof item.optics === 'string' ? item.optics : 'Telescope',
                              seeingRating:
                                typeof item.seeingRating === 'number' ? item.seeingRating : 4,
                              notes:
                                typeof item.notes === 'string'
                                  ? item.notes
                                  : 'Imported JSON logbook entry',
                            });
                          }
                        }
                      } catch {
                        // Ignore invalid JSON file
                      }
                    };
                    reader.readAsText(file);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          <form
            onSubmit={handleLogSubmit}
            className="mt-3 grid grid-cols-1 gap-2 border-b border-slate-800/70 pb-3 md:grid-cols-6"
          >
            <input
              type="text"
              value={logTarget}
              onChange={(e) => setLogTarget(e.target.value)}
              placeholder="Target (e.g. Orion, ISS)"
              className="border border-slate-700 bg-[#04070d] px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-2"
            />
            <select
              value={logCategory}
              onChange={(e) => setLogCategory(e.target.value)}
              aria-label="Log category"
              className="border border-slate-700 bg-[#04070d] px-2 py-1.5 text-xs text-slate-100 outline-none"
            >
              <option value="constellation">Constellation</option>
              <option value="satellite">Satellite Pass</option>
              <option value="deep_sky">Messier / Deep Sky</option>
              <option value="planet">Planet / Conjunction</option>
            </select>
            <input
              type="text"
              value={logOptics}
              onChange={(e) => setLogOptics(e.target.value)}
              placeholder="Optics / Eyepiece"
              className="border border-slate-700 bg-[#04070d] px-2.5 py-1.5 text-xs text-slate-100 outline-none"
            />
            <select
              value={logSeeing}
              onChange={(e) => setLogSeeing(Number(e.target.value))}
              aria-label="Seeing rating"
              className="border border-slate-700 bg-[#04070d] px-2 py-1.5 text-xs text-slate-100 outline-none"
            >
              {[5, 4, 3, 2, 1].map((r) => (
                <option key={r} value={r}>
                  Seeing {r}/5
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={createLog.isPending}
              className="border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 font-mono text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
            >
              ADD SIGHTING
            </button>
            <input
              type="text"
              value={logNotes}
              onChange={(e) => setLogNotes(e.target.value)}
              placeholder="Observation notes (transparency, magnitude, trail brightness...)"
              className="border border-slate-700 bg-[#04070d] px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-6"
            />
          </form>

          <div className="mt-3 divide-y divide-slate-800/70">
            {(logsQuery.data?.items ?? []).length === 0 ? (
              <div className="py-3 text-center font-mono text-[11px] text-slate-500">
                No logged sightings yet. Record your first observation above or click LOG on any
                constellation.
              </div>
            ) : (
              (logsQuery.data?.items ?? []).map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-start justify-between gap-3 py-2 font-mono text-[11px]"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-sans text-xs font-semibold text-slate-100">
                        {entry.objectName}
                      </span>
                      <span className="border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[9px] uppercase text-cyan-300">
                        {entry.category}
                      </span>
                      <span className="text-[10px] text-emerald-300">
                        Seeing {entry.seeingRating}/5 • {entry.optics}
                      </span>
                    </div>
                    <div className="mt-0.5 font-sans text-xs text-slate-400">{entry.notes}</div>
                    <div className="mt-0.5 text-[10px] text-slate-500">
                      {entry.cityLabel} • {entry.observedAtIso.slice(0, 16).replace('T', ' ')} UTC
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteLog.mutate(entry.id)}
                    aria-label={`Delete log ${entry.objectName}`}
                    className="p-1 text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

export default SkyPassPanel;
