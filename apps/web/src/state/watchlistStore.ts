import { create } from 'zustand';

const STORAGE_KEY = 'helios-atlas:watchlist:v1';

interface PersistedWatchlist {
  pinnedIds: string[];
  neoAlertThresholdLd: number;
}

function loadWatchlist(): PersistedWatchlist {
  if (typeof window === 'undefined') {
    return { pinnedIds: ['sat-iss', 'probe-jwst', 'neo-apophis'], neoAlertThresholdLd: 15 };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { pinnedIds: ['sat-iss', 'probe-jwst', 'neo-apophis'], neoAlertThresholdLd: 15 };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedWatchlist>;
    return {
      pinnedIds: Array.isArray(parsed.pinnedIds)
        ? parsed.pinnedIds.filter((x): x is string => typeof x === 'string')
        : ['sat-iss', 'probe-jwst', 'neo-apophis'],
      neoAlertThresholdLd:
        typeof parsed.neoAlertThresholdLd === 'number' && parsed.neoAlertThresholdLd > 0
          ? parsed.neoAlertThresholdLd
          : 15,
    };
  } catch {
    return { pinnedIds: ['sat-iss', 'probe-jwst', 'neo-apophis'], neoAlertThresholdLd: 15 };
  }
}

function saveWatchlist(data: PersistedWatchlist): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

interface WatchlistState extends PersistedWatchlist {
  togglePin: (id: string) => void;
  setNeoAlertThresholdLd: (ld: number) => void;
}

const initial = loadWatchlist();

export const useWatchlistStore = create<WatchlistState>((set) => ({
  pinnedIds: initial.pinnedIds,
  neoAlertThresholdLd: initial.neoAlertThresholdLd,

  togglePin: (id) =>
    set((state) => {
      const exists = state.pinnedIds.includes(id);
      const pinnedIds = exists
        ? state.pinnedIds.filter((x) => x !== id)
        : [...state.pinnedIds, id];
      saveWatchlist({ pinnedIds, neoAlertThresholdLd: state.neoAlertThresholdLd });
      return { pinnedIds };
    }),

  setNeoAlertThresholdLd: (neoAlertThresholdLd) =>
    set((state) => {
      const safe = Math.max(0.1, neoAlertThresholdLd);
      saveWatchlist({ pinnedIds: state.pinnedIds, neoAlertThresholdLd: safe });
      return { neoAlertThresholdLd: safe };
    }),
}));
