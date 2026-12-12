import type { Bar, Instrument, Quote } from './model'
import { round } from './model'
import { paperMarkets, paperQuote, type Seed } from './markets'

const bucket = (t: number, frame: number) => t - t % frame
export function withTick(series: Bar[], q: Quote, frame: number): Bar[] {
  const time = bucket(q.time, frame), last = series.at(-1), p = q.price
  if (!last || time > last.time) return [...series.slice(-359), {
    time, open: p, close: p, high: p, low: p, ...(last?.volume == null ? {} : {volume: 1}),
  }]
  if (time < last.time) return series
  return [...series.slice(0, -1), { ...last, high: Math.max(last.high, p), low: Math.min(last.low, p),
    close: p, volume: last.volume == null ? undefined : last.volume + 1 }]
}
export function generator(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 0x100000000
  }
}
const hash = (v: string) => [...v].reduce((n, c) => Math.imul(31, n) + c.charCodeAt(0), 7)
const noise = (r: () => number) => (r() + r() + r() - 1.5) * 2

// A reproducible practice history followed by a random walk. It uses neither
// a signal nor a user's position to choose the next price.
export function practiceBars(s: Seed, q: Quote, frame: number): Bar[] {
  const r = generator(hash(s.id) + frame + 5859)
  const t = bucket(q.time, frame)
  const scale = Math.max(s.tickSize * 4, q.price * (s.category === 'Forex' ? .00021 : .0007) * Math.sqrt(frame / 300))
  const clampPrice = (p: number) => round(Math.max(p, s.tickSize * 2), s.digits)
  const closes = [q.price]
  // Alternating drift regimes give the training set ranges, pullbacks and breaks.
  let drift = -.32 * Math.sign(s.change)
  let left = 12
  for (let i = 1; i <= 320; i++) {
    if (--left === 0) { drift = (r() - .5) * 1.6; left = Math.floor(4 + r() * 16) }
    closes.push(clampPrice(closes[i - 1] + (drift + noise(r)) * scale))
  }
  const bars: Bar[] = []
  for (let i = 319; i >= 0; i--) {
    const open = closes[i + 1], close = closes[i]
    const wick = () => (Math.abs(noise(r)) * .42 + .09) * scale
    bars.push({ time: t - i * frame, open, close, high: clampPrice(Math.max(open, close) + wick()),
      low: clampPrice(Math.min(open, close) - wick()),
      volume: Math.floor((r() * .75 + .25 + Math.abs(open - close) / scale * .44) * 140),
    })
  }
  return bars
}
export function practiceQuotes(time: number, prices: Record<string, number> = {}) {
  return Object.fromEntries(paperMarkets.map(s => [s.id, paperQuote(s, prices[s.id] ?? s.base, time)]))
}
export function nextPracticeQuote(s: Seed, last: Quote, time: number) {
  const sigma = Math.max(s.tickSize, s.base * (s.category === 'Forex' ? .000017 : .000064))
  const price = Math.max(last.price + noise(Math.random) * sigma, s.tickSize * (s.spread + 1))
  return paperQuote(s, round(price, s.digits), time)
}
export function ema(values: number[], period: number) {
  const alpha = 2 / (period + 1)
  let avg = values[0]
  return values.map(v => (avg += alpha * (v - avg)))
}
export function roundToTick(price: number, s: Instrument) {
  return round(Math.round(price / s.tickSize) * s.tickSize, s.digits)
}
