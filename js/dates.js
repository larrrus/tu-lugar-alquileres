// Utilidades de fechas seguras sin desfasajes de zona horaria (YYYY-MM-DD)

export function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseISODate(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return null;
  const parts = isoStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
}

export function addDaysISO(isoStr, days) {
  const d = parseISODate(isoStr);
  if (!d) return '';
  d.setDate(d.getDate() + Number(days || 0));
  return toISODate(d);
}

export function diffNightsISO(checkInISO, checkOutISO) {
  const a = parseISODate(checkInISO);
  const b = parseISODate(checkOutISO);
  if (!a || !b) return 0;
  const ms = b.getTime() - a.getTime();
  return Math.round(ms / (1000 * 60 * 60 * 24));
}

export function todayISO() {
  return toISODate(new Date());
}

export function formatShortDateAR(isoStr) {
  const d = parseISODate(isoStr);
  if (!d) return '—';
  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit'
  }).format(d);
}

export function formatFullDateAR(isoStr) {
  const d = parseISODate(isoStr);
  if (!d) return '—';
  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).format(d);
}

export function clampDateToMin(isoStr, minISO) {
  if (!isoStr || isoStr < minISO) return minISO;
  return isoStr;
}

export function formatLongDateAR(isoStr) {
  const d = parseISODate(isoStr);
  if (!d) return '—';
  return new Intl.DateTimeFormat('es-AR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  }).format(d);
}

export function getMonthLabelAR(year, monthIndex) {
  const d = new Date(year, monthIndex, 1, 12, 0, 0);
  const str = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric' }).format(d);
  return str.charAt(0).toUpperCase() + str.slice(1);
}

/**
 * Devuelve un array de celdas para el calendario mensual (Lunes a Domingo).
 */
export function buildMonthGrid(year, monthIndex) {
  const firstDay = new Date(year, monthIndex, 1, 12, 0, 0);
  const lastDay = new Date(year, monthIndex + 1, 0, 12, 0, 0);
  // 0=Dom..6=Sab -> convertir a 0=Lun..6=Dom
  const startOffset = (firstDay.getDay() + 6) % 7;
  const totalDays = lastDay.getDate();

  const cells = [];
  for (let i = startOffset - 1; i >= 0; i--) {
    const d = new Date(year, monthIndex, -i, 12, 0, 0);
    cells.push({ iso: toISODate(d), day: d.getDate(), inMonth: false });
  }
  for (let day = 1; day <= totalDays; day++) {
    const d = new Date(year, monthIndex, day, 12, 0, 0);
    cells.push({ iso: toISODate(d), day, inMonth: true });
  }
  while (cells.length % 7 !== 0) {
    const nextIdx = cells.length - startOffset - totalDays + 1;
    const d = new Date(year, monthIndex + 1, nextIdx, 12, 0, 0);
    cells.push({ iso: toISODate(d), day: d.getDate(), inMonth: false });
  }
  return cells;
}

/**
 * Devuelve todos los días del mes en orden vertical para el calendario móvil.
 */
export function buildVerticalMonthDays(year, monthIndex) {
  const lastDay = new Date(year, monthIndex + 1, 0, 12, 0, 0).getDate();
  const list = [];
  for (let day = 1; day <= lastDay; day++) {
    const d = new Date(year, monthIndex, day, 12, 0, 0);
    const weekday = new Intl.DateTimeFormat('es-AR', { weekday: 'long' }).format(d);
    const monthShort = new Intl.DateTimeFormat('es-AR', { month: 'short' }).format(d).replace('.', '');
    list.push({
      iso: toISODate(d),
      day,
      weekday: weekday.charAt(0).toUpperCase() + weekday.slice(1),
      monthShort: monthShort.charAt(0).toUpperCase() + monthShort.slice(1)
    });
  }
  return list;
}

/**
 * Comprueba si dos rangos [checkInA, checkOutA) y [checkInB, checkOutB) comparten alguna noche.
 */
export function rangesOverlap(checkInA, checkOutA, checkInB, checkOutB) {
  return checkInA < checkOutB && checkInB < checkOutA;
}

/**
 * Devuelve todas las noches YYYY-MM-DD ocupadas por una estadía.
 */
export function getOccupiedNights(checkInISO, nights) {
  const list = [];
  const count = Math.max(0, Math.floor(Number(nights) || 0));
  for (let i = 0; i < count; i++) {
    list.push(addDaysISO(checkInISO, i));
  }
  return list;
}
