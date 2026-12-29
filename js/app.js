import {
  HOUSES,
  HOUSE_MAP,
  MAX_GUESTS_PER_HOUSE,
  CURRENCIES,
  CURRENCY_MAP,
  MIN_BOOKING_YEAR,
  MIN_BOOKING_MONTH,
  MIN_BOOKING_DATE
} from './constants.js';
import {
  todayISO,
  addDaysISO,
  diffNightsISO,
  formatShortDateAR,
  formatFullDateAR,
  formatLongDateAR,
  buildMonthGrid,
  clampDateToMin
} from './dates.js';
import {
  calculateStayPrice,
  createDefaultPricingConfig,
  formatARS,
  formatMoney,
  formatNumberWithDots,
  parseMoneyInput
} from './pricing.js';
import {
  openDatabase,
  getAllBookings,
  getGuestFullName,
  getBookingAmounts,
  saveBooking,
  deleteBooking,
  ensureBookingCodePersisted,
  getPricingConfig,
  savePricingConfig,
  getOperatorName,
  getSyncConfig,
  exportBackupBundle,
  syncWithCloud
} from './db.js';

const MONTH_NAMES_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

function getInitialCalendarPeriod() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  if (y < MIN_BOOKING_YEAR || (y === MIN_BOOKING_YEAR && m < MIN_BOOKING_MONTH)) {
    return { year: MIN_BOOKING_YEAR, month: MIN_BOOKING_MONTH, dayISO: MIN_BOOKING_DATE };
  }
  return { year: y, month: m, dayISO: todayISO() };
}

const initialCal = getInitialCalendarPeriod();

const state = {
  view: 'home', // 'home' | 'calendar' | 'calculator' | 'database'
  bookings: [],
  pricingConfig: createDefaultPricingConfig(),
  operatorName: 'Equipo El Tranco',
  syncConfig: {},
  // Calendario mensual
  calendarHouseFilter: 'all', // 'all' | houseId
  calendarYear: initialCal.year,
  calendarMonth: initialCal.month,
  selectedDayISO: initialCal.dayISO,
  // Calculadora
  calcInput: {
    houseId: HOUSES[0].id,
    nights: 3,
    guests: 4,
    withPet: false
  },
  // Reservas
  dbFilterHouse: 'all',
  dbSearch: '',
  // Modal reserva
  modalPricingManualOverride: false,
  modalCurrency: 'ARS',
  modalIsBooking: false,
  // Modal éxito
  lastSavedBooking: null
};

const mainEl = document.getElementById('main-content');
const modalEl = document.getElementById('booking-modal');
const formEl = document.getElementById('booking-form');
const successModalEl = document.getElementById('success-modal');

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatGuestsLabel(count) {
  const n = Number(count) || 1;
  return `${n} persona${n === 1 ? '' : 's'}`;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function isAtMinMonth(year, month) {
  return year < MIN_BOOKING_YEAR || (year === MIN_BOOKING_YEAR && month <= MIN_BOOKING_MONTH);
}

async function refreshData() {
  state.bookings = await getAllBookings();
  state.pricingConfig = await getPricingConfig();
  state.operatorName = await getOperatorName();
  state.syncConfig = await getSyncConfig();
  updateConnectionIndicator();
}

function updateConnectionIndicator() {
  const pill = document.getElementById('connection-pill');
  const label = document.getElementById('connection-label');
  const pendingCount = state.bookings.filter(b => b.syncStatus === 'pending').length;

  pill.classList.remove('online', 'offline');
  if (!navigator.onLine) {
    pill.classList.add('offline');
    label.textContent = pendingCount > 0 ? `Sin señal (${pendingCount})` : 'Sin señal';
  } else {
    pill.classList.add('online');
    label.textContent = 'En línea';
  }
}

function setView(viewName, options = {}) {
  state.view = viewName;
  if (options.houseFilter) {
    state.calendarHouseFilter = options.houseFilter;
  }
  document.querySelectorAll('.nav-tab, .mobile-nav-btn[data-view]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function render() {
  updateConnectionIndicator();
  if (state.view === 'home') renderHome();
  else if (state.view === 'calendar') renderCalendar();
  else if (state.view === 'calculator') renderCalculator();
  else if (state.view === 'database') renderDatabase();
}

// ============================================================================
// UTILIDADES DE COPIA AL PORTAPAPELES Y RESUMEN PARA HUÉSPED
// ============================================================================
function buildGuestSummaryText(booking) {
  const h = HOUSE_MAP[booking.houseId];
  const houseName = h ? h.name : booking.houseId;
  const { currency, total, deposit, balance } = getBookingAmounts(booking);
  const nightsLabel = `${booking.nights} noche${booking.nights === 1 ? '' : 's'}`;
  const guestsLabel = formatGuestsLabel(booking.guestsCount);

  const lines = [
    '🏡 *Confirmación de Reserva — El Tranco*',
    `🔖 *Reserva N°:* ${booking.bookingCode || '—'}`,
    `🏠 *Alojamiento:* ${houseName}`,
    `📅 *Ingreso:* ${formatFullDateAR(booking.checkIn)}`,
    `📅 *Salida:* ${formatFullDateAR(booking.checkOut)} (${nightsLabel})`,
    `👥 *Personas:* ${guestsLabel}`,
    `🐾 *Mascota:* ${booking.withPet ? 'Sí' : 'No'}`,
    `💰 *Total:* ${formatMoney(total, currency)}`,
    `✅ *Seña / Pago realizado:* ${formatMoney(deposit, currency)}`,
    `📌 *Resta pagar al ingresar:* ${formatMoney(balance, currency)}`,
    '',
    '¡Los esperamos!'
  ];
  return lines.join('\n');
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

async function copyBookingInfoForGuest(booking) {
  let target = booking;
  if (!target.bookingCode) {
    target = await ensureBookingCodePersisted(target);
    await refreshData();
    tryAutoSync();
  }
  const summary = buildGuestSummaryText(target);
  const copied = await copyTextToClipboard(summary);
  if (copied) {
    showToast(`Información copiada (${target.bookingCode}). ¡Lista para enviar!`, 'success');
  } else {
    showToast('No se pudo copiar automáticamente.', 'error');
  }
  return target;
}

// ============================================================================
// CONFETI Y CARTEL DE RESERVA GUARDADA
// ============================================================================
let confettiAnimId = null;

function launchConfetti() {
  const canvas = document.getElementById('confetti-canvas');
  if (!canvas) return;
  if (confettiAnimId) cancelAnimationFrame(confettiAnimId);

  canvas.classList.remove('hidden');
  const dpr = window.devicePixelRatio || 1;
  const width = window.innerWidth;
  const height = window.innerHeight;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const colors = ['#B75B36', '#4B5C3C', '#F4B942', '#E05A47', '#2563EB', '#22C55E', '#D97706', '#FFFFFF'];
  const count = 130;
  const particles = Array.from({ length: count }, () => ({
    x: width * (0.2 + Math.random() * 0.6),
    y: height * 0.35 + (Math.random() - 0.5) * 60,
    vx: (Math.random() - 0.5) * 14,
    vy: -6 - Math.random() * 11,
    size: 7 + Math.random() * 7,
    color: colors[Math.floor(Math.random() * colors.length)],
    rotation: Math.random() * Math.PI * 2,
    vRot: (Math.random() - 0.5) * 0.28,
    shape: Math.random() > 0.35 ? 'rect' : 'circle',
    opacity: 1
  }));

  const startTime = performance.now();
  const duration = 2900;

  function frame(now) {
    const elapsed = now - startTime;
    ctx.clearRect(0, 0, width, height);

    let alive = false;
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.32; // gravedad
      p.vx *= 0.99;
      p.rotation += p.vRot;

      if (elapsed > duration * 0.65) {
        p.opacity = Math.max(0, 1 - (elapsed - duration * 0.65) / (duration * 0.35));
      }

      if (p.opacity > 0.02 && p.y < height + 40) {
        alive = true;
        ctx.save();
        ctx.globalAlpha = p.opacity;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        if (p.shape === 'rect') {
          ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.6);
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.38, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    if (alive && elapsed < duration) {
      confettiAnimId = requestAnimationFrame(frame);
    } else {
      ctx.clearRect(0, 0, width, height);
      canvas.classList.add('hidden');
      confettiAnimId = null;
    }
  }

  confettiAnimId = requestAnimationFrame(frame);
}

function openSuccessModal(booking) {
  state.lastSavedBooking = booking;
  const h = HOUSE_MAP[booking.houseId];
  const { currency, total } = getBookingAmounts(booking);
  document.getElementById('success-booking-code').textContent = `Reserva N° ${booking.bookingCode}`;
  document.getElementById('success-summary-line').innerHTML = `
    <strong>${esc(h?.name || '')}</strong><br>
    Del ${formatFullDateAR(booking.checkIn)} al ${formatFullDateAR(booking.checkOut)}
    (${booking.nights} noche${booking.nights === 1 ? '' : 's'})<br>
    Total: <strong>${formatMoney(total, currency)}</strong>
  `;
  const copyBtn = document.getElementById('btn-success-copy');
  copyBtn.textContent = 'Copiar información de reserva';
  successModalEl.classList.remove('hidden');
  launchConfetti();
}

function closeSuccessModal() {
  successModalEl.classList.add('hidden');
  state.lastSavedBooking = null;
}

// ============================================================================
// 1. INICIO
// ============================================================================
function renderHome() {
  mainEl.innerHTML = `
    <div class="home-only-wrap">
      <section class="home-hero">
        <img src="./assets/logo-home.png" alt="El Tranco - Alquileres Turísticos" class="home-logo-img" />
        <h1>El Tranco — Alquileres</h1>
        <p class="home-hero-sub">Elegí una opción para ver fechas o anotar una reserva.</p>
        <button class="btn btn-primary btn-full" id="home-btn-new">Anotar una nueva reserva</button>
      </section>
    </div>
  `;

  document.getElementById('home-btn-new').onclick = () => openBookingModal();
}

// ============================================================================
// 2. CALENDARIO MENSUAL CON BARRAS CONTINUAS (CHECK-IN / CHECK-OUT MEDIO DÍA)
// ============================================================================
function buildWeekBarLanes(weekCells, visibleBookings) {
  const wStart = weekCells[0].iso;
  const wEnd = weekCells[6].iso;
  const houseOrder = Object.fromEntries(HOUSES.map((h, i) => [h.id, i]));

  const segments = [];
  for (const b of visibleBookings) {
    const checkOut = b.checkOut || addDaysISO(b.checkIn, b.nights);
    if (b.checkIn > wEnd || checkOut < wStart) continue;

    const startsBefore = b.checkIn < wStart;
    const endsAfter = checkOut > wEnd;

    const startHalf = startsBefore ? 0 : diffNightsISO(wStart, b.checkIn) * 2 + 1;
    const endHalf = endsAfter ? 14 : diffNightsISO(wStart, checkOut) * 2 + 1;

    if (endHalf <= startHalf) continue;

    segments.push({
      booking: b,
      houseIdx: houseOrder[b.houseId] ?? 99,
      startHalf,
      endHalf,
      startsBefore,
      endsAfter
    });
  }

  segments.sort((a, b) => {
    if (a.houseIdx !== b.houseIdx) return a.houseIdx - b.houseIdx;
    if (a.startHalf !== b.startHalf) return a.startHalf - b.startHalf;
    return b.endHalf - a.endHalf;
  });

  const lanes = [];
  for (const seg of segments) {
    let placed = false;
    for (const lane of lanes) {
      const overlaps = lane.some(other => other.startHalf < seg.endHalf && seg.startHalf < other.endHalf);
      if (!overlaps) {
        lane.push(seg);
        placed = true;
        break;
      }
    }
    if (!placed) {
      lanes.push([seg]);
    }
  }

  return lanes;
}

function renderCalendar() {
  // Asegurar nunca estar antes de Diciembre 2026
  if (isAtMinMonth(state.calendarYear, state.calendarMonth)) {
    state.calendarYear = MIN_BOOKING_YEAR;
    state.calendarMonth = MIN_BOOKING_MONTH;
  }

  const year = state.calendarYear;
  const month = state.calendarMonth;
  const today = todayISO();
  const cells = buildMonthGrid(year, month);
  const weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const prevDisabled = isAtMinMonth(year, month);

  const visibleBookings = state.bookings.filter(b => {
    if (state.calendarHouseFilter !== 'all' && b.houseId !== state.calendarHouseFilter) return false;
    return true;
  });

  // Asegurar día seleccionado dentro del mes visible y >= MIN_BOOKING_DATE
  const selectedInGrid = cells.some(c => c.iso === state.selectedDayISO);
  if (!selectedInGrid || state.selectedDayISO < MIN_BOOKING_DATE) {
    const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`;
    state.selectedDayISO = today.startsWith(monthPrefix) && today >= MIN_BOOKING_DATE
      ? today
      : clampDateToMin(`${monthPrefix}-01`, MIN_BOOKING_DATE);
  }

  const selectedDayStaying = visibleBookings.filter(
    b => b.checkIn <= state.selectedDayISO && b.checkOut > state.selectedDayISO
  );
  const selectedDayLeaving = visibleBookings.filter(
    b => b.checkOut === state.selectedDayISO
  );

  // Dividir celdas en filas de semanas (7 días cada una)
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }

  const monthTitle = `${MONTH_NAMES_ES[month]} ${year}`;

  mainEl.innerHTML = `
    <div class="filter-bar" role="group" aria-label="Elegir casa">
      <button class="filter-chip ${state.calendarHouseFilter === 'all' ? 'active' : ''}"
        style="${state.calendarHouseFilter === 'all' ? 'background:var(--terracota);color:#fff;border-color:var(--terracota);' : ''}"
        data-filter-house="all">
        Las 3 casas
      </button>
      ${HOUSES.map(h => {
        const active = state.calendarHouseFilter === h.id;
        return `
          <button class="filter-chip ${active ? 'active' : ''}"
            style="${active ? `background:${h.pillBg};color:${h.pillText};border-color:${h.pillBorder};border-width:3px;` : ''}"
            data-filter-house="${h.id}">
            <span class="color-swatch" style="background:${h.pillBg};border-color:${h.pillBorder};"></span>
            ${esc(h.name)}
          </button>
        `;
      }).join('')}
    </div>

    <div class="calendar-month-header">
      <button class="btn btn-outline cal-nav-arrow" id="cal-prev" aria-label="Mes anterior" ${prevDisabled ? 'disabled' : ''}>◀</button>
      <h2 class="cal-month-title">${esc(monthTitle)}</h2>
      <button class="btn btn-outline cal-nav-arrow" id="cal-next" aria-label="Mes siguiente">▶</button>
    </div>

    <div class="calendar-top-actions">
      <button class="btn btn-dark" id="cal-today">Hoy</button>
      <button class="btn btn-primary" id="cal-btn-new">+ Anotar reserva</button>
    </div>

    <!-- Calendario mensual por semanas con barras continuas -->
    <div class="month-calendar" role="grid" aria-label="${esc(monthTitle)}">
      <div class="month-weekdays">
        ${weekdays.map(w => `<div class="cal-weekday">${w}</div>`).join('')}
      </div>
      <div class="month-weeks">
        ${weeks.map(weekCells => {
          const lanes = buildWeekBarLanes(weekCells, visibleBookings);
          const laneCount = Math.max(1, lanes.length);
          const minWeekHeight = Math.max(82, 34 + laneCount * 28);

          return `
            <div class="cal-week-row" style="min-height:${minWeekHeight}px;">
              <div class="cal-week-bg">
                ${weekCells.map(cell => {
                  const isToday = cell.iso === today;
                  const isSelected = cell.iso === state.selectedDayISO;
                  const isBeforeMin = cell.iso < MIN_BOOKING_DATE;
                  return `
                    <div class="cal-day-cell ${cell.inMonth ? '' : 'out-month'} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''} ${isBeforeMin ? 'is-disabled-day' : ''}"
                      ${isBeforeMin ? '' : `data-day-iso="${cell.iso}"`}>
                      <span class="cal-day-num">${cell.day}</span>
                    </div>
                  `;
                }).join('')}
              </div>
              <div class="cal-week-bars">
                ${lanes.map((lane, laneIdx) => lane.map(seg => {
                  const b = seg.booking;
                  const h = HOUSE_MAP[b.houseId];
                  const name = getGuestFullName(b);
                  const spanCols = seg.endHalf - seg.startHalf;
                  const isCheckoutStub = seg.startsBefore && spanCols === 1;
                  const labelText = isCheckoutStub
                    ? ''
                    : (state.calendarHouseFilter === 'all' ? `${h.code} · ${name}` : name);

                  const classes = [
                    'cal-span-bar',
                    seg.startsBefore ? 'cont-left' : 'cap-left',
                    seg.endsAfter ? 'cont-right' : 'cap-right',
                    isCheckoutStub ? 'is-stub' : ''
                  ].filter(Boolean).join(' ');

                  const titleText = `${h.name} — ${name} (${formatGuestsLabel(b.guestsCount)})${b.isBooking ? ' · Booking' : ''} · ${formatShortDateAR(b.checkIn)} al ${formatShortDateAR(b.checkOut)}`;

                  return `
                    <button type="button"
                      class="${classes}"
                      data-cal-edit="${b.id}"
                      title="${esc(titleText)}"
                      style="grid-column:${seg.startHalf + 1} / ${seg.endHalf + 1}; grid-row:${laneIdx + 1}; background:${h.pillBg}; color:${h.pillText}; border-color:${h.pillBorder};">
                      ${b.isBooking && !isCheckoutStub ? '<span class="cal-booking-mini" title="Booking">B</span>' : ''}
                      <span class="cal-span-text">${esc(labelText)}</span>
                    </button>
                  `;
                }).join('')).join('')}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>

    <!-- Detalle grande del día seleccionado -->
    <section class="day-detail-card">
      <div class="day-detail-head">
        <div>
          <strong style="font-size:1.15rem;">Día: ${formatLongDateAR(state.selectedDayISO)}</strong>
        </div>
        <button class="btn btn-primary" id="cal-add-selected-day">+ Reservar este día</button>
      </div>
      <div class="day-detail-list">
        ${selectedDayLeaving.length > 0 ? selectedDayLeaving.map(b => {
          const h = HOUSE_MAP[b.houseId];
          const name = getGuestFullName(b);
          return `
            <button type="button" class="vday-checkout-note" data-cal-edit="${b.id}">
              <span>↪ Sale esta mañana: <strong>${esc(name)}</strong> (${esc(h.name)})</span>
              ${b.isBooking ? '<span class="booking-badge-sm">Booking</span>' : ''}
            </button>
          `;
        }).join('') : ''}

        ${selectedDayStaying.length === 0
          ? `<p class="muted" style="margin:0;">Todas las casas filtradas están libres esta noche.</p>`
          : selectedDayStaying.map(b => {
              const h = HOUSE_MAP[b.houseId];
              const name = getGuestFullName(b);
              const { currency, total, deposit } = getBookingAmounts(b);
              return `
                <button type="button" class="vday-booking-btn" style="border-left-color:${h.color};" data-cal-edit="${b.id}">
                  <div class="vday-booking-top">
                    <div class="vday-tags-group">
                      <span class="vday-house-tag" style="background:${h.pillBg};color:${h.pillText};border-color:${h.pillBorder};">${esc(h.name)}</span>
                      ${b.bookingCode ? `<span class="code-pill">${esc(b.bookingCode)}</span>` : ''}
                      ${b.isBooking ? `<span class="booking-badge">Booking</span>` : ''}
                      ${b.withPet ? `<span class="pet-badge">🐾 Mascota</span>` : ''}
                    </div>
                    <strong>${formatGuestsLabel(b.guestsCount)}</strong>
                  </div>
                  <div class="vday-guest-name">${esc(name)}</div>
                  <div class="muted">Del ${formatShortDateAR(b.checkIn)} al ${formatShortDateAR(b.checkOut)} (${b.nights} noche${b.nights === 1 ? '' : 's'})</div>
                  <div><strong>Total: ${formatMoney(total, currency)}</strong> · Seña / Pago realizado: ${formatMoney(deposit, currency)}</div>
                </button>
              `;
            }).join('')
        }
      </div>
    </section>
  `;

  document.getElementById('cal-prev').onclick = () => {
    if (isAtMinMonth(state.calendarYear, state.calendarMonth)) return;
    state.calendarMonth--;
    if (state.calendarMonth < 0) {
      state.calendarMonth = 11;
      state.calendarYear--;
    }
    if (isAtMinMonth(state.calendarYear, state.calendarMonth)) {
      state.calendarYear = MIN_BOOKING_YEAR;
      state.calendarMonth = MIN_BOOKING_MONTH;
    }
    renderCalendar();
  };
  document.getElementById('cal-next').onclick = () => {
    state.calendarMonth++;
    if (state.calendarMonth > 11) {
      state.calendarMonth = 0;
      state.calendarYear++;
    }
    renderCalendar();
  };
  document.getElementById('cal-today').onclick = () => {
    const p = getInitialCalendarPeriod();
    state.calendarYear = p.year;
    state.calendarMonth = p.month;
    state.selectedDayISO = p.dayISO;
    renderCalendar();
  };
  document.getElementById('cal-btn-new').onclick = () => {
    openBookingModal({
      houseId: state.calendarHouseFilter !== 'all' ? state.calendarHouseFilter : HOUSES[0].id
    });
  };
  document.getElementById('cal-add-selected-day').onclick = () => {
    openBookingModal({
      checkIn: clampDateToMin(state.selectedDayISO, MIN_BOOKING_DATE),
      houseId: state.calendarHouseFilter !== 'all' ? state.calendarHouseFilter : HOUSES[0].id
    });
  };

  mainEl.querySelectorAll('[data-filter-house]').forEach(btn => {
    btn.onclick = () => {
      state.calendarHouseFilter = btn.dataset.filterHouse;
      renderCalendar();
    };
  });
  mainEl.querySelectorAll('[data-day-iso]').forEach(cell => {
    cell.onclick = () => {
      state.selectedDayISO = cell.dataset.dayIso;
      renderCalendar();
    };
  });
  mainEl.querySelectorAll('[data-cal-edit]').forEach(el => {
    el.onclick = (e) => {
      e.stopPropagation();
      openBookingModal({ bookingId: el.dataset.calEdit });
    };
  });
}

// ============================================================================
// 3. CALCULADORA DE PRECIOS, EXTRA MASCOTA Y DESCUENTOS CLAROS ($ ARS)
// ============================================================================
function describeDayRule(r) {
  const n = Math.max(1, Number(r.minNights) || 1);
  const pct = Math.max(0, Number(r.percent) || 0);
  return `Si se queda ${n} o más noches → ${pct}% de descuento`;
}

function describeGuestRule(r) {
  const g = Math.max(1, Number(r.guests) || 1);
  const pct = Math.max(0, Number(r.percent) || 0);
  const personaTxt = g === 1 ? '1 persona' : `${g} personas`;
  if (r.operator === 'lte') return `Si vienen hasta ${personaTxt} → ${pct}% de descuento`;
  if (r.operator === 'gte') return `Si vienen ${personaTxt} o más → ${pct}% de descuento`;
  return `Si vienen exactamente ${personaTxt} → ${pct}% de descuento`;
}

function bindMoneyInputFormatting(inputEl, onNumericChange) {
  inputEl.onfocus = () => {
    if (parseMoneyInput(inputEl.value) === 0) {
      inputEl.select();
    }
  };
  inputEl.oninput = () => {
    const rawDigits = inputEl.value.replace(/[^\d]/g, '');
    if (!rawDigits) {
      inputEl.value = '';
      if (onNumericChange) onNumericChange(0);
      return;
    }
    const num = parseInt(rawDigits, 10) || 0;
    inputEl.value = formatNumberWithDots(num);
    if (onNumericChange) onNumericChange(num);
  };
}

function renderCalculator() {
  const cfg = state.pricingConfig;
  const quote = calculateStayPrice({
    houseId: state.calcInput.houseId,
    nights: state.calcInput.nights,
    guests: state.calcInput.guests,
    withPet: state.calcInput.withPet,
    pricingConfig: cfg
  });
  const house = HOUSE_MAP[state.calcInput.houseId];
  const petExtraVal = Math.max(0, Math.round(Number(cfg.petExtraARS ?? 10000) || 0));

  mainEl.innerHTML = `
    <h2 class="section-title">Precios y Descuentos ($ ARS)</h2>

    <div class="card">
      <h3 class="module-card-title" style="margin-bottom:10px;">Calcular presupuesto</h3>
      <div class="form-group">
        <label class="field-label" for="calc-house">Elegí la casa</label>
        <select id="calc-house" class="input">
          ${HOUSES.map(h => `<option value="${h.id}" ${h.id === state.calcInput.houseId ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}
        </select>
      </div>

      <div class="form-grid two-col">
        <div class="form-group">
          <label class="field-label" for="calc-nights">Cantidad de noches</label>
          <div class="stepper">
            <button type="button" class="btn btn-outline stepper-btn" id="calc-nights-minus">−</button>
            <input type="number" id="calc-nights" class="input stepper-input" min="1" max="90" value="${state.calcInput.nights}" />
            <button type="button" class="btn btn-outline stepper-btn" id="calc-nights-plus">+</button>
          </div>
        </div>
        <div class="form-group">
          <label class="field-label" for="calc-guests">Cantidad de personas</label>
          <div class="stepper">
            <button type="button" class="btn btn-outline stepper-btn" id="calc-guests-minus">−</button>
            <input type="number" id="calc-guests" class="input stepper-input" min="1" max="11" value="${state.calcInput.guests}" />
            <button type="button" class="btn btn-outline stepper-btn" id="calc-guests-plus">+</button>
          </div>
        </div>
      </div>

      <label class="check-card ${state.calcInput.withPet ? 'is-checked' : ''}" for="calc-with-pet" style="margin-bottom:12px;">
        <input type="checkbox" id="calc-with-pet" class="check-card-input" ${state.calcInput.withPet ? 'checked' : ''} />
        <span class="check-card-box" aria-hidden="true">✓</span>
        <span class="check-card-text">
          <strong>Viene con mascota</strong>
          <small>+ ${formatARS(petExtraVal)} por toda la estadía</small>
        </span>
      </label>

      <div class="quote-box">
        <div style="font-weight:700;font-size:1.15rem;margin-bottom:6px;">
          ${esc(house.name)} · ${quote.nights} noche${quote.nights === 1 ? '' : 's'} · ${formatGuestsLabel(quote.guests)}
        </div>
        <div class="quote-row">
          <span>Precio base (${quote.nights} noche${quote.nights === 1 ? '' : 's'})</span>
          <strong>${formatARS(quote.nightlyBaseTotal)}</strong>
        </div>
        ${quote.extraGuests > 0 ? `
          <div class="quote-row">
            <span>Adicional personas (${quote.extraGuests} extra)</span>
            <strong>${formatARS(quote.nightlyExtraTotal)}</strong>
          </div>
        ` : ''}
        ${quote.dayDiscountARS > 0 ? `
          <div class="quote-row" style="color:#A6E38E;">
            <span>Descuento por días (${quote.dayDiscountPercent}%)</span>
            <strong>− ${formatARS(quote.dayDiscountARS)}</strong>
          </div>
        ` : ''}
        ${quote.guestDiscountARS > 0 ? `
          <div class="quote-row" style="color:#A6E38E;">
            <span>Descuento por personas (${quote.guestDiscountPercent}%)</span>
            <strong>− ${formatARS(quote.guestDiscountARS)}</strong>
          </div>
        ` : ''}
        ${quote.petExtraARS > 0 ? `
          <div class="quote-row">
            <span>Extra por mascota (único pago)</span>
            <strong>+ ${formatARS(quote.petExtraARS)}</strong>
          </div>
        ` : ''}
        <div class="quote-total">
          <span>TOTAL A COBRAR</span>
          <span>${formatARS(quote.totalARS)}</span>
        </div>
      </div>

      <button class="btn btn-primary btn-full" id="calc-create-booking" style="margin-top:12px;">
        Anotar reserva con este precio
      </button>
    </div>

    <!-- Precios por noche y Extra por mascota -->
    <div class="card">
      <h3 class="module-card-title" style="margin-bottom:10px;">Precios por noche ($ ARS)</h3>
      ${HOUSES.map(h => {
        const r = cfg.houses[h.id];
        return `
          <div style="border:2px solid var(--border);border-left:10px solid ${h.color};border-radius:var(--radius-sm);padding:12px;margin-bottom:12px;">
            <strong style="color:${h.color};display:block;margin-bottom:8px;font-size:1.1rem;">${esc(h.name)}</strong>
            <div class="form-group">
              <label class="field-label">Precio base por noche ($)</label>
              <input type="text" inputmode="numeric" class="input money-input" data-rate-house="${h.id}" data-rate-field="baseNightlyRate" value="${formatNumberWithDots(r.baseNightlyRate)}" />
            </div>
            <div class="form-grid two-col">
              <div class="form-group" style="margin:0;">
                <label class="field-label">Personas incluidas</label>
                <input type="number" class="input" data-rate-house-num="${h.id}" data-rate-field="includedGuests" min="0" max="11" value="${r.includedGuests}" />
              </div>
              <div class="form-group" style="margin:0;">
                <label class="field-label">Extra por persona ($)</label>
                <input type="text" inputmode="numeric" class="input money-input" data-rate-house="${h.id}" data-rate-field="extraGuestRate" value="${formatNumberWithDots(r.extraGuestRate)}" />
              </div>
            </div>
          </div>
        `;
      }).join('')}

      <div class="pet-config-box">
        <label class="field-label" for="cfg-pet-extra">🐾 Extra por mascota ($ ARS — pago único por estadía)</label>
        <p class="small muted" style="margin:2px 0 8px;">Se suma una sola vez al total cuando la reserva incluye mascota (sin descuento).</p>
        <input type="text" inputmode="numeric" id="cfg-pet-extra" class="input money-input" value="${formatNumberWithDots(petExtraVal)}" />
      </div>
    </div>

    <!-- Descuentos por noches -->
    <div class="card">
      <div class="discount-section-head">
        <div>
          <h3 class="module-card-title" style="margin:0;">Descuentos por cantidad de noches</h3>
          <p class="small muted" style="margin:2px 0 0;">Tocá el botón verde o gris para activar o apagar cada descuento.</p>
        </div>
        <button class="btn btn-outline" id="btn-add-day-rule">+ Agregar</button>
      </div>

      ${cfg.dayDiscounts.length === 0
        ? `<p class="muted">No hay descuentos por noches cargados.</p>`
        : cfg.dayDiscounts.map((r, idx) => `
          <div class="discount-card ${r.active ? 'is-active' : 'is-inactive'}">
            <div class="discount-card-top">
              <div class="discount-summary">${esc(describeDayRule(r))}</div>
              <button type="button" class="discount-toggle-pill ${r.active ? 'on' : 'off'}" data-toggle-day="${idx}">
                ${r.active ? 'Activado ✓' : 'Desactivado'}
              </button>
            </div>
            <div class="discount-controls">
              <label class="discount-field">
                <span>Desde</span>
                <input type="number" class="input discount-num-input" data-day-idx="${idx}" data-day-field="minNights" min="1" value="${r.minNights}" />
                <span>noches</span>
              </label>
              <label class="discount-field">
                <span>Descuento</span>
                <input type="number" class="input discount-num-input" data-day-idx="${idx}" data-day-field="percent" min="0" max="100" value="${r.percent}" />
                <span>%</span>
              </label>
              <button type="button" class="btn btn-danger discount-del-btn" data-del-day="${idx}">Quitar</button>
            </div>
          </div>
        `).join('')
      }
    </div>

    <!-- Descuentos por personas -->
    <div class="card">
      <div class="discount-section-head">
        <div>
          <h3 class="module-card-title" style="margin:0;">Descuentos por cantidad de personas</h3>
          <p class="small muted" style="margin:2px 0 0;">Por ejemplo, para parejas o grupos grandes.</p>
        </div>
        <button class="btn btn-outline" id="btn-add-guest-rule">+ Agregar</button>
      </div>

      ${cfg.guestDiscounts.length === 0
        ? `<p class="muted">No hay descuentos por personas cargados.</p>`
        : cfg.guestDiscounts.map((r, idx) => `
          <div class="discount-card ${r.active ? 'is-active' : 'is-inactive'}">
            <div class="discount-card-top">
              <div class="discount-summary">${esc(describeGuestRule(r))}</div>
              <button type="button" class="discount-toggle-pill ${r.active ? 'on' : 'off'}" data-toggle-guest="${idx}">
                ${r.active ? 'Activado ✓' : 'Desactivado'}
              </button>
            </div>
            <div class="discount-controls">
              <select class="input discount-op-select" data-guest-idx="${idx}" data-guest-field="operator">
                <option value="lte" ${r.operator === 'lte' ? 'selected' : ''}>Hasta</option>
                <option value="gte" ${r.operator === 'gte' ? 'selected' : ''}>Desde</option>
                <option value="eq" ${r.operator === 'eq' ? 'selected' : ''}>Exacto</option>
              </select>
              <label class="discount-field">
                <input type="number" class="input discount-num-input" data-guest-idx="${idx}" data-guest-field="guests" min="1" max="11" value="${r.guests}" />
                <span>pers.</span>
              </label>
              <label class="discount-field">
                <span>Desc.</span>
                <input type="number" class="input discount-num-input" data-guest-idx="${idx}" data-guest-field="percent" min="0" max="100" value="${r.percent}" />
                <span>%</span>
              </label>
              <button type="button" class="btn btn-danger discount-del-btn" data-del-guest="${idx}">Quitar</button>
            </div>
          </div>
        `).join('')
      }
    </div>

    <div style="display:flex;flex-direction:column;gap:10px;">
      <button class="btn btn-olive btn-full" id="btn-save-pricing">Guardar Precios y Descuentos</button>
      <button class="btn btn-outline btn-full" id="btn-reset-pricing">Volver a precios iniciales</button>
    </div>
  `;

  document.getElementById('calc-house').onchange = (e) => {
    state.calcInput.houseId = e.target.value;
    renderCalculator();
  };
  document.getElementById('calc-nights').onchange = (e) => {
    state.calcInput.nights = Math.max(1, Number(e.target.value) || 1);
    renderCalculator();
  };
  document.getElementById('calc-nights-minus').onclick = () => {
    state.calcInput.nights = Math.max(1, state.calcInput.nights - 1);
    renderCalculator();
  };
  document.getElementById('calc-nights-plus').onclick = () => {
    state.calcInput.nights = Math.min(90, state.calcInput.nights + 1);
    renderCalculator();
  };

  document.getElementById('calc-guests').onchange = (e) => {
    state.calcInput.guests = Math.min(11, Math.max(1, Number(e.target.value) || 1));
    renderCalculator();
  };
  document.getElementById('calc-guests-minus').onclick = () => {
    state.calcInput.guests = Math.max(1, state.calcInput.guests - 1);
    renderCalculator();
  };
  document.getElementById('calc-guests-plus').onclick = () => {
    state.calcInput.guests = Math.min(11, state.calcInput.guests + 1);
    renderCalculator();
  };
  document.getElementById('calc-with-pet').onchange = (e) => {
    state.calcInput.withPet = e.target.checked;
    renderCalculator();
  };

  document.getElementById('calc-create-booking').onclick = () => {
    openBookingModal({
      houseId: state.calcInput.houseId,
      nights: state.calcInput.nights,
      guestsCount: state.calcInput.guests,
      withPet: state.calcInput.withPet
    });
  };

  // Inputs de dinero en Precios (con separadores de miles)
  mainEl.querySelectorAll('[data-rate-house]').forEach(inp => {
    bindMoneyInputFormatting(inp, (num) => {
      cfg.houses[inp.dataset.rateHouse][inp.dataset.rateField] = num;
    });
    inp.onchange = () => renderCalculator();
  });
  mainEl.querySelectorAll('[data-rate-house-num]').forEach(inp => {
    inp.onchange = () => {
      cfg.houses[inp.dataset.rateHouseNum][inp.dataset.rateField] = Math.min(11, Math.max(0, Number(inp.value) || 0));
      renderCalculator();
    };
  });

  const petExtraInp = document.getElementById('cfg-pet-extra');
  bindMoneyInputFormatting(petExtraInp, (num) => {
    cfg.petExtraARS = num;
  });
  petExtraInp.onchange = () => renderCalculator();

  // Descuentos por noches
  mainEl.querySelectorAll('[data-toggle-day]').forEach(btn => {
    btn.onclick = () => {
      const i = Number(btn.dataset.toggleDay);
      cfg.dayDiscounts[i].active = !cfg.dayDiscounts[i].active;
      renderCalculator();
    };
  });
  mainEl.querySelectorAll('[data-day-idx]').forEach(inp => {
    inp.onchange = () => {
      const i = Number(inp.dataset.dayIdx);
      const f = inp.dataset.dayField;
      cfg.dayDiscounts[i][f] = Math.max(0, Number(inp.value) || 0);
      cfg.dayDiscounts[i].label = describeDayRule(cfg.dayDiscounts[i]);
      renderCalculator();
    };
  });
  mainEl.querySelectorAll('[data-del-day]').forEach(btn => {
    btn.onclick = () => {
      cfg.dayDiscounts.splice(Number(btn.dataset.delDay), 1);
      renderCalculator();
    };
  });
  document.getElementById('btn-add-day-rule').onclick = () => {
    const newRule = { id: 'd-' + Date.now(), minNights: 5, percent: 8, label: '', active: true };
    newRule.label = describeDayRule(newRule);
    cfg.dayDiscounts.push(newRule);
    renderCalculator();
  };

  // Descuentos por personas
  mainEl.querySelectorAll('[data-toggle-guest]').forEach(btn => {
    btn.onclick = () => {
      const i = Number(btn.dataset.toggleGuest);
      cfg.guestDiscounts[i].active = !cfg.guestDiscounts[i].active;
      renderCalculator();
    };
  });
  mainEl.querySelectorAll('[data-guest-idx]').forEach(inp => {
    inp.onchange = () => {
      const i = Number(inp.dataset.guestIdx);
      const f = inp.dataset.guestField;
      if (f === 'operator') cfg.guestDiscounts[i][f] = inp.value;
      else cfg.guestDiscounts[i][f] = Math.max(0, Number(inp.value) || 0);
      cfg.guestDiscounts[i].label = describeGuestRule(cfg.guestDiscounts[i]);
      renderCalculator();
    };
  });
  mainEl.querySelectorAll('[data-del-guest]').forEach(btn => {
    btn.onclick = () => {
      cfg.guestDiscounts.splice(Number(btn.dataset.delGuest), 1);
      renderCalculator();
    };
  });
  document.getElementById('btn-add-guest-rule').onclick = () => {
    const newRule = { id: 'g-' + Date.now(), operator: 'lte', guests: 3, percent: 5, label: '', active: true };
    newRule.label = describeGuestRule(newRule);
    cfg.guestDiscounts.push(newRule);
    renderCalculator();
  };

  document.getElementById('btn-save-pricing').onclick = async () => {
    state.pricingConfig = await savePricingConfig(cfg, true);
    showToast('Precios y descuentos guardados.', 'success');
    tryAutoSync();
  };
  document.getElementById('btn-reset-pricing').onclick = async () => {
    if (!confirm('¿Volver a los precios iniciales?')) return;
    state.pricingConfig = await savePricingConfig(createDefaultPricingConfig(), true);
    renderCalculator();
    showToast('Precios restaurados.', 'info');
    tryAutoSync();
  };
}

// ============================================================================
// 4. BASE DE DATOS DE RESERVAS (con totales por moneda y respaldo discreto)
// ============================================================================
function renderDatabase() {
  const q = state.dbSearch.trim().toLowerCase();
  const filtered = state.bookings.filter(b => {
    if (state.dbFilterHouse !== 'all' && b.houseId !== state.dbFilterHouse) return false;
    if (q) {
      const haystack = `${getGuestFullName(b)} ${b.bookingCode || ''} ${b.notes || ''}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  // Agrupar totales por moneda
  const totalsByCurrency = {};
  for (const b of filtered) {
    const { currency, total, deposit, balance } = getBookingAmounts(b);
    if (!totalsByCurrency[currency]) {
      totalsByCurrency[currency] = { total: 0, deposit: 0, balance: 0, count: 0 };
    }
    totalsByCurrency[currency].total += total;
    totalsByCurrency[currency].deposit += deposit;
    totalsByCurrency[currency].balance += balance;
    totalsByCurrency[currency].count += 1;
  }
  const activeCurrencies = CURRENCIES.filter(c => totalsByCurrency[c.code]);
  if (activeCurrencies.length === 0) {
    totalsByCurrency.ARS = { total: 0, deposit: 0, balance: 0, count: 0 };
    activeCurrencies.push(CURRENCY_MAP.ARS);
  }

  mainEl.innerHTML = `
    <h2 class="section-title">Reservas Guardadas (${filtered.length})</h2>

    <div class="card">
      <div class="form-group">
        <label class="field-label" for="db-search">Buscar por Nombre o N° de Reserva</label>
        <input type="search" id="db-search" class="input" placeholder="Ej. Lucía o TL-001..." value="${esc(state.dbSearch)}" />
      </div>
      <div class="form-group" style="margin-bottom:0;">
        <label class="field-label" for="db-house">Mostrar casa</label>
        <select id="db-house" class="input">
          <option value="all" ${state.dbFilterHouse === 'all' ? 'selected' : ''}>Todas las casas</option>
          ${HOUSES.map(h => `<option value="${h.id}" ${state.dbFilterHouse === h.id ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}
        </select>
      </div>
    </div>

    <div class="card" style="background:var(--surface-alt);">
      ${activeCurrencies.map((curr, idx) => {
        const t = totalsByCurrency[curr.code];
        return `
          <div class="currency-totals-block ${idx > 0 ? 'has-divider' : ''}">
            ${activeCurrencies.length > 1 ? `<div class="currency-totals-heading">${esc(curr.label)} (${t.count})</div>` : ''}
            <div>Total: <strong>${formatMoney(t.total, curr.code)}</strong></div>
            <div>Señas / Pagos realizados: <strong style="color:var(--oliva);">${formatMoney(t.deposit, curr.code)}</strong></div>
            <div>Falta cobrar: <strong style="color:var(--terracota);">${formatMoney(t.balance, curr.code)}</strong></div>
          </div>
        `;
      }).join('')}
    </div>

    <div style="margin-bottom:14px;">
      <button class="btn btn-primary btn-full" id="db-new-btn">+ Nueva Reserva</button>
    </div>

    <div class="db-cards">
      ${filtered.length === 0 ? `
        <div class="card"><p style="margin:0;">No se encontraron reservas.</p></div>
      ` : filtered.map(b => {
        const h = HOUSE_MAP[b.houseId];
        const fullName = getGuestFullName(b);
        const { currency, total, deposit, balance } = getBookingAmounts(b);
        return `
          <article class="db-card" style="border-left-color:${h.color};">
            <div class="db-card-head">
              <div class="vday-tags-group">
                <span class="vday-house-tag" style="background:${h.pillBg};color:${h.pillText};border-color:${h.pillBorder};">${esc(h.name)}</span>
                ${b.bookingCode ? `<span class="code-pill">${esc(b.bookingCode)}</span>` : ''}
                ${b.isBooking ? `<span class="booking-badge">Booking</span>` : ''}
                ${b.withPet ? `<span class="pet-badge">🐾 Mascota</span>` : ''}
              </div>
              <span class="small muted">${b.syncStatus === 'pending' ? '● Guardado local' : '✓ Sincronizado'}</span>
            </div>
            <div style="font-size:1.2rem;font-weight:700;">${esc(fullName)}</div>
            <div>
              <strong>${formatShortDateAR(b.checkIn)}</strong> al <strong>${formatShortDateAR(b.checkOut)}</strong>
              (${b.nights} noche${b.nights === 1 ? '' : 's'}) · <strong>${formatGuestsLabel(b.guestsCount)}</strong>
            </div>
            <div style="background:var(--surface-alt);padding:10px;border-radius:var(--radius-sm);">
              <div>Total: <strong>${formatMoney(total, currency)}</strong></div>
              <div>Seña / Pago realizado: <strong style="color:var(--oliva);">${formatMoney(deposit, currency)}</strong> · Falta: <strong style="color:var(--terracota);">${formatMoney(balance, currency)}</strong></div>
            </div>
            ${b.notes ? `<div class="small" style="color:var(--terracota);font-weight:700;">Nota: ${esc(b.notes)}</div>` : ''}
            <div class="db-card-actions-wrap">
              <button class="btn btn-olive btn-full" data-db-copy="${b.id}">Copiar información de reserva</button>
              <div class="db-card-actions">
                <button class="btn btn-outline" data-db-edit="${b.id}">Editar</button>
                <button class="btn btn-danger" data-db-del="${b.id}">Borrar</button>
              </div>
            </div>
          </article>
        `;
      }).join('')}
    </div>

    <div class="discreet-backup-bar">
      <button type="button" id="db-backup-json" class="discreet-backup-btn">Guardar copia de seguridad</button>
    </div>
  `;

  document.getElementById('db-new-btn').onclick = () => openBookingModal();
  document.getElementById('db-search').oninput = (e) => {
    const pos = e.target.selectionStart;
    state.dbSearch = e.target.value;
    renderDatabase();
    const nextInp = document.getElementById('db-search');
    if (nextInp) {
      nextInp.focus();
      if (pos !== null) nextInp.setSelectionRange(pos, pos);
    }
  };
  document.getElementById('db-house').onchange = (e) => {
    state.dbFilterHouse = e.target.value;
    renderDatabase();
  };

  mainEl.querySelectorAll('[data-db-copy]').forEach(btn => {
    btn.onclick = async () => {
      const target = state.bookings.find(x => x.id === btn.dataset.dbCopy);
      if (!target) return;
      await copyBookingInfoForGuest(target);
      renderDatabase();
    };
  });
  mainEl.querySelectorAll('[data-db-edit]').forEach(btn => {
    btn.onclick = () => openBookingModal({ bookingId: btn.dataset.dbEdit });
  });
  mainEl.querySelectorAll('[data-db-del]').forEach(btn => {
    btn.onclick = async () => {
      if (!confirm('¿Querés borrar esta reserva?')) return;
      await deleteBooking(btn.dataset.dbDel);
      await refreshData();
      renderDatabase();
      showToast('Reserva borrada.', 'info');
      tryAutoSync();
    };
  });

  document.getElementById('db-backup-json').onclick = async () => {
    const bundle = await exportBackupBundle();
    const jsonStr = JSON.stringify(bundle, null, 2);
    const fileName = `el-tranco-respaldo-${todayISO()}.json`;
    const file = new File([jsonStr], fileName, { type: 'application/json' });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ title: 'Respaldo El Tranco', files: [file] });
        return;
      } catch {
        // Fallback a descarga
      }
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Copia de seguridad descargada.', 'success');
  };
}

// ============================================================================
// SINCRONIZACIÓN AUTOMÁTICA EN SEGUNDO PLANO
// ============================================================================
async function tryAutoSync() {
  if (!navigator.onLine) return;
  const sc = state.syncConfig || {};
  if (!sc.supabaseUrl || !sc.supabaseAnonKey) return;
  try {
    const res = await syncWithCloud();
    if (res.ok) {
      await refreshData();
      if (res.pulled > 0) render();
      else updateConnectionIndicator();
    }
  } catch (err) {
    console.warn('Auto-sync diferido:', err);
  }
}

// ============================================================================
// MODAL SIMPLE DE RESERVA
// ============================================================================
function renderModalCurrencyPicker() {
  const container = document.getElementById('f-currency-picker');
  container.innerHTML = CURRENCIES.map(c => {
    const active = c.code === state.modalCurrency;
    return `
      <button type="button" class="currency-option ${active ? 'selected' : ''}" data-currency="${c.code}">
        ${esc(c.label)} (${esc(c.symbol)})
      </button>
    `;
  }).join('');

  container.querySelectorAll('.currency-option').forEach(btn => {
    btn.onclick = () => {
      const prevCurrency = state.modalCurrency;
      const nextCurrency = btn.dataset.currency;
      if (prevCurrency === nextCurrency) return;

      state.modalCurrency = nextCurrency;
      renderModalCurrencyPicker();
      updateCurrencySymbols();
      updatePetHint();

      // En Opción A (sin conversión): si veníamos con precio sugerido automático en ARS
      // y cambiamos a otra moneda, limpiamos el Total para que escriban en esa moneda.
      if (nextCurrency === 'ARS') {
        if (!state.modalPricingManualOverride) {
          applySuggestedARSPrice();
        } else {
          updateModalBalance();
        }
      } else {
        if (!state.modalPricingManualOverride) {
          document.getElementById('f-total-ars').value = '';
        }
        updateModalBalance();
      }
    };
  });
}

function updateCurrencySymbols() {
  const curr = CURRENCY_MAP[state.modalCurrency] || CURRENCY_MAP.ARS;
  document.getElementById('f-total-currency-sym').textContent = curr.symbol;
  document.getElementById('f-deposit-currency-sym').textContent = curr.symbol;
}

function updatePetHint() {
  const petExtraVal = Math.max(0, Math.round(Number(state.pricingConfig?.petExtraARS ?? 10000) || 0));
  const hintEl = document.getElementById('f-pet-extra-hint');
  if (state.modalCurrency === 'ARS') {
    hintEl.textContent = `+ ${formatARS(petExtraVal)} por estadía`;
  } else {
    hintEl.textContent = 'Se anota en la reserva';
  }
}

function updateBookingToggleUI() {
  const btn = document.getElementById('f-booking-toggle');
  const stateLabel = document.getElementById('f-booking-toggle-state');
  btn.classList.toggle('is-active', state.modalIsBooking);
  btn.setAttribute('aria-pressed', state.modalIsBooking ? 'true' : 'false');
  stateLabel.textContent = state.modalIsBooking ? 'Sí (viene por Booking)' : 'No (reserva directa)';
}

function openBookingModal(prefill = {}) {
  const existing = prefill.bookingId ? state.bookings.find(b => b.id === prefill.bookingId) : null;

  document.getElementById('f-error-box').classList.add('hidden');
  document.getElementById('f-booking-id').value = existing?.id || '';
  document.getElementById('booking-modal-title').textContent = existing
    ? `Editar Reserva${existing.bookingCode ? ` (${existing.bookingCode})` : ''}`
    : 'Nueva Reserva';

  const selectedHouse = existing?.houseId || prefill.houseId || HOUSES[0].id;
  renderModalHousePicker(selectedHouse);

  const rawCheckIn = existing?.checkIn || prefill.checkIn || todayISO();
  const checkIn = existing ? rawCheckIn : clampDateToMin(rawCheckIn, MIN_BOOKING_DATE);
  const nights = existing?.nights || prefill.nights || 2;
  const guestsCount = Math.min(MAX_GUESTS_PER_HOUSE, Math.max(1, existing?.guestsCount || prefill.guestsCount || 2));

  document.getElementById('f-checkin').value = checkIn;
  document.getElementById('f-nights').value = nights;
  syncCheckoutDisplay();

  document.getElementById('f-full-name').value = existing ? getGuestFullName(existing) : '';
  document.getElementById('f-guests-count').value = guestsCount;
  const petCheckbox = document.getElementById('f-with-pet');
  petCheckbox.checked = existing ? !!existing.withPet : !!prefill.withPet;
  petCheckbox.closest('.check-card')?.classList.toggle('is-checked', petCheckbox.checked);
  document.getElementById('f-notes').value = existing?.notes || '';

  state.modalIsBooking = existing ? !!existing.isBooking : false;
  updateBookingToggleUI();

  if (existing) {
    const { currency, total, deposit } = getBookingAmounts(existing);
    state.modalCurrency = currency;
    state.modalPricingManualOverride = true;
    renderModalCurrencyPicker();
    updateCurrencySymbols();
    updatePetHint();
    document.getElementById('f-total-ars').value = formatNumberWithDots(total);
    document.getElementById('f-deposit-ars').value = formatNumberWithDots(deposit);
    updateModalBalance();
  } else {
    state.modalCurrency = 'ARS';
    state.modalPricingManualOverride = false;
    renderModalCurrencyPicker();
    updateCurrencySymbols();
    updatePetHint();
    // Seña / Pago realizado empieza en 0
    document.getElementById('f-deposit-ars').value = '0';
    applySuggestedARSPrice();
  }

  const delBtn = document.getElementById('btn-delete-booking');
  delBtn.classList.toggle('hidden', !existing);

  modalEl.classList.remove('hidden');
}

function closeBookingModal() {
  modalEl.classList.add('hidden');
}

function getSelectedModalHouse() {
  const active = document.querySelector('#f-house-selector .house-option.selected');
  return active ? active.dataset.houseId : HOUSES[0].id;
}

function renderModalHousePicker(selectedId) {
  const container = document.getElementById('f-house-selector');
  container.innerHTML = HOUSES.map(h => {
    const isSel = h.id === selectedId;
    return `
      <button type="button" class="house-option ${isSel ? 'selected' : ''}"
        data-house-id="${h.id}"
        style="${isSel ? `background:${h.pillBg};color:${h.pillText};border-color:${h.pillBorder};border-width:3px;` : `border-left:10px solid ${h.color};`}">
        <span class="color-swatch" style="background:${h.pillBg};border-color:${h.pillBorder};"></span>
        <span>${esc(h.name)}</span>
      </button>
    `;
  }).join('');

  container.querySelectorAll('.house-option').forEach(btn => {
    btn.onclick = () => {
      renderModalHousePicker(btn.dataset.houseId);
      if (state.modalCurrency === 'ARS' && !state.modalPricingManualOverride) {
        applySuggestedARSPrice();
      }
    };
  });
}

function syncCheckoutDisplay() {
  const checkIn = document.getElementById('f-checkin').value;
  const nights = Math.max(1, Number(document.getElementById('f-nights').value) || 1);
  const checkOut = addDaysISO(checkIn, nights);
  document.getElementById('f-checkout').value = checkOut;
  document.getElementById('f-checkout-label').textContent = formatLongDateAR(checkOut);
}

function applySuggestedARSPrice() {
  if (state.modalCurrency !== 'ARS') {
    updateModalBalance();
    return null;
  }
  const houseId = getSelectedModalHouse();
  const nights = Math.max(1, Number(document.getElementById('f-nights').value) || 1);
  const guests = Math.min(MAX_GUESTS_PER_HOUSE, Math.max(1, Number(document.getElementById('f-guests-count').value) || 1));
  const withPet = document.getElementById('f-with-pet').checked;

  const q = calculateStayPrice({
    houseId,
    nights,
    guests,
    withPet,
    pricingConfig: state.pricingConfig
  });

  document.getElementById('f-total-ars').value = formatNumberWithDots(q.totalARS);
  updateModalBalance();
  return q;
}

function updateModalBalance() {
  const total = parseMoneyInput(document.getElementById('f-total-ars').value);
  const deposit = parseMoneyInput(document.getElementById('f-deposit-ars').value);
  const balance = Math.max(0, total - deposit);
  document.getElementById('f-balance-ars').textContent = formatMoney(balance, state.modalCurrency);
}

// ============================================================================
// INICIALIZACIÓN Y EVENTOS GLOBALES
// ============================================================================
function bindGlobalEvents() {
  document.getElementById('btn-home-logo').onclick = () => setView('home');

  document.querySelectorAll('.nav-tab[data-view], .mobile-nav-btn[data-view]').forEach(btn => {
    btn.onclick = () => setView(btn.dataset.view);
  });

  document.getElementById('btn-close-modal').onclick = closeBookingModal;
  document.getElementById('btn-cancel-modal').onclick = closeBookingModal;
  modalEl.onclick = (e) => {
    if (e.target === modalEl) closeBookingModal();
  };

  // Modal de éxito con confeti
  document.getElementById('btn-success-close').onclick = closeSuccessModal;
  successModalEl.onclick = (e) => {
    if (e.target === successModalEl) closeSuccessModal();
  };
  document.getElementById('btn-success-copy').onclick = async () => {
    if (!state.lastSavedBooking) return;
    await copyBookingInfoForGuest(state.lastSavedBooking);
    const btn = document.getElementById('btn-success-copy');
    btn.textContent = '✓ ¡Información copiada!';
  };

  const recalcIfAuto = () => {
    if (state.modalCurrency === 'ARS' && !state.modalPricingManualOverride) {
      applySuggestedARSPrice();
    }
  };

  document.getElementById('f-checkin').onchange = () => {
    const inp = document.getElementById('f-checkin');
    if (inp.value && inp.value < MIN_BOOKING_DATE) {
      inp.value = MIN_BOOKING_DATE;
      showToast('Las reservas comienzan a partir de diciembre de 2026.', 'info');
    }
    syncCheckoutDisplay();
    recalcIfAuto();
  };
  document.getElementById('f-nights').onchange = () => {
    const inp = document.getElementById('f-nights');
    inp.value = Math.min(90, Math.max(1, Number(inp.value) || 1));
    syncCheckoutDisplay();
    recalcIfAuto();
  };
  document.getElementById('f-checkout').onchange = () => {
    const checkIn = document.getElementById('f-checkin').value;
    const checkOut = document.getElementById('f-checkout').value;
    const diff = diffNightsISO(checkIn, checkOut);
    if (diff >= 1) {
      document.getElementById('f-nights').value = diff;
      syncCheckoutDisplay();
      recalcIfAuto();
    } else {
      showToast('La fecha de salida debe ser después de la entrada.', 'error');
      syncCheckoutDisplay();
    }
  };
  document.getElementById('btn-nights-minus').onclick = () => {
    const inp = document.getElementById('f-nights');
    inp.value = Math.max(1, (Number(inp.value) || 1) - 1);
    syncCheckoutDisplay();
    recalcIfAuto();
  };
  document.getElementById('btn-nights-plus').onclick = () => {
    const inp = document.getElementById('f-nights');
    inp.value = Math.min(90, (Number(inp.value) || 1) + 1);
    syncCheckoutDisplay();
    recalcIfAuto();
  };

  const applyGuestsChange = () => {
    const inp = document.getElementById('f-guests-count');
    let v = Number(inp.value) || 1;
    if (v > MAX_GUESTS_PER_HOUSE) {
      v = MAX_GUESTS_PER_HOUSE;
      showToast('Máximo 11 personas por casa.', 'info');
    }
    inp.value = Math.max(1, v);
    recalcIfAuto();
  };

  document.getElementById('f-guests-count').onchange = applyGuestsChange;
  document.getElementById('btn-guests-minus').onclick = () => {
    const inp = document.getElementById('f-guests-count');
    inp.value = Math.max(1, (Number(inp.value) || 1) - 1);
    applyGuestsChange();
  };
  document.getElementById('btn-guests-plus').onclick = () => {
    const inp = document.getElementById('f-guests-count');
    inp.value = Math.min(MAX_GUESTS_PER_HOUSE, (Number(inp.value) || 1) + 1);
    applyGuestsChange();
  };

  document.getElementById('f-with-pet').onchange = (e) => {
    e.target.closest('.check-card')?.classList.toggle('is-checked', e.target.checked);
    recalcIfAuto();
  };

  document.getElementById('f-booking-toggle').onclick = () => {
    state.modalIsBooking = !state.modalIsBooking;
    updateBookingToggleUI();
  };

  // Separadores de miles al escribir en Total y Seña / Pago realizado
  bindMoneyInputFormatting(document.getElementById('f-total-ars'), () => {
    state.modalPricingManualOverride = true;
    updateModalBalance();
  });
  bindMoneyInputFormatting(document.getElementById('f-deposit-ars'), () => {
    updateModalBalance();
  });

  formEl.onsubmit = async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('f-error-box');
    errBox.classList.add('hidden');

    const existingId = document.getElementById('f-booking-id').value;
    const isNewBooking = !existingId;
    const houseId = getSelectedModalHouse();
    const nights = Math.max(1, Number(document.getElementById('f-nights').value) || 1);
    const guestsCount = Math.min(MAX_GUESTS_PER_HOUSE, Math.max(1, Number(document.getElementById('f-guests-count').value) || 1));
    const withPet = document.getElementById('f-with-pet').checked;
    const totalAmount = parseMoneyInput(document.getElementById('f-total-ars').value);
    const depositAmount = parseMoneyInput(document.getElementById('f-deposit-ars').value);
    const balanceAmount = Math.max(0, totalAmount - depositAmount);

    const calcSnapshot = calculateStayPrice({
      houseId,
      nights,
      guests: guestsCount,
      withPet,
      pricingConfig: state.pricingConfig
    });

    const draft = {
      id: existingId || undefined,
      houseId,
      checkIn: document.getElementById('f-checkin').value,
      nights,
      guestsCount,
      guestName: document.getElementById('f-full-name').value,
      withPet,
      isBooking: state.modalIsBooking,
      currency: state.modalCurrency,
      pricing: {
        currency: state.modalCurrency,
        total: totalAmount,
        deposit: depositAmount,
        balance: balanceAmount,
        totalARS: totalAmount,
        depositARS: depositAmount,
        balanceARS: balanceAmount,
        petExtraARS: withPet ? calcSnapshot.petExtraARS : 0,
        dayDiscountPercent: calcSnapshot.dayDiscountPercent,
        guestDiscountPercent: calcSnapshot.guestDiscountPercent,
        baseNightlyRate: calcSnapshot.baseNightlyRate
      },
      notes: document.getElementById('f-notes').value
    };

    try {
      const saved = await saveBooking(draft);
      await refreshData();
      closeBookingModal();
      render();
      tryAutoSync();

      if (isNewBooking) {
        openSuccessModal(saved);
      } else {
        showToast(
          navigator.onLine ? 'Reserva actualizada.' : 'Sin internet: cambio guardado en este teléfono.',
          'success'
        );
      }
    } catch (err) {
      errBox.textContent = err.message || 'Revisá los datos.';
      errBox.classList.remove('hidden');
    }
  };

  document.getElementById('btn-delete-booking').onclick = async () => {
    const id = document.getElementById('f-booking-id').value;
    if (!id) return;
    if (!confirm('¿Querés borrar esta reserva?')) return;
    await deleteBooking(id);
    await refreshData();
    closeBookingModal();
    render();
    showToast('Reserva borrada.', 'info');
    tryAutoSync();
  };

  window.addEventListener('online', () => {
    updateConnectionIndicator();
    tryAutoSync();
  });
  window.addEventListener('offline', () => {
    updateConnectionIndicator();
    showToast('Sin internet: podés seguir guardando reservas acá.', 'info');
  });
}

async function init() {
  await openDatabase();
  await refreshData();
  bindGlobalEvents();
  render();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  tryAutoSync();
}

init();
