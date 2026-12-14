import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTRACT_CATALOG, CONTRACT_CODES, STRATEGIES, PaperBot, backtest, walkForward,
  settle, lastDigit, fairWinProb, assumedNetPayout, breakEvenWinRate, syntheticTicks, summarize,
} from '../src/engine.js';

test('catalog covers every contract_type code from the Deriv enum exactly once', () => {
  const expected = [
    'ACCU', 'ASIAND', 'ASIANU', 'CALL', 'CALLE', 'DIGITDIFF', 'DIGITEVEN', 'DIGITMATCH', 'DIGITODD', 'DIGITOVER',
    'DIGITUNDER', 'EXPIRYMISS', 'EXPIRYMISSE', 'EXPIRYRANGE', 'EXPIRYRANGEE', 'HIGHER', 'LOWER', 'MULTDOWN', 'MULTUP',
    'NOTOUCH', 'ONETOUCH', 'PUT', 'PUTE', 'RANGE', 'RESETCALL', 'RESETPUT', 'RUNHIGH', 'RUNLOW', 'TICKHIGH', 'TICKLOW',
    'TURBOSLONG', 'TURBOSSHORT', 'UPORDOWN', 'VANILLALONGCALL', 'VANILLALONGPUT',
  ].sort();
  assert.deepEqual([...CONTRACT_CODES].sort(), expected);
  assert.equal(new Set(CONTRACT_CODES).size, CONTRACT_CODES.length);
});

test('settlement rules for rise/fall and digits', () => {
  assert.equal(settle('CALL', { entry: 10, exit: 10.01 }), true);
  assert.equal(settle('CALL', { entry: 10, exit: 10 }), false, 'tie loses for CALL');
  assert.equal(settle('PUT', { entry: 10, exit: 9.99 }), true);
  assert.equal(settle('HIGHER', { entry: 10, exit: 11, barrier: 10.5 }), true);
  assert.equal(settle('LOWER', { entry: 10, exit: 11, barrier: 10.5 }), false);
  assert.equal(lastDigit(123.47), 7);
  assert.equal(settle('DIGITEVEN', { exit: 123.46 }), true);
  assert.equal(settle('DIGITMATCH', { exit: 123.47, barrier: 7 }), true);
  assert.equal(settle('DIGITDIFF', { exit: 123.47, barrier: 7 }), false);
  assert.equal(settle('DIGITOVER', { exit: 123.47, barrier: 6 }), true);
  assert.equal(settle('DIGITUNDER', { exit: 123.47, barrier: 6 }), false);
});

test('fair probabilities and break-even are consistent', () => {
  assert.equal(fairWinProb('DIGITDIFF'), 0.9);
  assert.equal(fairWinProb('DIGITOVER', 3), 0.6);
  const net = assumedNetPayout('CALL', undefined, 0.025);
  assert.ok(Math.abs(net - 0.95) < 1e-9);
  // Expected value per unit stake at 50% fair odds with a 2.5% edge: 0.5*0.95 - 0.5*1 = -0.025
  assert.ok(Math.abs((0.5 * net - 0.5) - (-0.025)) < 1e-9);
  assert.ok(Math.abs(breakEvenWinRate(net) - 1 / 1.95) < 1e-9);
});

test('PaperBot opens, settles after duration, and applies fixed stake', () => {
  const bot = new PaperBot({ strategy: 'cadence', params: { spacing: 1, side: 'UP' }, duration: 2, baseStake: 1 });
  const seq = [100, 101, 102, 103, 102, 101];
  const kinds = [];
  for (const p of seq) for (const e of bot.onTick(p)) kinds.push(e.kind);
  assert.ok(kinds.includes('open'));
  assert.ok(kinds.includes('settle'));
  for (const t of bot.trades) {
    assert.equal(t.exitIndex - t.entryIndex, 2);
    assert.equal(t.stake, 1);
  }
});

test('stop-loss halts trading', () => {
  const prices = syntheticTicks(5000, { seed: 3 });
  const r = backtest(prices, { strategy: 'cadence', params: { spacing: 1, side: 'UP' }, duration: 1, baseStake: 1, stopLoss: 5 });
  assert.equal(r.stoppedReason, 'stop-loss hit');
  assert.ok(r.stats.netPnl <= -5);
});

test('martingale increases stake after a loss and resets after a win', () => {
  const cfg = { strategy: 'alternate', params: { spacing: 1 }, duration: 1, baseStake: 1, moneyManagement: 'martingale', mmParams: { factor: 2, maxSteps: 3 } };
  const r = backtest(syntheticTicks(2000, { seed: 9 }), cfg);
  for (let i = 1; i < r.trades.length; i++) {
    const prev = r.trades[i - 1];
    const cur = r.trades[i];
    if (prev.won) assert.equal(cur.stake, 1);
    else assert.ok(cur.stake >= prev.stake - 1e-9 && cur.stake <= 8 + 1e-9);
  }
});

test('walk-forward selects on train and reports on test without overlap', () => {
  const prices = syntheticTicks(4000, { seed: 11 });
  const wf = walkForward(prices, { strategy: 'cadence' }, { trainFrac: 0.7, grid: { spacing: [2, 5], side: ['UP'] } });
  assert.equal(wf.trainTicks + wf.testTicks, prices.length);
  assert.equal(wf.combosTested, 2 * 5); // 2 spacings x 5 durations
  assert.ok(wf.best.test.trades >= 0);
  assert.ok(wf.ranking.length <= 15);
});

test('digit contracts always use duration 1 and emit only digit types', () => {
  const prices = syntheticTicks(600, { seed: 5 });
  for (const contract of ['DIGITEVEN', 'DIGITODD', 'DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF']) {
    const r = backtest(prices, { strategy: 'cadence', params: { spacing: 1, side: 'UP' }, contract, duration: 5, baseStake: 1 });
    assert.ok(r.trades.length > 0, contract);
    for (const t of r.trades) assert.equal(t.exitIndex - t.entryIndex, 1);
    assert.ok(r.trades.every((t) => t.type.startsWith('DIGIT')), contract);
  }
});

test('synthetic generator is deterministic for a seed', () => {
  assert.deepEqual(syntheticTicks(50, { seed: 1 }), syntheticTicks(50, { seed: 1 }));
  assert.notDeepEqual(syntheticTicks(50, { seed: 1 }), syntheticTicks(50, { seed: 2 }));
});

test('summarize computes drawdown and losing streak', () => {
  const trades = [
    { won: false, pnl: -1, stake: 1 }, { won: false, pnl: -1, stake: 1 },
    { won: true, pnl: 0.95, stake: 1 }, { won: false, pnl: -1, stake: 1 },
  ];
  const s = summarize(trades);
  assert.equal(s.worstLoseStreak, 2);
  assert.ok(Math.abs(s.maxDrawdown - 2.05) < 1e-9);
  assert.equal(s.trades, 4);
});

test('every strategy has defaults inside its parameter grid', () => {
  for (const [name, s] of Object.entries(STRATEGIES)) {
    for (const [k, v] of Object.entries(s.defaults)) assert.ok(s.params[k].includes(v), `${name}.${k}`);
    assert.equal(Object.keys(s.params).length, Object.keys(s.defaults).length, name);
  }
  assert.ok(CONTRACT_CATALOG.length === CONTRACT_CODES.length);
});

// ---- automatic (paper) support for every contract type ----------------------
import { UNSUPPORTED_REASON, SIMULATABLE as SIM } from '../src/engine.js';

test('every catalog contract is either paper-simulatable or has a stated reason', () => {
  for (const code of CONTRACT_CODES) {
    const ok = SIM.has(code), why = UNSUPPORTED_REASON[code];
    assert.ok(ok !== Boolean(why), `${code}: exactly one of simulatable / unsupported-with-reason`);
  }
});

test('range, touch and run settlement', () => {
  const band = { lo: 9.5, hi: 10.5 };
  assert.equal(settle('EXPIRYRANGE', { entry: 10, exit: 10.2, band, path: [10.2] }), true);
  assert.equal(settle('EXPIRYMISS', { entry: 10, exit: 11, band, path: [11] }), true);
  assert.equal(settle('RANGE', { entry: 10, exit: 10.1, band, path: [10.2, 10.6, 10.1] }), false, 'a tick left the band');
  assert.equal(settle('UPORDOWN', { entry: 10, exit: 10.1, band, path: [10.2, 10.6, 10.1] }), true);
  assert.equal(settle('ONETOUCH', { entry: 10, exit: 10.1, barrier: 10.5, path: [10.2, 10.55, 10.1] }), true);
  assert.equal(settle('NOTOUCH', { entry: 10, exit: 10.1, barrier: 10.5, path: [10.2, 10.1] }), true);
  assert.equal(settle('RUNHIGH', { entry: 10, exit: 10.3, path: [10.1, 10.2, 10.3] }), true);
  assert.equal(settle('RUNHIGH', { entry: 10, exit: 10.3, path: [9.9, 10.2, 10.3] }), false);
  assert.equal(settle('ASIANU', { entry: 10, exit: 10.4, path: [10, 10.1, 10.4] }), true);
  assert.equal(settle('CALLE', { entry: 10, exit: 10, path: [10] }), true, 'tie pays on CALLE');
  assert.equal(settle('CALL', { entry: 10, exit: 10, path: [10] }), false, 'tie loses on CALL');
});

// Schedule direction -> contract family it may trade (both directions are generated by each schedule).
const FAMILY = {
  CALL: ['CALL', 'PUT'], PUT: ['CALL', 'PUT'], CALLE: ['CALLE', 'PUTE'], PUTE: ['CALLE', 'PUTE'],
  HIGHER: ['HIGHER', 'LOWER'], LOWER: ['HIGHER', 'LOWER'],
  ONETOUCH: ['ONETOUCH'], NOTOUCH: ['NOTOUCH'],
  ASIAND: ['ASIAND', 'ASIANU'], ASIANU: ['ASIAND', 'ASIANU'],
  RUNHIGH: ['RUNHIGH', 'RUNLOW'], RUNLOW: ['RUNHIGH', 'RUNLOW'],
  DIGITEVEN: ['DIGITEVEN', 'DIGITODD'], DIGITODD: ['DIGITEVEN', 'DIGITODD'],
  DIGITOVER: ['DIGITOVER', 'DIGITUNDER'], DIGITUNDER: ['DIGITOVER', 'DIGITUNDER'],
  DIGITMATCH: ['DIGITMATCH', 'DIGITDIFF'], DIGITDIFF: ['DIGITMATCH', 'DIGITDIFF'],
};

test('every simulatable contract runs automatically on both schedules', () => {
  const prices = syntheticTicks(1500, { seed: 21 });
  for (const contract of SIM) {
    for (const strategy of ['cadence', 'alternate']) {
      const params = { spacing: 3, side: 'UP' };
      const r = backtest(prices, { strategy, contract, params, duration: 3, baseStake: 1 });
      assert.ok(r.trades.length > 0, `${strategy}/${contract} produced no trades`);
      const ok = FAMILY[contract] || [contract];
      assert.ok(r.trades.every((t) => ok.includes(t.type)), `${contract} traded ${[...new Set(r.trades.map((t) => t.type))]}`);
    }
  }
});

test('unsupported contracts are rejected with the reason', () => {
  assert.throws(() => new PaperBot({ strategy: 'cadence', contract: 'ACCU' }), /cannot run in the paper bot/);
  assert.throws(() => new PaperBot({ strategy: 'cadence', contract: 'NOPE' }), /Unknown contract/);
});

test('barrier and range contracts use the stated non-digital payout, not the rise/fall model', () => {
  const r = backtest(syntheticTicks(800, { seed: 8 }), { strategy: 'cadence', params: { spacing: 3, side: 'UP' }, contract: 'ONETOUCH', duration: 5, nonDigitalPayout: 0.7 });
  const won = r.trades.find((t) => t.won);
  assert.ok(won, 'expected at least one win');
  assert.ok(Math.abs(won.pnl - won.stake * 0.7) < 1e-9);
});

test('alternate schedule flips direction on each entry', () => {
  const s = STRATEGIES.alternate;
  const dirs = [];
  for (let n = 1; n <= 41; n++) {
    const sig = s.signal(new Array(n).fill(100), { spacing: 10 });
    if (sig) dirs.push(sig.type);
  }
  assert.deepEqual(dirs, ['UP', 'DOWN', 'UP', 'DOWN', 'UP']);
});
