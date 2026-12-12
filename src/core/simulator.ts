import type { Book, Instrument, Order, Position, Preview, Proposal, Quotes } from './model'
import { check, round } from './model'
import { absoluteBarrier, seconds } from './contracts'
import { paperMarkets } from './markets'
import { estimateMargin, lossAtStop } from './orders'

const markets = Object.fromEntries(paperMarkets.map(s => [s.id, s]))
export function paperBook(balance = 10000): Book {
  return { account: { id:'Practice', source:'paper', real:false, currency:'USD', balance, equity:balance, freeMargin:balance, leverage:100 }, positions:[], history:[] }
}
// Only used on simulated prices. These deliberately simple payouts are not Deriv quotes.
function practicePayout(p: Proposal) {
  const code = p.contract_type
  if (code.startsWith('MULT') || code === 'ACCU' || code.startsWith('VANILLA') || code.startsWith('TURBOS')) return
  const n = Number(p.barrier)
  const chance = code === 'DIGITMATCH' ? .1 : code === 'DIGITDIFF' ? .9 : code === 'DIGITOVER' ? (9 - n) / 10 :
    code === 'DIGITUNDER' ? n / 10 : code.startsWith('TICK') ? 1 / Number(p.duration) : .5
  return round(p.amount * .94 / chance)
}
export function paperPreview(order: Order, book: Book, time: number): Preview {
  const s = markets[order.symbol]
  return {order, quoted:time, risk:lossAtStop(s, order),
    ...(order.option ? {payout:practicePayout(order.option)} : {margin:estimateMargin(s, order.entry, order.size, book.account.leverage)})}
}
function mark(book: Book): Book {
  let margin = 0, equity = book.account.balance
  for (const p of book.positions) {
    margin += p.margin ?? 0
    equity += p.profit + (p.option ? p.size : 0)
  }
  return {...book, account:{...book.account, equity:round(equity), freeMargin:round(Math.min(book.account.balance, equity - margin))}}
}
export function openPaper(book: Book, preview: Preview, time: number, id: string): Book {
  const {order:o, payout, margin} = preview, c = o.option
  const available = book.account.freeMargin
  check(available >= (c ? o.size : margin ?? Infinity), 'Not enough available funds.')
  const p: Position = { ...o, id, opened:time, price:o.entry, status:o.kind === 'market' ? 'open' : 'pending', profit:0,
    margin, payout, canClose:!c || !c.duration || c.duration_unit !== 't',
    expires:c?.duration && c.duration_unit && c.duration_unit !== 't' ? time + c.duration * seconds[c.duration_unit] : undefined,
    ticks:c ? 0 : undefined, path:c ? {high:o.entry, low:o.entry, sum:0, run:0, prev:o.entry} : undefined }
  return mark({...book, account:{...book.account,balance:round(book.account.balance - (c ? o.size : 0))}, positions:[p,...book.positions]})
}
function close(book: Book, p: Position, reason: string, time: number): Book {
  const done: Position = {...p, status:'closed', closed:time, reason, canClose:false}
  return {...book, account:{...book.account, balance:round(book.account.balance + p.profit + (p.option ? p.size : 0))}, history:[done,...book.history].slice(0, 500)}
}
export function closePaper(book: Book, id: string, time: number) {
  const p = book.positions.find(p => p.id === id)
  check(p?.canClose, 'This position is no longer available to close.')
  return mark(close({...book, positions:book.positions.filter(p => p.id !== id)}, p, p.status === 'pending' ? 'Cancelled' : 'Manual close', time))
}

function wins(p: Position, s: Instrument) {
  const c = p.option!, {high,low,selected,sum,reset,run} = p.path!, code = c.contract_type
  const barrier = absoluteBarrier(c.barrier ?? '0', p.entry), floor = absoluteBarrier(c.barrier2 ?? '0', p.entry)
  const v = p.price, digit = Number(v.toFixed(s.digits).at(-1))
  const inside = v > floor && v < barrier, touched = barrier >= p.entry ? high >= barrier : low <= barrier
  switch (code) {
    case 'CALL': return v > p.entry
    case 'PUT': return v < p.entry
    case 'CALLE': return v >= p.entry
    case 'PUTE': return v <= p.entry
    case 'HIGHER': return v > barrier
    case 'LOWER': return v < barrier
    case 'ONETOUCH': return touched
    case 'NOTOUCH': return !touched
    case 'EXPIRYRANGE': return inside
    case 'EXPIRYMISS': return v < floor || v > barrier
    case 'EXPIRYRANGEE': return v >= floor && v <= barrier
    case 'EXPIRYMISSE': return !inside
    case 'RANGE': return high < barrier && low > floor
    case 'UPORDOWN': return high >= barrier || low <= floor
    case 'DIGITMATCH': return digit === +c.barrier!
    case 'DIGITDIFF': return digit !== +c.barrier!
    case 'DIGITEVEN': return digit % 2 === 0
    case 'DIGITODD': return digit % 2 === 1
    case 'DIGITOVER': return digit > +c.barrier!
    case 'DIGITUNDER': return digit < +c.barrier!
    case 'TICKHIGH': return selected === high
    case 'TICKLOW': return selected === low
    case 'ASIANU': return v > sum / p.ticks!
    case 'ASIAND': return v < sum / p.ticks!
    case 'RESETCALL': return v > Math.min(p.entry, reset ?? p.entry)
    case 'RESETPUT': return v < Math.max(p.entry, reset ?? p.entry)
    case 'RUNHIGH': return run === p.ticks
    case 'RUNLOW': return run === -p.ticks!
    default: throw new Error('Unknown practice contract.')
  }
}
function advanceOption(p: Position, price: number, time: number, s: Instrument) {
  const c = p.option!, path = p.path = {...p.path!}, code = c.contract_type
  const ticks = p.ticks = (p.ticks ?? 0) + 1
  p.price = price
  const byTicks = c.duration_unit === 't'
  if (code.startsWith('TICK') && ticks === 1) path.high = path.low = price
  path.high = Math.max(path.high, price)
  path.low = Math.min(path.low, price)
  path.sum += price
  if (price > path.prev && path.run >= 0) path.run++
  else if (price < path.prev && path.run <= 0) path.run--
  else path.run = NaN
  if (c.selected_tick === ticks) path.selected = price
  const progress = byTicks ? ticks / c.duration! : p.expires ? (time - p.opened) / (p.expires - p.opened) : 0
  if (!path.reset && progress >= .5) path.reset = price
  const jump = Math.abs(price / path.prev - 1)
  path.prev = price
  const side = p.side === 'buy' ? 1 : -1
  if (c.multiplier) p.profit = round(Math.max(-p.size, side * p.size * c.multiplier * (price / p.entry - 1)))
  else if (c.growth_rate) {
    const knocked = jump > .00022 - c.growth_rate * .002 || ticks >= 120
    p.profit = knocked ? -p.size : round(p.size * ((1 + c.growth_rate) ** ticks - 1))
  } else if (code.startsWith('VANILLA') || code.startsWith('TURBOS')) {
    const strike = c.barrier ? absoluteBarrier(c.barrier, p.entry) : p.entry
    p.profit = round(Math.max(-p.size, side * (price - strike) * (c.payout_per_point ?? p.size * 500 / p.entry) - p.size * progress))
  } else {
    // Approximate practice mark; use the full binary payout only at expiry.
    const won = wins(p, s)
    p.profit = round((won ? p.payout! - p.size : -p.size) * Math.min(progress, 1))
  }
  if (progress >= 1) return 'Expired'
  if (p.profit <= -p.size) return 'Knock-out'
  if (c.limit_order?.take_profit && p.profit >= c.limit_order.take_profit) return 'Take profit'
  if (c.limit_order?.stop_loss && -p.profit >= c.limit_order.stop_loss) return 'Stop loss'
}
function advanceCFD(p: Position, q: Quotes[string], time: number, s: Instrument) {
  const dir = p.side === 'buy' ? 1 : -1
  if (p.status === 'pending') {
    const fill = dir === 1 ? q.ask : q.bid
    if ((fill - p.entry) * dir * (p.kind === 'limit' ? 1 : -1) > 0) return
    p.status = 'open'
    p.entry = fill
    p.opened = time
  }
  p.price = dir === 1 ? q.bid : q.ask
  p.profit = round(dir * (p.price - p.entry) * p.size * s.valuePerUnit)
  if (p.sl && (p.price - p.sl) * dir <= 0) return 'Stop loss'
  if (p.tp && (p.price - p.tp) * dir >= 0) return 'Take profit'
}
export function advancePaper(book: Book, quotes: Quotes, time: number) {
  let next: Book = {...book, positions:[]}
  for (const original of book.positions) {
    const p = {...original}, q = quotes[p.symbol], s = markets[p.symbol]
    const reason = p.option ? advanceOption(p, q.price, time, s) : advanceCFD(p, q, time, s)
    if (reason) next = close(next, p, reason, time)
    else next.positions.push(p)
  }
  return mark(next)
}
