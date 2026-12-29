import { DEFAULT_SYNC_CONFIG, MAX_GUESTS_PER_HOUSE, HOUSE_MAP, MIN_BOOKING_DATE, CURRENCY_MAP } from './constants.js';
import { addDaysISO, rangesOverlap } from './dates.js';
import { createDefaultPricingConfig } from './pricing.js';

const DB_NAME = 'el_tranco_alquileres_db';
const DB_VERSION = 1;
const STORE_BOOKINGS = 'bookings';
const STORE_META = 'meta';

const LS_FALLBACK_BOOKINGS = 'el_tranco_bookings_v1';
const LS_FALLBACK_META = 'el_tranco_meta_v1';

let dbInstance = null;
let openPromise = null;

function generateId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
}

/**
 * Obtiene el nombre y apellido unificado (compatible con registros previos).
 */
export function getGuestFullName(booking) {
  if (!booking) return '';
  if (booking.guestName) return booking.guestName.trim();
  const fn = booking.primaryGuest?.firstName || '';
  const ln = booking.primaryGuest?.lastName || '';
  return `${fn} ${ln}`.trim();
}

export function openDatabase(forceReopen = false) {
  if (forceReopen && dbInstance) {
    try { dbInstance.close(); } catch {}
    dbInstance = null;
  }
  if (dbInstance) return Promise.resolve(dbInstance);
  if (openPromise && !forceReopen) return openPromise;

  openPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      openPromise = null;
      resolve(null);
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_BOOKINGS)) {
        const store = db.createObjectStore(STORE_BOOKINGS, { keyPath: 'id' });
        store.createIndex('houseId', 'houseId', { unique: false });
        store.createIndex('checkIn', 'checkIn', { unique: false });
        store.createIndex('syncStatus', 'syncStatus', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        if (dbInstance === db) dbInstance = null;
      };
      db.onversionchange = () => {
        try { db.close(); } catch {}
        if (dbInstance === db) dbInstance = null;
      };
      dbInstance = db;
      openPromise = null;
      resolve(dbInstance);
    };
    req.onerror = () => {
      openPromise = null;
      resolve(null);
    };
    req.onblocked = () => {
      openPromise = null;
      resolve(null);
    };
  });
  return openPromise;
}

async function withStoreTransaction(storeName, mode, runner, fallbackFn) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const db = await openDatabase(attempt > 0);
    if (!db) return fallbackFn();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let resultVal;
        const maybeReq = runner(store, (val) => { resultVal = val; });
        tx.oncomplete = () => resolve(resultVal);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transacción abortada'));
        if (maybeReq && typeof maybeReq === 'object' && 'onsuccess' in maybeReq) {
          maybeReq.onsuccess = () => { resultVal = maybeReq.result; };
        }
      });
    } catch (err) {
      const msg = String(err?.message || err || '');
      const isClosing = err?.name === 'InvalidStateError' || msg.includes('closing') || msg.includes('closed');
      if (isClosing && attempt === 0) {
        dbInstance = null;
        continue;
      }
      console.warn('Fallo IndexedDB, usando respaldo localStorage:', err);
      return fallbackFn();
    }
  }
  return fallbackFn();
}

async function idbGetAll(storeName) {
  return withStoreTransaction(
    storeName,
    'readonly',
    (store) => store.getAll(),
    () => {
      const raw = localStorage.getItem(storeName === STORE_BOOKINGS ? LS_FALLBACK_BOOKINGS : LS_FALLBACK_META);
      return raw ? JSON.parse(raw) : [];
    }
  );
}

async function idbPut(storeName, item) {
  return withStoreTransaction(
    storeName,
    'readwrite',
    (store, setResult) => {
      store.put(item);
      setResult(item);
    },
    () => {
      const lsKey = storeName === STORE_BOOKINGS ? LS_FALLBACK_BOOKINGS : LS_FALLBACK_META;
      const keyField = storeName === STORE_BOOKINGS ? 'id' : 'key';
      const items = JSON.parse(localStorage.getItem(lsKey) || '[]');
      const idx = items.findIndex(x => x[keyField] === item[keyField]);
      if (idx >= 0) items[idx] = item;
      else items.push(item);
      localStorage.setItem(lsKey, JSON.stringify(items));
      return item;
    }
  );
}

async function idbPutMany(storeName, items) {
  if (!items.length) return;
  return withStoreTransaction(
    storeName,
    'readwrite',
    (store) => {
      for (const item of items) store.put(item);
    },
    () => {
      const lsKey = storeName === STORE_BOOKINGS ? LS_FALLBACK_BOOKINGS : LS_FALLBACK_META;
      const keyField = storeName === STORE_BOOKINGS ? 'id' : 'key';
      const existing = JSON.parse(localStorage.getItem(lsKey) || '[]');
      const map = new Map(existing.map(x => [x[keyField], x]));
      for (const item of items) map.set(item[keyField], item);
      localStorage.setItem(lsKey, JSON.stringify([...map.values()]));
    }
  );
}

async function getMetaValue(key, defaultValue) {
  const all = await idbGetAll(STORE_META);
  const found = all.find(m => m.key === key);
  return found ? found.value : defaultValue;
}

async function setMetaValue(key, value) {
  await idbPut(STORE_META, { key, value, updatedAt: new Date().toISOString() });
}

export async function getOperatorName() {
  return await getMetaValue('operatorName', 'Equipo El Tranco');
}

export async function setOperatorName(name) {
  await setMetaValue('operatorName', (name || '').trim() || 'Equipo El Tranco');
}

export async function getPricingConfig() {
  const saved = await getMetaValue('pricingConfig', null);
  const def = createDefaultPricingConfig();
  if (!saved) return def;
  return {
    ...def,
    ...saved,
    petExtraARS: saved.petExtraARS !== undefined ? Number(saved.petExtraARS) : def.petExtraARS,
    houses: { ...def.houses, ...(saved.houses || {}) }
  };
}

export async function savePricingConfig(config, markPending = true) {
  const payload = {
    ...config,
    updatedAt: new Date().toISOString(),
    syncStatus: markPending ? 'pending' : 'synced'
  };
  await setMetaValue('pricingConfig', payload);
  return payload;
}

export async function getSyncConfig() {
  const saved = await getMetaValue('syncConfig', null);
  return {
    ...DEFAULT_SYNC_CONFIG,
    ...(saved || {}),
    supabaseUrl: saved?.supabaseUrl?.trim() || DEFAULT_SYNC_CONFIG.supabaseUrl,
    supabaseAnonKey: saved?.supabaseAnonKey?.trim() || DEFAULT_SYNC_CONFIG.supabaseAnonKey
  };
}

export async function saveSyncConfig(syncConfig) {
  await setMetaValue('syncConfig', syncConfig);
}

export async function getAllBookings({ includeDeleted = false } = {}) {
  const list = await idbGetAll(STORE_BOOKINGS);
  return list
    .filter(b => includeDeleted || !b.deleted)
    .map(b => ({
      ...b,
      guestName: getGuestFullName(b)
    }))
    .sort((a, b) => (a.checkIn > b.checkIn ? 1 : a.checkIn < b.checkIn ? -1 : 0));
}

export function getBookingCurrency(booking) {
  const code = booking?.currency || booking?.pricing?.currency || 'ARS';
  return CURRENCY_MAP[code] ? code : 'ARS';
}

export function getBookingAmounts(booking) {
  const currency = getBookingCurrency(booking);
  const p = booking?.pricing || {};
  const total = Math.max(0, Math.round(Number(p.total ?? p.totalARS ?? 0) || 0));
  const deposit = Math.max(0, Math.round(Number(p.deposit ?? p.depositARS ?? 0) || 0));
  const balance = Math.max(0, total - deposit);
  return { currency, total, deposit, balance };
}

export function generateBookingCode(houseId, existingBookings = []) {
  const prefix = HOUSE_MAP[houseId]?.code || 'ET';
  const regex = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  let maxNum = 0;
  for (const b of existingBookings) {
    const code = b?.bookingCode || '';
    const m = code.match(regex);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  const nextNum = maxNum + 1;
  return `${prefix}-${String(nextNum).padStart(3, '0')}`;
}

export function validateBooking(booking, existingBookings = []) {
  const errors = [];
  if (!HOUSE_MAP[booking.houseId]) {
    errors.push('Elegí una casa.');
  }
  const fullName = (booking.guestName || '').trim();
  if (!fullName) {
    errors.push('Escribí el Nombre y Apellido.');
  }
  const guestsCount = Number(booking.guestsCount);
  if (!Number.isInteger(guestsCount) || guestsCount < 1 || guestsCount > MAX_GUESTS_PER_HOUSE) {
    errors.push(`La cantidad de personas debe ser entre 1 y ${MAX_GUESTS_PER_HOUSE}.`);
  }
  if (!booking.checkIn) {
    errors.push('Elegí la fecha de ingreso (primera noche).');
  } else if (booking.checkIn < MIN_BOOKING_DATE) {
    errors.push('Las fechas deben ser a partir de diciembre de 2026.');
  }
  const nights = Number(booking.nights);
  if (!Number.isInteger(nights) || nights < 1) {
    errors.push('La cantidad de noches debe ser al menos 1.');
  }

  if (booking.checkIn && nights >= 1) {
    const checkOut = addDaysISO(booking.checkIn, nights);
    const conflict = existingBookings.find(other => {
      if (other.id === booking.id || other.deleted) return false;
      if (other.houseId !== booking.houseId) return false;
      const otherOut = other.checkOut || addDaysISO(other.checkIn, other.nights);
      return rangesOverlap(booking.checkIn, checkOut, other.checkIn, otherOut);
    });
    if (conflict) {
      const otherName = getGuestFullName(conflict);
      errors.push(
        `Ya está ocupada ${HOUSE_MAP[booking.houseId]?.name} en esas fechas por ${otherName} (${conflict.checkIn} al ${conflict.checkOut}).`
      );
    }
  }
  return errors;
}

export async function saveBooking(draft) {
  const existingAll = await getAllBookings({ includeDeleted: true });
  const operator = await getOperatorName();
  const now = new Date().toISOString();

  const existing = draft.id ? existingAll.find(b => b.id === draft.id) : null;
  const nights = Math.max(1, Math.floor(Number(draft.nights) || 1));
  const checkOut = addDaysISO(draft.checkIn, nights);
  const currency = CURRENCY_MAP[draft.currency] ? draft.currency : 'ARS';

  const totalAmount = Math.max(0, Math.round(Number(draft.pricing?.total ?? draft.pricing?.totalARS ?? 0) || 0));
  const depositAmount = Math.max(0, Math.round(Number(draft.pricing?.deposit ?? draft.pricing?.depositARS ?? 0) || 0));
  const balanceAmount = Math.max(0, totalAmount - depositAmount);

  const expectedPrefix = `${HOUSE_MAP[draft.houseId]?.code || 'ET'}-`;
  let bookingCode = existing?.bookingCode || draft.bookingCode || '';
  if (!bookingCode || !bookingCode.startsWith(expectedPrefix)) {
    bookingCode = generateBookingCode(draft.houseId, existingAll);
  }

  const normalized = {
    id: draft.id || generateId(),
    bookingCode,
    houseId: draft.houseId,
    checkIn: draft.checkIn,
    nights,
    checkOut,
    guestsCount: Math.min(MAX_GUESTS_PER_HOUSE, Math.max(1, Math.floor(Number(draft.guestsCount) || 1))),
    guestName: (draft.guestName || '').trim(),
    withPet: !!draft.withPet,
    isBooking: !!draft.isBooking,
    currency,
    pricing: {
      currency,
      total: totalAmount,
      deposit: depositAmount,
      balance: balanceAmount,
      totalARS: totalAmount,
      depositARS: depositAmount,
      balanceARS: balanceAmount,
      petExtraARS: Math.max(0, Math.round(Number(draft.pricing?.petExtraARS) || 0)),
      manualDiscountARS: Math.max(0, Math.round(Number(draft.pricing?.manualDiscountARS) || 0)),
      dayDiscountPercent: Number(draft.pricing?.dayDiscountPercent || 0),
      guestDiscountPercent: Number(draft.pricing?.guestDiscountPercent || 0),
      baseNightlyRate: Number(draft.pricing?.baseNightlyRate || 0)
    },
    notes: (draft.notes || '').trim(),
    createdBy: existing?.createdBy || operator,
    updatedBy: operator,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    syncStatus: 'pending',
    deleted: false
  };

  const errors = validateBooking(normalized, existingAll);
  if (errors.length > 0) {
    const err = new Error(errors.join('\n'));
    err.validationErrors = errors;
    throw err;
  }

  await idbPut(STORE_BOOKINGS, normalized);
  return normalized;
}

export async function ensureBookingCodePersisted(booking) {
  if (!booking || booking.bookingCode) return booking;
  const all = await getAllBookings({ includeDeleted: true });
  const bookingCode = generateBookingCode(booking.houseId, all);
  const updated = {
    ...booking,
    bookingCode,
    updatedAt: new Date().toISOString(),
    syncStatus: 'pending'
  };
  await idbPut(STORE_BOOKINGS, updated);
  return updated;
}

export async function deleteBooking(id) {
  const all = await getAllBookings({ includeDeleted: true });
  const target = all.find(b => b.id === id);
  if (!target) return;
  const operator = await getOperatorName();
  const updated = {
    ...target,
    deleted: true,
    updatedBy: operator,
    updatedAt: new Date().toISOString(),
    syncStatus: 'pending'
  };
  await idbPut(STORE_BOOKINGS, updated);
  return updated;
}

export async function exportBackupBundle() {
  const bookings = await getAllBookings({ includeDeleted: true });
  const pricingConfig = await getPricingConfig();
  const operator = await getOperatorName();
  return {
    app: 'el-tranco-alquileres',
    version: 2,
    exportedAt: new Date().toISOString(),
    exportedBy: operator,
    pricingConfig,
    bookings
  };
}

export async function importBackupBundle(bundle) {
  if (!bundle || bundle.app !== 'el-tranco-alquileres' || !Array.isArray(bundle.bookings)) {
    throw new Error('El archivo no es un respaldo válido de El Tranco.');
  }
  const localBookings = await getAllBookings({ includeDeleted: true });
  const localMap = new Map(localBookings.map(b => [b.id, b]));
  const toSave = [];
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const incoming of bundle.bookings) {
    if (!incoming?.id || !incoming?.updatedAt) continue;
    const normalized = { ...incoming, guestName: getGuestFullName(incoming), syncStatus: incoming.syncStatus || 'synced' };
    const current = localMap.get(incoming.id);
    if (!current) {
      toSave.push(normalized);
      added++;
    } else if (incoming.updatedAt > current.updatedAt) {
      toSave.push(normalized);
      updated++;
    } else {
      skipped++;
    }
  }

  if (toSave.length > 0) {
    await idbPutMany(STORE_BOOKINGS, toSave);
  }

  if (bundle.pricingConfig) {
    const localPricing = await getPricingConfig();
    if (!localPricing.updatedAt || (bundle.pricingConfig.updatedAt && bundle.pricingConfig.updatedAt > localPricing.updatedAt)) {
      await savePricingConfig(bundle.pricingConfig, false);
    }
  }

  return { added, updated, skipped };
}

export async function syncWithCloud() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, offline: true, message: 'Sin internet. Los datos quedaron guardados en este dispositivo.' };
  }

  const syncConfig = await getSyncConfig();
  const baseUrl = (syncConfig.supabaseUrl || '').trim().replace(/\/+$/, '');
  const apiKey = (syncConfig.supabaseAnonKey || '').trim();

  if (!baseUrl || !apiKey) {
    return { ok: false, unconfigured: true, message: 'Nube compartida no configurada.' };
  }

  const headers = {
    apikey: apiKey,
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates,return=representation'
  };

  const localAll = await getAllBookings({ includeDeleted: true });
  const pending = localAll.filter(b => b.syncStatus === 'pending');

  if (pending.length > 0) {
    const rows = pending.map(b => ({
      id: b.id,
      house_id: b.houseId,
      check_in: b.checkIn,
      updated_at: b.updatedAt,
      deleted: !!b.deleted,
      payload: b
    }));
    const pushRes = await fetch(`${baseUrl}/rest/v1/el_tranco_bookings`, {
      method: 'POST',
      headers,
      body: JSON.stringify(rows)
    });
    if (!pushRes.ok) {
      const txt = await pushRes.text();
      throw new Error(`Error al subir (${pushRes.status}): ${txt}`);
    }
    const syncedLocal = pending.map(b => ({ ...b, syncStatus: 'synced' }));
    await idbPutMany(STORE_BOOKINGS, syncedLocal);
  }

  const pullRes = await fetch(`${baseUrl}/rest/v1/el_tranco_bookings?select=id,updated_at,payload`, {
    headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` }
  });
  if (!pullRes.ok) {
    const txt = await pullRes.text();
    throw new Error(`Error al descargar (${pullRes.status}): ${txt}`);
  }
  const remoteRows = await pullRes.json();
  const refreshedLocal = await getAllBookings({ includeDeleted: true });
  const localMap = new Map(refreshedLocal.map(b => [b.id, b]));
  const toMerge = [];

  for (const row of remoteRows) {
    const remoteBooking = row.payload;
    if (!remoteBooking?.id) continue;
    const localBooking = localMap.get(remoteBooking.id);
    if (!localBooking || (remoteBooking.updatedAt > localBooking.updatedAt)) {
      toMerge.push({ ...remoteBooking, guestName: getGuestFullName(remoteBooking), syncStatus: 'synced' });
    }
  }
  if (toMerge.length > 0) {
    await idbPutMany(STORE_BOOKINGS, toMerge);
  }

  const localPricing = await getPricingConfig();
  if (localPricing.syncStatus === 'pending') {
    await fetch(`${baseUrl}/rest/v1/el_tranco_settings`, {
      method: 'POST',
      headers,
      body: JSON.stringify([{
        id: 'pricing_config',
        updated_at: localPricing.updatedAt || new Date().toISOString(),
        payload: localPricing
      }])
    });
    await savePricingConfig(localPricing, false);
  } else {
    const setRes = await fetch(`${baseUrl}/rest/v1/el_tranco_settings?id=eq.pricing_config&select=payload,updated_at`, {
      headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` }
    });
    if (setRes.ok) {
      const setRows = await setRes.json();
      const remotePricing = setRows?.[0]?.payload;
      if (remotePricing?.updatedAt && (!localPricing.updatedAt || remotePricing.updatedAt > localPricing.updatedAt)) {
        await savePricingConfig(remotePricing, false);
      }
    }
  }

  const syncedAt = new Date().toISOString();
  await saveSyncConfig({ ...syncConfig, lastSyncAt: syncedAt });

  return {
    ok: true,
    pushed: pending.length,
    pulled: toMerge.length,
    syncedAt
  };
}
