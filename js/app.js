import { HOUSES, HOUSE_MAP, MAX_GUESTS_PER_HOUSE } from './constants.js';
import {
  todayISO,
  addDaysISO,
  diffNightsISO,
  formatShortDateAR,
  formatLongDateAR,
  buildMonthGrid
} from './dates.js';
import {
  calculateStayPrice,
  createDefaultPricingConfig,
  formatARS
} from './pricing.js';
import {
  openDatabase,
  getAllBookings,
  getGuestFullName,
  saveBooking,
  deleteBooking,
  getPricingConfig,
  savePricingConfig,
  getOperatorName,
  setOperatorName,
  getSyncConfig,
  saveSyncConfig,
  exportBackupBundle,
  importBackupBundle,
  syncWithCloud
} from './db.js';

const MONTH_NAMES_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const state = {
  view: 'home', // 'home' | 'calendar' | 'calculator' | 'database' | 'sync'
  bookings: [],
  pricingConfig: createDefaultPricingConfig(),
  operatorName: 'Equipo El Tranco',
  syncConfig: {},
  // Calendario cuadrado (Lun-Dom)
  calendarHouseFilter: 'all', // 'all' | houseId
  calendarYear: new Date().getFullYear(),
  calendarMonth: new Date().getMonth(),
  selectedDayISO: todayISO(),
  // Calculadora
  calcInput: {
    houseId: HOUSES[0].id,
    nights: 3,
    guests: 4
  },
  // Reservas
  dbFilterHouse: 'all',
  dbSearch: '',
  // Modal
  modalPricingManualOverride: false
};

const mainEl = document.getElementById('main-content');
const modalEl = document.getElementById('booking-modal');
const formEl = document.getElementById('booking-form');

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3800);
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
  else if (state.view === 'sync') renderSync();
}

// ============================================================================
// 1. INICIO: SOLO LOGO + TEXTO + BOTÓN ANOTAR UNA NUEVA RESERVA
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
// 2. CALENDARIO CUADRADO (LUNES A DOMINGO) CON DESPLEGABLES DE MES/AÑO Y FLECHAS
// ============================================================================
function renderCalendar() {
  const year = state.calendarYear;
  const month = state.calendarMonth;
  const today = todayISO();
  const cells = buildMonthGrid(year, month);
  const weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

  const currentYear = new Date().getFullYear();
  const yearOptions = [];
  for (let y = currentYear - 2; y <= currentYear + 5; y++) {
    yearOptions.push(y);
  }
  if (!yearOptions.includes(year)) yearOptions.push(year);
  yearOptions.sort((a, b) => a - b);

  const visibleBookings = state.bookings.filter(b => {
    if (state.calendarHouseFilter !== 'all' && b.houseId !== state.calendarHouseFilter) return false;
    return true;
  });

  const firstVisible = cells[0].iso;
  const lastVisible = addDaysISO(cells[cells.length - 1].iso, 1);
  const bookingsInRange = visibleBookings.filter(b => b.checkIn < lastVisible && b.checkOut > firstVisible);

  // Asegurar que el día seleccionado pertenezca al mes visible o usar hoy/día 1
  const selectedInGrid = cells.some(c => c.iso === state.selectedDayISO);
  if (!selectedInGrid) {
    state.selectedDayISO = today.startsWith(`${year}-${String(month + 1).padStart(2, '0')}`)
      ? today
      : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  }
  const selectedDayBookings = visibleBookings.filter(
    b => b.checkIn <= state.selectedDayISO && b.checkOut > state.selectedDayISO
  );

  mainEl.innerHTML = `
    <h2 class="section-title">Calendario</h2>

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

    <div class="calendar-nav-card">
      <div class="cal-top-controls">
        <button class="btn btn-outline cal-arrow-btn" id="cal-prev" aria-label="Mes anterior">◀</button>
        <select id="cal-month-select" class="cal-select" aria-label="Elegir mes">
          ${MONTH_NAMES_ES.map((mName, idx) => `<option value="${idx}" ${idx === month ? 'selected' : ''}>${mName}</option>`).join('')}
        </select>
        <select id="cal-year-select" class="cal-select cal-select-year" aria-label="Elegir año">
          ${yearOptions.map(y => `<option value="${y}" ${y === year ? 'selected' : ''}>${y}</option>`).join('')}
        </select>
        <button class="btn btn-outline cal-arrow-btn" id="cal-next" aria-label="Mes siguiente">▶</button>
      </div>
      <div class="calendar-sub-actions">
        <button class="btn btn-dark" id="cal-today">Hoy</button>
        <button class="btn btn-primary" id="cal-btn-new">+ Anotar reserva</button>
      </div>
    </div>

    <!-- Leyenda de alto contraste -->
    <div class="legend-strip">
      ${HOUSES.map(h => `
        <span class="legend-item" style="background:${h.pillBg};color:${h.pillText};border:2px solid ${h.pillBorder};">
          ${esc(h.code)} = ${esc(h.name)}
        </span>
      `).join('')}
    </div>

    <!-- Calendario cuadrado Lunes a Domingo -->
    <div class="square-calendar">
      ${weekdays.map(w => `<div class="cal-weekday">${w}</div>`).join('')}
      ${cells.map(cell => {
        const dayBookings = bookingsInRange.filter(b => b.checkIn <= cell.iso && b.checkOut > cell.iso);
        const isToday = cell.iso === today;
        const isSelected = cell.iso === state.selectedDayISO;
        return `
          <div class="cal-cell ${cell.inMonth ? '' : 'out-month'} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}" data-day-iso="${cell.iso}">
            <div class="cal-day-num">${cell.day}</div>
            <div class="cal-events">
              ${dayBookings.map(b => {
                const h = HOUSE_MAP[b.houseId];
                const name = getGuestFullName(b);
                const shortLabel = state.calendarHouseFilter === 'all' ? `${h.code}·${name}` : name;
                return `
                  <div class="cal-pill"
                    style="background:${h.pillBg};color:${h.pillText};border-color:${h.pillBorder};"
                    data-cal-edit="${b.id}"
                    title="${esc(h.name)} - ${esc(name)} (${b.guestsCount}/11 pers.)">
                    <span class="cal-pill-text">${esc(shortLabel)}</span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }).join('')}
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
        ${selectedDayBookings.length === 0
          ? `<p class="muted" style="margin:0;">Todas las casas filtradas están libres este día.</p>`
          : selectedDayBookings.map(b => {
              const h = HOUSE_MAP[b.houseId];
              const name = getGuestFullName(b);
              return `
                <button type="button" class="vday-booking-btn" style="border-left-color:${h.color};" data-cal-edit="${b.id}">
                  <div class="vday-booking-top">
                    <span class="vday-house-tag" style="background:${h.pillBg};color:${h.pillText};border-color:${h.pillBorder};">${esc(h.name)}</span>
                    <strong>${b.guestsCount}/11 personas</strong>
                  </div>
                  <div class="vday-guest-name">${esc(name)}</div>
                  <div class="muted">Del ${formatShortDateAR(b.checkIn)} al ${formatShortDateAR(b.checkOut)} (${b.nights} noche${b.nights > 1 ? 's' : ''})</div>
                  <div><strong>Total: ${formatARS(b.pricing?.totalARS)}</strong> · Seña: ${formatARS(b.pricing?.depositARS)}</div>
                </button>
              `;
            }).join('')
        }
      </div>
    </section>
  `;

  document.getElementById('cal-prev').onclick = () => {
    state.calendarMonth--;
    if (state.calendarMonth < 0) { state.calendarMonth = 11; state.calendarYear--; }
    renderCalendar();
  };
  document.getElementById('cal-next').onclick = () => {
    state.calendarMonth++;
    if (state.calendarMonth > 11) { state.calendarMonth = 0; state.calendarYear++; }
    renderCalendar();
  };
  document.getElementById('cal-month-select').onchange = (e) => {
    state.calendarMonth = Number(e.target.value);
    renderCalendar();
  };
  document.getElementById('cal-year-select').onchange = (e) => {
    state.calendarYear = Number(e.target.value);
    renderCalendar();
  };
  document.getElementById('cal-today').onclick = () => {
    const now = new Date();
    state.calendarYear = now.getFullYear();
    state.calendarMonth = now.getMonth();
    state.selectedDayISO = todayISO();
    renderCalendar();
  };
  document.getElementById('cal-btn-new').onclick = () => {
    openBookingModal({
      houseId: state.calendarHouseFilter !== 'all' ? state.calendarHouseFilter : HOUSES[0].id
    });
  };
  document.getElementById('cal-add-selected-day').onclick = () => {
    openBookingModal({
      checkIn: state.selectedDayISO,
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
    cell.onclick = (e) => {
      if (e.target.closest('[data-cal-edit]')) return;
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
// 3. CALCULADORA DE PRECIOS Y DESCUENTOS EDITABLES ($ ARS)
// ============================================================================
function renderCalculator() {
  const cfg = state.pricingConfig;
  const quote = calculateStayPrice({
    houseId: state.calcInput.houseId,
    nights: state.calcInput.nights,
    guests: state.calcInput.guests,
    pricingConfig: cfg
  });
  const house = HOUSE_MAP[state.calcInput.houseId];

  mainEl.innerHTML = `
    <h2 class="section-title">Calculadora de Precios ($ ARS)</h2>

    <div class="card">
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
          <label class="field-label" for="calc-guests">Personas (máx. 11)</label>
          <div class="stepper">
            <button type="button" class="btn btn-outline stepper-btn" id="calc-guests-minus">−</button>
            <input type="number" id="calc-guests" class="input stepper-input" min="1" max="11" value="${state.calcInput.guests}" />
            <button type="button" class="btn btn-outline stepper-btn" id="calc-guests-plus">+</button>
          </div>
        </div>
      </div>

      <div class="quote-box">
        <div style="font-weight:700;font-size:1.15rem;margin-bottom:6px;">
          ${esc(house.name)} · ${quote.nights} noche(s) · ${quote.guests} persona(s)
        </div>
        <div class="quote-row">
          <span>Precio base (${quote.nights} noches)</span>
          <strong>${formatARS(quote.nightlyBaseTotal)}</strong>
        </div>
        <div class="quote-row">
          <span>Adicional personas (${quote.extraGuests} extra)</span>
          <strong>${formatARS(quote.nightlyExtraTotal)}</strong>
        </div>
        <div class="quote-row" style="color:#A6E38E;">
          <span>Descuento por días (${quote.dayDiscountPercent}%)</span>
          <strong>− ${formatARS(quote.dayDiscountARS)}</strong>
        </div>
        <div class="quote-row" style="color:#A6E38E;">
          <span>Descuento por personas (${quote.guestDiscountPercent}%)</span>
          <strong>− ${formatARS(quote.guestDiscountARS)}</strong>
        </div>
        <div class="quote-total">
          <span>TOTAL A COBRAR</span>
          <span>${formatARS(quote.totalARS)}</span>
        </div>
        <div style="margin-top:10px;font-size:1rem;">
          Seña sugerida (${cfg.suggestedDepositPercent}%): <strong>${formatARS(quote.suggestedDepositARS)}</strong><br>
          Resta pagar al llegar: <strong>${formatARS(quote.balanceARS)}</strong>
        </div>
      </div>

      <button class="btn btn-primary btn-full" id="calc-create-booking" style="margin-top:12px;">
        Anotar reserva con este precio
      </button>
    </div>

    <div class="card">
      <h3 class="module-card-title" style="margin-bottom:10px;">Editar precios por noche ($ ARS)</h3>
      ${HOUSES.map(h => {
        const r = cfg.houses[h.id];
        return `
          <div style="border:2px solid var(--border);border-left:10px solid ${h.color};border-radius:var(--radius-sm);padding:12px;margin-bottom:12px;">
            <strong style="color:${h.color};display:block;margin-bottom:8px;font-size:1.1rem;">${esc(h.name)}</strong>
            <div class="form-group">
              <label class="field-label">Precio base por noche ($)</label>
              <input type="number" class="input" data-rate-house="${h.id}" data-rate-field="baseNightlyRate" min="0" step="1000" value="${r.baseNightlyRate}" />
            </div>
            <div class="form-grid two-col">
              <div class="form-group" style="margin:0;">
                <label class="field-label">Personas incluidas</label>
                <input type="number" class="input" data-rate-house="${h.id}" data-rate-field="includedGuests" min="0" max="11" value="${r.includedGuests}" />
              </div>
              <div class="form-group" style="margin:0;">
                <label class="field-label">Extra por persona ($)</label>
                <input type="number" class="input" data-rate-house="${h.id}" data-rate-field="extraGuestRate" min="0" step="500" value="${r.extraGuestRate}" />
              </div>
            </div>
          </div>
        `;
      }).join('')}

      <div class="form-grid two-col">
        <div class="form-group">
          <label class="field-label" for="cfg-deposit-pct">Seña sugerida (%)</label>
          <input type="number" id="cfg-deposit-pct" class="input" min="0" max="100" value="${cfg.suggestedDepositPercent}" />
        </div>
        <div class="form-group">
          <label class="field-label" for="cfg-combine-mode">Cómo sumar descuentos</label>
          <select id="cfg-combine-mode" class="input">
            <option value="sum" ${cfg.combineMode === 'sum' ? 'selected' : ''}>Sumar días + personas</option>
            <option value="max" ${cfg.combineMode === 'max' ? 'selected' : ''}>Aplicar el descuento mayor</option>
          </select>
        </div>
      </div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
        <h3 class="module-card-title" style="margin:0;">Descuentos por cantidad de Días</h3>
        <button class="btn btn-outline" id="btn-add-day-rule">+ Agregar</button>
      </div>
      ${cfg.dayDiscounts.map((r, idx) => `
        <div class="rule-row">
          <input type="text" class="input" data-day-idx="${idx}" data-day-field="label" value="${esc(r.label)}" placeholder="Nombre del descuento" />
          <div class="rule-row-inline">
            <span>Desde</span>
            <input type="number" class="input" style="width:90px;" data-day-idx="${idx}" data-day-field="minNights" min="1" value="${r.minNights}" />
            <span>noches →</span>
            <input type="number" class="input" style="width:90px;" data-day-idx="${idx}" data-day-field="percent" min="0" max="100" value="${r.percent}" />
            <span>%</span>
          </div>
          <div class="rule-row-inline" style="justify-content:space-between;">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:700;">
              <input type="checkbox" style="width:22px;height:22px;" data-day-idx="${idx}" data-day-field="active" ${r.active ? 'checked' : ''} /> Activo
            </label>
            <button type="button" class="btn btn-danger" data-del-day="${idx}">Quitar</button>
          </div>
        </div>
      `).join('')}
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
        <h3 class="module-card-title" style="margin:0;">Descuentos por cantidad de Personas</h3>
        <button class="btn btn-outline" id="btn-add-guest-rule">+ Agregar</button>
      </div>
      ${cfg.guestDiscounts.map((r, idx) => `
        <div class="rule-row">
          <input type="text" class="input" data-guest-idx="${idx}" data-guest-field="label" value="${esc(r.label)}" placeholder="Nombre del descuento" />
          <div class="rule-row-inline">
            <select class="input" style="width:auto;" data-guest-idx="${idx}" data-guest-field="operator">
              <option value="lte" ${r.operator === 'lte' ? 'selected' : ''}>Hasta</option>
              <option value="gte" ${r.operator === 'gte' ? 'selected' : ''}>Desde</option>
              <option value="eq" ${r.operator === 'eq' ? 'selected' : ''}>Exacto</option>
            </select>
            <input type="number" class="input" style="width:85px;" data-guest-idx="${idx}" data-guest-field="guests" min="1" max="11" value="${r.guests}" />
            <span>pers. →</span>
            <input type="number" class="input" style="width:85px;" data-guest-idx="${idx}" data-guest-field="percent" min="0" max="100" value="${r.percent}" />
            <span>%</span>
          </div>
          <div class="rule-row-inline" style="justify-content:space-between;">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:700;">
              <input type="checkbox" style="width:22px;height:22px;" data-guest-idx="${idx}" data-guest-field="active" ${r.active ? 'checked' : ''} /> Activo
            </label>
            <button type="button" class="btn btn-danger" data-del-guest="${idx}">Quitar</button>
          </div>
        </div>
      `).join('')}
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

  document.getElementById('calc-create-booking').onclick = () => {
    openBookingModal({
      houseId: state.calcInput.houseId,
      nights: state.calcInput.nights,
      guestsCount: state.calcInput.guests
    });
  };

  mainEl.querySelectorAll('[data-rate-house]').forEach(inp => {
    inp.onchange = () => {
      cfg.houses[inp.dataset.rateHouse][inp.dataset.rateField] = Math.max(0, Number(inp.value) || 0);
      renderCalculator();
    };
  });
  document.getElementById('cfg-deposit-pct').onchange = (e) => {
    cfg.suggestedDepositPercent = Math.min(100, Math.max(0, Number(e.target.value) || 0));
    renderCalculator();
  };
  document.getElementById('cfg-combine-mode').onchange = (e) => {
    cfg.combineMode = e.target.value;
    renderCalculator();
  };

  mainEl.querySelectorAll('[data-day-idx]').forEach(inp => {
    inp.onchange = () => {
      const i = Number(inp.dataset.dayIdx);
      const f = inp.dataset.dayField;
      if (f === 'active') cfg.dayDiscounts[i][f] = inp.checked;
      else if (f === 'label') cfg.dayDiscounts[i][f] = inp.value;
      else cfg.dayDiscounts[i][f] = Math.max(0, Number(inp.value) || 0);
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
    cfg.dayDiscounts.push({ id: 'd-' + Date.now(), minNights: 5, percent: 8, label: 'Descuento por días', active: true });
    renderCalculator();
  };

  mainEl.querySelectorAll('[data-guest-idx]').forEach(inp => {
    inp.onchange = () => {
      const i = Number(inp.dataset.guestIdx);
      const f = inp.dataset.guestField;
      if (f === 'active') cfg.guestDiscounts[i][f] = inp.checked;
      else if (f === 'label' || f === 'operator') cfg.guestDiscounts[i][f] = inp.value;
      else cfg.guestDiscounts[i][f] = Math.max(0, Number(inp.value) || 0);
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
    cfg.guestDiscounts.push({ id: 'g-' + Date.now(), operator: 'lte', guests: 3, percent: 5, label: 'Descuento por personas', active: true });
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
  };
}

// ============================================================================
// 4. BASE DE DATOS DE RESERVAS
// ============================================================================
function renderDatabase() {
  const q = state.dbSearch.trim().toLowerCase();
  const filtered = state.bookings.filter(b => {
    if (state.dbFilterHouse !== 'all' && b.houseId !== state.dbFilterHouse) return false;
    if (q) {
      const haystack = `${getGuestFullName(b)} ${b.notes || ''}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const sumTotal = filtered.reduce((s, b) => s + (Number(b.pricing?.totalARS) || 0), 0);
  const sumDeposit = filtered.reduce((s, b) => s + (Number(b.pricing?.depositARS) || 0), 0);
  const sumBalance = filtered.reduce((s, b) => s + (Number(b.pricing?.balanceARS) || 0), 0);

  mainEl.innerHTML = `
    <h2 class="section-title">Reservas Guardadas (${filtered.length})</h2>

    <div class="card">
      <div class="form-group">
        <label class="field-label" for="db-search">Buscar por Nombre y Apellido</label>
        <input type="search" id="db-search" class="input" placeholder="Escribí un nombre..." value="${esc(state.dbSearch)}" />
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
      <div>Total: <strong>${formatARS(sumTotal)}</strong></div>
      <div>Señas recibidas: <strong style="color:var(--oliva);">${formatARS(sumDeposit)}</strong></div>
      <div>Falta cobrar: <strong style="color:var(--terracota);">${formatARS(sumBalance)}</strong></div>
    </div>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">
      <button class="btn btn-primary" id="db-new-btn">+ Nueva Reserva</button>
      <button class="btn btn-outline" id="db-export-csv">Descargar Excel</button>
    </div>

    <div class="db-cards">
      ${filtered.length === 0 ? `
        <div class="card"><p style="margin:0;">No se encontraron reservas.</p></div>
      ` : filtered.map(b => {
        const h = HOUSE_MAP[b.houseId];
        const fullName = getGuestFullName(b);
        return `
          <article class="db-card" style="border-left-color:${h.color};">
            <div class="db-card-head">
              <span class="vday-house-tag" style="background:${h.pillBg};color:${h.pillText};border-color:${h.pillBorder};">${esc(h.name)}</span>
              <span class="small muted">${b.syncStatus === 'pending' ? '● Guardado local' : '✓ Sincronizado'}</span>
            </div>
            <div style="font-size:1.2rem;font-weight:700;">${esc(fullName)}</div>
            <div>
              <strong>${formatShortDateAR(b.checkIn)}</strong> al <strong>${formatShortDateAR(b.checkOut)}</strong>
              (${b.nights} noche${b.nights > 1 ? 's' : ''}) · <strong>${b.guestsCount}/11 personas</strong>
            </div>
            <div style="background:var(--surface-alt);padding:10px;border-radius:var(--radius-sm);">
              <div>Total: <strong>${formatARS(b.pricing?.totalARS)}</strong></div>
              <div>Seña: <strong style="color:var(--oliva);">${formatARS(b.pricing?.depositARS)}</strong> · Falta: <strong style="color:var(--terracota);">${formatARS(b.pricing?.balanceARS)}</strong></div>
            </div>
            ${b.notes ? `<div class="small" style="color:var(--terracota);font-weight:700;">Nota: ${esc(b.notes)}</div>` : ''}
            <div class="db-card-actions">
              <button class="btn btn-outline" data-db-edit="${b.id}">Editar</button>
              <button class="btn btn-danger" data-db-del="${b.id}">Borrar</button>
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;

  document.getElementById('db-new-btn').onclick = () => openBookingModal();
  document.getElementById('db-search').oninput = (e) => {
    state.dbSearch = e.target.value;
    renderDatabase();
  };
  document.getElementById('db-house').onchange = (e) => {
    state.dbFilterHouse = e.target.value;
    renderDatabase();
  };
  document.getElementById('db-export-csv').onclick = () => exportCSV(filtered);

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
}

function exportCSV(rows) {
  const header = ['Casa', 'Nombre y Apellido', 'Personas', 'Entrada', 'Noches', 'Salida', 'Total ARS', 'Sena ARS', 'Saldo ARS', 'Notas', 'Cargado por'];
  const csvRows = [header.join(';')];
  for (const b of rows) {
    const h = HOUSE_MAP[b.houseId]?.name || b.houseId;
    const vals = [
      h,
      getGuestFullName(b),
      b.guestsCount,
      b.checkIn,
      b.nights,
      b.checkOut,
      b.pricing?.totalARS || 0,
      b.pricing?.depositARS || 0,
      b.pricing?.balanceARS || 0,
      (b.notes || '').replace(/[\r\n;]+/g, ' '),
      b.updatedBy || ''
    ].map(v => `"${String(v).replace(/"/g, '""')}"`);
    csvRows.push(vals.join(';'));
  }
  const blob = new Blob(['\ufeff' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `el-tranco-reservas-${todayISO()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================================
// 5. EQUIPO Y SINCRONIZACIÓN OFFLINE
// ============================================================================
function renderSync() {
  const pendingCount = state.bookings.filter(b => b.syncStatus === 'pending').length;
  const sc = state.syncConfig || {};

  const sqlSetup = `create table if not exists public.el_tranco_bookings (
  id text primary key,
  house_id text not null,
  check_in text not null,
  updated_at text not null,
  deleted boolean default false,
  payload jsonb not null
);
create table if not exists public.el_tranco_settings (
  id text primary key,
  updated_at text not null,
  payload jsonb not null
);
alter table public.el_tranco_bookings enable row level security;
alter table public.el_tranco_settings enable row level security;
create policy "equipo_all_bookings" on public.el_tranco_bookings for all to anon, authenticated using (true) with check (true);
create policy "equipo_all_settings" on public.el_tranco_settings for all to anon, authenticated using (true) with check (true);
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.el_tranco_bookings to anon, authenticated;
grant select, insert, update, delete on public.el_tranco_settings to anon, authenticated;`;

  mainEl.innerHTML = `
    <h2 class="section-title">Equipo y Modo Sin Internet</h2>

    <div class="card">
      <div class="form-group">
        <label class="field-label" for="sync-operator">Tu nombre (para saber quién anotó cada reserva)</label>
        <input type="text" id="sync-operator" class="input" value="${esc(state.operatorName)}" placeholder="Ej. Marta / Juan" />
      </div>
      <button class="btn btn-dark btn-full" id="btn-save-operator">Guardar mi nombre</button>
    </div>

    <div class="card">
      <h3 class="module-card-title">Copia de seguridad en este dispositivo</h3>
      <div class="alert alert-info">
        Reservas guardadas acá: <strong>${state.bookings.length}</strong><br>
        Cambios sin subir todavía: <strong>${pendingCount}</strong>
      </div>
      <p class="muted" style="margin:0 0 12px;">
        Podés guardar las reservas sin internet. Si querés pasarlas a otro teléfono, guardá el archivo y abrilo en el otro celular.
      </p>
      <div style="display:flex;flex-direction:column;gap:10px;">
        <button class="btn btn-primary btn-full" id="btn-export-json">Guardar / Compartir archivo de respaldo</button>
        <label class="btn btn-outline btn-full" style="cursor:pointer;">
          Cargar archivo de otro teléfono
          <input type="file" id="input-import-json" accept=".json,application/json" class="hidden" />
        </label>
      </div>
    </div>

    <div class="card">
      <h3 class="module-card-title">Sincronización automática por internet (Supabase)</h3>
      <p class="muted" style="margin:0 0 12px;">
        Cuando todos los celulares tienen estos datos cargados, las reservas se actualizan solas apenas vuelve la señal.
      </p>
      <div class="form-group">
        <label class="field-label" for="sb-url">Dirección del proyecto (URL)</label>
        <input type="url" id="sb-url" class="input" placeholder="https://tuproyecto.supabase.co" value="${esc(sc.supabaseUrl || '')}" />
      </div>
      <div class="form-group">
        <label class="field-label" for="sb-key">Clave pública (Anon Key)</label>
        <input type="password" id="sb-key" class="input" placeholder="eyJhbGciOi..." value="${esc(sc.supabaseAnonKey || '')}" />
      </div>
      <button class="btn btn-olive btn-full" id="btn-save-sync-cfg">Guardar y Sincronizar ahora</button>
      ${sc.lastSyncAt ? `<p class="small muted" style="margin:10px 0 0;">Última actualización: ${new Date(sc.lastSyncAt).toLocaleString('es-AR')}</p>` : ''}

      <details style="margin-top:14px;">
        <summary style="cursor:pointer;font-weight:700;color:var(--terracota);">Ver código SQL para crear la base en Supabase</summary>
        <pre class="code-block" style="margin-top:8px;">${esc(sqlSetup)}</pre>
      </details>
    </div>
  `;

  document.getElementById('btn-save-operator').onclick = async () => {
    await setOperatorName(document.getElementById('sync-operator').value);
    state.operatorName = await getOperatorName();
    showToast(`Guardado: ${state.operatorName}`, 'success');
  };

  document.getElementById('btn-export-json').onclick = async () => {
    const bundle = await exportBackupBundle();
    const jsonStr = JSON.stringify(bundle, null, 2);
    const fileName = `el-tranco-respaldo-${todayISO()}.json`;
    const file = new File([jsonStr], fileName, { type: 'application/json' });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          title: 'Respaldo El Tranco',
          files: [file]
        });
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
    showToast('Archivo de respaldo descargado.', 'success');
  };

  document.getElementById('input-import-json').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importBackupBundle(JSON.parse(text));
      await refreshData();
      renderSync();
      showToast(`Listo: ${res.added} nuevas y ${res.updated} actualizadas.`, 'success');
    } catch (err) {
      showToast(err.message || 'No se pudo leer el archivo.', 'error');
    }
  };

  document.getElementById('btn-save-sync-cfg').onclick = async () => {
    const supabaseUrl = document.getElementById('sb-url').value.trim();
    const supabaseAnonKey = document.getElementById('sb-key').value.trim();
    await saveSyncConfig({ ...state.syncConfig, supabaseUrl, supabaseAnonKey });
    state.syncConfig = await getSyncConfig();
    try {
      const res = await syncWithCloud();
      await refreshData();
      renderSync();
      if (res.ok) {
        showToast(`Sincronizado: ${res.pushed} subidas, ${res.pulled} recibidas.`, 'success');
      } else {
        showToast(res.message, 'info');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
}

async function tryAutoSync() {
  if (!navigator.onLine) return;
  const sc = state.syncConfig || {};
  if (!sc.supabaseUrl || !sc.supabaseAnonKey) return;
  try {
    const res = await syncWithCloud();
    if (res.ok) {
      await refreshData();
      updateConnectionIndicator();
    }
  } catch (err) {
    console.warn('Auto-sync diferido:', err);
  }
}

// ============================================================================
// MODAL SIMPLE DE RESERVA
// ============================================================================
function openBookingModal(prefill = {}) {
  const existing = prefill.bookingId ? state.bookings.find(b => b.id === prefill.bookingId) : null;

  document.getElementById('f-error-box').classList.add('hidden');
  document.getElementById('f-booking-id').value = existing?.id || '';
  document.getElementById('booking-modal-title').textContent = existing ? 'Editar Reserva' : 'Nueva Reserva';

  const selectedHouse = existing?.houseId || prefill.houseId || HOUSES[0].id;
  renderModalHousePicker(selectedHouse);

  const checkIn = existing?.checkIn || prefill.checkIn || todayISO();
  const nights = existing?.nights || prefill.nights || 2;
  const guestsCount = Math.min(MAX_GUESTS_PER_HOUSE, Math.max(1, existing?.guestsCount || prefill.guestsCount || 2));

  document.getElementById('f-checkin').value = checkIn;
  document.getElementById('f-nights').value = nights;
  syncCheckoutDisplay();

  document.getElementById('f-full-name').value = existing ? getGuestFullName(existing) : '';
  document.getElementById('f-guests-count').value = guestsCount;
  document.getElementById('f-notes').value = existing?.notes || '';

  state.modalPricingManualOverride = !!existing;
  if (existing) {
    document.getElementById('f-total-ars').value = existing.pricing?.totalARS ?? 0;
    document.getElementById('f-deposit-ars').value = existing.pricing?.depositARS ?? 0;
    updateModalBreakdownPreview(false);
  } else {
    updateModalBreakdownPreview(true);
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
      updateModalBreakdownPreview(!state.modalPricingManualOverride);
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

function updateModalBreakdownPreview(overwriteInputs = false) {
  const houseId = getSelectedModalHouse();
  const nights = Math.max(1, Number(document.getElementById('f-nights').value) || 1);
  const guests = Math.min(MAX_GUESTS_PER_HOUSE, Math.max(1, Number(document.getElementById('f-guests-count').value) || 1));

  const q = calculateStayPrice({
    houseId,
    nights,
    guests,
    pricingConfig: state.pricingConfig
  });

  document.getElementById('f-calc-breakdown').innerHTML = `
    Sugerido por tarifario: <strong>${formatARS(q.totalARS)}</strong>
    (${q.nights} noche/s · ${q.guests} pers.${q.combinedDiscountPercent > 0 ? ` · ${q.combinedDiscountPercent}% desc.` : ''})
  `;

  if (overwriteInputs) {
    document.getElementById('f-total-ars').value = q.totalARS;
    document.getElementById('f-deposit-ars').value = q.suggestedDepositARS;
  }
  updateModalBalance();
  return q;
}

function updateModalBalance() {
  const total = Math.max(0, Number(document.getElementById('f-total-ars').value) || 0);
  const deposit = Math.max(0, Number(document.getElementById('f-deposit-ars').value) || 0);
  const balance = Math.max(0, total - deposit);
  document.getElementById('f-balance-ars').textContent = formatARS(balance);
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

  document.getElementById('f-checkin').onchange = () => {
    syncCheckoutDisplay();
    if (!state.modalPricingManualOverride) updateModalBreakdownPreview(true);
  };
  document.getElementById('f-nights').onchange = () => {
    const inp = document.getElementById('f-nights');
    inp.value = Math.min(90, Math.max(1, Number(inp.value) || 1));
    syncCheckoutDisplay();
    if (!state.modalPricingManualOverride) updateModalBreakdownPreview(true);
  };
  document.getElementById('f-checkout').onchange = () => {
    const checkIn = document.getElementById('f-checkin').value;
    const checkOut = document.getElementById('f-checkout').value;
    const diff = diffNightsISO(checkIn, checkOut);
    if (diff >= 1) {
      document.getElementById('f-nights').value = diff;
      syncCheckoutDisplay();
      if (!state.modalPricingManualOverride) updateModalBreakdownPreview(true);
    } else {
      showToast('La fecha de salida debe ser después de la entrada.', 'error');
      syncCheckoutDisplay();
    }
  };
  document.getElementById('btn-nights-minus').onclick = () => {
    const inp = document.getElementById('f-nights');
    inp.value = Math.max(1, (Number(inp.value) || 1) - 1);
    syncCheckoutDisplay();
    if (!state.modalPricingManualOverride) updateModalBreakdownPreview(true);
  };
  document.getElementById('btn-nights-plus').onclick = () => {
    const inp = document.getElementById('f-nights');
    inp.value = Math.min(90, (Number(inp.value) || 1) + 1);
    syncCheckoutDisplay();
    if (!state.modalPricingManualOverride) updateModalBreakdownPreview(true);
  };

  const applyGuestsChange = () => {
    const inp = document.getElementById('f-guests-count');
    let v = Number(inp.value) || 1;
    if (v > MAX_GUESTS_PER_HOUSE) {
      v = MAX_GUESTS_PER_HOUSE;
      showToast('Máximo 11 personas por casa.', 'info');
    }
    inp.value = Math.max(1, v);
    if (!state.modalPricingManualOverride) updateModalBreakdownPreview(true);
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

  document.getElementById('btn-apply-calc').onclick = () => {
    state.modalPricingManualOverride = false;
    updateModalBreakdownPreview(true);
    showToast('Precio calculado.', 'info');
  };

  document.getElementById('f-total-ars').oninput = () => {
    state.modalPricingManualOverride = true;
    updateModalBalance();
  };
  document.getElementById('f-deposit-ars').oninput = () => {
    state.modalPricingManualOverride = true;
    updateModalBalance();
  };

  formEl.onsubmit = async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('f-error-box');
    errBox.classList.add('hidden');

    const houseId = getSelectedModalHouse();
    const nights = Math.max(1, Number(document.getElementById('f-nights').value) || 1);
    const guestsCount = Math.min(MAX_GUESTS_PER_HOUSE, Math.max(1, Number(document.getElementById('f-guests-count').value) || 1));
    const totalARS = Math.max(0, Number(document.getElementById('f-total-ars').value) || 0);
    const depositARS = Math.max(0, Number(document.getElementById('f-deposit-ars').value) || 0);
    const balanceARS = Math.max(0, totalARS - depositARS);

    const calcSnapshot = calculateStayPrice({
      houseId,
      nights,
      guests: guestsCount,
      pricingConfig: state.pricingConfig
    });

    const draft = {
      id: document.getElementById('f-booking-id').value || undefined,
      houseId,
      checkIn: document.getElementById('f-checkin').value,
      nights,
      guestsCount,
      guestName: document.getElementById('f-full-name').value,
      pricing: {
        totalARS,
        depositARS,
        balanceARS,
        dayDiscountPercent: calcSnapshot.dayDiscountPercent,
        guestDiscountPercent: calcSnapshot.guestDiscountPercent,
        baseNightlyRate: calcSnapshot.baseNightlyRate
      },
      notes: document.getElementById('f-notes').value
    };

    try {
      await saveBooking(draft);
      await refreshData();
      closeBookingModal();
      render();
      showToast(
        navigator.onLine ? 'Reserva guardada.' : 'Sin internet: guardada en este teléfono.',
        'success'
      );
      tryAutoSync();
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
