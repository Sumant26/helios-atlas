// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BASELINE_SPACE_OBJECTS,
  CURATED_CAPTURED_PHOTOS,
  getWorldRotationHours,
  PLANETARY_SURFACE_ENVIRONMENTS,
  PLANETARY_SURFACE_LANDMARKS,
} from '@helios/astro-core';
import { CapturedGalleryPanel } from '../src/features/CapturedGalleryPanel.js';
import { CommandSearchModal } from '../src/features/CommandSearchModal.js';
import { ComparePanel } from '../src/features/ComparePanel.js';
import { CosmicTourOverlay } from '../src/features/CosmicTourOverlay.js';
import { ExoplanetSystemOrrery } from '../src/features/ExoplanetSystemOrrery.js';
import { LaunchesCrewPanel } from '../src/features/LaunchesCrewPanel.js';
import { NeoScatterPlot } from '../src/features/NeoScatterPlot.js';
import { ObjectDossierDrawer } from '../src/features/ObjectDossierDrawer.js';
import { ObjectVisualCard } from '../src/features/ObjectVisualCard.js';
import { PolarSkyDome } from '../src/features/PolarSkyDome.js';
import { TimeScrubberBar } from '../src/features/TimeScrubberBar.js';
import { TopTelemetryBar } from '../src/features/TopTelemetryBar.js';
import { clockStore } from '../src/state/clockStore.js';
import { useCityStore } from '../src/state/cityStore.js';
import { useUiStore } from '../src/state/uiStore.js';
import { buildShareUrl, useUrlSync } from '../src/state/urlSync.js';
import { useWatchlistStore } from '../src/state/watchlistStore.js';
import {
  buildRingMesh,
  buildSphereMesh,
  computeOrbitCameraEye,
  computeSurfaceObserverPose,
  EARTH_3D_RADIUS,
  geoToEarth3d,
  invertMat4,
  lookAtMat4,
  multiplyMat4,
  perspectiveMat4,
  PLANETARY_AXIAL_TILT_DEG,
  projectWorldToScreen,
} from '../src/visualization/math3d.js';
import {
  buildSolarBeltPoints,
  computeObjectScenePosition,
  mapSolarAuToScene,
} from '../src/visualization/sceneMath.js';
import { classifySpaceEngineShader } from '../src/visualization/SpaceEngineShaderPreview.js';
import {
  buildGalacticNebulaBand,
  buildSpectralStarfield,
  buildStellarCoronaAndSpikes,
  isRelativisticBlackHole,
} from '../src/visualization/spaceEngineLayers.js';
import { propagateBatchSync } from '../src/workers/orbitWorker.js';

describe('@helios/web UI components', () => {
  beforeEach(() => {
    useUiStore.setState({
      activeScale: 'solar_system',
      selectedObjectId: 'probe-jwst',
      trackedObjectId: null,
      categoryFilter: 'all',
      searchOpen: false,
      railOpen: true,
      pipelineModalOpen: false,
      dossierTab: 'overview',
      showOrbits: true,
      showLabels: true,
      sseConnected: false,
    });
    clockStore.resetToLive();
  });

  afterEach(() => {
    cleanup();
  });

  it('switches universe scale modes in TopTelemetryBar', () => {
    render(<TopTelemetryBar dsnLinkCount={3} totalCatalogObjects={25} />);
    const earthBtn = screen.getByRole('button', { name: /Earth Orbit/i });
    fireEvent.click(earthBtn);
    expect(useUiStore.getState().activeScale).toBe('earth_orbit');

    const galaxiesBtn = screen.getByRole('button', { name: /Extragalactic/i });
    fireEvent.click(galaxiesBtn);
    expect(useUiStore.getState().activeScale).toBe('extragalactic');

    const nightBtn = screen.getByTestId('night-vision-toggle');
    fireEvent.click(nightBtn);
    expect(useUiStore.getState().nightVision).toBe(true);
    expect(document.documentElement.classList.contains('night-vision')).toBe(true);
    fireEvent.click(nightBtn);
    expect(useUiStore.getState().nightVision).toBe(false);
  });

  it('filters and selects space objects in CommandSearchModal', () => {
    useUiStore.setState({ searchOpen: true });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <CommandSearchModal objects={BASELINE_SPACE_OBJECTS} />
      </QueryClientProvider>,
    );

    const input = screen.getByPlaceholderText(/Search satellites, probes/i);
    fireEvent.change(input, { target: { value: 'Andromeda' } });

    expect(screen.getByTestId('search-live-archives-btn')).toBeInTheDocument();
    const option = screen.getByRole('button', { name: /^Andromeda Galaxy/i });
    fireEvent.click(option);

    expect(useUiStore.getState().selectedObjectId).toBe('gal-m31');
    expect(useUiStore.getState().activeScale).toBe('extragalactic');
    expect(useUiStore.getState().searchOpen).toBe(false);
  });

  it('controls playback rate and LIVE reset in TimeScrubberBar', () => {
    render(<TimeScrubberBar />);

    const speedBtn = screen.getByRole('button', { name: '1d/s' });
    fireEvent.click(speedBtn);
    expect(clockStore.getSnapshot().playbackRate).toBe(86_400);

    const liveBtn = screen.getByRole('button', { name: /LIVE/i });
    fireEvent.click(liveBtn);
    expect(clockStore.getSnapshot().playbackRate).toBe(1);
    expect(clockStore.getSnapshot().live).toBe(true);
  });

  it('renders immediate NASA image for flagship objects and procedural preview fallback otherwise', () => {
    const saturn = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'planet-saturn');
    const apophis = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'neo-apophis');
    if (!saturn || !apophis) throw new Error('Missing baseline objects');

    const { rerender } = render(
      <ObjectVisualCard object={saturn} mediaItems={[]} isLoadingMedia={false} />,
    );
    expect(screen.getByRole('img', { name: /Saturn/i })).toBeInTheDocument();

    rerender(<ObjectVisualCard object={apophis} mediaItems={[]} isLoadingMedia={false} />);
    expect(screen.getByRole('img', { name: /99942 Apophis/i })).toBeInTheDocument();

    rerender(
      <ObjectVisualCard
        object={{ ...apophis, imageUrl: undefined }}
        mediaItems={[]}
        isLoadingMedia={false}
      />,
    );
    expect(screen.getByLabelText(/Visual representation of 99942 Apophis/i)).toBeInTheDocument();

    rerender(
      <ObjectVisualCard
        object={apophis}
        mediaItems={[
          {
            nasaId: 'PIA01364',
            title: 'Apophis Radar Observation',
            description: 'Goldstone radar',
            thumbUrl: 'https://images-assets.nasa.gov/image/PIA01364/PIA01364~thumb.jpg',
          },
        ]}
        isLoadingMedia={false}
      />,
    );
    expect(screen.getByRole('img', { name: 'Apophis Radar Observation' })).toBeInTheDocument();

    const orion = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'con-orion');
    if (!orion) throw new Error('Missing Orion constellation object');
    rerender(<ObjectVisualCard object={orion} mediaItems={[]} isLoadingMedia={false} />);
    expect(screen.getByRole('img', { name: /Orion/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'STAR MAP' }));
    expect(screen.getByTestId('constellation-star-chart')).toBeInTheDocument();
    expect(screen.getByTestId('fov-selector-strip')).toBeInTheDocument();
    expect(screen.getByTestId('telescope-fov-reticle')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /250mm/i }));
    expect(screen.getByTestId('constellation-star-chart')).toHaveTextContent('250mm (5.2°)');
    fireEvent.click(screen.getByRole('button', { name: 'Sensor/Mosaic' }));
    expect(screen.getByTestId('sensor-framing-controls')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '2×2 MOSAIC' }));
    expect(screen.getByTestId('mosaic-2x2-tiles')).toBeInTheDocument();
    expect(screen.getByTestId('constellation-star-chart')).toHaveTextContent('2×2 MOSAIC');
  });

  it('switches comparison presets and displays separation metrics in ComparePanel', () => {
    render(<ComparePanel objects={BASELINE_SPACE_OBJECTS} />);
    expect(screen.getByTestId('compare-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /JWST vs Voyager 1/i }));
    expect(useUiStore.getState().compareAId).toBe('probe-jwst');
    expect(useUiStore.getState().compareBId).toBe('probe-voyager1');
    expect(screen.getByText('Live Separation')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Earth vs Mars/i }));
    expect(screen.getByTestId('hohmann-planner')).toBeInTheDocument();
    const porkchopCard = screen.getByTestId('porkchop-plot-card');
    expect(porkchopCard).toBeInTheDocument();
    expect(porkchopCard).toHaveTextContent('Minimum-Δv Launch Slot');
  });

  it('renders PolarSkyDome, NeoScatterPlot, and toggles Watchlist pins', () => {
    const onSelect = vi.fn();
    render(
      <>
        <PolarSkyDome
          planets={[
            {
              id: 'planet-jupiter',
              name: 'Jupiter',
              altitudeDeg: 45,
              azimuthDeg: 180,
              compassDir: 'S',
              isAboveHorizon: true,
              nextRiseIso: null,
              nextSetIso: null,
            },
          ]}
          constellations={[
            {
              id: 'con-orion',
              name: 'Orion',
              abbreviation: 'Ori',
              colorHex: '#60a5fa',
              stars: [
                { name: 'Rigel', mag: 0.13, altitudeDeg: 35, azimuthDeg: 140 },
                { name: 'Betelgeuse', mag: 0.42, altitudeDeg: 50, azimuthDeg: 132 },
              ],
              edges: [[0, 1]],
            },
          ]}
          onSelectObject={onSelect}
        />
        <NeoScatterPlot
          events={[
            {
              id: 'cad-1',
              objectId: 'neo-apophis',
              designation: '99942',
              name: '99942 Apophis',
              approachIso: '2029-04-13T21:46:00Z',
              missDistanceLd: 0.1,
              missDistanceKm: 38000,
              relativeVelocityKmS: 7.4,
              estimatedDiameterKm: 0.34,
              hazardous: true,
              source: 'JPL',
            },
          ]}
          thresholdLd={15}
        />
      </>,
    );

    expect(screen.getByTestId('polar-sky-dome')).toBeInTheDocument();
    expect(screen.getByTestId('dome-grid-controls')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'EQUATOR' }));
    expect(screen.getByTestId('dome-equatorial-arc')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('dome-constellation-con-orion'));
    expect(onSelect).toHaveBeenCalledWith('con-orion', 'interstellar');
    expect(screen.getByTestId('neo-scatter-plot')).toBeInTheDocument();

    const before = useWatchlistStore.getState().pinnedIds.includes('planet-mars');
    useWatchlistStore.getState().togglePin('planet-mars');
    expect(useWatchlistStore.getState().pinnedIds.includes('planet-mars')).toBe(!before);
  });

  it('adds, selects, and removes custom cities in cityStore', () => {
    useCityStore.getState().addCity({ label: 'Pune', country: 'India', lat: 18.5204, lon: 73.8567 });
    const added = useCityStore.getState().cities.find((c) => c.label === 'Pune');
    expect(added).toBeDefined();
    expect(useCityStore.getState().activeCityId).toBe(added?.id);
    if (added) {
      useCityStore.getState().removeCity(added.id);
      expect(useCityStore.getState().cities.some((c) => c.id === added.id)).toBe(false);
    }
  });

  it('renders ISRO filter button in LaunchesCrewPanel and curated photos in CapturedGalleryPanel', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['launches'], {
      launches: [
        {
          id: 'l1',
          name: 'LVM3 | Gaganyaan',
          provider: 'ISRO',
          rocket: 'LVM3',
          missionName: 'Gaganyaan',
          missionDescription: 'ISRO orbital flight',
          padName: 'SLP',
          locationName: 'Sriharikota',
          netIso: new Date(Date.now() + 86_400_000).toISOString(),
          statusName: 'Go',
          source: 'ISRO',
        },
      ],
      astronauts: [
        {
          id: 'astro-iss-1',
          name: 'Jessica Watkins',
          agency: 'NASA',
          nationality: 'American',
          craft: 'International Space Station (ISS)',
          inSpace: true,
          flightsCount: 2,
          twitterHandle: '@astro_watkins',
          twitterUrl: 'https://x.com/astro_watkins',
          source: 'Launch Library 2',
        },
      ],
      astronautRoster: [
        {
          id: 'astro-isro-axiom',
          name: 'Gp Capt Shubhanshu Shukla (ISRO)',
          agency: 'ISRO',
          agencyFullName: 'Indian Space Research Organisation',
          nationality: 'India',
          craft: 'ISS / Gaganyaan Program',
          role: 'Pilot',
          inSpace: false,
          flightsCount: 1,
          spacewalksCount: 0,
          timeInSpace: '14d 0h',
          bio: 'ISRO Gaganyaan astronaut-designate and test pilot.',
          twitterHandle: '@isro',
          twitterUrl: 'https://x.com/isro',
          instagramHandle: '@isro.dos',
          instagramUrl: 'https://www.instagram.com/isro.dos/',
          wikiUrl: 'https://en.wikipedia.org/wiki/Shubhanshu_Shukla',
          source: 'ISRO Human Spaceflight Centre',
        },
      ],
      cached: true,
      source: 'Test',
    });
    qc.setQueryData(['gallery'], {
      items: CURATED_CAPTURED_PHOTOS,
      total: CURATED_CAPTURED_PHOTOS.length,
    });

    render(
      <QueryClientProvider client={qc}>
        <LaunchesCrewPanel />
        <CapturedGalleryPanel objects={BASELINE_SPACE_OBJECTS} />
      </QueryClientProvider>,
    );

    expect(screen.getAllByRole('button', { name: 'ISRO', exact: true }).length).toBe(2);
    expect(screen.getAllByRole('button', { name: 'ESA', exact: true }).length).toBe(2);
    expect(screen.getByRole('button', { name: 'Roscosmos', exact: true })).toBeInTheDocument();
    expect(screen.getByTestId('live-webcast-panel')).toHaveTextContent(
      'ISS HD Earth Viewing / NASA+',
    );
    expect(screen.getByText('LVM3 | Gaganyaan')).toBeInTheDocument();
    expect(screen.getByText('Cosmic Cliffs in the Carina Nebula')).toBeInTheDocument();
    expect(screen.getByText(/Mission Specifications Directory/i)).toBeInTheDocument();

    // Clicking astronaut opens profile & account handles modal
    fireEvent.click(screen.getByTestId('astronaut-card-astro-isro-axiom'));
    const modal = screen.getByTestId('astronaut-profile-modal');
    expect(modal).toBeInTheDocument();
    expect(modal).toHaveTextContent('Indian Space Research Organisation');
    expect(modal).toHaveTextContent('X / Twitter: @isro');
    expect(modal).toHaveTextContent('Instagram: @isro.dos');
    expect(modal).toHaveTextContent('14d 0h');
    fireEvent.click(screen.getByRole('button', { name: 'Close astronaut profile' }));
    expect(screen.queryByTestId('astronaut-profile-modal')).not.toBeInTheDocument();
  });

  it('computes planetocentric moon scene offsets, belt geometry, and worker propagation', () => {
    const byId = new Map(BASELINE_SPACE_OBJECTS.map((o) => [o.id, o]));
    const earth = byId.get('planet-earth');
    const luna = byId.get('moon-luna');
    if (!earth || !luna) throw new Error('Missing Earth or Luna');

    const now = Date.UTC(2026, 11, 12, 0, 0, 0);
    const liveMap = new Map();
    const earthPos = computeObjectScenePosition(earth, now, 'solar_system', liveMap, undefined, byId);
    const lunaPos = computeObjectScenePosition(luna, now, 'solar_system', liveMap, undefined, byId);
    expect(earthPos).not.toBeNull();
    expect(lunaPos).not.toBeNull();
    if (earthPos && lunaPos) {
      const distScene = Math.hypot(
        lunaPos[0] - earthPos[0],
        lunaPos[1] - earthPos[1],
        lunaPos[2] - earthPos[2],
      );
      expect(distScene).toBeGreaterThan(5);
      expect(distScene).toBeLessThan(30);
    }

    const belt = buildSolarBeltPoints(2.15, 3.25, 50, 7);
    expect(belt).toHaveLength(50);

    const iss = byId.get('sat-iss');
    if (!iss?.tle || !earth.kepler) throw new Error('Missing ISS or Earth');
    const batch = propagateBatchSync({
      requestId: 1,
      timestampMs: now,
      satellites: [{ id: iss.id, tle: iss.tle }],
      keplerBodies: [{ id: earth.id, kepler: earth.kepler }],
    });
    expect(batch.satellites).toHaveLength(1);
    expect(batch.keplerBodies).toHaveLength(1);
  });

  it('renders ExoplanetSystemOrrery, PolarSkyDome deep-sky markers, and CosmicTourOverlay', () => {
    const trappistE = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'exo-trappist-1e');
    if (!trappistE) throw new Error('Missing TRAPPIST-1 e');

    const onSelect = vi.fn();
    useUiStore.setState({ tourActive: true, tourIndex: 0 });

    render(
      <>
        <ExoplanetSystemOrrery
          object={trappistE}
          objects={BASELINE_SPACE_OBJECTS}
          simTimeMs={Date.UTC(2026, 11, 12, 0, 0, 0)}
          onSelectObject={onSelect}
        />
        <PolarSkyDome
          planets={[]}
          deepSkyTargets={[
            {
              id: 'ds-m42',
              name: 'Orion Nebula',
              category: 'deep_sky',
              scale: 'interstellar',
              altitudeDeg: 48,
              azimuthDeg: 145,
              compassDir: 'SE',
              colorHex: '#f472b6',
              isAboveHorizon: true,
            },
          ]}
          onSelectObject={onSelect}
        />
        <CosmicTourOverlay />
      </>,
    );

    expect(screen.getByTestId('exoplanet-host-orrery')).toHaveTextContent('7 Worlds');
    fireEvent.click(screen.getByTestId('open-3d-exo-system-btn'));
    expect(useUiStore.getState().focusedSystemId).toBe('star-trappist1');
    fireEvent.click(screen.getByTestId('dome-dso-ds-m42'));
    expect(onSelect).toHaveBeenCalledWith('ds-m42', 'interstellar');

    expect(screen.getByTestId('cosmic-tour-hud')).toHaveTextContent('Cosmic Scale Tour (1/9)');
    fireEvent.click(screen.getByRole('button', { name: /NEXT/i }));
    expect(useUiStore.getState().tourIndex).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Exit cosmic tour' }));
    expect(useUiStore.getState().tourActive).toBe(false);
  });

  it('renders TopTelemetryBar ISS pass countdown pill and NASA APOD card in CapturedGalleryPanel', () => {
    const soonIso = new Date(Date.now() + 24 * 60_000).toISOString();
    render(
      <TopTelemetryBar
        dsnLinkCount={2}
        totalCatalogObjects={25}
        nextIssPassIso={soonIso}
        activeCityLabel="Bengaluru"
      />,
    );
    const countdownBtn = screen.getByTestId('topbar-iss-countdown');
    expect(countdownBtn).toHaveTextContent(/ISS T-\d+m/);
    fireEvent.click(countdownBtn);
    expect(useUiStore.getState().activeView).toBe('sky');
    cleanup();

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['captured-gallery'], {
      count: CURATED_CAPTURED_PHOTOS.length,
      items: CURATED_CAPTURED_PHOTOS,
    });
    qc.setQueryData(['apod'], {
      date: '2026-12-12',
      title: 'Deep Pillars Mosaic',
      explanation: 'High dynamic range cosmic pillar mosaic.',
      imageUrl: 'https://apod.nasa.gov/apod/image/pillars.jpg',
      mediaType: 'image',
      copyright: 'NASA/ESA',
      source: 'NASA APOD',
      cached: false,
    });

    render(
      <QueryClientProvider client={qc}>
        <CapturedGalleryPanel objects={BASELINE_SPACE_OBJECTS} />
      </QueryClientProvider>,
    );
    const apodCard = screen.getByTestId('nasa-apod-card');
    expect(apodCard).toHaveTextContent('Deep Pillars Mosaic');
    expect(apodCard).toHaveTextContent('NASA APOD');
    cleanup();

    const m51 = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'gal-m51');
    if (!m51) throw new Error('Missing M51');
    render(
      <ObjectVisualCard
        object={m51}
        mediaItems={[
          {
            nasaId: 'hips-dss2-gal-m51',
            title: 'Whirlpool DSS2 Cutout',
            description: 'DSS2 sky survey',
            thumbUrl: 'https://alasky.cds.unistra.fr/hips-image-services/hips2fits?fov=0.22',
          },
        ]}
        isLoadingMedia={false}
      />,
    );
    expect(screen.getByTestId('object-visual-preview')).toHaveTextContent('SKY SURVEY');
    expect(screen.getByTestId('multiband-hips-controls')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '2MASS IR' }));
    fireEvent.click(screen.getByRole('button', { name: '0.5°' }));
    const surveyImg = screen.getByTestId('object-visual-preview').querySelector('img');
    expect(surveyImg?.getAttribute('src')).toContain('CDS%2FP%2F2MASS%2Fcolor');
    expect(surveyImg?.getAttribute('src')).toContain('fov=0.5');
    cleanup();

    window.history.replaceState(null, '', '/?view=atlas&scale=interstellar&system=star-trappist1');
    const UrlSyncHarness = () => {
      useUrlSync();
      return null;
    };
    render(<UrlSyncHarness />);
    expect(useUiStore.getState().activeScale).toBe('interstellar');
    expect(useUiStore.getState().focusedSystemId).toBe('star-trappist1');
    cleanup();

    const linearPos = mapSolarAuToScene(5.2, 0, 0, 'true_proportions');
    expect(linearPos[0]).toBeCloseTo(218.4, 1);

    render(<TimeScrubberBar />);
    fireEvent.change(screen.getByTestId('time-epoch-select'), { target: { value: 'apollo11' } });
    expect(new Date(clockStore.getSnapshot().timeMs).toISOString()).toBe('1969-07-20T20:17:40.000Z');
    cleanup();
    clockStore.resetToLive();

    const jupiter = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'planet-jupiter');
    if (!jupiter) throw new Error('Missing Jupiter');
    useUiStore.setState({ selectedObjectId: 'planet-jupiter', activeScale: 'solar_system', dossierTab: 'overview' });
    const qcInterior = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcInterior.setQueryData(['object', 'planet-jupiter'], {
      object: jupiter,
      activeDsnLinks: [],
    });
    render(
      <QueryClientProvider client={qcInterior}>
        <ObjectDossierDrawer objects={BASELINE_SPACE_OBJECTS} />
      </QueryClientProvider>,
    );
    const interiorCard = screen.getByTestId('planetary-interior-card');
    expect(interiorCard).toBeInTheDocument();
    expect(interiorCard).toHaveTextContent('Liquid Metallic Hydrogen');
    fireEvent.click(screen.getByRole('button', { name: /Liquid/i }));
    expect(interiorCard).toHaveTextContent('Conducting Proton-Electron Fluid');

    // SpaceEngine procedural starfield, galactic nebula band, corona spikes & GLSL shader toggle
    expect(buildSpectralStarfield(120)).toHaveLength(120);
    expect(buildGalacticNebulaBand(60)).toHaveLength(60);
    const jupShader = classifySpaceEngineShader(jupiter);
    expect(jupShader.badge).toBe('GAS GIANT GLSL');
    expect(jupShader.isGasGiant).toBe(1);
    const coronaCheck = buildStellarCoronaAndSpikes([
      {
        id: 'planet-jupiter',
        object: jupiter,
        scenePos: [100, 0, 0],
        radiusPx: 6.5,
        color: [255, 200, 140, 255],
      },
    ]);
    expect(coronaCheck.halos.length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByTestId('visual-render-mode-toggle'));
    expect(screen.getByTestId('spaceengine-shader-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('object-visual-preview')).toHaveTextContent('GAS GIANT GLSL');

    // True 3D geometry & perspective camera projection tests
    const sphereMesh = buildSphereMesh(8, 12);
    expect(sphereMesh.vertexCount).toBe(9 * 13);
    expect(sphereMesh.indexCount).toBe(8 * 12 * 6);
    const ringMesh = buildRingMesh(0.45, 1.0, 24);
    expect(ringMesh.vertexCount).toBe(25 * 2);
    const earthZero = geoToEarth3d(0, 0, 0);
    expect(earthZero[0]).toBeCloseTo(EARTH_3D_RADIUS, 4);
    const iss3d = geoToEarth3d(0, 0, 420);
    expect(iss3d[0]).toBeGreaterThan(EARTH_3D_RADIUS);

    const eye = computeOrbitCameraEye([0, 0, 0], 0, 0, 100);
    expect(eye[0]).toBeCloseTo(100, 4);
    const viewProj = multiplyMat4(
      perspectiveMat4(Math.PI / 3, 1.6, 0.25, 4000),
      lookAtMat4(eye, [0, 0, 0], [0, 0, 1]),
    );
    const projectedCenter = projectWorldToScreen([0, 0, 0], viewProj, 1280, 800);
    expect(projectedCenter.visible).toBe(true);
    expect(projectedCenter.x).toBeCloseTo(640, 1);
    expect(projectedCenter.y).toBeCloseTo(400, 1);

    const inv = invertMat4(viewProj);
    const prod = multiplyMat4(viewProj, inv);
    expect(prod[0]).toBeCloseTo(1, 3);
    expect(prod[5]).toBeCloseTo(1, 3);
    expect(prod[10]).toBeCloseTo(1, 3);
    expect(prod[15]).toBeCloseTo(1, 3);

    // Axial tilts, surface observer planetarium vectors, cutaway/flight mode & URL sharing
    expect(PLANETARY_AXIAL_TILT_DEG['planet-uranus']).toBeCloseTo(97.77, 2);
    const surf = computeSurfaceObserverPose(0, 0, 0, 45);
    expect(surf.up[0]).toBeCloseTo(1, 4);
    expect(Math.hypot(surf.eye[0], surf.eye[1], surf.eye[2])).toBeGreaterThan(EARTH_3D_RADIUS);

    useUiStore.getState().setFlightMode('freefly');
    expect(useUiStore.getState().flightMode).toBe('freefly');
    useUiStore.getState().toggleCutawayMode();
    expect(useUiStore.getState().cutawayMode).toBe(true);
    const shareUrl = buildShareUrl('https://helios.local/', {
      yawDeg: 25,
      pitchDeg: 18,
      distance: 120,
    });
    expect(shareUrl).toContain('mode=freefly');
    expect(shareUrl).toContain('yaw=25.0');
    useUiStore.getState().setFlightMode('orbit');
    useUiStore.getState().setCutawayMode(false);
  });

  it('excludes Earth-orbit X-ray telescopes from black-hole rendering and provides real explored landmarks/environments', () => {
    const xrism = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'sat-xrism');
    const sgra = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'ds-sgra');
    expect(xrism).toBeDefined();
    expect(sgra).toBeDefined();
    if (xrism) expect(isRelativisticBlackHole(xrism)).toBe(false);
    if (sgra) expect(isRelativisticBlackHole(sgra)).toBe(true);

    const marsSites = PLANETARY_SURFACE_LANDMARKS['planet-mars'];
    expect(marsSites?.some((s) => s.name.includes('Jezero Crater'))).toBe(true);
    expect(marsSites?.some((s) => s.name.includes('Gale Crater'))).toBe(true);
    expect(PLANETARY_SURFACE_ENVIRONMENTS['planet-mars']?.gravityMs2).toBeCloseTo(3.72, 2);
    expect(getWorldRotationHours('planet-mars')).toBeCloseTo(24.6229, 3);
    expect(getWorldRotationHours('planet-venus')).toBeLessThan(0);

    // Real catalog imagery & exoplanet parent links
    const trappist1e = BASELINE_SPACE_OBJECTS.find((o) => o.id === 'exo-trappist-1e');
    expect(trappist1e?.parentId).toBe('star-trappist1');
    expect(trappist1e?.imageUrl).toBeTruthy();
    expect(BASELINE_SPACE_OBJECTS.every((o) => Boolean(o.imageUrl))).toBe(true);
  });
});
