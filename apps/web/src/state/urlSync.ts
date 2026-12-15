import { useEffect } from 'react';
import { UniverseScaleSchema } from '@helios/astro-core';
import { useUiStore, type ObservatoryView } from './uiStore.js';

const VALID_VIEWS: ReadonlySet<ObservatoryView> = new Set([
  'atlas',
  'sky',
  'launches',
  'compare',
  'radar',
  'gallery',
]);

export function useUrlSync(): void {
  const activeView = useUiStore((s) => s.activeView);
  const activeScale = useUiStore((s) => s.activeScale);
  const selectedObjectId = useUiStore((s) => s.selectedObjectId);
  const focusedSystemId = useUiStore((s) => s.focusedSystemId);
  const compareAId = useUiStore((s) => s.compareAId);
  const compareBId = useUiStore((s) => s.compareBId);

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

    const parsedScale = scaleParam ? UniverseScaleSchema.safeParse(scaleParam) : null;
    useUiStore.setState((prev) => ({
      activeView: viewParam && VALID_VIEWS.has(viewParam) ? viewParam : prev.activeView,
      activeScale: parsedScale?.success ? parsedScale.data : prev.activeScale,
      selectedObjectId: idParam || prev.selectedObjectId,
      focusedSystemId: systemParam || prev.focusedSystemId,
      compareAId: aParam || prev.compareAId,
      compareBId: bParam || prev.compareBId,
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
    } else if (activeView === 'compare') {
      params.set('a', compareAId);
      params.set('b', compareBId);
    }
    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, '', nextUrl);
  }, [activeView, activeScale, selectedObjectId, focusedSystemId, compareAId, compareBId]);
}
