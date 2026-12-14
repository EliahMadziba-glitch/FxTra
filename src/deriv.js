// Minimal client for Deriv's PUBLIC market-data WebSocket (no auth required).
// Works in the browser and in Node 22+ (global WebSocket).
// Authenticated trading is intentionally NOT implemented here: it needs an OTP
// URL from POST /trading/v1/options/accounts/{id}/otp with the user's own token.

export const PUBLIC_WS = 'wss://api.derivws.com/trading/v1/options/ws/public';

const WS = globalThis.WebSocket;

// Send one request, resolve with the first response whose msg_type matches.
export function request(payload, { url = PUBLIC_WS, expect, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!WS) return reject(new Error('WebSocket is not available in this runtime'));
    const ws = new WS(url);
    const timer = setTimeout(() => { ws.close(); reject(new Error(`Timeout waiting for ${expect || 'response'}`)); }, timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify({ ...payload, req_id: 1 }));
    ws.onerror = () => { clearTimeout(timer); reject(new Error('WebSocket connection failed')); };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.error) { clearTimeout(timer); ws.close(); return reject(new Error(msg.error.message || msg.error.code)); }
      if (expect && msg.msg_type !== expect) return;
      clearTimeout(timer);
      ws.close();
      resolve(msg);
    };
  });
}

export async function fetchActiveSymbols() {
  const msg = await request({ active_symbols: 'brief' }, { expect: 'active_symbols' });
  return msg.active_symbols;
}

export async function fetchContractsFor(underlying) {
  const msg = await request({ contracts_for: underlying }, { expect: 'contracts_for' });
  return msg.contracts_for;
}

export async function fetchContractsList() {
  const msg = await request({ contracts_list: 1 }, { expect: 'contracts_list' });
  return msg.contracts_list;
}

// Last `count` ticks for a symbol: { prices: number[], times: number[] }
export async function fetchTicks(underlying, count = 1000) {
  const msg = await request(
    { ticks_history: underlying, end: 'latest', count, style: 'ticks' },
    { expect: 'history' },
  );
  return {
    prices: msg.history.prices.map(Number),
    times: msg.history.times.map(Number),
  };
}

// Persistent tick stream. Returns a handle with close(). onTick({quote, epoch}).
export function subscribeTicks(underlying, onTick, { url = PUBLIC_WS, onError, onStatus } = {}) {
  const ws = new WS(url);
  let closed = false;
  ws.onopen = () => {
    onStatus?.('connected');
    ws.send(JSON.stringify({ ticks: underlying, subscribe: 1 }));
  };
  ws.onerror = () => onError?.(new Error('WebSocket error'));
  ws.onclose = () => { if (!closed) onStatus?.('closed'); };
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.error) return onError?.(new Error(msg.error.message || msg.error.code));
    if (msg.msg_type === 'tick' && msg.tick) onTick({ quote: Number(msg.tick.quote), epoch: msg.tick.epoch });
  };
  return {
    close() { closed = true; ws.close(); },
  };
}
