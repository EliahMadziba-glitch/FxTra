import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STRATEGIES, CONTRACT_CATALOG, SIMULATABLE } from '../src/engine.js';
import { STRATEGY_PRESETS } from '../src/presets.js';

test('every strategy has a preset whose schedule and duration are valid options', () => {
  for (const [name, s] of Object.entries(STRATEGIES)) {
    const p = STRATEGY_PRESETS[name];
    assert.ok(p, `missing preset for ${name}`);
    for (const [k, grid] of Object.entries(s.params)) assert.ok(grid.includes(p[k]), `${name}.${k} ${p[k]} not in grid`);
    assert.ok([1, 2, 3, 5, 10].includes(p.duration), `${name} duration ${p.duration} not allowed`);
  }
});

test('every simulatable contract exists in the catalog', () => {
  const codes = new Set(CONTRACT_CATALOG.map((c) => c.code));
  for (const code of SIMULATABLE) assert.ok(codes.has(code), code);
});

test('no strategy reads indicators: signals depend only on the tick index', () => {
  const flat = Array.from({ length: 60 }, () => 100);
  const wild = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i) * 50);
  for (const [name, s] of Object.entries(STRATEGIES)) {
    const params = Object.fromEntries(Object.entries(s.defaults));
    for (let n = 1; n <= 60; n++) {
      const a = s.signal(flat.slice(0, n), params);
      const b = s.signal(wild.slice(0, n), params);
      assert.deepEqual(a, b, `${name} differs at tick ${n}`);
    }
  }
});
