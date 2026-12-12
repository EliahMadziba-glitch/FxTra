import type { Bar, Instrument, Side, Strategy } from './model'
import { round } from './model'
import { ema, roundToTick } from './series'

export type Bias = Side | 'wait'
export interface Evidence { title: string; bias: Bias; detail: string }
export interface Signal {
  symbol: string
  side: Bias
  score: number
  time: number
  entry: number
  atr: number
  sl: number
  tp: number
  strategy: Strategy
  evidence: Evidence[]
}
const bias = (x: number): Bias => x > 0 ? 'buy' : x < 0 ? 'sell' : 'wait'
const highest = (bars: Bar[]) => Math.max(...bars.map(b => b.high))
const lowest = (bars: Bar[]) => Math.min(...bars.map(b => b.low))
function momentum(bars: Bar[]) {
  let up = 0, down = 0, range = 0
  for (let i = 1; i < bars.length; i++) {
    const {high, low, close} = bars[i], prev = bars[i - 1].close
    // Wilder smoothing seeded with the first 14 observations.
    const n = Math.min(i, 14)
    range += (Math.max(high - low, Math.abs(high - prev), Math.abs(low - prev)) - range) / n
    up += (Math.max(close - prev, 0) - up) / n
    down += (Math.max(prev - close, 0) - down) / n
  }
  return {atr: range, rsi: up + down ? 100 * up / (up + down) : 50}
}

function structure(bars: Bar[]) {
  let sweep = 0, breakOut = 0, gap = 0
  for (let i = bars.length - 6; i < bars.length; i++) {
    const window = bars.slice(i - 12, i), h = highest(window), l = lowest(window)
    const b = bars[i], first = bars[i - 2]
    if (b.low < l && b.close > l) sweep = 1
    if (b.high > h && b.close < h) sweep = -1
    if (b.close > h) breakOut = 1
    if (b.close < l) breakOut = -1
    // Three-candle imbalance, ignoring gaps already filled by a subsequent wick.
    if (b.low > first.high && lowest(bars.slice(i)) > first.high) gap = 1
    if (b.high < first.low && highest(bars.slice(i)) < first.low) gap = -1
  }
  return {sweep, breakOut, gap}
}

/** The last bar is forming and is deliberately excluded. The score measures
 * agreement between rules, NOT a backtested probability of profit. */
export function analyse(s: Instrument, series: Bar[] | undefined, frame: number, strategy: Strategy): Signal | undefined {
  if (!series || series.length < 61) return
  const bars = series.slice(-151, -1)
  const prices = bars.map(b => b.close), n = bars.length - 1, last = bars[n]
  const fast = ema(prices, 9), slow = ema(prices, 21), filter = ema(prices, 50)
  const {atr, rsi} = momentum(bars)
  const {sweep, breakOut, gap} = structure(bars)
  const trend = fast[n] > slow[n] && slow[n] > slow[n - 3] && last.close > filter[n] ? 1 :
    fast[n] < slow[n] && slow[n] < slow[n - 3] && last.close < filter[n] ? -1 : 0
  const push = rsi >= 52 && rsi <= 72 ? 1 : rsi <= 48 && rsi >= 28 ? -1 : 0
  const pullback = lowest(bars.slice(-4)) <= fast[n] && last.close > fast[n] && last.close > last.open ? 1 :
    highest(bars.slice(-4)) >= fast[n] && last.close < fast[n] && last.close < last.open ? -1 : 0
  const scalp = trend * 43 + push * 24 + pullback * 33
  const smc = breakOut * 44 + gap * 22 + sweep * 34
  const combined = strategy === 'Scalping' ? scalp : strategy === 'Smart Money' ? smc : .55 * scalp + .45 * smc
  const score = Math.min(100, Math.round(Math.abs(combined)))
  const side = atr < s.tickSize || score < 38 || (strategy === 'Scalping' && !trend) ? 'wait' : bias(combined)
  const direction = side === 'buy' ? 1 : -1
  const extreme = side === 'buy' ? lowest(bars.slice(-5)) : highest(bars.slice(-5))
  const distance = Math.max(1.35 * atr, Math.abs(last.close - extreme) + .2 * atr)
  const evidence: Evidence[] = []
  if (strategy !== 'Smart Money') evidence.push(
    { title: 'EMA trend', bias: bias(trend), detail: '9/21 alignment, 21 slope and 50-period trend filter' },
    { title: `RSI (14) · ${round(rsi, 1)}`, bias: bias(push), detail: 'Momentum outside the neutral band, excluding extremes' },
    { title: 'Pullback', bias: bias(pullback), detail: 'Test and rejection of the fast EMA in the last four bars' },
  )
  if (strategy !== 'Scalping') evidence.push(
    { title: 'Break of structure', bias: bias(breakOut), detail: 'Close beyond the previous 12-bar range' },
    { title: 'Liquidity sweep', bias: bias(sweep), detail: 'Wick through a prior extreme followed by a close back inside' },
    { title: 'Fair value gap', bias: bias(gap), detail: 'Unfilled three-candle price imbalance' },
  )
  return { symbol: s.id, side, score, time: last.time + frame, entry: last.close, atr, strategy, evidence,
    sl: roundToTick(last.close - direction * distance, s), tp: roundToTick(last.close + direction * distance * 1.8, s) }
}
