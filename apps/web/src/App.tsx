import React, { Suspense, lazy, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useAllSpaceObjects,
  useDsnSnapshot,
  useObjectTrajectory,
  useSkyReport,
  useSpaceWeather,
  useTelemetryStream,
  useTelescopePointing,
} from './state/apiHooks.js';
import { useCityStore } from './state/cityStore.js';
import { useUiStore } from './state/uiStore.js';
import { useUrlSync } from './state/urlSync.js';
import { TopTelemetryBar } from './features/TopTelemetryBar.js';
import { ExplorerRail } from './features/ExplorerRail.js';
import { ObjectDossierDrawer } from './features/ObjectDossierDrawer.js';
import { TimeScrubberBar } from './features/TimeScrubberBar.js';
import { CommandSearchModal } from './features/CommandSearchModal.js';
import { CosmicTourOverlay } from './features/CosmicTourOverlay.js';

const SpaceViewport = lazy(() => import('./visualization/SpaceViewport.js'));
const SkyPassPanel = lazy(() => import('./features/SkyPassPanel.js'));
const LaunchesCrewPanel = lazy(() => import('./features/LaunchesCrewPanel.js'));
const ComparePanel = lazy(() => import('./features/ComparePanel.js'));
const CloseApproachRadarPanel = lazy(() => import('./features/CloseApproachRadarPanel.js'));
const CapturedGalleryPanel = lazy(() => import('./features/CapturedGalleryPanel.js'));
const PipelineHealthModal = lazy(() => import('./features/PipelineHealthModal.js'));

const queryClient = new QueryClient();

const PanelLoader: React.FC = () => (
  <div className="flex flex-1 items-center justify-center bg-black font-mono text-xs text-slate-400">
    INITIALIZING TELEMETRY MODULE...
  </div>
);

export const ObservatoryShell: React.FC = () => {
  useTelemetryStream();
  useUrlSync();
  const activeView = useUiStore((s) => s.activeView);
  const selectedObjectId = useUiStore((s) => s.selectedObjectId);
  const [hudPortalEl, setHudPortalEl] = useState<HTMLDivElement | null>(null);

  const objectsQuery = useAllSpaceObjects();
  const dsnQuery = useDsnSnapshot();
  const weatherQuery = useSpaceWeather();
  const pointingQuery = useTelescopePointing();
  const trajectoryQuery = useObjectTrajectory(selectedObjectId);
  const cities = useCityStore((s) => s.cities);
  const activeCityId = useCityStore((s) => s.activeCityId);
  const activeCity = cities.find((c) => c.id === activeCityId) ?? cities[0];
  const skyQuery = useSkyReport(activeCity?.lat ?? 12.9716, activeCity?.lon ?? 77.5946, true);

  const objects = objectsQuery.data?.items ?? [];

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#010308] text-slate-100">
      {activeView === 'atlas' && (
        <div className="absolute inset-0 z-0">
          <Suspense fallback={<PanelLoader />}>
            <SpaceViewport
              objects={objects}
              selectedTrajectory={trajectoryQuery.data?.points}
              weather={weatherQuery.data?.items ?? []}
              telescopePointings={pointingQuery.data?.items ?? []}
              hudPortalEl={hudPortalEl}
            />
          </Suspense>
        </div>
      )}

      <div className="relative z-20 shrink-0">
        <TopTelemetryBar
          dsnLinkCount={dsnQuery.data?.links.length ?? 0}
          totalCatalogObjects={objectsQuery.data?.total ?? objects.length}
          nextIssPassIso={skyQuery.data?.issPasses[0]?.aosIso ?? null}
          activeCityLabel={activeCity?.label}
        />
      </div>

      <main
        className={`relative z-10 flex min-h-0 flex-1 overflow-hidden ${
          activeView === 'atlas' ? 'pointer-events-none' : ''
        }`}
      >
        {activeView === 'atlas' && (
          <>
            <ExplorerRail
              objects={objects}
              dsn={dsnQuery.data}
              weather={weatherQuery.data?.items ?? []}
            />

            <div
              ref={setHudPortalEl}
              className="pointer-events-none relative min-w-0 flex-1"
            >
              <CosmicTourOverlay />
            </div>

            <ObjectDossierDrawer trajectory={trajectoryQuery.data} objects={objects} />
          </>
        )}

        <Suspense fallback={<PanelLoader />}>
          {activeView === 'sky' && <SkyPassPanel objects={objects} />}
          {activeView === 'launches' && <LaunchesCrewPanel />}
          {activeView === 'compare' && <ComparePanel objects={objects} />}
          {activeView === 'radar' && <CloseApproachRadarPanel />}
          {activeView === 'gallery' && <CapturedGalleryPanel objects={objects} />}
        </Suspense>
      </main>

      {(activeView === 'atlas' || activeView === 'compare') && (
        <div className="relative z-20 shrink-0">
          <TimeScrubberBar />
        </div>
      )}
      <CommandSearchModal objects={objects} />
      <Suspense fallback={null}>
        <PipelineHealthModal />
      </Suspense>
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <ObservatoryShell />
    </QueryClientProvider>
  );
};

export default App;
