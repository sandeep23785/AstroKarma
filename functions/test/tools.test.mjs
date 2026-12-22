/**
 * Every tool, called the way Claude calls it, over the Firestore emulator;
 * plus the store's checks, the allowlist and the parsing of planets and signs.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { db, makeStore } from './helpers.mjs';
import { createMcpServer } from '../tools.js';
import { createAllowlist } from '../allowlist.js';
import { CHART_FIELDS, packHouses, unpackHouses } from '../store.js';
import { planetCode, signNumber, houseNumber, layoutFrom, vargaKey } from '../astro.js';

/** Calls tools through the real MCP handler, as Claude does. */
async function harness(opts = {}) {
  const store = makeStore(opts);
  const handler = createMcpHandler(() => createMcpServer({ store }));
  let n = 0;
  async function rpc(method, params = {}) {
    const body = { jsonrpc: '2.0', id: ++n, method, params };
    const res = await handler.fetch(new Request('https://astrokarma.sidelab.in/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-11-25'
      },
      body: JSON.stringify(body)
    }), {
      authInfo: { token: 't', clientId: 'c', scopes: ['charts'], extra: { uid: store.uid } },
      parsedBody: body
    });
    const text = await res.text();
    const line = text.split('\n').find((l) => l.startsWith('data: '));
    const msg = JSON.parse(line ? line.slice(6) : text);
    if (msg.error) throw new Error(JSON.stringify(msg.error));
    return msg.result;
  }
  const call = (name, args = {}) => rpc('tools/call', { name, arguments: args });
  const listTools = async () => (await rpc('tools/list')).tools;
  return { store, call, listTools };
}

const ok = (res) => {
  assert.notEqual(res.isError, true, res.content?.[0]?.text);
  return res;
};

const SAMPLE = {
  name: 'Aarav Sharma',
  date: '14 Aug 1991',
  time: '04:32',
  place: 'Pune, IN',
  lagna: 'Leo',
  planets: { Sun: 1, Mercury: 1, Venus: 2, Moon: 4, Jupiter: 5, Rahu: 6, Saturn: 7, Mars: 10, Ketu: 12 },
  note: 'Leo Lagna with Sun and Mercury in the 1st.\nSaturn in the 7th: late, lasting partnerships.'
};

describe('astro parsing', () => {
  it('accepts English, codes and Sanskrit names', () => {
    assert.equal(planetCode('Shani'), 'Sa');
    assert.equal(planetCode('sa'), 'Sa');
    assert.equal(planetCode('Jupiter'), 'Ju');
    assert.equal(signNumber('Tula'), 7);
    assert.equal(signNumber('pisces'), 12);
    assert.equal(signNumber('3'), 3);
    assert.equal(houseNumber('7th house'), 7);
    assert.equal(vargaKey('9'), 'D9');
    assert.throws(() => planetCode('Pluto'), /not a planet/);
    assert.throws(() => signNumber('Ophiuchus'), /not a sign/);
    assert.throws(() => vargaKey('D2'), /not a divisional chart/);
  });

  it('places planets by house or by sign', () => {
    const l = layoutFrom(7, { Saturn: '7th', Sun: 'Aries', Moon: { sign: 'Libra' }, Mars: { house: 10 } });
    assert.deepEqual(l.houses[6], ['Su', 'Sa']);
    assert.deepEqual(l.houses[0], ['Mo']);
    assert.deepEqual(l.houses[9], ['Ma']);
  });

  it('refuses a planet placed twice', () => {
    assert.throws(() => layoutFrom(1, { Sun: 1, Su: 2 }), /placed twice/);
  });

  it('packs houses the way the app stores them', () => {
    const h = layoutFrom(1, { Sun: 3 }).houses;
    assert.deepEqual(packHouses(h)[2], { p: ['Su'] });
    assert.deepEqual(unpackHouses(packHouses(h)), h);
  });
});

describe('store', () => {
  it('writes only the fields firestore.rules accepts', async () => {
    const { store, call } = await harness();
    ok(await call('create_chart', SAMPLE));
    const [chart] = await store.listCharts();
    const raw = (await db.collection(store.prefix + 'users').doc('owner-uid').collection('charts').doc(chart.id).get()).data();
    assert.deepEqual(Object.keys(raw).sort(), [...CHART_FIELDS].sort());
    assert.equal(raw.houses.length, 12);
    assert.equal(typeof raw.ascSign, 'number');
  });

  it('matches the rules file field list', () => {
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    const list = rules.match(/hasOnly\(\[([^\]]+)\]\)/)[1];
    const fields = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual([...fields].sort(), [...CHART_FIELDS].sort());
  });

  it('refuses text longer than the app allows', async () => {
    const { call } = await harness();
    const res = await call('create_chart', { ...SAMPLE, place: 'x'.repeat(298) }); // with the time, over 300
    assert.equal(res.isError, true);
  });
});

describe('allowlist', () => {
  it('lets in only accounts with an allowlist document', async () => {
    const collection = 'allow_' + Date.now();
    await db.collection(collection).doc('owner-uid').set({});
    const list = createAllowlist({ db, collection });
    assert.equal(await list.isAllowed('owner-uid'), true);
    assert.equal(await list.isAllowed('someone-else'), false);
    assert.equal(await list.isAllowed(''), false);
    assert.equal(await list.isAllowed('a/b'), false);
  });
});

describe('tools', () => {
  it('registers the eleven phase 1 tools, with delete marked destructive', async () => {
    const { listTools } = await harness();
    const tools = Object.fromEntries((await listTools()).map((t) => [t.name, t]));
    assert.deepEqual(Object.keys(tools).sort(), [
      'create_chart', 'delete_chart', 'duplicate_chart', 'find_placements', 'get_chart', 'list_charts',
      'overview', 'search_notes', 'set_varga', 'update_chart', 'update_note'
    ]);
    assert.equal(tools.delete_chart.annotations.destructiveHint, true);
    assert.equal(tools.get_chart.annotations.readOnlyHint, true);
  });

  it('create_chart stores the time inside the place, like the app', async () => {
    const { call } = await harness();
    const res = ok(await call('create_chart', SAMPLE));
    const c = res.structuredContent.chart;
    assert.equal(c.place, '04:32 · Pune, IN');
    assert.equal(c.lagna, 'Leo');
    assert.equal(c.planets_placed, 9);
    assert.deepEqual(c.d1.houses[0].planets, ['Sun', 'Mercury']);
    assert.ok(c.note_saved);
  });

  it('overview and list_charts', async () => {
    const { call } = await harness();
    ok(await call('create_chart', SAMPLE));
    ok(await call('create_chart', { name: 'Second', lagna: 'Aries', planets: { Sun: 1 } }));
    const ov = ok(await call('overview')).structuredContent;
    assert.equal(ov.total, 2);
    assert.deepEqual(ov.by_lagna, { Leo: 1, Aries: 1 });
    assert.deepEqual(ov.without_note.map((c) => c.name), ['Second']);

    const byText = ok(await call('list_charts', { query: 'partnerships' })).structuredContent;
    assert.deepEqual(byText.charts.map((c) => c.name), ['Aarav Sharma']);
    const byLagna = ok(await call('list_charts', { lagna: 'Mesha' })).structuredContent;
    assert.deepEqual(byLagna.charts.map((c) => c.name), ['Second']);
    const named = ok(await call('list_charts', { sort: 'name' })).structuredContent;
    assert.deepEqual(named.charts.map((c) => c.name), ['Aarav Sharma', 'Second']);
  });

  it('get_chart by id or name, and lists when a name is ambiguous', async () => {
    const { call } = await harness();
    const id = ok(await call('create_chart', SAMPLE)).structuredContent.chart.id;
    ok(await call('create_chart', { name: 'Aarav Sharma (copy)', lagna: 'Leo' }));
    const byId = ok(await call('get_chart', { id })).structuredContent.chart;
    assert.equal(byId.name, 'Aarav Sharma');
    const exact = ok(await call('get_chart', { name: 'aarav sharma' })).structuredContent.chart;
    assert.equal(exact.id, id);
    const many = ok(await call('get_chart', { name: 'Aarav' })).structuredContent;
    assert.equal(many.matches.length, 2);
    assert.equal((await call('get_chart', { id: 'nope' })).isError, true);
  });

  it('find_placements by house, sign, divisional chart and conjunction', async () => {
    const { call } = await harness();
    const id = ok(await call('create_chart', SAMPLE)).structuredContent.chart.id;
    ok(await call('create_chart', { name: 'Other', lagna: 'Aries', planets: { Saturn: 1 } }));

    const sat7 = ok(await call('find_placements', { conditions: [{ planet: 'Shani', house: 7 }] })).structuredContent;
    assert.deepEqual(sat7.charts.map((c) => c.name), ['Aarav Sharma']);
    const satAq = ok(await call('find_placements', { conditions: [{ planet: 'Saturn', sign: 'Aquarius' }] })).structuredContent;
    assert.equal(satAq.total, 1);
    const together = ok(await call('find_placements', { together: ['Sun', 'Mercury'] })).structuredContent;
    assert.deepEqual(together.charts.map((c) => c.name), ['Aarav Sharma']);
    const anyOf = ok(await call('find_placements', {
      conditions: [{ planet: 'Saturn', house: 7 }, { planet: 'Saturn', house: 1 }], match: 'any'
    })).structuredContent;
    assert.equal(anyOf.total, 2);

    // D9 not placed: matches nothing, even though D1 would.
    const d9 = ok(await call('find_placements', { conditions: [{ planet: 'Saturn', house: 7, varga: 'D9' }] })).structuredContent;
    assert.equal(d9.total, 0);
    ok(await call('set_varga', { id, varga: 'D9', lagna: 'Capricorn', planets: { Saturn: 'Capricorn' } }));
    const d9b = ok(await call('find_placements', { conditions: [{ planet: 'Saturn', house: 1, varga: 'D9' }] })).structuredContent;
    assert.equal(d9b.total, 1);
  });

  it('search_notes returns the matching lines', async () => {
    const { call } = await harness();
    ok(await call('create_chart', SAMPLE));
    const res = ok(await call('search_notes', { query: 'saturn' })).structuredContent;
    assert.equal(res.total, 1);
    assert.deepEqual(res.results[0].lines, ['Saturn in the 7th: late, lasting partnerships.']);
  });

  it('update_chart changes details, moves planets and changes the Lagna', async () => {
    const { call } = await harness();
    const id = ok(await call('create_chart', SAMPLE)).structuredContent.chart.id;

    const moved = ok(await call('update_chart', { id, name: 'Aarav S.', move: { Moon: 5 }, remove: ['Ketu'] })).structuredContent.after;
    assert.equal(moved.name, 'Aarav S.');
    assert.deepEqual(moved.d1.houses[4].planets, ['Moon', 'Jupiter']);
    assert.equal(moved.planets_placed, 8);

    const keepHouses = ok(await call('update_chart', { id, lagna: 'Virgo' })).structuredContent.after;
    assert.deepEqual(keepHouses.d1.houses[0].planets, ['Sun', 'Mercury']);
    assert.equal(keepHouses.d1.houses[0].sign, 'Virgo');

    const keepSigns = ok(await call('update_chart', { id, lagna: 'Leo', keep_signs: true })).structuredContent.after;
    assert.deepEqual(keepSigns.d1.houses[1].planets, ['Sun', 'Mercury']); // Virgo is the 2nd from Leo

    const replaced = ok(await call('update_chart', { id, planets: { Sun: 'Leo' } })).structuredContent.after;
    assert.equal(replaced.planets_placed, 1);
  });

  it('set_varga places and clears a divisional chart', async () => {
    const { call } = await harness();
    const id = ok(await call('create_chart', SAMPLE)).structuredContent.chart.id;
    const set = ok(await call('set_varga', { id, varga: 'D10', lagna: 'Taurus', planets: { Sun: 10 } })).structuredContent;
    assert.equal(set.after.lagna, 'Taurus');
    assert.equal(set.before, null);
    const got = ok(await call('get_chart', { id })).structuredContent.chart;
    assert.deepEqual(got.vargas_filled, ['D10']);
    const cleared = ok(await call('set_varga', { id, varga: 'D10', clear: true })).structuredContent;
    assert.equal(cleared.after, null);
    assert.equal((await call('set_varga', { id, varga: 'D1', lagna: 'Aries' })).isError, true);
  });

  it('update_note appends by default and returns the old note on replace', async () => {
    const { call } = await harness();
    const id = ok(await call('create_chart', SAMPLE)).structuredContent.chart.id;
    const added = ok(await call('update_note', { id, text: 'Jupiter in the 5th: teacher.' })).structuredContent;
    assert.ok(added.note.endsWith('partnerships.\n\nJupiter in the 5th: teacher.'));
    const replaced = ok(await call('update_note', { id, text: 'New note', mode: 'replace' })).structuredContent;
    assert.equal(replaced.note, 'New note');
    assert.ok(replaced.previous_note.includes('Jupiter in the 5th'));
  });

  it('duplicate_chart keeps divisional charts unless asked not to', async () => {
    const { call } = await harness();
    const id = ok(await call('create_chart', SAMPLE)).structuredContent.chart.id;
    ok(await call('set_varga', { id, varga: 'D9', lagna: 'Aries', planets: { Sun: 1 } }));
    const copy = ok(await call('duplicate_chart', { id })).structuredContent.chart;
    assert.equal(copy.name, 'Aarav Sharma (copy)');
    assert.deepEqual(copy.vargas_filled, ['D9']);
    const bare = ok(await call('duplicate_chart', { id, name: 'Bare', include_vargas: false, include_note: false })).structuredContent.chart;
    assert.deepEqual(bare.vargas_filled, []);
    assert.equal(bare.note, '');
  });

  it('delete_chart removes it and returns it in the app\'s import format', async () => {
    const { call, store } = await harness();
    const id = ok(await call('create_chart', SAMPLE)).structuredContent.chart.id;
    const res = ok(await call('delete_chart', { id })).structuredContent;
    assert.equal(res.import_json[0].notes.whole, SAMPLE.note);
    assert.equal(res.import_json[0].houses.length, 12);
    assert.equal((await store.listCharts()).length, 0);
    assert.equal((await call('delete_chart', { id })).isError, true);
  });
});
