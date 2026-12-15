import { create } from 'zustand';

export interface SavedCity {
  id: string;
  label: string;
  country?: string;
  lat: number;
  lon: number;
  isDefault?: boolean;
}

const DEFAULT_CITIES: SavedCity[] = [
  { id: 'city-bengaluru', label: 'Bengaluru', country: 'India', lat: 12.9716, lon: 77.5946, isDefault: true },
  { id: 'city-new-york', label: 'New York', country: 'USA', lat: 40.7128, lon: -74.006, isDefault: true },
  { id: 'city-london', label: 'London', country: 'UK', lat: 51.5074, lon: -0.1278, isDefault: true },
  { id: 'city-tokyo', label: 'Tokyo', country: 'Japan', lat: 35.6762, lon: 139.6503, isDefault: true },
  { id: 'city-sydney', label: 'Sydney', country: 'Australia', lat: -33.8688, lon: 151.2093, isDefault: true },
];

const STORAGE_KEY = 'helios-atlas:cities:v1';

function loadCities(): { cities: SavedCity[]; activeCityId: string } {
  if (typeof window === 'undefined') {
    return { cities: DEFAULT_CITIES, activeCityId: 'city-bengaluru' };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { cities: DEFAULT_CITIES, activeCityId: 'city-bengaluru' };
    const parsed = JSON.parse(raw) as { cities?: SavedCity[]; activeCityId?: string };
    const cities =
      Array.isArray(parsed.cities) && parsed.cities.length > 0 ? parsed.cities : DEFAULT_CITIES;
    const activeCityId =
      typeof parsed.activeCityId === 'string' && cities.some((c) => c.id === parsed.activeCityId)
        ? parsed.activeCityId
        : (cities[0]?.id ?? 'city-bengaluru');
    return { cities, activeCityId };
  } catch {
    return { cities: DEFAULT_CITIES, activeCityId: 'city-bengaluru' };
  }
}

function persist(cities: SavedCity[], activeCityId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ cities, activeCityId }));
  } catch {
    // Ignore storage quota errors
  }
}

interface CityStoreState {
  cities: SavedCity[];
  activeCityId: string;
  selectCity: (id: string) => void;
  addCity: (city: Omit<SavedCity, 'id'>) => void;
  removeCity: (id: string) => void;
}

const initial = loadCities();

export const useCityStore = create<CityStoreState>((set) => ({
  cities: initial.cities,
  activeCityId: initial.activeCityId,

  selectCity: (activeCityId) =>
    set((state) => {
      persist(state.cities, activeCityId);
      return { activeCityId };
    }),

  addCity: (city) =>
    set((state) => {
      const id = `city-${city.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.round(Math.abs(city.lat * 100))}`;
      const existing = state.cities.find(
        (c) =>
          c.id === id ||
          (Math.abs(c.lat - city.lat) < 0.05 && Math.abs(c.lon - city.lon) < 0.05),
      );
      if (existing) {
        persist(state.cities, existing.id);
        return { activeCityId: existing.id };
      }
      const next = [...state.cities, { ...city, id }];
      persist(next, id);
      return { cities: next, activeCityId: id };
    }),

  removeCity: (id) =>
    set((state) => {
      const next = state.cities.filter((c) => c.id !== id || c.isDefault);
      const activeCityId =
        state.activeCityId === id ? (next[0]?.id ?? 'city-bengaluru') : state.activeCityId;
      persist(next, activeCityId);
      return { cities: next, activeCityId };
    }),
}));
