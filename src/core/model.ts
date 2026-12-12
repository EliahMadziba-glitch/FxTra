export type Platform = 'MT5' | 'Options'
export type Mode = 'Manual' | 'Semi-auto' | 'Auto'
export type Side = 'buy' | 'sell'
export type Kind = 'market' | 'limit' | 'stop'
export type Unit = 't' | 's' | 'm' | 'h' | 'd'
export type Source = 'paper' | 'public' | 'deriv' | 'mt5'
export type Strategy = 'SMC + Scalping' | 'Scalping' | 'Smart Money'
export const strategies: Strategy[] = ['SMC + Scalping', 'Scalping', 'Smart Money']
export const frames = [60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400]
export const frameLabel = (s: number) => s === 86400 ? '1D' : s >= 3600 ? `${s / 3600}h` : `${s / 60}m`

export interface Instrument {
  id: string
  name: string
  category: string
  group: string
  digits: number
  closed?: boolean
  lotMin: number
  lotStep: number
  lotMax: number
  contractSize: number
  /** Profit currency conversion for the paper account or account-currency value per price unit on MT5. */
  valuePerUnit: number
  tickSize: number
}

export interface Quote {
  price: number
  bid: number
  ask: number
  time: number // UTC epoch seconds throughout the engine
  reference?: number
}
export interface Bar {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume?: number
}
export type Series = Record<string, Bar[]>
export type Quotes = Record<string, Quote>

export interface Account {
  id: string
  source: Source
  real: boolean
  currency: string
  balance: number
  equity: number
  freeMargin: number
  leverage: number
  server?: string
}

export interface ContractSpec {
  contract_type: string
  min_contract_duration?: string
  max_contract_duration?: string
  expiry_type?: string
  min_stake?: number | null
  max_stake?: number | null
  barrier?: string
  high_barrier?: string
  low_barrier?: string
  barrier_choices?: (string | number)[]
  multiplier_range?: number[]
  growth_rate_range?: number[]
  cancellation_range?: string[]
  last_digit_range?: number[]
  payout_choices?: number[]
}

/** One validated, stake-based Deriv proposal. This is also the paper engine's contract definition. */
export interface Proposal {
  proposal: 1
  underlying_symbol: string
  contract_type: string
  currency: string
  basis: 'stake'
  amount: number
  duration?: number
  duration_unit?: Unit
  barrier?: string
  barrier2?: string
  selected_tick?: number
  multiplier?: number
  growth_rate?: number
  limit_order?: { take_profit?: number; stop_loss?: number }
  payout_per_point?: number
  cancellation?: string
}
export interface Ticket {
  platform: Platform
  mode: Mode
  kind: Kind
  lots: string
  entry: string
  sl: string
  tp: string
  family: string
  amount: string
  duration: string
  unit: Unit
  barrier: string
  low: string
  digit: string
  tick: string
  multiplier: string
  growth: string
  payout: string
  cancellation: string
  take: string
  stop: string
}

export interface Order {
  symbol: string
  platform: Platform
  mode: Mode
  side: Side
  kind: Kind
  size: number
  entry: number
  sl?: number
  tp?: number
  option?: Proposal
  /** Risk budget in account currency, mandatory for unattended orders. */
  budget?: number
}
export interface Preview {
  order: Order
  quoted: number
  margin?: number
  risk?: number
  proposalId?: string
  payout?: number
  terms?: string
}
export interface Position extends Order {
  id: string
  opened: number
  price: number
  status: 'open' | 'pending' | 'closed'
  profit: number
  margin?: number
  expires?: number
  ticks?: number
  payout?: number
  canClose: boolean
  closed?: number
  reason?: string
  // Running statistics for path-dependent simulated contracts.
  path?: {high: number; low: number; sum: number; selected?: number; reset?: number; run: number; prev: number}
}
export interface Book {
  account: Account
  positions: Position[]
  history: Position[]
}
export interface RiskSettings {
  strategy: Strategy
  riskPct: number
  lossPct: number
  minScore: number
  maxTrades: number
  cooldown: number
}
export const defaultRisk: RiskSettings = {
  strategy: 'SMC + Scalping', riskPct: 0.5, lossPct: 2, minScore: 70, maxTrades: 5, cooldown: 60,
}
export const now = () => Math.floor(Date.now() / 1000)
export const round = (v: number, d = 2) => +v.toFixed(d)
export const point = (s: Instrument) => 10 ** -s.digits
export function formatPrice(v: number | undefined, s?: Instrument) {
  if (v == null || !Number.isFinite(v) || !v) return '—'
  const d = s?.digits ?? 2
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
}
export function money(n: number, c = 'USD', signed = false) {
  if (!Number.isFinite(n)) return '—'
  const sign = n < 0 ? '−' : signed && n > 0 ? '+' : ''
  const amount = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: c === 'USD' ? 2 : 8 })
  return sign + (c === 'USD' ? `$${amount}` : `${amount} ${c}`)
}
export const timeText = (time: number) => new Date(time * 1000).toISOString().slice(11, 19)
export const percent = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`
export const change = (q?: Quote) => q?.reference ? (q.price / q.reference - 1) * 100 : undefined
export const message = (e: unknown) => e instanceof Error ? e.message : 'Unexpected response. Please try again.'
export function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(reason)
}
