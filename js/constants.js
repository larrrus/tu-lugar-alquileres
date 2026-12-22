// Configuración compartida de El Tranco - Alquileres Turísticos

export const DEFAULT_SYNC_CONFIG = {
  supabaseUrl: 'https://dcreykwwctptfhdburbl.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRjcmV5a3d3Y3RwdGZoZGJ1cmJsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc5NTQ0NDAsImV4cCI6MjExMzUzMDQ0MH0.MUHFXTq_hRVEwGjXMSeVj0_15JsbvfhEuOxj7tUryBM',
  autoSyncOnOnline: true
};

export const HOUSES = [
  {
    id: 'bajada-poujardieu',
    name: 'Bajada Poujardieu',
    shortName: 'Bajada P.',
    code: 'BP',
    color: '#B75B36',      // Terracota sólido
    pillBg: '#B75B36',
    pillText: '#FFFFFF',
    pillBorder: '#8D4122',
    maxGuests: 11
  },
  {
    id: 'tu-lugar',
    name: 'Tu lugar',
    shortName: 'Tu lugar',
    code: 'TL',
    color: '#4B5C3C',      // Verde oliva alto contraste (fondo claro oliva + borde grueso #4B5C3C)
    pillBg: '#DDE8D3',
    pillText: '#222F18',
    pillBorder: '#4B5C3C',
    maxGuests: 11
  },
  {
    id: 'tu-lugarcito',
    name: 'Tu Lugarcito',
    shortName: 'Lugarcito',
    code: 'TLu',
    color: '#373435',      // Negro sólido
    pillBg: '#373435',
    pillText: '#FFFFFF',
    pillBorder: '#1A1819',
    maxGuests: 11
  }
];

export const HOUSE_MAP = Object.fromEntries(HOUSES.map(h => [h.id, h]));

export const MAX_GUESTS_PER_HOUSE = 11;
