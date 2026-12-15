import React, { useEffect, useMemo, useState } from 'react';
import { AtSign, ExternalLink, Globe2, Rocket, Users, X } from 'lucide-react';
import type { AstronautInSpace } from '@helios/astro-core';
import { useLaunchesAndCrew } from '../state/apiHooks.js';
import { useUiStore } from '../state/uiStore.js';

function formatCountdown(netIso: string, nowMs: number): string {
  const diffSec = Math.round((Date.parse(netIso) - nowMs) / 1000);
  const abs = Math.abs(diffSec);
  const days = Math.floor(abs / 86400);
  const hrs = Math.floor((abs % 86400) / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  const secs = abs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const prefix = diffSec >= 0 ? 'T-' : 'T+';
  return `${prefix}${days}d ${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

export const LaunchesCrewPanel: React.FC = () => {
  const feed = useLaunchesAndCrew(true);
  const selectObject = useUiStore((s) => s.selectObject);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [providerFilter, setProviderFilter] = useState('ALL');
  const [crewTab, setCrewTab] = useState<'all' | 'in_space' | 'corps'>('all');
  const [crewSearch, setCrewSearch] = useState('');
  const [selectedAstronaut, setSelectedAstronaut] = useState<AstronautInSpace | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!selectedAstronaut) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedAstronaut(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedAstronaut]);

  const launches = feed.data?.launches ?? [];
  const astronauts = feed.data?.astronauts ?? [];
  const astronautRoster = feed.data?.astronautRoster ?? [];

  const allCrew = useMemo(() => {
    const seen = new Set<string>();
    const combined: AstronautInSpace[] = [];
    for (const a of [...astronauts, ...astronautRoster]) {
      const k = a.name.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        combined.push(a);
      }
    }
    return combined;
  }, [astronauts, astronautRoster]);

  const filteredCrew = useMemo(() => {
    const base =
      crewTab === 'in_space'
        ? astronauts
        : crewTab === 'corps'
          ? astronautRoster
          : allCrew;
    const q = crewSearch.trim().toLowerCase();
    return base.filter((a) => {
      if (providerFilter !== 'ALL') {
        const f = providerFilter.toUpperCase();
        const ag = `${a.agency} ${a.agencyFullName ?? ''}`.toUpperCase();
        if (f === 'RFSA' || f === 'ROSCOSMOS') {
          if (!ag.includes('RFSA') && !ag.includes('ROSCOSMOS')) return false;
        } else if (f === 'SPACEX') {
          if (!ag.includes('SPACEX') && !ag.includes('SPX')) return false;
        } else if (!ag.includes(f)) {
          return false;
        }
      }
      if (q) {
        return (
          a.name.toLowerCase().includes(q) ||
          a.agency.toLowerCase().includes(q) ||
          a.nationality.toLowerCase().includes(q) ||
          a.craft.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [crewTab, astronauts, astronautRoster, allCrew, providerFilter, crewSearch]);

  const providers = useMemo(() => {
    const set = new Set<string>(['ISRO', 'NASA', 'SpaceX', 'ESA', 'JAXA', 'CNSA']);
    for (const l of launches) set.add(l.provider);
    return ['ALL', ...Array.from(set)];
  }, [launches]);

  const filteredLaunches = useMemo(() => {
    if (providerFilter === 'ALL') return launches;
    const f = providerFilter.toUpperCase();
    return launches.filter((l) => {
      const p = l.provider.toUpperCase();
      if (f === 'ISRO') return p.includes('ISRO') || p.includes('INDIAN SPACE RESEARCH');
      if (f === 'ESA') return p.includes('ESA') || p.includes('ARIANESPACE');
      if (f === 'CNSA') return p.includes('CNSA') || p.includes('CHINA AEROSPACE') || p.includes('CASC');
      return p.includes(f);
    });
  }, [launches, providerFilter]);

  const stationTargetId = (craft: string): string | null => {
    const upper = craft.toUpperCase();
    if (upper.includes('TIANGONG') || upper.includes('SHENZHOU')) return 'sat-tiangong';
    if (upper.includes('ISS') || upper.includes('DRAGON') || upper.includes('SOYUZ')) return 'sat-iss';
    return null;
  };

  return (
    <section
      aria-label="Live Astronauts and Active Launches"
      data-testid="launches-crew-panel"
      className="telemetry-grid-bg flex-1 overflow-y-auto bg-black p-4 md:p-6"
    >
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="telemetry-panel flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h1 className="flex items-center gap-2 font-mono text-sm font-bold tracking-wider text-slate-100 uppercase">
              <Rocket className="h-4 w-4 text-cyan-400" /> Live Astronauts &amp; Multi-Agency
              Launch Countdowns
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Global orbital manifest (NASA, SpaceX, ISRO, ESA, JAXA, CNSA, Rocket Lab) cached on a
              30-min SWR budget. Click any astronaut to inspect biography, flight stats, and social
              handles.
            </p>
          </div>
          {feed.data?.source && (
            <span className="border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-[10px] text-slate-300">
              {feed.data.source}
            </span>
          )}
        </div>

        {/* Agency Filter Bar */}
        <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
          {providers.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setProviderFilter(p)}
              className={`border px-2.5 py-1 uppercase transition ${
                providerFilter === p
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
              }`}
            >
              {p}
            </button>
          ))}
        </div>

        {/* Live Mission Control Webcasts & ISS Earth Viewing Feeds */}
        <div className="telemetry-panel p-4" data-testid="live-webcast-panel">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div>
              <h2 className="flex items-center gap-2 font-mono text-xs font-bold tracking-wider text-slate-100 uppercase">
                <Globe2 className="h-4 w-4 text-emerald-400" /> Live Orbital Feeds &amp; Agency
                Launch Webcasts
              </h2>
              <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                Direct mission-control streams &amp; official ISS Earth-observation broadcast links.
              </p>
            </div>
            <button
              type="button"
              onClick={() => selectObject('sat-iss', 'earth_orbit')}
              className="border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 font-mono text-[10px] text-cyan-300 hover:bg-cyan-500/20"
            >
              TRACK ISS IN 3D
            </button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 font-mono text-[10px]">
            {[
              {
                title: 'ISS HD Earth Viewing / NASA+',
                agency: 'NASA',
                desc: 'Continuous orbital horizon feed & EVA coverage',
                url: 'https://plus.nasa.gov/',
              },
              {
                title: 'ISRO Live Mission Broadcasts',
                agency: 'ISRO',
                desc: 'LVM3 / PSLV / Gaganyaan live telemetry webcasts',
                url: 'https://www.isro.gov.in/',
              },
              {
                title: 'ESA Web TV & Ariane Feeds',
                agency: 'ESA',
                desc: 'Kourou launch coverage & JUICE / Euclid briefings',
                url: 'https://www.esa.int/ESA_Multimedia/ESA_Web_TV',
              },
              {
                title: 'SpaceX Launch & Starlink Streams',
                agency: 'SpaceX',
                desc: 'Falcon 9, Dragon crew & Starship test webcasts',
                url: 'https://www.spacex.com/launches/',
              },
            ].map((stream) => (
              <a
                key={stream.title}
                href={stream.url}
                target="_blank"
                rel="noreferrer"
                className="flex flex-col justify-between border border-slate-800 bg-[#05080f] p-2.5 transition hover:border-cyan-500/50"
              >
                <div>
                  <div className="flex items-center justify-between text-[9px] text-emerald-300">
                    <span>{stream.agency}</span>
                    <ExternalLink className="h-3 w-3 text-slate-400" />
                  </div>
                  <div className="mt-1 font-sans text-xs font-semibold text-slate-100">
                    {stream.title}
                  </div>
                  <div className="mt-0.5 text-[9px] text-slate-400">{stream.desc}</div>
                </div>
              </a>
            ))}
          </div>
        </div>

        {/* Upcoming Launches */}
        <div>
          <h2 className="mb-2 font-mono text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            Upcoming Orbital Launches ({filteredLaunches.length})
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {filteredLaunches.map((l) => (
              <article key={l.id} className="telemetry-panel flex flex-col justify-between p-4">
                <div>
                  <div className="flex items-start justify-between gap-2 font-mono">
                    <span className="border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] uppercase text-cyan-300">
                      {l.provider}
                    </span>
                    <span className="text-xs font-bold text-emerald-400 tabular-nums">
                      {formatCountdown(l.netIso, nowMs)}
                    </span>
                  </div>
                  <h3 className="mt-2 text-sm font-bold text-slate-100">{l.name}</h3>
                  <p className="mt-1 line-clamp-3 text-xs text-slate-400">
                    {l.missionDescription}
                  </p>
                </div>

                <div className="mt-3 border-t border-slate-800/80 pt-2.5 font-mono text-[10px] text-slate-400">
                  <div className="truncate font-semibold text-slate-200">{l.rocket}</div>
                  <div className="truncate">
                    {l.padName} • {l.locationName}
                  </div>
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-slate-500">
                      NET {l.netIso.slice(0, 16).replace('T', ' ')} UTC
                    </span>
                    <span className="text-amber-300">{l.statusName}</span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>

        {/* Astronauts in Space & Active Astronaut Corps */}
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-mono text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              <Users className="h-3.5 w-3.5 text-emerald-400" /> Astronauts &amp; Mission Crews (
              {filteredCrew.length})
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
              <button
                type="button"
                onClick={() => setCrewTab('all')}
                className={`border px-2 py-0.5 uppercase transition ${
                  crewTab === 'all'
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                }`}
              >
                All ({allCrew.length})
              </button>
              <button
                type="button"
                onClick={() => setCrewTab('in_space')}
                className={`border px-2 py-0.5 uppercase transition ${
                  crewTab === 'in_space'
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                }`}
              >
                In Space Now ({astronauts.length})
              </button>
              <button
                type="button"
                onClick={() => setCrewTab('corps')}
                className={`border px-2 py-0.5 uppercase transition ${
                  crewTab === 'corps'
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                }`}
              >
                Active Corps &amp; Upcoming ({astronautRoster.length})
              </button>
              <input
                type="text"
                value={crewSearch}
                onChange={(e) => setCrewSearch(e.target.value)}
                placeholder="Filter crew name, agency..."
                aria-label="Filter astronauts"
                className="border border-slate-800 bg-black px-2 py-0.5 text-[10px] text-slate-200 placeholder-slate-500 outline-none focus:border-cyan-500/50"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {filteredCrew.map((a) => (
              <button
                key={a.id}
                type="button"
                data-testid={`astronaut-card-${a.id}`}
                onClick={() => setSelectedAstronaut(a)}
                className="telemetry-panel flex w-full cursor-pointer items-center gap-3 p-3 text-left transition hover:border-cyan-500/50 hover:bg-slate-900/80"
              >
                {a.profileImageUrl ? (
                  <img
                    src={a.profileImageUrl}
                    alt={a.name}
                    className="h-11 w-11 shrink-0 object-cover ring-1 ring-slate-700"
                  />
                ) : (
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center border border-cyan-500/30 bg-cyan-500/10 font-mono text-xs font-bold text-cyan-300">
                    {a.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-bold text-slate-100">{a.name}</span>
                    {a.inSpace && (
                      <span className="shrink-0 border border-emerald-500/40 bg-emerald-500/15 px-1 py-0.2 font-mono text-[8px] text-emerald-300 uppercase">
                        IN ORBIT
                      </span>
                    )}
                  </div>
                  <div className="truncate font-mono text-[10px] text-cyan-300">
                    {a.agency} • {a.nationality}
                  </div>
                  <div className="truncate text-[11px] text-slate-400">
                    {a.craft}
                    {a.role ? ` — ${a.role}` : ''}
                  </div>
                  {(a.twitterHandle || a.instagramHandle || a.agencyChannels?.[0]) && (
                    <div className="mt-0.5 truncate font-mono text-[9px] text-emerald-400">
                      {a.twitterHandle || a.instagramHandle
                        ? [a.twitterHandle, a.instagramHandle].filter(Boolean).join(' • ')
                        : a.agencyChannels?.[0]?.handle}
                    </div>
                  )}
                </div>
                <span className="shrink-0 font-mono text-[9px] text-slate-500 uppercase">
                  PROFILE &rarr;
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Astronaut Details & Account Handles Modal */}
      {selectedAstronaut && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Astronaut profile"
          data-testid="astronaut-profile-modal"
          onClick={() => setSelectedAstronaut(null)}
        >
          <div
            className="telemetry-panel w-full max-w-lg border-cyan-500/40 bg-[#060a12] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3.5">
              <div className="flex items-center gap-3.5">
                {selectedAstronaut.profileImageUrl ? (
                  <img
                    src={selectedAstronaut.profileImageUrl}
                    alt={selectedAstronaut.name}
                    className="h-16 w-16 shrink-0 object-cover ring-1 ring-cyan-500/40"
                  />
                ) : (
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center border border-cyan-500/40 bg-cyan-500/15 font-mono text-lg font-bold text-cyan-300">
                    {selectedAstronaut.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-slate-100">{selectedAstronaut.name}</h2>
                  <div className="mt-0.5 font-mono text-[11px] text-cyan-300">
                    {selectedAstronaut.agencyFullName ?? selectedAstronaut.agency} •{' '}
                    {selectedAstronaut.nationality}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                    <span className="border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">
                      {selectedAstronaut.statusLabel ?? selectedAstronaut.role ?? 'Active'}
                    </span>
                    <span className="border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-slate-300">
                      {selectedAstronaut.craft}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close astronaut profile"
                onClick={() => setSelectedAstronaut(null)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3.5 space-y-3.5 text-xs">
              {/* Flight & Spacewalk Telemetry */}
              <div className="grid grid-cols-2 gap-2 font-mono sm:grid-cols-4">
                <div className="border border-slate-800 bg-black p-2">
                  <div className="text-[9px] text-slate-500 uppercase">Flights</div>
                  <div className="mt-0.5 text-xs font-bold text-slate-100 tabular-nums">
                    {selectedAstronaut.flightsCount ?? '—'}
                  </div>
                </div>
                <div className="border border-slate-800 bg-black p-2">
                  <div className="text-[9px] text-slate-500 uppercase">Spacewalks</div>
                  <div className="mt-0.5 text-xs font-bold text-slate-100 tabular-nums">
                    {selectedAstronaut.spacewalksCount ?? '—'}
                  </div>
                </div>
                <div className="border border-slate-800 bg-black p-2">
                  <div className="text-[9px] text-slate-500 uppercase">Time in Space</div>
                  <div className="mt-0.5 text-xs font-bold text-cyan-300 tabular-nums">
                    {selectedAstronaut.timeInSpace ?? '—'}
                  </div>
                </div>
                <div className="border border-slate-800 bg-black p-2">
                  <div className="text-[9px] text-slate-500 uppercase">First Flight</div>
                  <div className="mt-0.5 text-xs font-bold text-slate-200 tabular-nums">
                    {selectedAstronaut.firstFlightIso
                      ? selectedAstronaut.firstFlightIso.slice(0, 10)
                      : selectedAstronaut.dateOfBirth
                        ? `DOB ${selectedAstronaut.dateOfBirth.slice(0, 10)}`
                        : '—'}
                  </div>
                </div>
              </div>

              {/* Biography */}
              {selectedAstronaut.bio && (
                <div className="border border-slate-800 bg-black/70 p-3">
                  <div className="mb-1 font-mono text-[9px] font-semibold tracking-wider text-slate-400 uppercase">
                    Mission Biography
                  </div>
                  <p className="leading-relaxed text-slate-300">{selectedAstronaut.bio}</p>
                </div>
              )}

              {/* Social Account Handles & References */}
              <div className="border border-slate-800 bg-black/70 p-3">
                <div className="mb-2 flex items-center gap-1.5 font-mono text-[9px] font-semibold tracking-wider text-cyan-400 uppercase">
                  <AtSign className="h-3 w-3" /> Official Accounts &amp; Handles
                </div>
                {selectedAstronaut.twitterUrl ||
                selectedAstronaut.instagramUrl ||
                selectedAstronaut.wikiUrl ||
                (selectedAstronaut.agencyChannels && selectedAstronaut.agencyChannels.length > 0) ? (
                  <div className="space-y-2 font-mono text-[10px]">
                    {(selectedAstronaut.twitterUrl ||
                      selectedAstronaut.instagramUrl ||
                      selectedAstronaut.wikiUrl) && (
                      <div className="flex flex-wrap gap-2">
                        {selectedAstronaut.twitterUrl && (
                          <a
                            href={selectedAstronaut.twitterUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-sky-200 hover:bg-sky-500/20"
                          >
                            <span>X / Twitter: {selectedAstronaut.twitterHandle ?? 'Profile'}</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {selectedAstronaut.instagramUrl && (
                          <a
                            href={selectedAstronaut.instagramUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 border border-fuchsia-500/40 bg-fuchsia-500/10 px-2.5 py-1 text-fuchsia-200 hover:bg-fuchsia-500/20"
                          >
                            <span>
                              Instagram: {selectedAstronaut.instagramHandle ?? 'Profile'}
                            </span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {selectedAstronaut.wikiUrl && (
                          <a
                            href={selectedAstronaut.wikiUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-200 hover:border-slate-500"
                          >
                            <span>Wikipedia / Bio</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    )}
                    {selectedAstronaut.agencyChannels &&
                      selectedAstronaut.agencyChannels.length > 0 && (
                        <div>
                          <div className="mb-1 text-[9px] text-slate-500 uppercase">
                            Agency / Mission Channels
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {selectedAstronaut.agencyChannels.map((ch) => (
                              <a
                                key={ch.url}
                                href={ch.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[9px] text-emerald-200 hover:bg-emerald-500/20"
                              >
                                <span>
                                  {ch.label}: {ch.handle}
                                </span>
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>
                ) : (
                  <p className="font-mono text-[10px] text-slate-500">
                    No public social handles listed in the Launch Library 2 feed for this crew
                    member.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 font-mono text-[10px] text-slate-500">
                <span>Source: {selectedAstronaut.source}</span>
                {stationTargetId(selectedAstronaut.craft) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = stationTargetId(selectedAstronaut.craft);
                      setSelectedAstronaut(null);
                      if (target) selectObject(target, 'earth_orbit');
                    }}
                    className="inline-flex items-center gap-1 border border-cyan-500/45 bg-cyan-500/15 px-2.5 py-1 text-cyan-300 hover:bg-cyan-500/25"
                  >
                    <Globe2 className="h-3 w-3" /> TRACK STATION IN 3D
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export default LaunchesCrewPanel;
