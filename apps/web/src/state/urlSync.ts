import { useEffect } from 'react';
import { UniverseScaleSchema } from '@helios/astro-core';
import { clockStore } from './clockStore.js';
import { useUiStore, type FlightMode, type ObservatoryView } from './uiStore.js';

const VALID_VIEWS: ReadonlySet<ObservatoryView> = new Set([
  'atlas',
  'sky',
  'launches',
  'compare',
  'radar',
  'gallery',
]);

const VALID_MODES: ReadonlySet<FlightMode> = new Set(['orbit', 'freefly', 'horizon']);

export function buildShareUrl(baseUrl: string, pose?: { yawDeg: number; pitchDeg: number; distance: number } | null): string {
  const s = useUiStore.getState();
  const params = new URLSearchParams();
  params.set('view', s.activeView);
  if (s.activeView === 'atlas') {
    params.set('scale', s.activeScale);
    if (s.selectedObjectId) params.set('id', s.selectedObjectId);
    if (s.focusedSystemId) params.set('system', s.focusedSystemId);
    if (s.flightMode !== 'orbit') params.set('mode', s.flightMode);
    if (pose) {
      params.set('yaw', pose.yawDeg.toFixed(1));
      params.set('pitch', pose.pitchDeg.toFixed(1));
      params.set('dist', pose.distance.toFixed(1));
    }
    params.set('t', String(Math.round(clockStore.getSnapshot().timeMs)));
  } else if (s.activeView === 'compare') {
    params.set('a', s.compareAId);
    params.set('b', s.compareBId);
  }
  return `${baseUrl}?${params.toString()}`;
}

export function useUrlSync(): void {
  const activeView = useUiStore((s) => s.activeView);
  const activeScale = useUiStore((s) => s.activeScale);
  const selectedObjectId = useUiStore((s) => s.selectedObjectId);
  const focusedSystemId = useUiStore((s) => s.focusedSystemId);
  const compareAId = useUiStore((s) => s.compareAId);
  const compareBId = useUiStore((s) => s.compareBId);
  const flightMode = useUiStore((s) => s.flightMode);
  const shareCameraPose = useUiStore((s) => s.shareCameraPose);

  // Hydrate once on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get('view') as ObservatoryView | null;
    const scaleParam = params.get('scale');
    const idParam = params.get('id');
    const systemParam = params.get('system');
    const aParam = params.get('a');
    const bParam = params.get('b');
    const modeParam = params.get('mode') as FlightMode | null;
    const yawParam = Number(params.get('yaw'));
    const pitchParam = Number(params.get('pitch'));
    const distParam = Number(params.get('dist'));
    const timeParam = Number(params.get('t'));

    const parsedScale = scaleParam ? UniverseScaleSchema.safeParse(scaleParam) : null;
    const validPose =
      Number.isFinite(yawParam) &&
      Number.isFinite(pitchParam) &&
      Number.isFinite(distParam) &&
      distParam > 0
        ? { yawDeg: yawParam, pitchDeg: pitchParam, distance: distParam }
        : null;

    if (Number.isFinite(timeParam) && timeParam > 0) {
      clockStore.setTimeMs(timeParam);
    }

    useUiStore.setState((prev) => ({
      activeView: viewParam && VALID_VIEWS.has(viewParam) ? viewParam : prev.activeView,
      activeScale: parsedScale?.success ? parsedScale.data : prev.activeScale,
      selectedObjectId: idParam || prev.selectedObjectId,
      focusedSystemId: systemParam || prev.focusedSystemId,
      compareAId: aParam || prev.compareAId,
      compareBId: bParam || prev.compareBId,
      flightMode: modeParam && VALID_MODES.has(modeParam) ? modeParam : prev.flightMode,
      shareCameraPose: validPose ?? prev.shareCameraPose,
    }));
  }, []);

  // Push state to URL cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    params.set('view', activeView);
    if (activeView === 'atlas') {
      params.set('scale', activeScale);
      if (selectedObjectId) params.set('id', selectedObjectId);
      if (focusedSystemId) params.set('system', focusedSystemId);
      if (flightMode !== 'orbit') params.set('mode', flightMode);
      if (shareCameraPose) {
        params.set('yaw', shareCameraPose.yawDeg.toFixed(1));
        params.set('pitch', shareCameraPose.pitchDeg.toFixed(1));
        params.set('dist', shareCameraPose.distance.toFixed(1));
      }
    } else if (activeView === 'compare') {
      params.set('a', compareAId);
      params.set('b', compareBId);
    }
    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, '', nextUrl);
  }, [
    activeView,
    activeScale,
    selectedObjectId,
    focusedSystemId,
    compareAId,
    compareBId,
    flightMode,
    shareCameraPose,
  ]);
}
