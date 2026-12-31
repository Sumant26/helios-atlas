import { expect, test } from '@playwright/test';

test.describe('Helios Atlas Observatory E2E', () => {
  test('loads universe viewport, searches objects, inspects dossier & pipeline health', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');

    // Header & Viewport rendered
    await expect(page.getByText('Helios Atlas')).toBeVisible();
    await expect(page.getByTestId('space-viewport')).toBeVisible();
    await expect(page.getByTestId('space-3d-canvas')).toBeVisible();

    // Default dossier for JWST loads from API with visual preview & live location telemetry
    const dossier = page.getByTestId('object-dossier');
    await expect(dossier).toBeVisible();
    await expect(dossier).toContainText('James Webb Space Telescope');
    await expect(dossier.getByTestId('object-visual-preview')).toBeVisible();
    await expect(dossier.getByTestId('live-location-telemetry')).toContainText(
      'Live Location & Movement',
    );
    await expect(dossier.getByTestId('live-location-telemetry')).toContainText('From Earth:');
    await expect(dossier.getByTestId('telescope-live-pointing')).toBeVisible();

    // Toggle Night Vision red mode on and back off
    await page.getByTestId('night-vision-toggle').click();
    await expect(page.locator('html')).toHaveClass(/night-vision/);
    await page.getByTestId('night-vision-toggle').click();
    await expect(page.locator('html')).not.toHaveClass(/night-vision/);

    // Switch to Orbit tab and verify trajectory loaded
    await dossier.getByRole('button', { name: 'Orbit' }).click();
    await expect(dossier).toContainText('Trajectory Points:');

    // Open Universal Search and jump to ISRO Aditya-L1 (verifying ISRO data + image preview)
    await page.getByRole('button', { name: 'Open universal search' }).click();
    const searchDialog = page.getByRole('dialog', { name: 'Universal Space Search' });
    await expect(searchDialog).toBeVisible();
    const searchInput = searchDialog.getByPlaceholder(/Search satellites, probes/i);
    await searchInput.fill('Aditya-L1');
    await searchDialog.getByRole('button', { name: /Aditya-L1/i }).first().click();
    await expect(dossier).toContainText('Aditya-L1');
    await expect(dossier.getByTestId('solar-live-drawer')).toBeVisible();
    await expect(dossier.getByTestId('rtlt-ping-simulator')).toBeVisible();
    await dossier.getByRole('button', { name: 'SEND DSN PING' }).click();
    await expect(dossier.getByTestId('rtlt-ping-simulator')).toContainText('Outbound beam');
    await expect(dossier.getByTestId('object-visual-preview').locator('img')).toBeVisible();
    await expect(page.getByTestId('solar-scale-mode-btn')).toContainText('SCALE: SCHEMATIC');
    await page.getByTestId('solar-scale-mode-btn').click();
    await expect(page.getByTestId('solar-scale-mode-btn')).toContainText('SCALE: TRUE AU');
    await page.getByTestId('solar-scale-mode-btn').click();
    await expect(page.getByTestId('graphics-quality-btn')).toContainText('GFX: SPACEENGINE');
    await page.getByTestId('graphics-quality-btn').click();
    await expect(page.getByTestId('flight-mode-toggle')).toContainText('MODE: ORBIT');
    await page.getByTestId('flight-mode-toggle').click();
    await expect(page.getByTestId('flight-mode-hud')).toContainText('FREE-FLY COCKPIT');
    await page.getByTestId('flight-mode-hud').getByRole('button', { name: 'EXIT' }).click();
    await expect(page.getByTestId('flight-mode-toggle')).toContainText('MODE: ORBIT');
    await page.getByTestId('share-view-btn').click();
    await expect(page.getByTestId('share-view-btn')).toContainText('LINK COPIED');
    await expect(page.getByTestId('graphics-quality-btn')).toContainText('GFX: RADAR');
    await page.getByTestId('graphics-quality-btn').click();
    await expect(page.getByTestId('flight-mode-toggle')).toContainText('MODE: ORBIT');
    await page.getByTestId('flight-mode-toggle').click();
    await expect(page.getByTestId('flight-mode-hud')).toContainText('FREE-FLY COCKPIT');
    await page.getByTestId('flight-mode-hud').getByRole('button', { name: 'EXIT' }).click();
    await expect(page.getByTestId('flight-mode-toggle')).toContainText('MODE: ORBIT');
    await page.getByTestId('share-view-btn').click();
    await expect(page.getByTestId('share-view-btn')).toContainText('LINK COPIED');

    // Search for Orion constellation, open dossier, altitude curve, star chart, and 2x2 mosaic
    await page.getByRole('button', { name: 'Open universal search' }).click();
    await searchInput.fill('Orion');
    await searchDialog.getByRole('button', { name: /Orion \(The Hunter\)/i }).first().click();
    await expect(dossier).toContainText('Orion (The Hunter)');
    await expect(dossier).toContainText('Rigel');
    await expect(dossier.getByTestId('target-altitude-curve')).toBeVisible();
    await dossier.getByRole('button', { name: 'STAR MAP' }).click();
    await expect(dossier.getByTestId('constellation-star-chart')).toBeVisible();
    await expect(dossier.getByTestId('fov-selector-strip')).toBeVisible();
    await dossier.getByRole('button', { name: /250mm/i }).click();
    await expect(dossier.getByTestId('constellation-star-chart')).toContainText('250mm');
    await dossier.getByRole('button', { name: 'Sensor/Mosaic' }).click();
    await dossier.getByRole('button', { name: '2×2 MOSAIC' }).click();
    await expect(dossier.getByTestId('mosaic-2x2-tiles')).toBeVisible();

    // Switch scales to Extragalactic, verify breadcrumbs & zoom into TRAPPIST-1 3D system
    await expect(page.getByTestId('cosmic-zoom-breadcrumbs')).toBeVisible();
    await expect(page.getByTestId('distance-meter-toggle')).toBeVisible();
    await page.getByTestId('distance-meter-toggle').click();
    await expect(page.getByTestId('viewport-distance-hud')).toBeVisible();
    await page.getByTestId('viewport-distance-hud').getByRole('button', { name: 'CLOSE' }).click();
    await expect(page.getByTestId('time-epoch-select')).toBeVisible();
    await page.getByTestId('viewport-zoom-in').click();
    await page.getByRole('button', { name: /Extragalactic/i }).click();
    await expect(page.getByText(/Whirlpool Galaxy/i).first()).toBeVisible();
    await page.getByText(/Whirlpool Galaxy/i).first().click();
    await expect(dossier.getByTestId('cosmology-metrics-card')).toBeVisible();
    await dossier.getByRole('button', { name: 'Orbit' }).click();
    await expect(dossier.getByTestId('export-orbit-csv')).toBeVisible();

    // Dive into 3D TRAPPIST-1 Exoplanet System via Interstellar & zoom back out
    await page.getByRole('button', { name: /STAR SYSTEMS/i }).click();
    await page.getByText(/TRAPPIST-1/i).first().click();
    await expect(page.getByTestId('enter-exo-system-btn')).toBeVisible();
    await page.getByTestId('enter-exo-system-btn').click();
    await expect(page.getByTestId('exit-exo-system-btn')).toBeVisible();
    await page.getByTestId('exit-exo-system-btn').click();

    // Switch scales to Earth Orbit, toggle NASA GIBS imagery, & check ISS live station crew card
    await page.getByRole('button', { name: /Earth Orbit/i }).click();
    await expect(page.getByTestId('toggle-gibs-earth-btn')).toContainText('EARTH: VECTOR');
    await page.getByTestId('toggle-gibs-earth-btn').click();
    await expect(page.getByTestId('toggle-gibs-earth-btn')).toContainText('EARTH: NASA VIIRS');
    await page.getByTestId('toggle-gibs-earth-btn').click();
    await expect(page.getByTestId('toggle-gibs-earth-btn')).toContainText('EARTH: VECTOR');
    await expect(page.getByText(/International Space Station/i).first()).toBeVisible();
    await page.getByText(/International Space Station/i).first().click();
    await dossier.getByRole('button', { name: 'Overview' }).click();
    await expect(dossier.getByTestId('station-live-crew-card')).toBeVisible();

    // Open Pipeline Health Modal
    await page.getByTitle('Backend Ingestion & Telemetry Status').click();
    await expect(
      page.getByText('Enterprise Ingestion & Circuit Breaker Telemetry'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Close pipeline health modal' }).click();

    // Switch through Sky Pass, Add City, ISS Briefing, Astronomical Events, Launches, Compare, and NEO Radar
    await page.getByRole('button', { name: /Sky Pass/i }).click();
    await expect(page.getByTestId('sky-pass-panel')).toContainText('Over Your Sky Right Now');
    await expect(page.getByTestId('polar-sky-dome')).toBeVisible();
    await expect(page.getByTestId('dome-grid-controls')).toBeVisible();
    await page.getByTestId('dome-grid-controls').getByRole('button', { name: 'EQUATOR' }).click();
    await expect(page.getByTestId('dome-equatorial-arc')).toBeVisible();
    await expect(page.getByTestId('polar-scope-clock')).toBeVisible();
    await expect(page.getByTestId('polar-reticle-svg')).toBeVisible();
    await page.getByLabel('Meridian flip target').selectOption('con-cygnus');
    await expect(page.getByTestId('sky-alert-controls')).toBeVisible();
    await expect(page.getByLabel('Alert webhook URL')).toBeVisible();
    await page.getByTestId('sky-alert-controls').getByRole('button', { name: 'PREVIEW' }).click();
    await expect(page.getByTestId('sky-alert-status')).toContainText('ALERT');
    await expect(page.getByTestId('iss-city-briefing')).toBeVisible();
    await expect(page.getByTestId('city-observing-score')).toBeVisible();
    await expect(page.getByTestId('city-aurora-status')).toBeVisible();
    await expect(page.getByTestId('city-astronomical-events')).toBeVisible();
    await expect(page.getByTestId('city-constellations')).toBeVisible();
    await page.getByTestId('city-constellations').getByRole('button', { name: /All 24/i }).click();
    await expect(page.getByTestId('city-constellations')).toContainText('Orion');
    await expect(page.getByTestId('nightly-observing-queue')).toBeVisible();
    await page.getByTestId('city-constellations').getByRole('button', { name: '+ QUEUE' }).first().click();
    await expect(page.getByTestId('export-queue-ics')).toBeVisible();
    await page.getByTestId('city-constellations').getByRole('button', { name: /Rural B2/i }).click();
    await expect(page.getByTestId('city-constellations')).toContainText('Limiting Magnitude');
    await expect(page.getByTestId('nl-sky-planner')).toBeVisible();
    await expect(page.getByTestId('satellite-doppler-panel')).toBeVisible();
    await expect(page.getByTestId('listen-doppler-btn')).toBeVisible();
    await expect(page.getByTestId('twilight-flare-panel')).toBeVisible();
    await expect(page.getByTestId('satellite-groundtrack-map')).toBeVisible();
    await expect(page.getByTestId('fireballs-meteors-panel')).toBeVisible();
    await expect(page.getByTestId('comet-conjunction-panel')).toBeVisible();
    await expect(page.getByRole('button', { name: /ICS/i }).first()).toBeVisible();

    // Test Stargazing Logbook creation and deletion
    const logbook = page.getByTestId('observer-logbook');
    await expect(logbook).toBeVisible();
    await expect(logbook.getByText('IMPORT JSON')).toBeVisible();
    await expect(page.getByTestId('import-logbook-json')).toBeAttached();
    await logbook.getByPlaceholder(/Target/i).fill('M42 Orion Nebula E2E');
    await logbook.getByRole('button', { name: 'ADD SIGHTING' }).click();
    await expect(logbook).toContainText('M42 Orion Nebula E2E');
    await logbook.getByRole('button', { name: 'Delete log M42 Orion Nebula E2E' }).click();

    await page.getByRole('button', { name: /Add City/i }).click();
    const cityForm = page.getByTestId('add-city-form');
    await expect(cityForm).toBeVisible();
    await cityForm.getByPlaceholder('City Name').fill('Seattle');
    await cityForm.getByPlaceholder('Lat (-90..90)').fill('47.6062');
    await cityForm.getByPlaceholder('Lon (-180..180)').fill('-122.3321');
    await cityForm.getByRole('button', { name: 'SAVE CITY' }).click();
    await expect(page.getByTestId('sky-pass-panel')).toContainText('Seattle');

    await page.getByRole('button', { name: /Launches/i }).click();
    await expect(page.getByTestId('launches-crew-panel')).toContainText(
      'Live Astronauts & Multi-Agency Launch Countdowns',
    );
    await expect(page.getByTestId('live-webcast-panel')).toBeVisible();
    await page.getByTestId('launches-crew-panel').getByRole('button', { name: 'ISRO', exact: true }).click();
    await expect(page.getByTestId('launches-crew-panel')).toContainText('ISRO');

    // Return briefly via Compare -> 3D Atlas and check Mars 3D Cutaway + Surface Horizon launcher
    await page.getByRole('button', { name: /Compare/i }).click();
    await expect(page.getByTestId('compare-panel')).toContainText(
      'Side-by-Side Object Comparison',
    );
    await expect(page.getByTestId('hohmann-planner')).toBeVisible();
    await expect(page.getByTestId('porkchop-plot-card')).toBeVisible();
    await page.getByRole('button', { name: 'PLOT TRANSFER IN 3D ATLAS' }).click();
    await expect(page.getByTestId('viewport-transfer-hud')).toContainText('Hohmann Transfer');
    await page.getByTestId('viewport-transfer-hud').getByRole('button', { name: 'CLEAR' }).click();

    await page.getByRole('button', { name: /NEO Radar/i }).click();
    await expect(page.getByTestId('neo-radar-panel')).toContainText(
      'Close-Approach Radar Timeline',
    );
    await expect(page.getByTestId('neo-scatter-plot')).toBeVisible();
    await expect(page).toHaveURL(/view=radar/);
    await page.getByRole('button', { name: 'SIMULATE FLYBY' }).first().click();
    await expect(page.getByTestId('viewport-flyby-hud')).toContainText('Close-Flyby Encounter');
    await page.getByTestId('viewport-flyby-hud').getByRole('button', { name: 'CLEAR' }).click();

    await page.getByRole('button', { name: /Photos/i }).click();
    await expect(page.getByTestId('nasa-apod-card')).toBeVisible();
    await expect(page.getByTestId('captured-gallery-panel')).toContainText(
      'Cosmic Cliffs in the Carina Nebula',
    );
    await expect(page.getByTestId('captured-gallery-panel')).toContainText(
      'Mission Specifications Directory',
    );
    await page
      .getByTestId('captured-gallery-panel')
      .getByRole('button', { name: 'JAXA', exact: true })
      .click();
    await expect(page.getByTestId('captured-gallery-panel')).toContainText('Hayabusa2');

    // Return to 3D Atlas and check mobile viewport
    await page.getByRole('button', { name: /3D Atlas/i }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('space-viewport')).toBeVisible();
    await expect(page.getByTestId('object-dossier')).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('verifies SpaceEngine 3D cutaway, Fly-To, and Solar System Scope Surface Horizon mode', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByTestId('space-3d-canvas')).toBeVisible();

    const dossier = page.getByTestId('object-dossier');
    await page.getByRole('button', { name: /PLN Mars/i }).click();
    await expect(dossier).toContainText('Mars');
    await expect(dossier.getByTestId('focus-system-btn')).toContainText('FLY INTO SYSTEM');
    await expect(dossier.getByTestId('dossier-stand-here-btn')).toContainText('STAND HERE');
    await expect(dossier.getByTestId('toggle-3d-cutaway-btn')).toBeVisible();
    await dossier.getByTestId('toggle-3d-cutaway-btn').click();
    await expect(dossier.getByTestId('toggle-3d-cutaway-btn')).toContainText('3D CUTAWAY: ON');
    await dossier.getByTestId('fly-to-object-btn').click();
    await dossier.getByTestId('dossier-stand-here-btn').click();
    await expect(page.getByTestId('flight-mode-hud')).toContainText('Mars');
    await expect(page.getByTestId('horizon-site-select')).toBeVisible();
    await page.getByTestId('horizon-site-select').selectOption('Mars · Gale Crater (Curiosity)');
    await expect(page.getByTestId('flight-mode-hud')).toContainText('Gale Crater');
    await expect(page.getByTestId('horizon-details-panel')).toBeVisible();
    await expect(page.getByTestId('horizon-details-panel')).toContainText('3.72 m/s²');
    await expect(page.getByTestId('horizon-details-panel')).toContainText('Aeolis Mons');
    await expect(page.getByTestId('horizon-ephemeris-list')).toContainText('Phobos');
    await expect(page.getByTestId('horizon-ephemeris-list')).toContainText('Jupiter');
    await expect(page.getByTestId('horizon-time-controls')).toBeVisible();
    await page.getByTestId('horizon-time-controls').getByRole('button', { name: 'DAWN' }).click();
    await page.getByTestId('horizon-time-controls').getByRole('button', { name: 'MIDNIGHT' }).click();
    await page.getByTestId('flight-mode-hud').getByRole('button', { name: 'EXIT' }).click();

    // Fly into real exoplanet system (TRAPPIST-1) and verify system-worlds-strip
    await page.getByRole('button', { name: /Open universal search/i }).click();
    await page.getByPlaceholder(/Search satellites/i).fill('TRAPPIST-1');
    await page.getByRole('button', { name: /TRAPPIST-1/i }).first().click();
    await expect(dossier).toContainText('TRAPPIST-1');
    await dossier.getByTestId('focus-system-btn').click();
    await expect(page.getByTestId('system-worlds-strip')).toBeVisible();
    await expect(page.getByTestId('system-worlds-strip')).toContainText('TRAPPIST-1');
    await expect(page.getByTestId('system-worlds-strip')).toContainText('6.1d');

    // Launch Surface Horizon Planetarium from Sky Pass and pan to North compass
    await page.getByRole('button', { name: /Sky Pass/i }).click();
    await expect(page.getByTestId('open-horizon-3d-btn')).toBeVisible();
    await page.getByTestId('open-horizon-3d-btn').click();
    await expect(page.getByTestId('flight-mode-hud')).toContainText('SURFACE HORIZON');
    await expect(page.getByTestId('flight-mode-hud')).toContainText('SUN');
    await page.getByTestId('flight-mode-hud').getByRole('button', { name: 'N', exact: true }).click();
    await expect(page.getByTestId('flight-mode-hud')).toContainText('AZ 0°');
    await page.getByTestId('flight-mode-hud').getByRole('button', { name: 'EXIT' }).click();
    await expect(page.getByTestId('flight-mode-toggle')).toContainText('MODE: ORBIT');

    expect(pageErrors).toEqual([]);
  });
});
