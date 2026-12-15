import React, { useEffect } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Compass,
  Eye,
  EyeOff,
  Globe2,
  Image as ImageIcon,
  MoonStar,
  PanelLeft,
  Radar,
  Radio,
  Rocket,
  Search,
} from 'lucide-react';
import type { UniverseScale } from '@helios/astro-core';
import { useUiStore, type ObservatoryView } from '../state/uiStore.js';

function formatPassCountdown(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0 && ms > -600_000) return 'ISS OVERHEAD';
  if (ms <= 0) return null;
  const totalMin = Math.round(ms / 60_000);
  if (totalMin < 60) return `ISS T-${totalMin}m`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return `ISS T-${hrs}h${String(mins).padStart(2, '0')}m`;
}

const SCALES: Array<{ id: UniverseScale; label: string; shortLabel: string }> = [
  { id: 'earth_orbit', label: 'Earth Orbit', shortLabel: 'Earth' },
  { id: 'solar_system', label: 'Solar System', shortLabel: 'Solar' },
  { id: 'interstellar', label: 'Interstellar', shortLabel: 'Stars' },
  { id: 'extragalactic', label: 'Extragalactic', shortLabel: 'Galaxies' },
];

const VIEWS: Array<{ id: ObservatoryView; label: string; icon: React.ReactNode }> = [
  { id: 'atlas', label: '3D Atlas', icon: <Globe2 className="h-3.5 w-3.5" /> },
  { id: 'sky', label: 'Sky Pass', icon: <Compass className="h-3.5 w-3.5" /> },
  { id: 'launches', label: 'Launches', icon: <Rocket className="h-3.5 w-3.5" /> },
  { id: 'compare', label: 'Compare', icon: <ArrowLeftRight className="h-3.5 w-3.5" /> },
  { id: 'radar', label: 'NEO Radar', icon: <Radar className="h-3.5 w-3.5" /> },
  { id: 'gallery', label: 'Photos', icon: <ImageIcon className="h-3.5 w-3.5" /> },
];

interface TopTelemetryBarProps {
  dsnLinkCount: number;
  totalCatalogObjects: number;
  nextIssPassIso?: string | null;
  activeCityLabel?: string;
}

export const TopTelemetryBar: React.FC<TopTelemetryBarProps> = ({
  dsnLinkCount,
  totalCatalogObjects,
  nextIssPassIso,
  activeCityLabel,
}) => {
  const issCountdown = formatPassCountdown(nextIssPassIso);
  const activeView = useUiStore((s) => s.activeView);
  const activeScale = useUiStore((s) => s.activeScale);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const setActiveScale = useUiStore((s) => s.setActiveScale);
  const setSearchOpen = useUiStore((s) => s.setSearchOpen);
  const railOpen = useUiStore((s) => s.railOpen);
  const setRailOpen = useUiStore((s) => s.setRailOpen);
  const showOrbits = useUiStore((s) => s.showOrbits);
  const setShowOrbits = useUiStore((s) => s.setShowOrbits);
  const sseConnected = useUiStore((s) => s.sseConnected);
  const setPipelineModalOpen = useUiStore((s) => s.setPipelineModalOpen);
  const nightVision = useUiStore((s) => s.nightVision);
  const toggleNightVision = useUiStore((s) => s.toggleNightVision);
  const tourActive = useUiStore((s) => s.tourActive);
  const setTourActive = useUiStore((s) => s.setTourActive);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('night-vision', nightVision);
    }
  }, [nightVision]);

  return (
    <header className="z-30 flex min-h-13 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/95 px-3 py-1.5 backdrop-blur md:px-4">
      {/* Left: Brand & Rail toggle */}
      <div className="flex items-center gap-2">
        {activeView === 'atlas' && (
          <button
            type="button"
            onClick={() => setTourActive(!tourActive)}
            aria-pressed={tourActive}
            data-testid="cosmic-tour-toggle"
            title="Start Guided Cosmic Scale Tour"
            className={`hidden h-8 items-center gap-1 rounded-md border px-2 font-mono text-[10px] uppercase transition sm:inline-flex ${
              tourActive
                ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-cyan-500/40 hover:text-white'
            }`}
          >
            <Compass className="h-3.5 w-3.5 text-cyan-400" />
            <span className="hidden lg:inline">Tour</span>
          </button>
        )}

        {activeView === 'atlas' && (
          <button
            type="button"
            onClick={() => setRailOpen(!railOpen)}
            aria-label="Toggle explorer rail"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-800 bg-slate-900 text-slate-300 transition hover:border-slate-700 hover:text-white"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
        )}

        <button
          type="button"
          onClick={() => setActiveView('atlas')}
          className="flex items-center gap-2 text-left"
        >
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
            <Compass className="h-4 w-4" />
          </span>
          <div className="hidden sm:block">
            <div className="text-xs font-bold tracking-wider text-slate-100 uppercase">
              Helios Atlas
            </div>
            <div className="text-[10px] text-slate-400 tabular-nums">
              {totalCatalogObjects} cataloged objects
            </div>
          </div>
        </button>
      </div>

      {/* Center: Observatory Modules + Scale Selector */}
      <div className="flex flex-wrap items-center gap-2">
        <nav
          aria-label="Observatory modules"
          className="flex items-center gap-0.5 rounded-lg border border-slate-800 bg-slate-900/90 p-0.5"
        >
          {VIEWS.map((view) => {
            const active = activeView === view.id;
            return (
              <button
                key={view.id}
                type="button"
                onClick={() => setActiveView(view.id)}
                aria-pressed={active}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                  active
                    ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {view.icon}
                <span className="hidden sm:inline">{view.label}</span>
              </button>
            );
          })}
        </nav>

        {activeView === 'atlas' && (
          <nav
            aria-label="Universe scale selector"
            className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-0.5"
          >
            {SCALES.map((scale) => {
              const active = activeScale === scale.id;
              return (
                <button
                  key={scale.id}
                  type="button"
                  onClick={() => setActiveScale(scale.id)}
                  aria-pressed={active}
                  className={`rounded-md px-2 py-1 text-xs font-medium transition md:px-2.5 ${
                    active
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="hidden lg:inline">{scale.label}</span>
                  <span className="lg:hidden">{scale.shortLabel}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* Right: Search, ISS Pass Countdown, Orbit Toggle, DSN & Pipeline Health */}
      <div className="flex items-center gap-1.5 md:gap-2">
        {issCountdown && (
          <button
            type="button"
            onClick={() => setActiveView('sky')}
            data-testid="topbar-iss-countdown"
            title={`Next ISS pass for ${activeCityLabel ?? 'active city'} — open Sky Pass`}
            className="hidden h-8 items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 font-mono text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20 lg:inline-flex"
          >
            <Compass className="h-3.5 w-3.5 text-emerald-400" />
            <span>{issCountdown}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          aria-label="Open universal search"
          className="inline-flex h-8 items-center gap-2 rounded-md border border-slate-800 bg-slate-900 px-2.5 text-xs text-slate-300 transition hover:border-sky-500/50 hover:text-white"
        >
          <Search className="h-3.5 w-3.5 text-sky-400" />
          <span className="hidden xl:inline">Search space...</span>
          <kbd className="hidden rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400 sm:inline">
            ⌘K
          </kbd>
        </button>

        {activeView === 'atlas' && (
          <button
            type="button"
            onClick={() => setTourActive(!tourActive)}
            aria-pressed={tourActive}
            data-testid="cosmic-tour-toggle"
            title="Start Guided Cosmic Scale Tour"
            className={`hidden h-8 items-center gap-1 rounded-md border px-2 font-mono text-[10px] uppercase transition sm:inline-flex ${
              tourActive
                ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-cyan-500/40 hover:text-white'
            }`}
          >
            <Compass className="h-3.5 w-3.5 text-cyan-400" />
            <span className="hidden lg:inline">Tour</span>
          </button>
        )}

        {activeView === 'atlas' && (
          <button
            type="button"
            onClick={() => setShowOrbits(!showOrbits)}
            aria-pressed={showOrbits}
            title={showOrbits ? 'Hide orbital paths' : 'Show orbital paths'}
            className="hidden h-8 items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900 px-2.5 text-xs text-slate-300 transition hover:border-slate-700 hover:text-white sm:inline-flex"
          >
            {showOrbits ? (
              <Eye className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <EyeOff className="h-3.5 w-3.5 text-slate-500" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={toggleNightVision}
          aria-pressed={nightVision}
          aria-label="Toggle Night Vision mode"
          data-testid="night-vision-toggle"
          title="Astronomer Red Night-Vision Mode (preserves dark adaptation)"
          className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs transition ${
            nightVision
              ? 'border-rose-500/60 bg-rose-500/20 text-rose-300'
              : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-white'
          }`}
        >
          <MoonStar className="h-3.5 w-3.5" />
          <span className="hidden xl:inline font-mono text-[10px] uppercase">RED</span>
        </button>

        <button
          type="button"
          onClick={() => setPipelineModalOpen(true)}
          title="Backend Ingestion & Telemetry Status"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900 px-2.5 text-xs text-slate-300 transition hover:border-slate-700 hover:text-white"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              sseConnected ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <Radio className="hidden h-3.5 w-3.5 text-sky-400 sm:inline" />
          <span className="hidden tabular-nums md:inline">DSN {dsnLinkCount}</span>
          <Activity className="h-3.5 w-3.5 text-slate-400 md:hidden" />
        </button>
      </div>
    </header>
  );
};
