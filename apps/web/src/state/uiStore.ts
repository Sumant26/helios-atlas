import { create } from 'zustand';
import type { ObjectCategory, UniverseScale } from '@helios/astro-core';

export type DossierTab = 'overview' | 'orbit' | 'media' | 'provenance';
export type ObservatoryView = 'atlas' | 'sky' | 'launches' | 'compare' | 'radar' | 'gallery';

export type SatelliteConstellationGroup = 'none' | 'gps-ops' | 'galileo' | 'starlink' | 'amateur';
export type SolarScaleMode = 'schematic' | 'true_proportions';
export type GraphicsPreset = 'cinematic' | 'telemetry';
export type FlightMode = 'orbit' | 'freefly' | 'horizon';

export interface HorizonSurfaceTarget {
  bodyId: string;
  label?: string;
  latDeg?: number;
  lonDeg?: number;
}

export interface CameraPoseSnapshot {
  yawDeg: number;
  pitchDeg: number;
  distance: number;
}

interface UiState {
  activeView: ObservatoryView;
  activeScale: UniverseScale;
  selectedObjectId: string | null;
  trackedObjectId: string | null;
  activeConstellation: SatelliteConstellationGroup;
  focusedSystemId: string | null;
  focusZoomRequest: { id: string; zoom: number; nonce: number } | null;
  compareAId: string;
  compareBId: string;
  categoryFilter: ObjectCategory | 'all';
  searchOpen: boolean;
  railOpen: boolean;
  pipelineModalOpen: boolean;
  dossierTab: DossierTab;
  showOrbits: boolean;
  showLabels: boolean;
  sseConnected: boolean;
  nightVision: boolean;
  showSkyGrid: boolean;
  solarScaleMode: SolarScaleMode;
  graphicsPreset: GraphicsPreset;
  distanceMeasureMode: boolean;
  distanceMeasureTargetId: string | null;
  flightMode: FlightMode;
  horizonTarget: HorizonSurfaceTarget | null;
  cutawayMode: boolean;
  flyToRequest: { id: string; nonce: number } | null;
  shareCameraPose: CameraPoseSnapshot | null;
  tourActive: boolean;
  tourIndex: number;
  transferMission: { originId: string; targetId: string } | null;
  flybyEncounter: {
    objectId: string;
    name: string;
    missDistanceLd: number;
    velocityKmS: number;
    approachIso: string;
  } | null;

  setActiveView: (view: ObservatoryView) => void;
  setActiveScale: (scale: UniverseScale) => void;
  selectObject: (id: string | null, scale?: UniverseScale) => void;
  setTrackedObjectId: (id: string | null) => void;
  setCompareObjects: (aId: string, bId: string) => void;
  openCompareWith: (id: string) => void;
  setCategoryFilter: (category: ObjectCategory | 'all') => void;
  setSearchOpen: (open: boolean) => void;
  setRailOpen: (open: boolean) => void;
  setPipelineModalOpen: (open: boolean) => void;
  setDossierTab: (tab: DossierTab) => void;
  setShowOrbits: (show: boolean) => void;
  setShowLabels: (show: boolean) => void;
  setSseConnected: (connected: boolean) => void;
  toggleNightVision: () => void;
  toggleSkyGrid: () => void;
  setSolarScaleMode: (mode: SolarScaleMode) => void;
  setGraphicsPreset: (preset: GraphicsPreset) => void;
  setDistanceMeasureMode: (enabled: boolean) => void;
  setDistanceMeasureTargetId: (id: string | null) => void;
  setFlightMode: (mode: FlightMode) => void;
  standHere: (target?: HorizonSurfaceTarget | null) => void;
  setCutawayMode: (enabled: boolean) => void;
  toggleCutawayMode: () => void;
  requestFlyTo: (id: string) => void;
  setShareCameraPose: (pose: CameraPoseSnapshot | null) => void;
  setTourActive: (active: boolean) => void;
  setTourIndex: (idx: number) => void;
  setActiveConstellation: (group: SatelliteConstellationGroup) => void;
  enterSolarSystem: (hostId: string) => void;
  exitSolarSystem: () => void;
  requestFocusZoom: (id: string, zoom?: number) => void;
  setTransferMission: (mission: { originId: string; targetId: string } | null) => void;
  setFlybyEncounter: (
    encounter: {
      objectId: string;
      name: string;
      missDistanceLd: number;
      velocityKmS: number;
      approachIso: string;
    } | null,
  ) => void;
}

export const useUiStore = create<UiState>((set) => ({
  activeView: 'atlas',
  activeScale: 'solar_system',
  selectedObjectId: 'probe-jwst',
  trackedObjectId: null,
  activeConstellation: 'none',
  focusedSystemId: null,
  focusZoomRequest: null,
  compareAId: 'planet-earth',
  compareBId: 'planet-mars',
  categoryFilter: 'all',
  searchOpen: false,
  railOpen: true,
  pipelineModalOpen: false,
  dossierTab: 'overview',
  showOrbits: true,
  showLabels: true,
  sseConnected: false,
  nightVision: false,
  showSkyGrid: true,
  solarScaleMode: 'schematic',
  graphicsPreset: 'cinematic',
  distanceMeasureMode: false,
  distanceMeasureTargetId: null,
  flightMode: 'orbit',
  horizonTarget: null,
  cutawayMode: false,
  flyToRequest: null,
  shareCameraPose: null,
  tourActive: false,
  tourIndex: 0,
  transferMission: null,
  flybyEncounter: null,

  setActiveView: (activeView) => set({ activeView }),
  setActiveScale: (activeScale) =>
    set({
      activeScale,
      categoryFilter: 'all',
      activeView: 'atlas',
      focusedSystemId: null,
      horizonTarget: null,
    }),
  selectObject: (selectedObjectId, scale) =>
    set((state) => ({
      selectedObjectId,
      trackedObjectId: selectedObjectId,
      activeScale: scale ?? state.activeScale,
      focusedSystemId:
        scale && scale !== state.activeScale ? null : state.focusedSystemId,
      activeView: selectedObjectId ? 'atlas' : state.activeView,
      dossierTab: selectedObjectId ? 'overview' : state.dossierTab,
    })),
  setTrackedObjectId: (trackedObjectId) => set({ trackedObjectId }),
  setCompareObjects: (compareAId, compareBId) => set({ compareAId, compareBId }),
  openCompareWith: (id) =>
    set((state) => ({
      activeView: 'compare',
      compareAId: id,
      compareBId: id === 'planet-earth' ? 'planet-mars' : state.compareBId === id ? 'planet-earth' : state.compareBId,
    })),
  setCategoryFilter: (categoryFilter) => set({ categoryFilter }),
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  setRailOpen: (railOpen) => set({ railOpen }),
  setPipelineModalOpen: (pipelineModalOpen) => set({ pipelineModalOpen }),
  setDossierTab: (dossierTab) => set({ dossierTab }),
  setShowOrbits: (showOrbits) => set({ showOrbits }),
  setShowLabels: (showLabels) => set({ showLabels }),
  setSseConnected: (sseConnected) => set({ sseConnected }),
  toggleNightVision: () => set((state) => ({ nightVision: !state.nightVision })),
  toggleSkyGrid: () => set((state) => ({ showSkyGrid: !state.showSkyGrid })),
  setSolarScaleMode: (solarScaleMode) => set({ solarScaleMode }),
  setGraphicsPreset: (graphicsPreset) => set({ graphicsPreset }),
  setDistanceMeasureMode: (distanceMeasureMode) =>
    set((state) => ({
      distanceMeasureMode,
      distanceMeasureTargetId: distanceMeasureMode
        ? (state.distanceMeasureTargetId ??
          (state.selectedObjectId === 'planet-earth' ? 'planet-mars' : 'planet-earth'))
        : state.distanceMeasureTargetId,
    })),
  setDistanceMeasureTargetId: (distanceMeasureTargetId) => set({ distanceMeasureTargetId }),
  setFlightMode: (flightMode) =>
    set((state) => ({
      flightMode,
      activeView: 'atlas',
      horizonTarget: flightMode === 'horizon' ? state.horizonTarget : null,
      activeScale:
        flightMode === 'horizon' && !state.horizonTarget
          ? 'earth_orbit'
          : state.activeScale,
    })),
  standHere: (target = null) =>
    set({
      flightMode: 'horizon',
      horizonTarget: target,
      selectedObjectId: target?.bodyId ?? 'planet-earth',
      trackedObjectId: target?.bodyId ?? 'planet-earth',
      activeView: 'atlas',
      dossierTab: 'overview',
      activeScale: target && target.bodyId !== 'planet-earth' ? 'solar_system' : 'earth_orbit',
      focusedSystemId: null,
    }),
  setCutawayMode: (cutawayMode) => set({ cutawayMode }),
  toggleCutawayMode: () => set((state) => ({ cutawayMode: !state.cutawayMode })),
  requestFlyTo: (id) =>
    set((state) => ({
      selectedObjectId: id,
      trackedObjectId: id,
      activeView: 'atlas',
      flyToRequest: { id, nonce: (state.flyToRequest?.nonce ?? 0) + 1 },
    })),
  setShareCameraPose: (shareCameraPose) => set({ shareCameraPose }),
  setTourActive: (tourActive) => set({ tourActive, activeView: 'atlas' }),
  setTourIndex: (tourIndex) => set({ tourIndex }),
  setActiveConstellation: (activeConstellation) => set({ activeConstellation }),
  enterSolarSystem: (hostId) =>
    set({
      focusedSystemId: hostId,
      selectedObjectId: hostId,
      trackedObjectId: null,
      activeScale: hostId.startsWith('gal-') ? 'extragalactic' : 'interstellar',
      activeView: 'atlas',
    }),
  exitSolarSystem: () => set({ focusedSystemId: null }),
  requestFocusZoom: (id, zoom = 3.2) =>
    set((state) => ({
      selectedObjectId: id,
      trackedObjectId: id,
      activeScale: 'solar_system',
      activeView: 'atlas',
      focusZoomRequest: { id, zoom, nonce: (state.focusZoomRequest?.nonce ?? 0) + 1 },
    })),
  setTransferMission: (transferMission) => set({ transferMission }),
  setFlybyEncounter: (flybyEncounter) => set({ flybyEncounter }),
}));
