import type { ContractSpec, Instrument, Proposal, Side, Ticket, Unit } from './model'
import { check, round } from './model'

export interface Family {
  name: string
  group: string
  buy: [string, string]
  sell?: [string, string]
  directional?: boolean
  field?: 'digit' | 'tick' | 'barrier' | 'range' | 'multiplier' | 'growth' | 'strike' | 'turbo'
  ticksOnly?: boolean
}
// The first value is the API enum; the second is the trading button label.
export const families: Family[] = [
  { group:'Up / Down', name:'Rise / Fall', buy:['CALL','Rise'], sell:['PUT','Fall'], directional:true },
  { group:'Up / Down', name:'Rise / Fall (allow equals)', buy:['CALLE','Rise ≥'], sell:['PUTE','Fall ≤'], directional:true },
  { group:'Up / Down', name:'Higher / Lower', buy:['HIGHER','Higher'], sell:['LOWER','Lower'], directional:true, field:'barrier' },
  { group:'Digits', name:'Matches / Differs', buy:['DIGITMATCH','Matches'], sell:['DIGITDIFF','Differs'], field:'digit', ticksOnly:true },
  { group:'Digits', name:'Over / Under', buy:['DIGITOVER','Over'], sell:['DIGITUNDER','Under'], field:'digit', ticksOnly:true },
  { group:'Digits', name:'Even / Odd', buy:['DIGITEVEN','Even'], sell:['DIGITODD','Odd'], ticksOnly:true },
  { group:'Touch', name:'Touch / No Touch', buy:['ONETOUCH','Touch'], sell:['NOTOUCH','No touch'], field:'barrier' },
  { group:'In / Out', name:'Ends In / Ends Out', buy:['EXPIRYRANGE','Ends in'], sell:['EXPIRYMISS','Ends out'], field:'range' },
  { group:'In / Out', name:'Ends In / Out (allow equals)', buy:['EXPIRYRANGEE','Ends in'], sell:['EXPIRYMISSE','Ends out'], field:'range' },
  { group:'In / Out', name:'Stays In / Goes Out', buy:['RANGE','Stays in'], sell:['UPORDOWN','Goes out'], field:'range' },
  { group:'Advanced', name:'Multipliers', buy:['MULTUP','Up'], sell:['MULTDOWN','Down'], directional:true, field:'multiplier' },
  { group:'Advanced', name:'Accumulators', buy:['ACCU','Buy'], field:'growth' },
  { group:'Advanced', name:'Vanilla', buy:['VANILLALONGCALL','Call'], sell:['VANILLALONGPUT','Put'], directional:true, field:'strike' },
  { group:'Advanced', name:'Turbos', buy:['TURBOSLONG','Up'], sell:['TURBOSSHORT','Down'], directional:true, field:'turbo' },
  { group:'Other', name:'Asians', buy:['ASIANU','Asian up'], sell:['ASIAND','Asian down'], directional:true, ticksOnly:true },
  { group:'Other', name:'High / Low Ticks', buy:['TICKHIGH','High tick'], sell:['TICKLOW','Low tick'], ticksOnly:true, field:'tick' },
  { group:'Other', name:'Reset Call / Put', buy:['RESETCALL','Reset call'], sell:['RESETPUT','Reset put'], directional:true },
  { group:'Other', name:'Only Ups / Downs', buy:['RUNHIGH','Only ups'], sell:['RUNLOW','Only downs'], ticksOnly:true, directional:true },
]
export const units: Record<Unit,string> = { t:'Ticks', s:'Seconds', m:'Minutes', h:'Hours', d:'Days' }
export const seconds = {t: 0, s: 1, m: 60, h: 3600, d: 86400}
export const hasExpiry = (f: Family) => f.field !== 'growth' && f.field !== 'multiplier'
export function family(name: string) {
  const f = families.find(f => f.name === name)
  check(f, 'Choose an available contract type.')
  return f
}
export function contractLabel(code: string) {
  for (const f of families) {
    if (f.buy[0] === code) return f.buy[1]
    if (f.sell?.[0] === code) return f.sell[1]
  }
  return code
}
export function contractSide(code: string): Side {
  return families.some(f => f.sell?.[0] === code) ? 'sell' : 'buy'
}
export function availableFamilies(specs?: ContractSpec[]) {
  return specs ? families.filter(f => specs.some(s => s.contract_type === f.buy[0] || s.contract_type === f.sell?.[0])) : families
}
export function getSpecs(f: Family, specs?: ContractSpec[], side?: Side) {
  return specs?.filter(s => side ? s.contract_type === f[side]?.[0] : s.contract_type === f.buy[0] || s.contract_type === f.sell?.[0])
}
function durationValue(text: string | undefined, tick: boolean, fallback: number) {
  const match = text?.match(/^(\d+)([tsmhd])?$/)
  if (!match) return fallback
  const unit = (match[2] || (tick ? 't' : 's')) as Unit
  return +match[1] * (seconds[unit] || 1)
}
function durationLimits(spec: ContractSpec, unit: Unit) {
  const tick = spec.expiry_type === 'tick' || spec.min_contract_duration?.endsWith('t')
  if (tick != null && tick !== (unit === 't')) return
  const scale = seconds[unit] || 1
  const min = Math.max(1, Math.ceil(durationValue(spec.min_contract_duration, unit === 't', 1) / scale))
  const max = Math.floor(durationValue(spec.max_contract_duration, unit === 't', 99999999) / scale)
  if (min <= max) return { min, max }
}
export function limits(f: Family, unit: Unit, specs?: ContractSpec[]) {
  if (specs) return specs.map(s => durationLimits(s, unit)).filter(x => x !== undefined)
  if ((f.ticksOnly && unit !== 't') || (['turbo','strike'].includes(f.field ?? '') && unit === 't')) return []
  return [{min: f.field === 'tick' ? 5 : 1, max: f.field === 'tick' ? 5 : unit === 't' ? 10 : Math.floor(365 * 86400 / seconds[unit])}]
}
export function durationUnits(f: Family, specs?: ContractSpec[]) {
  return (Object.keys(units) as Unit[]).filter(u => limits(f, u, specs).length)
}
export function contractDefaults(f: Family, s: Instrument, price: number, specs?: ContractSpec[]) {
  const choices = getSpecs(f, specs)
  const spec = choices?.[0]
  const available = durationUnits(f, choices)
  const unit = available.includes('m') ? 'm' : available[0] ?? 't'
  const range = limits(f, unit, choices)[0]
  const duration = range ? Math.min(range.max, Math.max(range.min, 5)) : 5
  const offset = Math.max(s.tickSize * 10, price * .0003).toFixed(s.digits)
  const barrier = f.field === 'strike' ? String(spec?.barrier_choices?.[0] ?? price.toFixed(s.digits)) : spec?.high_barrier ?? spec?.barrier ?? '+' + offset
  return { family:f.name, unit, duration:String(duration), barrier, low: spec?.low_barrier ?? '-' + offset,
    digit:'5', tick:'3', multiplier:String(spec?.multiplier_range?.[0] ?? 100), growth:String(spec?.growth_rate_range?.[0] ?? 0.01),
    payout:String(spec?.payout_choices?.[0] ?? 1), take:'', stop:'', cancellation:'' }
}
export function initialTicket(s: Instrument, price: number): Ticket {
  return {platform:'MT5', mode:'Manual', kind:'market', lots:Math.max(.1, s.lotMin).toFixed(2), entry:'', sl:'', tp:'', amount:'10', ...contractDefaults(families[0], s, price)}
}
export function absoluteBarrier(text: string, spot: number) {
  return /^[+-]/.test(text) ? spot + Number(text) : Number(text)
}
export function makeProposal(t: Ticket, side: Side, s: Instrument, currency: string, amount: number, spot: number, specs?: ContractSpec[]): Proposal {
  const f = family(t.family), code = f[side]?.[0], choices = getSpecs(f, specs, side)
  check(code && (!choices || choices.length), 'This contract is not available on this account and instrument.')
  check(Number.isFinite(amount) && amount > 0 && (currency !== 'USD' || round(amount) === amount), 'Enter a positive stake in account currency.')
  const p: Proposal = {proposal:1, underlying_symbol:s.id, contract_type:code, amount, basis:'stake', currency}
  if (hasExpiry(f)) {
    const duration = Number(t.duration), options = limits(f, t.unit, choices)
    check(Number.isInteger(duration) && options.some(r => duration >= r.min && duration <= r.max),
      options.length ? `Duration must be ${options.map(r => `${r.min}–${r.max}`).join(' or ')} ${units[t.unit].toLowerCase()}.` : 'That duration unit is not available for this contract.')
    p.duration = duration
    p.duration_unit = t.unit
  }
  const spec = choices?.[0]
  check((!spec?.min_stake || amount >= spec.min_stake) && (!spec?.max_stake || amount <= spec.max_stake), 'Stake is outside the contract limits.')
  if (f.field === 'digit') {
    check(/^\d$/.test(t.digit), 'Select a digit between 0 and 9.')
    check(!(code === 'DIGITOVER' && t.digit === '9') && !(code === 'DIGITUNDER' && t.digit === '0'), 'No digit can meet that prediction.')
    p.barrier = t.digit
  }
  if (f.field === 'tick') {
    check(Number.isInteger(+t.tick) && +t.tick >= 1 && +t.tick <= Number(t.duration), 'Selected tick must be inside the contract duration.')
    p.selected_tick = +t.tick
  }
  if (f.field === 'barrier' || f.field === 'range' || f.field === 'strike') {
    const valid = (v: string) => /^[+-]?\d+\.?\d*$/.test(v) && v.length <= 20 && absoluteBarrier(v, spot) > 0
    check(valid(t.barrier), 'Provide a valid barrier or strike price.')
    p.barrier = t.barrier
    if (f.field === 'range') {
      check(valid(t.low) && absoluteBarrier(t.low, spot) < absoluteBarrier(t.barrier, spot), 'Low barrier must be below high barrier.')
      p.barrier2 = t.low
    }
  }
  function positive(v: string, name: string) {
    check(Number.isFinite(+v) && +v > 0, `Enter a positive ${name}.`)
    return +v
  }
  if (f.field === 'turbo') p.payout_per_point = positive(t.payout, 'payout per point')
  if (f.field === 'growth') p.growth_rate = positive(t.growth, 'growth rate')
  if (f.field === 'multiplier') {
    p.multiplier = positive(t.multiplier, 'multiplier')
    if (t.cancellation) {
      check(!t.take && !t.stop, 'Deal cancellation cannot be combined with limit orders.')
      p.cancellation = t.cancellation
    }
    if (t.stop) p.limit_order = { stop_loss: positive(t.stop, 'stop loss') }
  }
  if (!hasExpiry(f) && t.take) p.limit_order = {...p.limit_order, take_profit: positive(t.take, 'take profit')}
  return p
}
