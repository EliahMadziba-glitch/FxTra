import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STRATEGIES, CONTRACT_CATALOG, SIMULATABLE } from '../src/engine.js';
import { STRATEGY_PRESETS, CONTRACT_STRATEGY } from '../src/presets.js';

test('every strategy has a preset whose window and duration are valid options', () => {
  for (const [name, s] of Object.entries(STRATEGIES)) {
    const p = STRATEGY_PRESETS[name];
    assert.ok(p, `missing preset for ${name}`);
    assert.ok(s.params.window.includes(p.window), `${name} window ${p.window} not in grid`);
    const durations = s.digital ? [1] : [1, 2, 3, 5, 10];
    assert.ok(durations.includes(p.duration), `${name} duration ${p.duration} not allowed`);
  }
});

test('every contract mapped to a strategy is simulatable and exists in the catalog', () => {
  const codes = new Set(CONTRACT_CATALOG.map((c) => c.code));
  for (const [code, strategy] of Object.entries(CONTRACT_STRATEGY)) {
    assert.ok(codes.has(code), code);
    assert.ok(SIMULATABLE.has(code), `${code} is not simulatable`);
    assert.ok(STRATEGIES[strategy], strategy);
  }
});
