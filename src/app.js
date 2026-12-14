import {
  CONTRACT_CATALOG, STRATEGIES, MONEY_MANAGEMENT, PaperBot, backtest, walkForward, SIMULATABLE, UNSUPPORTED_REASON,
  syntheticTicks, summarize, assumedNetPayout, breakEvenWinRate, fairWinProb,
} from './engine.js';
import { fetchActiveSymbols, fetchContractsFor, fetchTicks, subscribeTicks } from './deriv.js';
import { STRATEGY_PRESETS } from './presets.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : '—');
const pct = (n) => (n == null || !Number.isFinite(n) ? '—' : `${(n * 100).toFixed(1)}%`);
const money = (n) => (Number.isFinite(n) ? `${n >= 0 ? '+' : ''}${n.toFixed(2)}` : '—');
const limit = (v) => (Number(v) > 0 ? Number(v) : Infinity);

const state = {
  symbols: [],          // active_symbols
  contractsFor: {},     // underlying -> contracts_for response (cache)
  selected: null,       // selected underlying symbol
  available: null,      // Set of contract types available for selected market (null = unknown)
  sub: null,            // live tick subscription handle
  bot: null,            // PaperBot instance
  botCfg: null,
  lastLabResult: null,
};

// ----------------------------------------------------------------- tabs
function activateTab(name) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
}
document.querySelectorAll('.tab').forEach((btn) => btn.addEventListener('click', () => activateTab(btn.dataset.tab)));
$('session-pill').addEventListener('click', (e) => { e.preventDefault(); activateTab('account'); });

// ----------------------------------------------------------------- selects
function fillSelect(el, values, labelOf = (v) => v) {
  el.innerHTML = values.map((v) => `<option value="${esc(v)}">${esc(labelOf(v))}</option>`).join('');
}
const strategyNames = Object.keys(STRATEGIES);
const mmNames = Object.keys(MONEY_MANAGEMENT);
for (const id of ['lab-strategy', 'bot-strategy']) fillSelect($(id), strategyNames, (k) => STRATEGIES[k].label);
for (const id of ['lab-mm', 'bot-mm']) fillSelect($(id), mmNames, (k) => MONEY_MANAGEMENT[k].label);
// Defaults: the fixed-side schedule. No indicators; its EV is negative under the assumed house edge.
$('lab-strategy').value = 'cadence';
$('bot-strategy').value = 'cadence';
// Direction choices for the fixed-side schedule (ignored by the alternating schedule).
for (const id of ['lab-side', 'bot-side']) fillSelect($(id), ['UP', 'DOWN'], (k) => (k === 'UP' ? 'Up (Rise / Higher / Even)' : 'Down (Fall / Lower / Odd)'));
// Spacing and duration follow the tuned presets (src/presets.js) when the strategy changes.
function syncPreset(strategyId, spacingId, durationId, sideId) {
  const name = $(strategyId).value;
  const s = STRATEGIES[name];
  const preset = STRATEGY_PRESETS[name] || { ...s.defaults, duration: 1 };
  fillSelect($(spacingId), s.params.spacing);
  $(spacingId).value = String(preset.spacing);
  $(durationId).value = String(preset.duration);
  if (sideId && preset.side) $(sideId).value = preset.side;
}
$('lab-strategy').addEventListener('change', () => syncPreset('lab-strategy', 'lab-spacing', 'lab-duration', 'lab-side'));
$('bot-strategy').addEventListener('change', () => syncPreset('bot-strategy', 'bot-spacing', 'bot-duration', 'bot-side'));
syncPreset('lab-strategy', 'lab-spacing', 'lab-duration', 'lab-side');
syncPreset('bot-strategy', 'bot-spacing', 'bot-duration', 'bot-side');
$('lab-mm').value = 'fixed';
$('bot-mm').value = 'fixed';
// Contract selector: "strategy default" plus every paper-simulatable contract. Unsupported ones are listed with their reason.
{
  const sel = $('bot-contract');
  const label = (code) => (CONTRACT_CATALOG.find((c) => c.code === code)?.label || code);
  sel.innerHTML = '<option value="">Strategy default</option>' +
    [...SIMULATABLE].map((c) => `<option value="${c}">${esc(c)} · ${esc(label(c))}</option>`).join('') +
    Object.keys(UNSUPPORTED_REASON).map((c) => `<option disabled title="${esc(UNSUPPORTED_REASON[c])}">${esc(c)} · not paper-tradable</option>`).join('');
}

// ----------------------------------------------------------------- markets
async function loadFallbackCatalog() {
  try {
    const res = await fetch('data/deriv-catalog.json');
    if (!res.ok) return false;
    const cat = await res.json();
    state.symbols = cat.activeSymbols || [];
    state.contractsFor = cat.contractsFor || {};
    $('symbols-status').textContent = `Snapshot from ${cat.fetchedAt} (${state.symbols.length} markets). Click "Load live markets" to refresh.`;
    return true;
  } catch { return false; }
}

function renderMarketFilters() {
  const markets = [...new Set(state.symbols.map((s) => s.market))].sort();
  $('market-filter').innerHTML = '<option value="">All markets</option>' + markets.map((m) => `<option>${esc(m)}</option>`).join('');
}

function renderSymbols() {
  const q = $('symbol-filter').value.trim().toLowerCase();
  const m = $('market-filter').value;
  const rows = state.symbols.filter((s) =>
    (!m || s.market === m) &&
    (!q || s.underlying_symbol.toLowerCase().includes(q) || (s.underlying_symbol_name || '').toLowerCase().includes(q)));
  $('symbols-table').querySelector('tbody').innerHTML = rows.map((s) => `
    <tr class="clickable ${state.selected === s.underlying_symbol ? 'selected' : ''}" data-sym="${esc(s.underlying_symbol)}">
      <td><code>${esc(s.underlying_symbol)}</code></td><td>${esc(s.underlying_symbol_name)}</td>
      <td>${esc(s.market)}</td><td>${esc(s.submarket)}</td><td>${esc(s.pip_size)}</td>
      <td>${s.exchange_is_open ? '<span class="badge yes">open</span>' : '<span class="badge">closed</span>'}${s.is_trading_suspended ? ' <span class="badge no">suspended</span>' : ''}</td>
    </tr>`).join('') || '<tr><td colspan="6" class="muted">No markets loaded.</td></tr>';
  $('symbols-table').querySelectorAll('tr[data-sym]').forEach((tr) => tr.addEventListener('click', () => selectSymbol(tr.dataset.sym)));
  $('symbols-status').textContent = state.symbols.length ? `${rows.length} of ${state.symbols.length} markets shown` : $('symbols-status').textContent;
}

async function loadMarkets() {
  $('load-symbols').disabled = true;
  $('symbols-status').textContent = 'Loading from wss://api.derivws.com ...';
  try {
    state.symbols = await fetchActiveSymbols();
    $('symbols-status').textContent = `${state.symbols.length} live markets loaded.`;
    renderMarketFilters();
    renderSymbols();
  } catch (err) {
    $('symbols-status').textContent = `Live load failed: ${err.message}`;
  } finally {
    $('load-symbols').disabled = false;
  }
}

async function selectSymbol(sym) {
  state.selected = sym;
  $('lab-symbol').value = sym;
  $('bot-symbol').value = sym;
  renderSymbols();
  const info = state.symbols.find((s) => s.underlying_symbol === sym) || {};
  const detail = $('symbol-detail');
  detail.innerHTML = `<h3>${esc(info.underlying_symbol_name || sym)} <code>${esc(sym)}</code></h3>
    <p class="muted">${esc(info.market || '')} · ${esc(info.submarket || '')} · pip ${esc(info.pip_size ?? '—')}</p>
    <p>Loading contract types…</p>`;
  let cf = state.contractsFor[sym];
  let source = 'snapshot';
  if (!cf) {
    try {
      cf = await fetchContractsFor(sym);
      state.contractsFor[sym] = cf;
      source = 'live';
    } catch (err) {
      detail.innerHTML += `<p class="note">Could not load contracts_for: ${esc(err.message)}</p>`;
      state.available = null;
      renderContracts();
      return;
    }
  }
  const avail = cf.available || [];
  state.available = new Set(avail.map((a) => a.contract_type));
  detail.innerHTML = `<h3>${esc(info.underlying_symbol_name || sym)} <code>${esc(sym)}</code></h3>
    <p class="muted">${esc(info.market || '')} · ${esc(info.submarket || '')} · ${avail.length} contract types · source: ${source}</p>
    <div class="table-wrap" style="max-height:380px"><table><thead><tr><th>Type</th><th>Category</th><th>Min duration</th><th>Max duration</th><th>Barriers</th></tr></thead><tbody>
    ${avail.map((a) => `<tr><td><code>${esc(a.contract_type)}</code></td><td>${esc(a.contract_category_display || a.contract_category || '')}</td>
      <td>${esc(a.min_contract_duration ?? '')}</td><td>${esc(a.max_contract_duration ?? '')}</td>
      <td>${esc(a.barriers ?? a.default_barrier ?? '')}</td></tr>`).join('')}
    </tbody></table></div>`;
  renderContracts();
}

$('load-symbols').addEventListener('click', loadMarkets);
$('symbol-filter').addEventListener('input', renderSymbols);
$('market-filter').addEventListener('change', renderSymbols);

// ----------------------------------------------------------------- contract types
// Contracts whose fair win probability this app can state without a live price.
const FAIR_MODELLED = new Set(['CALL', 'PUT', 'DIGITEVEN', 'DIGITODD', 'DIGITMATCH', 'DIGITDIFF']);

function tunedLabel(code) {
  if (!SIMULATABLE.has(code)) return '<span class="muted">not simulated</span>';
  const p = STRATEGY_PRESETS.cadence;
  return `<code>cadence</code> every ${p.spacing} ticks, ${esc(p.side)}, d${p.duration}`;
}

function renderContracts() {
  const cat = $('category-filter');
  if (!cat.options.length) {
    const cats = [...new Set(CONTRACT_CATALOG.map((c) => c.category))];
    cat.innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');
  }
  const f = cat.value;
  const onlyAvail = $('only-available').checked;
  const rows = CONTRACT_CATALOG.filter((c) => (!f || c.category === f) && (!onlyAvail || !state.available || state.available.has(c.code)));
  $('contracts-table').querySelector('tbody').innerHTML = rows.map((c) => {
    const win = FAIR_MODELLED.has(c.code) ? fairWinProb(c.code, 5) : null;
    const net = win != null ? assumedNetPayout(c.code, 5, Number($('lab-edge').value) || 0.025) : null;
    const be = net != null ? breakEvenWinRate(net) : null;
    let avail = '<span class="muted">—</span>';
    if (state.available) avail = state.available.has(c.code) ? '<span class="badge yes">yes</span>' : '<span class="badge no">no</span>';
    return `<tr>
      <td><code>${esc(c.code)}</code></td><td>${esc(c.label)}</td><td>${esc(c.category)}</td>
      <td>${c.needsBarrier ? 'yes' : '—'}</td><td>${pct(win)}</td><td>${net != null ? fmt(net, 3) : '—'}</td><td>${pct(be)}</td>
      <td>${tunedLabel(c.code)}</td>
      <td>${avail}</td><td style="white-space:normal;min-width:260px">${esc(c.desc)}</td></tr>`;
  }).join('');
  $('contracts-status').textContent = `${rows.length} of ${CONTRACT_CATALOG.length} contract types · ${state.available ? `${state.available.size} available on ${state.selected}` : 'select a market to see availability'}`;
}
$('category-filter').addEventListener('change', renderContracts);
$('only-available').addEventListener('change', renderContracts);

// ----------------------------------------------------------------- charts
function drawEquity(series) {
  const c = $('lab-chart');
  const ctx = c.getContext('2d');
  const W = c.width, H = c.height;
  ctx.clearRect(0, 0, W, H);
  if (!series.length) { ctx.fillStyle = '#8d99b0'; ctx.fillText('No trades', 20, 30); return; }
  const min = Math.min(0, ...series), max = Math.max(0, ...series);
  const span = max - min || 1;
  const y = (v) => H - 10 - ((v - min) / span) * (H - 20);
  ctx.strokeStyle = '#2a3448';
  ctx.beginPath(); ctx.moveTo(0, y(0)); ctx.lineTo(W, y(0)); ctx.stroke();
  ctx.strokeStyle = series[series.length - 1] >= 0 ? '#2dd4a0' : '#ff444f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  series.forEach((v, i) => {
    const x = (i / Math.max(1, series.length - 1)) * W;
    if (i === 0) ctx.moveTo(x, y(v)); else ctx.lineTo(x, y(v));
  });
  ctx.stroke();
  ctx.fillStyle = '#8d99b0';
  ctx.fillText(`max ${fmt(max)}  min ${fmt(min)}  final ${fmt(series[series.length - 1])}`, 10, 16);
}

function statCard(label, value, cls = '') {
  return `<div class="stat ${cls}">${esc(label)}<b>${value}</b></div>`;
}

function renderStats(el, s, extra = []) {
  el.innerHTML = [
    statCard('Trades', s.trades),
    statCard('Win rate', pct(s.winRate), s.winRate >= (s.breakEvenWinRate ?? 1) ? 'good' : 'bad'),
    statCard('Break-even win rate', pct(s.breakEvenWinRate)),
    statCard('Net P/L (units)', money(s.netPnl), s.netPnl >= 0 ? 'good' : 'bad'),
    statCard('EV per trade', money(s.evPerTrade), s.evPerTrade >= 0 ? 'good' : 'bad'),
    statCard('Max drawdown', fmt(s.maxDrawdown)),
    statCard('Worst losing streak', s.worstLoseStreak),
    ...extra,
  ].join('');
}

// ----------------------------------------------------------------- lab
function labConfig() {
  return {
    strategy: $('lab-strategy').value,
    params: { spacing: Number($('lab-spacing').value), side: $('lab-side').value },
    duration: Number($('lab-duration').value),
    baseStake: Math.max(0.01, Number($('lab-stake').value) || 1),
    moneyManagement: $('lab-mm').value,
    mmParams: { factor: Number($('lab-factor').value) || 2, maxSteps: Number($('lab-steps').value) || 4 },
    houseEdge: Number($('lab-edge').value) || 0,
    stopLoss: limit($('lab-sl').value),
    takeProfit: limit($('lab-tp').value),
  };
}

async function getPrices() {
  const sym = $('lab-symbol').value.trim() || 'R_100';
  const count = Number($('lab-count').value);
  if ($('lab-source').value === 'synthetic') {
    return { prices: syntheticTicks(count, { seed: 20260101 + sym.length }), times: null, label: `synthetic random walk (${count} ticks)` };
  }
  const h = await fetchTicks(sym, count);
  return { prices: h.prices, times: h.times, label: `${sym} live history (${h.prices.length} ticks)` };
}

$('lab-run').addEventListener('click', async () => {
  const btn = $('lab-run');
  btn.disabled = true;
  $('lab-status').textContent = 'Loading ticks…';
  try {
    const { prices, times, label } = await getPrices();
    const cfg = labConfig();
    const r = backtest(prices, cfg, times);
    state.lastLabResult = r;
    renderStats($('lab-stats'), r.stats, [statCard('Stopped by', r.stoppedReason || 'end of data')]);
    drawEquity(r.equity);
    $('lab-status').textContent = `Backtest on ${label}. Stake mode: ${MONEY_MANAGEMENT[cfg.moneyManagement].label}.`;
    $('lab-trades').querySelector('tbody').innerHTML = r.trades.slice(-200).map((t, i, arr) => `
      <tr><td>${r.trades.length - arr.length + i + 1}</td><td>${t.entryIndex}</td><td><code>${esc(t.type)}</code></td>
      <td>${t.barrier ?? '—'}</td><td>${fmt(t.stake)}</td>
      <td class="${t.won ? 'win' : 'loss'}">${t.won ? 'win' : 'loss'}</td><td class="${t.won ? 'win' : 'loss'}">${money(t.pnl)}</td></tr>`).join('');
  } catch (err) {
    $('lab-status').textContent = `Failed: ${err.message}. Try "Synthetic" data.`;
  } finally {
    btn.disabled = false;
  }
});

$('lab-wf').addEventListener('click', async () => {
  const btn = $('lab-wf');
  btn.disabled = true;
  $('lab-status').textContent = 'Optimizing on training data…';
  try {
    const { prices, label } = await getPrices();
    const cfg = labConfig();
    const wf = walkForward(prices, cfg, { trainFrac: 0.7 });
    const b = wf.best;
    const verdict = b.test.trades < 50
      ? 'Too few unseen trades to judge.'
      : b.test.evPerTrade > 0
        ? 'Positive on unseen data. One sample is still not proof; re-test on other markets and periods.'
        : 'Negative on unseen data: the "best" training setting did not generalize.';
    $('lab-wf-out').innerHTML = `<div class="card" style="margin-bottom:14px">
      <h3>Walk-forward result · ${esc(label)}</h3>
      <p>Tested ${wf.combosTested} settings on ${wf.trainTicks} training ticks. Best training setting: every <b>${b.params.spacing ?? '—'}</b> ticks, side <b>${esc(b.params.side ?? '—')}</b>, duration <b>${b.duration}</b> ticks.</p>
      <div class="stats">
        ${statCard('Train EV/trade', money(b.train.evPerTrade), b.train.evPerTrade >= 0 ? 'good' : 'bad')}
        ${statCard('Train win rate', pct(b.train.winRate))}
        ${statCard('Unseen EV/trade', money(b.test.evPerTrade), b.test.evPerTrade >= 0 ? 'good' : 'bad')}
        ${statCard('Unseen win rate', pct(b.test.winRate))}
        ${statCard('Unseen trades', b.test.trades)}
        ${statCard('Unseen net P/L', money(b.test.netPnl), b.test.netPnl >= 0 ? 'good' : 'bad')}
      </div>
      <p class="${b.test.evPerTrade > 0 ? '' : 'note'}">${esc(verdict)}</p>
      <p class="muted small">Top training settings (ranked by train EV per trade):</p>
      <div class="table-wrap" style="max-height:300px"><table><thead><tr><th>Spacing</th><th>Side</th><th>Duration</th><th>Train trades</th><th>Train win %</th><th>Train EV</th></tr></thead><tbody>
      ${wf.ranking.map((r) => `<tr><td>${r.params.spacing ?? '—'}</td><td>${esc(r.params.side ?? '—')}</td><td>${r.duration}</td><td>${r.train.trades}</td><td>${pct(r.train.winRate)}</td><td>${money(r.train.evPerTrade)}</td></tr>`).join('')}
      </tbody></table></div></div>`;
    $('lab-status').textContent = 'Walk-forward complete.';
  } catch (err) {
    $('lab-status').textContent = `Failed: ${err.message}. Try "Synthetic" data.`;
  } finally {
    btn.disabled = false;
  }
});

// ----------------------------------------------------------------- paper bot
function botConfig() {
  return {
    symbol: $('bot-symbol').value.trim() || 'R_100',
    strategy: $('bot-strategy').value,
    contract: $('bot-contract').value || null,
    params: { spacing: Number($('bot-spacing').value), side: $('bot-side').value },
    duration: Number($('bot-duration').value),
    baseStake: Math.max(0.01, Number($('bot-stake').value) || 1),
    moneyManagement: $('bot-mm').value,
    stopLoss: limit($('bot-sl').value),
    takeProfit: limit($('bot-tp').value),
    maxTrades: limit($('bot-max').value),
    startBalance: Math.max(1, Number($('bot-balance').value) || 1000),
    houseEdge: 0.025,
  };
}

function logLine(cls, text) {
  const log = $('bot-log');
  const div = document.createElement('div');
  div.className = cls;
  div.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

function renderBot() {
  if (!state.bot) return;
  const s = summarize(state.bot.trades, state.bot.cfg);
  renderStats($('bot-stats'), s, [
    statCard('Virtual balance', fmt(state.bot.balance)),
    statCard('Next stake', fmt(state.bot.stake)),
  ]);
}

async function startBot() {
  stopBot(false);
  const cfg = botConfig();
  state.botCfg = cfg;
  let bot;
  try {
    bot = new PaperBot(cfg);
  } catch (err) {
    $('bot-status').textContent = `Cannot start: ${err.message}`;
    return;
  }
  state.bot = bot;
  $('bot-log').innerHTML = '';
  $('bot-status').textContent = 'Loading recent ticks…';
  try {
    const h = await fetchTicks(cfg.symbol, 200);
    bot.prime(h.prices, h.times);
  } catch (err) {
    logLine('stop', `Could not load history (${err.message}); starting from live ticks only.`);
  }
  $('bot-start').disabled = true;
  logLine('open', `Paper bot started on ${cfg.symbol}: ${STRATEGIES[cfg.strategy].label}, every ${cfg.params.spacing} ticks, side ${cfg.params.side ?? '—'}, duration ${cfg.duration}, stake ${cfg.baseStake}.`);
  state.sub = subscribeTicks(cfg.symbol, ({ quote, epoch }) => {
    if (state.bot !== bot) return;
    const events = bot.onTick(quote, epoch);
    for (const ev of events) {
      if (ev.kind === 'open') {
        logLine('open', `OPEN  ${ev.trade.type}${ev.trade.barrier != null ? ` d=${ev.trade.barrier}` : ''} @ ${quote} stake ${fmt(ev.trade.stake)}`);
      } else if (ev.kind === 'settle') {
        const t = ev.trade;
        logLine(t.won ? 'win' : 'loss', `${t.won ? 'WIN ' : 'LOSS'}  ${t.type} exit ${t.exit} pnl ${money(t.pnl)} · balance ${fmt(bot.balance)}`);
      } else if (ev.kind === 'stop') {
        logLine('stop', `STOP  ${ev.reason}`);
        stopBot(false);
      }
    }
    renderBot();
    $('bot-status').textContent = `Live · ${cfg.symbol} · last ${quote}`;
  }, {
    onStatus: (s) => {
      if (state.bot !== bot) return;
      if (s === 'connected') $('bot-status').textContent = `Connected · waiting for ticks on ${cfg.symbol}`;
      if (s === 'closed' && !bot.stopped) { logLine('stop', 'Connection closed.'); stopBot(false); }
    },
    onError: (err) => {
      if (state.bot !== bot) return;
      logLine('stop', `Error: ${err.message}`);
      bot.stopped = 'connection error';
      stopBot(false);
    },
  });
  renderBot();
}

function stopBot(log = true) {
  if (state.sub) { state.sub.close(); state.sub = null; }
  if (state.bot && !state.bot.stopped) state.bot.stopped = 'stopped by user';
  if (log && state.bot) logLine('stop', 'STOP  stopped by user');
  $('bot-start').disabled = false;
  $('bot-status').textContent = state.bot ? `Stopped · ${state.bot.stopped}` : 'Idle';
  renderBot();
}

$('bot-start').addEventListener('click', startBot);
$('bot-stop').addEventListener('click', () => stopBot(true));
$('bot-export').addEventListener('click', () => {
  const cfg = botConfig();
  const blob = new Blob([JSON.stringify({ kind: 'fxtra-paper-bot', createdAt: new Date().toISOString(), paperOnly: true, config: cfg }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'fxtra-paper-bot.json';
  a.click();
  URL.revokeObjectURL(a.href);
});

// ----------------------------------------------------------------- deriv account (OAuth)
const api = async (path, opts = {}) => {
  const res = await fetch(path, { credentials: 'same-origin', ...opts });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
};

function setPill(text, cls) {
  const pill = $('session-pill');
  pill.textContent = text;
  pill.className = `badge ${cls}`;
}

function renderLoggedOut(msg, configured) {
  setPill('Not logged in', 'no');
  $('account-msg').textContent = msg;
  $('account-warning').textContent = '';
  $('accounts-wrap').hidden = true;
  $('account-actions').innerHTML = configured
    ? '<a class="primary" style="padding:7px 14px;border-radius:6px;text-decoration:none" href="/auth/login">Log in with Deriv</a>'
    : '';
}

async function refreshAccount() {
  const session = await api('/api/session');
  if (!session.ok) return renderLoggedOut('Could not check the session.', false);
  if (!session.body.configured) {
    return renderLoggedOut('Deriv login is not configured on this server. Set DERIV_APP_ID and restart (see README).', false);
  }
  if (!session.body.authenticated) {
    return renderLoggedOut('You are not logged in. Log in with your Deriv account to view your accounts and balances.', true);
  }
  setPill('Deriv connected', 'yes');
  $('account-msg').textContent = `Session valid until ${new Date(session.body.expiresAt).toLocaleString()}.`;
  $('account-actions').innerHTML = '<button id="logout-btn">Log out</button>';
  $('logout-btn').addEventListener('click', logout);
  const acc = await api('/api/accounts');
  if (!acc.ok) {
    if (acc.body.reauth) return renderLoggedOut(acc.body.error, true);
    $('account-warning').textContent = acc.body.error || 'Could not load accounts.';
    return;
  }
  const rows = acc.body.accounts || [];
  const real = rows.some((a) => a.account_type === 'real');
  $('account-warning').textContent = real
    ? 'This session is connected to a LIVE (real money) account. FxTra is read-only here: the paper bot does not place orders.'
    : '';
  $('accounts-table').querySelector('tbody').innerHTML = rows.map((a) => `
    <tr><td><code>${esc(a.account_id)}</code></td>
    <td>${a.account_type === 'real' ? '<span class="badge no">LIVE</span>' : '<span class="badge">demo</span>'}</td>
    <td>${esc(a.currency)}</td><td>${esc(fmt(Number(a.balance)))}</td><td>${esc(a.group)}</td>
    <td>${esc(a.status)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No options accounts found for this login.</td></tr>';
  $('accounts-wrap').hidden = false;
}

async function logout() {
  await api('/api/logout', { method: 'POST' });
  refreshAccount();
}

// ----------------------------------------------------------------- boot
(async function boot() {
  const ok = await loadFallbackCatalog();
  if (ok) { renderMarketFilters(); renderSymbols(); }
  else $('symbols-status').textContent = 'No snapshot found. Click "Load live markets".';
  renderContracts();
  $('only-available').checked = false;
  if (location.hash === '#account') activateTab('account');
  refreshAccount();
})();
