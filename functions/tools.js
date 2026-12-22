// The MCP tools. Each one reads or writes the signed-in person's Astrokarma
// charts through the store (store.js), which checks every write against the
// app's own chart shape and firestore.rules.

import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import {
  SIGNS, PMETA, STORED_VARGAS, VARGA_LABEL,
  planetCode, signNumber, houseNumber, vargaKey, signOf, houseOfSign, ord,
  placements, layoutFrom, whereToHouse, sortHouses, checkLayout, emptyHouses
} from './astro.js';
import { LIMITS, checkId } from './store.js';

export const TIME_ZONE = 'Asia/Kolkata';

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const DELETE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

const fail = (s) => ({ content: [{ type: 'text', text: s }], isError: true });
const result = (text, structuredContent) => ({ content: [{ type: 'text', text }], structuredContent });

// Wraps a handler so thrown errors come back as tool errors Claude can read.
const safe = (fn) => async (args) => {
  try {
    return await fn(args ?? {});
  } catch (e) {
    return fail(e && e.message ? e.message : String(e));
  }
};

/* ------------------------------------------------------------------ *
 * Output
 * ------------------------------------------------------------------ */

const showFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: TIME_ZONE, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
});
export const showTime = (ms) => (ms ? showFmt.format(new Date(ms)) : '—');
const isoTime = (ms) => (ms ? new Date(ms).toISOString() : null);

const signName = (n) => SIGNS[n - 1];
const planetName = (c) => PMETA[c];
const filledVargas = (c) => STORED_VARGAS.filter((k) => c.vargas[k]);
const planetCount = (layout) => layout.houses.reduce((a, h) => a + h.length, 0);

/** The layout of one divisional chart, or null when it hasn't been placed. */
export function layoutOf(chart, varga) {
  if (varga === 'D1') return { ascSign: chart.ascSign, houses: chart.houses };
  return chart.vargas[varga] || null;
}

function layoutJson(layout) {
  return {
    lagna: signName(layout.ascSign),
    lagna_sign: layout.ascSign,
    planets: placements(layout).map((p) => ({
      planet: planetName(p.code), code: p.code, house: p.house, sign: signName(p.sign)
    })),
    houses: layout.houses.map((h, i) => ({ house: i + 1, sign: signName(signOf(i, layout.ascSign)), planets: h.map(planetName) }))
  };
}

function layoutText(layout) {
  const rows = placements(layout).map((p) => `${planetName(p.code)} in ${signName(p.sign)}, ${ord(p.house)} house`);
  return `Lagna ${signName(layout.ascSign)}. ` + (rows.length ? rows.join('; ') + '.' : 'No planets placed.');
}

export function summaryJson(c) {
  return {
    id: c.id,
    name: c.name,
    date: c.date,
    place: c.place,
    lagna: signName(c.ascSign),
    planets_placed: planetCount(c),
    vargas_filled: filledVargas(c),
    note_length: c.note.length,
    created: isoTime(c.createdAt),
    updated: isoTime(c.updatedAt)
  };
}

function summaryText(c) {
  const vargas = filledVargas(c);
  const bits = [c.date, c.place].filter((x) => x && x !== '—');
  return `- [id: ${c.id}] ${c.name}${bits.length ? ' · ' + bits.join(' · ') : ''} · ${signName(c.ascSign)} Lagna · ` +
    `${planetCount(c)} planets · ${vargas.length ? 'also ' + vargas.join(', ') : 'D1 only'} · ` +
    (c.note.length ? `note ${c.note.length} characters` : 'no note');
}

export function chartJson(c) {
  return {
    ...summaryJson(c),
    computed: c.computed,
    note: c.note,
    note_saved: isoTime(c.savedAt),
    d1: layoutJson(c),
    vargas: Object.fromEntries(filledVargas(c).map((k) => [k, layoutJson(c.vargas[k])])),
    positions: c.positions
  };
}

function chartText(c) {
  const lines = [
    `${c.name} [id: ${c.id}]`,
    `Date: ${c.date} · Time and place: ${c.place || '—'}`,
    `Added ${showTime(c.createdAt)} · last changed ${showTime(c.updatedAt)}`,
    '',
    `D1 Rāśi: ${layoutText(c)}`
  ];
  for (const k of STORED_VARGAS) {
    lines.push(c.vargas[k] ? `${VARGA_LABEL[k]}: ${layoutText(c.vargas[k])}` : `${VARGA_LABEL[k]}: not placed yet (the app shows the D1 layout here).`);
  }
  if (c.positions?.bodies?.length) {
    lines.push('', 'Exact positions (from chart generation):');
    for (const b of c.positions.bodies) {
      lines.push(`- ${b.name}: ${Number(b.lon).toFixed(2)}° · ${b.nakshatra} pada ${b.pada}${b.retro ? ' · retrograde' : ''}`);
    }
  }
  lines.push('', 'Note:', c.note ? c.note : '(no note yet)');
  return lines.join('\n');
}

/** The chart in the app's Import format (web/src/types.ts Chart), for putting it back. */
export function importJson(c) {
  return {
    id: c.id,
    name: c.name,
    date: c.date,
    place: c.place,
    ascSign: c.ascSign,
    houses: c.houses,
    notes: { whole: c.note },
    savedAt: c.savedAt,
    positions: c.positions,
    vargas: c.vargas
  };
}

/* ------------------------------------------------------------------ *
 * Input
 * ------------------------------------------------------------------ */

const where = z.union([
  z.number().int(),
  z.string().min(1).max(40),
  z.object({ house: z.union([z.number().int(), z.string()]).optional(), sign: z.union([z.number().int(), z.string()]).optional() })
]);

const planetsInput = (desc) => z.record(z.string().min(1).max(30), where).optional().describe(desc);

const PLANETS_HELP =
  'A map of planet to where it sits, for example {"Sun": 1, "Saturn": "7th", "Moon": "Cancer"}. ' +
  'A number or "7th" is a house counted from the Lagna; a sign name (English or Sanskrit, e.g. Libra or Tula) is a sign. ' +
  'Use {"house": 7} or {"sign": "Libra"} to be explicit. Planets: Sun, Moon, Mars, Mercury, Jupiter, Venus, Saturn, Rahu, Ketu ' +
  '(codes Su, Mo, Ma, Me, Ju, Ve, Sa, Ra, Ke, or Sanskrit: Surya, Chandra, Mangal, Budh, Guru, Shukra, Shani). ' +
  'Each planet goes in one house only.';

const signInput = (desc) => z.union([z.number().int(), z.string().min(1).max(30)]).describe(desc);

function text(value, field) {
  const s = String(value ?? '').trim();
  if (s.length > LIMITS[field]) throw new Error(`${field} is too long (the app allows ${LIMITS[field]} characters).`);
  return s;
}

/** The app keeps the birth time inside the place field, as "04:32 · Pune, IN". */
function placeField(time, place) {
  const t = String(time ?? '').trim();
  const p = String(place ?? '').trim();
  return text(t && p ? `${t} · ${p}` : t || p, 'place');
}

async function findChart(store, id) {
  const chart = await store.getChart(checkId(id));
  if (!chart) throw new Error(`No chart with id ${id}. Use list_charts to get current ids.`);
  return chart;
}

/** Charts whose name matches: exact first, then containing the words. */
export function byName(charts, name) {
  const q = String(name).trim().toLowerCase();
  const exact = charts.filter((c) => c.name.trim().toLowerCase() === q);
  if (exact.length) return exact;
  return charts.filter((c) => c.name.toLowerCase().includes(q));
}

function lineAround(note, index, query) {
  const start = note.lastIndexOf('\n', index) + 1;
  let end = note.indexOf('\n', index + query.length);
  if (end < 0) end = note.length;
  let line = note.slice(start, end).trim();
  if (line.length > 300) {
    const at = index - start;
    const from = Math.max(0, at - 120);
    line = (from > 0 ? '…' : '') + line.slice(from, at + query.length + 160).trim() + '…';
  }
  return line;
}

/* ------------------------------------------------------------------ *
 * The server
 * ------------------------------------------------------------------ */

/**
 * @param {object} o
 * @param {ReturnType<import('./store.js').createStore>} o.store
 */
export function createMcpServer({ store }) {
  const server = new McpServer(
    { name: 'astrokarma', title: 'Astro Karma', version: '1.0.0' },
    {
      instructions:
        'Astro Karma is Sandeep\'s personal library of Vedic birth charts (North Indian style, Lahiri, whole-sign houses), ' +
        'one note per chart. Each chart has a D1 Rāśi placement and may have manually placed divisional charts ' +
        '(D9, D10, D12, D24, D30, D60); a divisional chart that was never placed is shown in the app as the D1 layout, ' +
        'so say "not placed yet" rather than reading D1 as D9. Houses count from the Lagna. The app keeps the birth time ' +
        'inside the place text ("04:32 · Pune, IN"). Typical flow: overview or list_charts to find ids, get_chart to read one, ' +
        'find_placements to find charts by placement, search_notes for words in notes. Write only when he asks: ' +
        'create_chart, update_chart, set_varga, update_note (adds to the note unless he asks to replace it), duplicate_chart. ' +
        'delete_chart is permanent: confirm with him first. Quote placements as the tools give them; don\'t recompute.'
    }
  );

  server.registerTool('overview', {
    title: 'Library overview',
    description: 'Start here: how many charts there are, by Lagna, which divisional charts are filled, charts with no note, and the 10 newest with their ids.',
    inputSchema: z.object({}),
    annotations: READ
  }, safe(async () => {
    const charts = await store.listCharts();
    const byLagna = {};
    for (const c of charts) byLagna[signName(c.ascSign)] = (byLagna[signName(c.ascSign)] || 0) + 1;
    const vargaCounts = Object.fromEntries(STORED_VARGAS.map((k) => [k, charts.filter((c) => c.vargas[k]).length]));
    const noNote = charts.filter((c) => !c.note.trim());
    const newest = charts.slice(0, 10);
    const lines = [
      `${charts.length} chart${charts.length === 1 ? '' : 's'}.`,
      charts.length ? 'By Lagna: ' + Object.entries(byLagna).map(([k, v]) => `${k} ${v}`).join(', ') + '.' : '',
      charts.length ? 'Divisional charts placed: ' + STORED_VARGAS.map((k) => `${k} ${vargaCounts[k]}`).join(', ') + '.' : '',
      noNote.length ? `${noNote.length} with no note: ${noNote.slice(0, 10).map((c) => c.name).join(', ')}${noNote.length > 10 ? ', …' : ''}.` : '',
      newest.length ? '\nNewest:\n' + newest.map(summaryText).join('\n') : ''
    ].filter(Boolean);
    return result(lines.join('\n'), {
      total: charts.length,
      by_lagna: byLagna,
      vargas_placed: vargaCounts,
      without_note: noNote.map((c) => ({ id: c.id, name: c.name })),
      newest: newest.map(summaryJson)
    });
  }));

  server.registerTool('list_charts', {
    title: 'List charts',
    description: 'List charts, newest first by default. Filter by text (name, date, place and note, like the app\'s search), Lagna, a divisional chart being placed, or having a note.',
    inputSchema: z.object({
      query: z.string().max(200).optional().describe('Words to find in the name, date, place or note (case-insensitive).'),
      lagna: signInput('Only charts with this D1 Lagna (Aries to Pisces, Mesha to Meena, or 1 to 12).').optional(),
      has_varga: z.string().optional().describe('Only charts where this divisional chart is placed, e.g. D9.'),
      has_note: z.boolean().optional().describe('true: only charts with a note; false: only charts without.'),
      sort: z.enum(['newest', 'oldest', 'name', 'updated']).optional().describe('Default newest (when added).'),
      limit: z.number().int().min(1).max(100).optional().describe('Default 25.'),
      offset: z.number().int().min(0).optional().describe('Default 0.')
    }),
    annotations: READ
  }, safe(async ({ query, lagna, has_varga, has_note, sort = 'newest', limit = 25, offset = 0 }) => {
    let charts = await store.listCharts();
    if (query && query.trim()) {
      const q = query.trim().toLowerCase();
      charts = charts.filter((c) =>
        [c.name, c.date, c.place, signName(c.ascSign), c.note].join(' \n ').toLowerCase().includes(q));
    }
    if (lagna !== undefined) {
      const s = signNumber(lagna);
      charts = charts.filter((c) => c.ascSign === s);
    }
    if (has_varga) {
      const k = vargaKey(has_varga);
      charts = charts.filter((c) => !!layoutOf(c, k));
    }
    if (has_note !== undefined) charts = charts.filter((c) => !!c.note.trim() === has_note);
    if (sort === 'oldest') charts = [...charts].reverse();
    if (sort === 'name') charts = [...charts].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'updated') charts = [...charts].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    const page = charts.slice(offset, offset + limit);
    const head = `${charts.length} chart${charts.length === 1 ? '' : 's'} found` +
      (charts.length > page.length ? `, showing ${page.length} from ${offset + 1}` : '') + '.';
    return result(head + (page.length ? '\n' + page.map(summaryText).join('\n') : ''), {
      total: charts.length, returned: page.length, offset, charts: page.map(summaryJson)
    });
  }));

  server.registerTool('get_chart', {
    title: 'Get chart',
    description: 'One chart in full: details, D1 and every placed divisional chart as planet, sign and house, exact positions if the chart was generated, and the whole note. Give the id, or a name.',
    inputSchema: z.object({
      id: z.string().optional().describe('Chart id from list_charts.'),
      name: z.string().max(200).optional().describe('The chart\'s name; if more than one chart fits, they are listed instead.')
    }),
    annotations: READ
  }, safe(async ({ id, name }) => {
    let chart;
    if (id) chart = await findChart(store, id);
    else if (name) {
      const hits = byName(await store.listCharts(), name);
      if (!hits.length) return fail(`No chart is named like "${name}". Use list_charts to see them.`);
      if (hits.length > 1) {
        return result(`${hits.length} charts fit "${name}". Ask which one, then call get_chart with its id:\n` +
          hits.slice(0, 20).map(summaryText).join('\n'), { matches: hits.slice(0, 20).map(summaryJson) });
      }
      chart = hits[0];
    } else return fail('Give the chart\'s id or name.');
    return result(chartText(chart), { chart: chartJson(chart) });
  }));

  server.registerTool('find_placements', {
    title: 'Find charts by placement',
    description:
      'Find charts where planets sit in given houses or signs, in D1 or a divisional chart: Saturn in the 7th, Mars in Capricorn in D9, ' +
      'Sun and Mercury together. A divisional chart that was never placed matches nothing.',
    inputSchema: z.object({
      conditions: z.array(z.object({
        planet: z.string().describe('Planet (English, code or Sanskrit).'),
        house: z.union([z.number().int(), z.string()]).optional().describe('House 1 to 12 counted from that chart\'s Lagna.'),
        sign: z.union([z.number().int(), z.string()]).optional().describe('Sign (English, Sanskrit or 1 to 12).'),
        varga: z.string().optional().describe('Divisional chart, default D1.')
      })).max(12).optional().describe('Each condition: a planet with a house, a sign, or both.'),
      match: z.enum(['all', 'any']).optional().describe('all (default): every condition holds; any: at least one.'),
      together: z.array(z.string()).max(9).optional().describe('Planets that must share one house (a conjunction by sign).'),
      together_varga: z.string().optional().describe('Divisional chart for `together`, default D1.'),
      lagna: signInput('Only charts with this D1 Lagna.').optional(),
      limit: z.number().int().min(1).max(100).optional().describe('Default 50.')
    }),
    annotations: READ
  }, safe(async ({ conditions = [], match = 'all', together, together_varga, lagna, limit = 50 }) => {
    const conds = conditions.map((c) => {
      if (c.house === undefined && c.sign === undefined) throw new Error(`Give a house or a sign for ${c.planet}.`);
      return {
        code: planetCode(c.planet),
        house: c.house === undefined ? undefined : houseNumber(c.house),
        sign: c.sign === undefined ? undefined : signNumber(c.sign),
        varga: vargaKey(c.varga || 'D1')
      };
    });
    const group = (together || []).map(planetCode);
    const gVarga = vargaKey(together_varga || 'D1');
    const lagnaSign = lagna === undefined ? undefined : signNumber(lagna);
    if (!conds.length && group.length < 2 && lagnaSign === undefined) {
      return fail('Give at least one condition, two or more planets in `together`, or a lagna.');
    }

    const found = [];
    for (const chart of await store.listCharts()) {
      if (lagnaSign !== undefined && chart.ascSign !== lagnaSign) continue;
      const hits = [];
      const checks = conds.map((cond) => {
        const layout = layoutOf(chart, cond.varga);
        if (!layout) return false;
        const p = placements(layout).find((x) => x.code === cond.code);
        const ok = !!p && (cond.house === undefined || p.house === cond.house) && (cond.sign === undefined || p.sign === cond.sign);
        if (ok) hits.push(`${planetName(p.code)} in ${signName(p.sign)}, ${ord(p.house)} house (${cond.varga})`);
        return ok;
      });
      if (conds.length && !(match === 'any' ? checks.some(Boolean) : checks.every(Boolean))) continue;
      if (group.length >= 2) {
        const layout = layoutOf(chart, gVarga);
        const i = layout ? layout.houses.findIndex((h) => group.every((g) => h.includes(g))) : -1;
        if (i < 0) continue;
        hits.push(`${group.map(planetName).join(' + ')} together in ${signName(signOf(i, layout.ascSign))}, ${ord(i + 1)} house (${gVarga})`);
      }
      found.push({ chart, hits });
    }
    const page = found.slice(0, limit);
    const head = `${found.length} chart${found.length === 1 ? '' : 's'} match` +
      (found.length > page.length ? `, showing ${page.length}` : '') + '.';
    return result(
      head + (page.length ? '\n' + page.map(({ chart, hits }) => summaryText(chart) + (hits.length ? '\n  ' + hits.join('; ') : '')).join('\n') : ''),
      { total: found.length, charts: page.map(({ chart, hits }) => ({ ...summaryJson(chart), matched: hits })) }
    );
  }));

  server.registerTool('search_notes', {
    title: 'Search notes',
    description: 'Find words in chart notes. Returns each chart with the lines that contain the words.',
    inputSchema: z.object({
      query: z.string().min(1).max(200).describe('Words to find (case-insensitive, as one phrase).'),
      limit: z.number().int().min(1).max(100).optional().describe('Charts to return, default 20.')
    }),
    annotations: READ
  }, safe(async ({ query, limit = 20 }) => {
    const q = query.trim().toLowerCase();
    if (!q) return fail('Give some words to look for.');
    const found = [];
    for (const c of await store.listCharts()) {
      const lowerNote = c.note.toLowerCase();
      const lines = [];
      let at = lowerNote.indexOf(q);
      while (at >= 0 && lines.length < 5) {
        const line = lineAround(c.note, at, q);
        if (!lines.includes(line)) lines.push(line);
        at = lowerNote.indexOf(q, at + q.length);
      }
      if (lines.length) found.push({ c, lines });
    }
    const page = found.slice(0, limit);
    const head = `"${query.trim()}" is in ${found.length} note${found.length === 1 ? '' : 's'}` +
      (found.length > page.length ? `, showing ${page.length}` : '') + '.';
    return result(
      head + page.map(({ c, lines }) => `\n- [id: ${c.id}] ${c.name}\n  ` + lines.join('\n  ')).join(''),
      { total: found.length, results: page.map(({ c, lines }) => ({ id: c.id, name: c.name, lines })) }
    );
  }));

  server.registerTool('create_chart', {
    title: 'Create chart',
    description: 'Add a chart, as the app\'s Add chart screen does: details, D1 Lagna and placements, any divisional charts, and a note.',
    inputSchema: z.object({
      name: z.string().min(1).max(LIMITS.name).describe('Person or chart name.'),
      date: z.string().max(LIMITS.date).optional().describe('Birth date as he writes it, e.g. 14 Aug 1991.'),
      time: z.string().max(40).optional().describe('Birth time, e.g. 04:32. Stored in the place field as "time · place", like the app.'),
      place: z.string().max(LIMITS.place).optional().describe('Birth place, e.g. Pune, IN.'),
      lagna: signInput('D1 Lagna sign (Aries to Pisces, Mesha to Meena, or 1 to 12).'),
      planets: planetsInput('D1 placements. ' + PLANETS_HELP),
      vargas: z.record(z.string(), z.object({
        lagna: signInput('Lagna of this divisional chart.'),
        planets: planetsInput(PLANETS_HELP)
      })).optional().describe(`Divisional charts to place now, keyed ${STORED_VARGAS.join(', ')}.`),
      note: z.string().max(LIMITS.note).optional().describe('The chart\'s note.')
    }),
    annotations: WRITE
  }, safe(async ({ name, date, time, place, lagna, planets, vargas, note }) => {
    const d1 = layoutFrom(signNumber(lagna), planets);
    const placed = {};
    for (const [k, v] of Object.entries(vargas || {})) {
      const key = vargaKey(k);
      if (key === 'D1') throw new Error('Give D1 as lagna and planets, not inside vargas.');
      placed[key] = layoutFrom(signNumber(v.lagna), v.planets);
    }
    const chart = await store.createChart({
      name: text(name, 'name'),
      date: text(date, 'date') || '—',
      place: placeField(time, place),
      ascSign: d1.ascSign,
      houses: d1.houses,
      computed: false,
      positions: null,
      vargas: placed,
      note: note ? note.trim() : ''
    });
    return result('Saved:\n' + chartText(chart), { chart: chartJson(chart) });
  }));

  server.registerTool('update_chart', {
    title: 'Update chart',
    description:
      'Change a chart\'s details, its D1 Lagna, or where D1 planets sit: move single planets, take planets off, or replace the whole D1. ' +
      'Divisional charts are changed with set_varga, the note with update_note.',
    inputSchema: z.object({
      id: z.string().describe('Chart id.'),
      name: z.string().max(LIMITS.name).optional(),
      date: z.string().max(LIMITS.date).optional(),
      place: z.string().max(LIMITS.place).optional().describe('Replaces the whole place field, which also holds the time ("04:32 · Pune, IN").'),
      lagna: signInput('New D1 Lagna.').optional(),
      keep_signs: z.boolean().optional().describe('With a new lagna: true keeps each planet in its sign (houses change); false (default) keeps each in its house, like the app.'),
      planets: planetsInput('Replace the whole D1 placement with this. ' + PLANETS_HELP),
      move: planetsInput('Move or add these planets only, leaving the rest. ' + PLANETS_HELP),
      remove: z.array(z.string()).max(9).optional().describe('Planets to take off D1.')
    }),
    annotations: WRITE
  }, safe(async ({ id, name, date, place, lagna, keep_signs = false, planets, move, remove }) => {
    const before = await findChart(store, id);
    const after = { ...before, houses: before.houses.map((h) => [...h]) };
    if (name !== undefined) {
      if (!name.trim()) return fail('The name can\'t be empty.');
      after.name = text(name, 'name');
    }
    if (date !== undefined) after.date = text(date, 'date') || '—';
    if (place !== undefined) after.place = text(place, 'place');

    let d1Changed = false;
    if (lagna !== undefined) {
      const asc = signNumber(lagna);
      if (asc !== before.ascSign) {
        if (keep_signs) {
          const houses = emptyHouses();
          for (const p of placements(before)) houses[houseOfSign(p.sign, asc) - 1].push(p.code);
          after.houses = houses;
        }
        after.ascSign = asc;
        d1Changed = true;
      }
    }
    if (planets !== undefined) {
      after.houses = layoutFrom(after.ascSign, planets).houses;
      d1Changed = true;
    }
    for (const p of remove || []) {
      const code = planetCode(p);
      after.houses = after.houses.map((h) => h.filter((x) => x !== code));
      d1Changed = true;
    }
    for (const [p, w] of Object.entries(move || {})) {
      const code = planetCode(p);
      const house = whereToHouse(w, after.ascSign);
      after.houses = after.houses.map((h) => h.filter((x) => x !== code));
      after.houses[house - 1].push(code);
      d1Changed = true;
    }
    after.houses = sortHouses(after.houses);
    checkLayout(after, 'D1 chart');
    let extra = '';
    if (d1Changed && before.positions) {
      // Exact positions came from generation and no longer match a hand-edited D1.
      after.positions = null;
      after.computed = false;
      extra = '\nThe exact generated positions were removed, since D1 no longer matches them.';
    }
    const saved = await store.replaceChart(after);
    return result(
      'Before:\n' + chartText(before) + '\n\nAfter:\n' + chartText(saved) + extra,
      { before: chartJson(before), after: chartJson(saved) }
    );
  }));

  server.registerTool('set_varga', {
    title: 'Place a divisional chart',
    description: `Place or clear one divisional chart (${STORED_VARGAS.join(', ')}) of a chart, as the app's Edit screen does. Placing replaces that divisional chart entirely.`,
    inputSchema: z.object({
      id: z.string().describe('Chart id.'),
      varga: z.string().describe(`One of ${STORED_VARGAS.join(', ')}.`),
      lagna: signInput('Lagna of this divisional chart.').optional(),
      planets: planetsInput(PLANETS_HELP),
      clear: z.boolean().optional().describe('true removes this divisional chart, so the app falls back to showing D1.')
    }),
    annotations: WRITE
  }, safe(async ({ id, varga, lagna, planets, clear = false }) => {
    const key = vargaKey(varga);
    if (key === 'D1') return fail('D1 is changed with update_chart.');
    const before = await findChart(store, id);
    const vargas = { ...before.vargas };
    if (clear) delete vargas[key];
    else {
      if (lagna === undefined) return fail(`Give the ${key} lagna, or clear: true.`);
      vargas[key] = layoutFrom(signNumber(lagna), planets);
    }
    const saved = await store.replaceChart({ ...before, vargas });
    const was = before.vargas[key] ? layoutText(before.vargas[key]) : 'not placed';
    const now = saved.vargas[key] ? layoutText(saved.vargas[key]) : 'not placed (the app shows D1 here)';
    return result(`${saved.name}, ${VARGA_LABEL[key]}\nBefore: ${was}\nAfter: ${now}`, {
      id: saved.id,
      varga: key,
      before: before.vargas[key] ? layoutJson(before.vargas[key]) : null,
      after: saved.vargas[key] ? layoutJson(saved.vargas[key]) : null
    });
  }));

  server.registerTool('update_note', {
    title: 'Update note',
    description: 'Add to a chart\'s note (default), or replace it. Stamps the note\'s saved time like the app\'s Save button. Replacing returns the old note so it can be put back.',
    inputSchema: z.object({
      id: z.string().describe('Chart id.'),
      text: z.string().max(LIMITS.note).describe('Text to add, or the whole new note with mode replace.'),
      mode: z.enum(['append', 'replace']).optional().describe('append (default) adds a blank line and the text at the end; replace swaps the whole note. Replace only when he asks.')
    }),
    annotations: WRITE
  }, safe(async ({ id, text: body, mode = 'append' }) => {
    const before = await findChart(store, id);
    const add = body.trim();
    let note;
    if (mode === 'replace') note = add;
    else {
      if (!add) return fail('Give some text to add.');
      note = before.note.trim() ? before.note.replace(/\s+$/, '') + '\n\n' + add : add;
    }
    if (note.length > LIMITS.note) return fail(`The note would be too long (${note.length} characters; the app allows ${LIMITS.note}).`);
    const saved = await store.replaceChart({ ...before, note }, { noteSaved: true });
    const tail = saved.note.length > 1500 ? '…' + saved.note.slice(-1500) : saved.note;
    return result(
      `${saved.name}: note ${mode === 'replace' ? 'replaced' : 'added to'}, now ${saved.note.length} characters.\n\n${tail || '(empty)'}` +
      (mode === 'replace' && before.note ? `\n\nThe old note was:\n${before.note}` : ''),
      { id: saved.id, mode, note_length: saved.note.length, note: saved.note, previous_note: mode === 'replace' ? before.note : undefined }
    );
  }));

  server.registerTool('duplicate_chart', {
    title: 'Duplicate chart',
    description: 'Copy a chart. Unlike the app\'s Duplicate, this keeps the divisional charts unless include_vargas is false.',
    inputSchema: z.object({
      id: z.string().describe('Chart id.'),
      name: z.string().max(LIMITS.name).optional().describe('Name of the copy; default "<name> (copy)".'),
      include_vargas: z.boolean().optional().describe('Default true.'),
      include_note: z.boolean().optional().describe('Default true.')
    }),
    annotations: WRITE
  }, safe(async ({ id, name, include_vargas = true, include_note = true }) => {
    const src = await findChart(store, id);
    const copyName = name && name.trim() ? name.trim() : (src.name + ' (copy)').slice(0, LIMITS.name);
    const chart = await store.createChart({
      name: copyName,
      date: src.date,
      place: src.place,
      ascSign: src.ascSign,
      houses: src.houses,
      computed: false,
      positions: null,
      vargas: include_vargas ? src.vargas : {},
      note: include_note ? src.note : ''
    });
    return result('Copied as:\n' + chartText(chart), { chart: chartJson(chart) });
  }));

  server.registerTool('delete_chart', {
    title: 'Delete chart',
    description:
      'Delete one chart for good, note and divisional charts included (the app has no undo). Confirm with him before calling this. ' +
      'Returns the chart in full, in the app\'s Import format, so it can be put back.',
    inputSchema: z.object({ id: z.string().describe('Chart id.') }),
    annotations: DELETE
  }, safe(async ({ id }) => {
    const chart = await findChart(store, id);
    await store.deleteChart(chart.id);
    return result(
      'Deleted:\n' + chartText(chart) + '\n\nTo put it back, save this JSON as a .json file and import it in the app (Learning library > Import), or create it again:\n' +
      JSON.stringify([importJson(chart)]),
      { deleted: chartJson(chart), import_json: [importJson(chart)] }
    );
  }));

  return server;
}

