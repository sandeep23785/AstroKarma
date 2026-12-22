// Astrology values the connector accepts, the same ones the app uses
// (web/src/lib/astro.ts). Planets are stored as the app's two-letter codes,
// signs as numbers 1 to 12, houses as 1 to 12 counted from the Lagna.

export const SIGNS = [
  'Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo',
  'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'
];

/** Canonical order (legend, export). */
export const PORDER = ['Su', 'Mo', 'Ma', 'Me', 'Ju', 'Ve', 'Sa', 'Ra', 'Ke'];

export const PMETA = {
  Su: 'Sun', Mo: 'Moon', Ma: 'Mars', Me: 'Mercury', Ju: 'Jupiter',
  Ve: 'Venus', Sa: 'Saturn', Ra: 'Rahu', Ke: 'Ketu'
};

/** Divisional charts the app shows. D1 lives on the chart itself; the rest in `vargas`. */
export const VARGAS = ['D1', 'D9', 'D10', 'D12', 'D24', 'D30', 'D60'];
export const STORED_VARGAS = VARGAS.slice(1);

export const VARGA_LABEL = {
  D1: 'D1 Rāśi', D9: 'D9 Navāṁśa', D10: 'D10 Daśāṁśa', D12: 'D12', D24: 'D24', D30: 'D30', D60: 'D60'
};

const PLANET_ALIASES = {
  sun: 'Su', surya: 'Su', ravi: 'Su',
  moon: 'Mo', chandra: 'Mo', chandrama: 'Mo', soma: 'Mo',
  mars: 'Ma', mangal: 'Ma', mangala: 'Ma', kuja: 'Ma', angaraka: 'Ma',
  mercury: 'Me', budh: 'Me', budha: 'Me',
  jupiter: 'Ju', guru: 'Ju', brihaspati: 'Ju',
  venus: 'Ve', shukra: 'Ve', sukra: 'Ve',
  saturn: 'Sa', shani: 'Sa', sani: 'Sa', shanaishchara: 'Sa',
  rahu: 'Ra',
  ketu: 'Ke'
};

const SIGN_ALIASES = {
  mesha: 1, mesh: 1,
  vrishabha: 2, vrishabh: 2, vrishab: 2,
  mithuna: 3, mithun: 3,
  karka: 4, karkata: 4, kark: 4,
  simha: 5, singh: 5,
  kanya: 6,
  tula: 7,
  vrishchika: 8, vrischika: 8, vrishchik: 8,
  dhanu: 9, dhanus: 9,
  makara: 10, makar: 10,
  kumbha: 11, kumbh: 11,
  meena: 12, meen: 12
};

/** Planet code from a code, an English name or a Sanskrit name. */
export function planetCode(value) {
  const raw = String(value ?? '').trim();
  const code = PORDER.find((c) => c.toLowerCase() === raw.toLowerCase());
  const hit = code || PLANET_ALIASES[raw.toLowerCase()];
  if (!hit) {
    throw new Error(`"${raw}" is not a planet. Use one of: ${PORDER.map((c) => PMETA[c]).join(', ')} (codes ${PORDER.join(', ')}).`);
  }
  return hit;
}

/** Sign number 1 to 12 from a number, an English name or a Sanskrit name. */
export function signNumber(value) {
  if (typeof value === 'number') {
    if (Number.isInteger(value) && value >= 1 && value <= 12) return value;
  } else {
    const raw = String(value ?? '').trim();
    const key = raw.toLowerCase();
    if (/^\d+$/.test(key)) return signNumber(Number(key));
    const i = SIGNS.findIndex((s) => s.toLowerCase() === key);
    if (i >= 0) return i + 1;
    if (SIGN_ALIASES[key]) return SIGN_ALIASES[key];
  }
  throw new Error(`"${value}" is not a sign. Use Aries to Pisces (or Mesha to Meena, or 1 to 12).`);
}

/** House number 1 to 12; accepts 7, "7", "7th", "7th house". */
export function houseNumber(value) {
  const n = typeof value === 'number' ? value
    : Number(String(value ?? '').trim().replace(/\s*(st|nd|rd|th)?(\s*house)?$/i, ''));
  if (!Number.isInteger(n) || n < 1 || n > 12) throw new Error(`"${value}" is not a house. Use 1 to 12.`);
  return n;
}

export function vargaKey(value) {
  const raw = String(value ?? '').trim().toUpperCase();
  const key = /^\d+$/.test(raw) ? 'D' + raw : raw;
  if (!VARGAS.includes(key)) throw new Error(`"${value}" is not a divisional chart the app has. Use ${VARGAS.join(', ')}.`);
  return key;
}

/** Sign number of house index i (0 to 11) for a Lagna sign (1 to 12). */
export const signOf = (i, asc) => ((asc - 1 + i) % 12) + 1;

/** House number (1 to 12) of a sign (1 to 12) for a Lagna sign. */
export const houseOfSign = (sign, asc) => ((sign - asc + 12) % 12) + 1;

export function ord(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export const emptyHouses = () => Array.from({ length: 12 }, () => []);

/** Where each planet sits: [{ code, house, sign }], in canonical order. */
export function placements(layout) {
  const out = [];
  for (const code of PORDER) {
    for (let i = 0; i < 12; i++) {
      if ((layout.houses[i] || []).includes(code)) out.push({ code, house: i + 1, sign: signOf(i, layout.ascSign) });
    }
  }
  return out;
}

/** Throws when a planet is placed twice or an unknown code is present. */
export function checkLayout(layout, label = 'chart') {
  if (!layout || !Number.isInteger(layout.ascSign) || layout.ascSign < 1 || layout.ascSign > 12) {
    throw new Error(`The ${label} needs a Lagna sign from 1 to 12.`);
  }
  if (!Array.isArray(layout.houses) || layout.houses.length !== 12) throw new Error(`The ${label} needs 12 houses.`);
  const seen = new Set();
  layout.houses.forEach((h) => {
    if (!Array.isArray(h)) throw new Error(`The ${label} has a house that is not a list.`);
    h.forEach((p) => {
      if (!PORDER.includes(p)) throw new Error(`The ${label} has an unknown planet code "${p}".`);
      if (seen.has(p)) throw new Error(`${PMETA[p]} is placed twice in the ${label}. Each planet goes in one house.`);
      seen.add(p);
    });
  });
}

/**
 * Builds a layout from { planet: house-or-sign } input.
 * A value like 7 or "7th" is a house; a sign name ("Libra", "Tula") is a sign.
 * Use { house } or { sign } objects to be explicit.
 */
export function layoutFrom(ascSign, planets = {}) {
  const houses = emptyHouses();
  for (const [p, where] of Object.entries(planets || {})) {
    const code = planetCode(p);
    const house = whereToHouse(where, ascSign);
    houses[house - 1].push(code);
  }
  const layout = { ascSign, houses: sortHouses(houses) };
  checkLayout(layout);
  return layout;
}

/** A house number from 7, "7th", "Libra", { house: 7 } or { sign: "Libra" }. */
export function whereToHouse(where, ascSign) {
  if (where && typeof where === 'object') {
    if (where.house !== undefined) return houseNumber(where.house);
    if (where.sign !== undefined) return houseOfSign(signNumber(where.sign), ascSign);
    throw new Error('Give a house or a sign for each planet.');
  }
  if (typeof where === 'number' || /^\s*\d+\s*(st|nd|rd|th)?(\s*house)?\s*$/i.test(String(where))) {
    return houseNumber(where);
  }
  return houseOfSign(signNumber(where), ascSign);
}

/** Planets within each house in canonical order. */
export function sortHouses(houses) {
  return houses.map((h) => [...h].sort((a, b) => PORDER.indexOf(a) - PORDER.indexOf(b)));
}
