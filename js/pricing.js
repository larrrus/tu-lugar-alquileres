import { HOUSES, MAX_GUESTS_PER_HOUSE, CURRENCY_MAP } from './constants.js';

export function createDefaultPricingConfig() {
  return {
    houses: {
      'bajada-poujardieu': {
        baseNightlyRate: 95000,
        includedGuests: 4,
        extraGuestRate: 14000
      },
      'tu-lugar': {
        baseNightlyRate: 85000,
        includedGuests: 4,
        extraGuestRate: 12000
      },
      'tu-lugarcito': {
        baseNightlyRate: 70000,
        includedGuests: 2,
        extraGuestRate: 11000
      }
    },
    petExtraARS: 10000,
    dayDiscounts: [
      { id: 'd-3', minNights: 3, percent: 5, label: 'Estadía corta (3+ noches)', active: true },
      { id: 'd-7', minNights: 7, percent: 10, label: 'Semana completa (7+ noches)', active: true },
      { id: 'd-14', minNights: 14, percent: 15, label: 'Quincena (14+ noches)', active: true }
    ],
    guestDiscounts: [
      { id: 'g-2', operator: 'lte', guests: 2, percent: 10, label: 'Hasta 2 personas', active: true },
      { id: 'g-9', operator: 'gte', guests: 9, percent: 5, label: 'Grupo grande (9 a 11 personas)', active: false }
    ],
    combineMode: 'sum', // 'sum' (suma % días + % personas) | 'max' (aplica el mayor)
    maxCombinedDiscountPercent: 40,
    suggestedDepositPercent: 30
  };
}

export function formatNumberWithDots(amount) {
  const safe = Math.max(0, Math.round(Number(amount) || 0));
  return new Intl.NumberFormat('es-AR', {
    maximumFractionDigits: 0
  }).format(safe);
}

export function parseMoneyInput(value) {
  if (typeof value === 'number') return Math.max(0, Math.round(value));
  const digits = String(value ?? '').replace(/[^\d]/g, '');
  if (!digits) return 0;
  return Math.max(0, parseInt(digits, 10) || 0);
}

export function formatMoney(amount, currencyCode = 'ARS') {
  const curr = CURRENCY_MAP[currencyCode] || CURRENCY_MAP.ARS;
  const formatted = formatNumberWithDots(amount);
  return `${curr.symbol} ${formatted}`;
}

export function formatARS(amount) {
  return formatMoney(amount, 'ARS');
}

/**
 * Encuentra el mayor descuento aplicable por cantidad de noches.
 */
export function resolveDayDiscount(nights, dayDiscounts = []) {
  const eligible = dayDiscounts
    .filter(r => r.active && nights >= Number(r.minNights || 0))
    .sort((a, b) => Number(b.percent) - Number(a.percent));
  return eligible[0] || null;
}

/**
 * Encuentra el mayor descuento aplicable por cantidad de personas.
 */
export function resolveGuestDiscount(guests, guestDiscounts = []) {
  const eligible = guestDiscounts.filter(r => {
    if (!r.active) return false;
    const target = Number(r.guests || 0);
    if (r.operator === 'lte') return guests <= target;
    if (r.operator === 'gte') return guests >= target;
    return guests === target;
  }).sort((a, b) => Number(b.percent) - Number(a.percent));
  return eligible[0] || null;
}

/**
 * Calcula el presupuesto completo en Pesos Argentinos (ARS).
 */
export function calculateStayPrice({
  houseId,
  nights,
  guests,
  withPet = false,
  pricingConfig,
  manualDiscountARS = 0,
  depositARS = null
}) {
  const safeNights = Math.max(1, Math.floor(Number(nights) || 1));
  const safeGuests = Math.min(MAX_GUESTS_PER_HOUSE, Math.max(1, Math.floor(Number(guests) || 1)));
  const config = pricingConfig || createDefaultPricingConfig();
  const houseRule = config.houses?.[houseId] || config.houses?.[HOUSES[0].id];

  const baseNightlyRate = Math.max(0, Number(houseRule?.baseNightlyRate || 0));
  const includedGuests = Math.max(0, Math.floor(Number(houseRule?.includedGuests ?? 0)));
  const extraGuestRate = Math.max(0, Number(houseRule?.extraGuestRate || 0));

  const extraGuests = Math.max(0, safeGuests - includedGuests);
  const nightlyBaseTotal = baseNightlyRate * safeNights;
  const nightlyExtraTotal = extraGuests * extraGuestRate * safeNights;
  const grossSubtotal = nightlyBaseTotal + nightlyExtraTotal;
  const nightlyEffectiveRate = Math.round(grossSubtotal / safeNights);

  const dayRule = resolveDayDiscount(safeNights, config.dayDiscounts);
  const guestRule = resolveGuestDiscount(safeGuests, config.guestDiscounts);

  const dayPct = dayRule ? Math.max(0, Number(dayRule.percent || 0)) : 0;
  const guestPct = guestRule ? Math.max(0, Number(guestRule.percent || 0)) : 0;

  let combinedPct = 0;
  if (config.combineMode === 'max') {
    combinedPct = Math.max(dayPct, guestPct);
  } else {
    combinedPct = dayPct + guestPct;
  }

  const maxCap = Math.min(100, Math.max(0, Number(config.maxCombinedDiscountPercent ?? 40)));
  combinedPct = Math.min(combinedPct, maxCap);

  // Proporcional si fue topeado
  const totalRuleDiscountARS = Math.round(grossSubtotal * (combinedPct / 100));
  let dayDiscountARS = 0;
  let guestDiscountARS = 0;
  if (config.combineMode === 'max') {
    if (dayPct >= guestPct) dayDiscountARS = totalRuleDiscountARS;
    else guestDiscountARS = totalRuleDiscountARS;
  } else if (dayPct + guestPct > 0) {
    dayDiscountARS = Math.round(totalRuleDiscountARS * (dayPct / (dayPct + guestPct)));
    guestDiscountARS = totalRuleDiscountARS - dayDiscountARS;
  }

  const safeManual = Math.max(0, Math.round(Number(manualDiscountARS) || 0));
  // El extra por mascota es único por estadía y no aplica a descuentos
  const configuredPetExtra = Math.max(0, Math.round(Number(config.petExtraARS ?? 10000) || 0));
  const petExtraARS = withPet ? configuredPetExtra : 0;
  const totalARS = Math.max(0, grossSubtotal - totalRuleDiscountARS - safeManual) + petExtraARS;

  const suggestedPct = Math.min(100, Math.max(0, Number(config.suggestedDepositPercent ?? 30)));
  const suggestedDepositARS = Math.round(totalARS * (suggestedPct / 100));
  const effectiveDepositARS = depositARS === null || depositARS === undefined
    ? suggestedDepositARS
    : Math.max(0, Math.round(Number(depositARS) || 0));
  const balanceARS = Math.max(0, totalARS - effectiveDepositARS);

  return {
    houseId,
    nights: safeNights,
    guests: safeGuests,
    withPet: !!withPet,
    petExtraARS,
    baseNightlyRate,
    includedGuests,
    extraGuestRate,
    extraGuests,
    nightlyBaseTotal,
    nightlyExtraTotal,
    nightlyEffectiveRate,
    grossSubtotal,
    dayRule,
    guestRule,
    dayDiscountPercent: dayPct,
    guestDiscountPercent: guestPct,
    combinedDiscountPercent: combinedPct,
    dayDiscountARS,
    guestDiscountARS,
    totalRuleDiscountARS,
    manualDiscountARS: safeManual,
    totalARS,
    suggestedDepositARS,
    depositARS: effectiveDepositARS,
    balanceARS
  };
}
