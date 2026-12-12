import type { Account, ContractSpec, Instrument, Order, Quote, RiskSettings, Side, Ticket } from './model'
import { check, round, strategies } from './model'
import { family, makeProposal } from './contracts'
import type { Signal } from './signals'
import { roundToTick } from './series'

export function riskError(r: RiskSettings) {
  if (!strategies.includes(r.strategy)) return 'Choose a strategy.'
  if (!(r.riskPct >= .1 && r.riskPct <= 2)) return 'Risk per trade must be 0.1–2%.'
  if (!(r.lossPct >= r.riskPct && r.lossPct <= 5)) return 'Session loss limit must cover one trade and cannot exceed 5%.'
  if (!(Number.isInteger(r.minScore) && r.minScore >= 50 && r.minScore <= 100)) return 'Minimum strength must be 50–100.'
  if (!(Number.isInteger(r.maxTrades) && r.maxTrades >= 1 && r.maxTrades <= 50)) return 'Set a maximum of 1–50 trades.'
  if (!(Number.isInteger(r.cooldown) && r.cooldown >= 30 && r.cooldown <= 3600)) return 'Cooldown must be 30–3,600 seconds.'
}
export function estimateMargin(s: Instrument, entry: number, size: number, leverage: number) {
  return round(s.valuePerUnit * entry * size / leverage)
}
export function lossAtStop(s: Instrument, order: Order) {
  if (order.option) return order.size
  return order.sl == null ? undefined : Math.abs(order.entry - order.sl) * order.size * s.valuePerUnit
}
export function budgetFor(a: Account, r: RiskSettings) {
  return Math.max(0, Math.floor(Math.min(a.freeMargin, Math.min(a.balance, a.equity) * r.riskPct / 100) * 100) / 100)
}
export function priceFresh(quote: Quote | undefined, now: number) {
  return !!quote && quote.price > 0 && quote.ask >= quote.bid && quote.bid > 0 && Math.abs(quote.time - now) < 12
}
export function lotDecimals(s: Instrument) {
  return Math.min(8, Math.max(2, Math.ceil(-Math.log10(s.lotStep))))
}
interface Context {
  account: Account
  instrument: Instrument
  quote?: Quote
  time: number
  frame: number
  settings: RiskSettings
  specs?: ContractSpec[]
  signal?: Signal
  remaining?: number
}
export function buildOrder(ctx: Context, t: Ticket, side: Side): Order {
  const {account:a, instrument:s, quote:q, signal, settings, frame} = ctx
  const options = t.platform === 'Options', assisted = t.mode !== 'Manual'
  check(!s.closed, 'This market is closed or suspended.')
  check(q && priceFresh(q, ctx.time), 'Waiting for a fresh quote. Check the market or connection.')
  check(a.source === 'paper' || (options ? a.source === 'deriv' || a.source === 'public' : a.source === 'mt5'), 'Connect the correct account type first.')
  check(a.source === 'public' || a.freeMargin > 0, 'No available funds on this account.')
  const raw = Number(options ? t.amount : t.lots)
  check(Number.isFinite(raw) && raw > 0, options ? 'Enter a positive stake.' : 'Enter a positive lot size.')
  let budget: number | undefined
  if (assisted) {
    const error = riskError(settings)
    check(!error, error ?? '')
    check(signal && signal.symbol === s.id && signal.side === side, 'No matching directional signal on the latest closed candle.')
    check(signal.time <= ctx.time + 2 && ctx.time < signal.time + frame, 'This signal has expired. Wait for a new candle.')
    check(Math.abs(q.price - signal.entry) <= signal.atr * 1.25, 'Price has moved too far from the signal.')
    if (t.mode === 'Auto') check(signal.score >= settings.minScore, 'Waiting for a stronger setup.')
    if (options) check(family(t.family).directional, 'Directional signals do not predict this contract. Switch to Manual.')
    budget = Math.min(ctx.remaining ?? Infinity, budgetFor(a, settings))
    check(budget > 0, 'No risk budget available.')
  }
  if (options) {
    const size = Math.min(budget ?? Infinity, raw)
    check(a.source === 'public' || size <= Math.min(a.freeMargin, a.balance), 'Stake exceeds available funds.')
    const option = makeProposal(t, side, s, a.currency, size, q.price, ctx.specs)
    return {symbol:s.id, platform:t.platform, mode:t.mode, kind:'market', side, entry:q.price, size, option, budget}
  }
  const dir = side === 'buy' ? 1 : -1
  const kind = assisted ? 'market' : t.kind
  const fill = side === 'buy' ? q.ask : q.bid
  const exit = side === 'buy' ? q.bid : q.ask
  function parsePrice(text: string, label: string) {
    const price = Number(text)
    check(Number.isFinite(price) && price > 0 && Math.abs(roundToTick(price, s) - price) < s.tickSize * 1e-5, `Enter a valid ${label} in price increments of ${s.tickSize.toFixed(s.digits)}.`)
    return price
  }
  const entry = kind === 'market' ? fill : parsePrice(t.entry, 'entry price')
  if (kind === 'limit') check((fill - entry) * dir > 0, side === 'buy' ? 'Buy limit must be below ask.' : 'Sell limit must be above bid.')
  if (kind === 'stop') check((entry - fill) * dir > 0, side === 'buy' ? 'Buy stop must be above ask.' : 'Sell stop must be below bid.')
  const sl = assisted ? signal?.sl : t.sl ? parsePrice(t.sl, 'stop loss') : undefined
  const tp = assisted ? signal?.tp : t.tp ? parsePrice(t.tp, 'take profit') : undefined
  check(sl == null || (sl > 0 && ((kind === 'market' ? exit : entry) - sl) * dir > 0), `Stop loss must be ${dir > 0 ? 'below' : 'above'} the ${kind === 'market' ? 'market' : 'entry price'}.`)
  check(tp == null || (tp > 0 && (tp - entry) * dir > 0), `Take profit must be ${dir > 0 ? 'above' : 'below'} the entry price.`)
  let size = raw
  if (budget !== undefined) {
    check(sl && tp && signal && s.valuePerUnit > 0, 'Missing stop, target or contract value.')
    check((q.ask - q.bid) <= signal.atr * .4, 'Spread is too wide for this setup.')
    check(Math.abs(tp - entry) >= Math.abs(sl - entry), 'Reward is now below risk. Waiting for a better entry.')
    const allowed = Math.min(raw, budget / (Math.abs(sl - entry) * s.valuePerUnit))
    size = round(Math.floor((allowed + 1e-10) / s.lotStep) * s.lotStep, 8)
    check(size >= s.lotMin, 'Minimum lot size exceeds this risk budget or volume cap.')
  }
  check(size >= s.lotMin && size <= s.lotMax && Math.abs(size / s.lotStep - Math.round(size / s.lotStep)) < .00001,
    `Volume must be ${s.lotMin}–${s.lotMax} lots in steps of ${s.lotStep}.`)
  if (a.source === 'paper') check(estimateMargin(s, entry, size, a.leverage) <= a.freeMargin, 'Insufficient free margin.')
  return {symbol:s.id, platform:t.platform, mode:t.mode, side, kind, entry, size, sl, tp, budget}
}
