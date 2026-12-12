import type { Instrument, Quote } from './model'
import { round } from './model'

export const categories = ['Forex', 'Synthetic', 'Crypto', 'Commodities', 'Stock indices', 'Stocks', 'ETFs', 'Baskets']
export const prettyGroup = (group: string) => group.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
export const compactName = (name: string) => name.replace(/ Index$/, '')
export const matchMarket = (s: Instrument, search: string) => {
  const normalize = (v: string) => v.replace(/[\s/_-]/g, '').toLowerCase()
  return normalize([s.name, s.id, s.group, s.category].join(' ')).includes(normalize(search))
}

// Illustrative seeds, not current prices or a list of broker entitlements. Neither live
// adapter falls back to these symbols, contract specifications or quotes.
export interface Seed extends Instrument { base: number; change: number; spread: number }
const list: Seed[] = []
function add(id: string, name: string, category: string, group: string, base: number, digits: number,
    change = round(Math.sin(list.length * 7) * 1.5), contractSize = 1, spread = 5, conversion = 1, lotMin = 0.01) {
  list.push({id, name, category, group, digits, base, change, spread, lotMin, lotStep: 0.01, lotMax: 100,
    contractSize, valuePerUnit: contractSize * conversion, tickSize: 10 ** -digits})
}
const forex: Record<string, number> = {
  USD: 1, EUR: 1.08432, GBP: 1.26784, JPY: 1 / 154.382, AUD: 0.65812, NZD: 0.60215,
  CAD: 1 / 1.36425, CHF: 1 / 0.90125, SGD: .74156, ZAR: .05491, PLN: .25, MXN: .05287,
  NOK: .0931, SEK: .09418, TRY: .0308, HKD: .12793, CNH: .1392, DKK: .1452, HUF: .00262,
}
function pair(code: string, move?: number) {
  const l = code.slice(0, 3), r = code.slice(3), digits = r === 'JPY' || r === 'HUF' ? 3 : 5
  const group = !['EUR','USD','GBP','AUD','JPY','CAD','NZD','CHF'].includes(r) ? 'Exotic pairs' : code.includes('USD') ? 'Major pairs' : 'Minor pairs'
  add(`frx${code}`, `${l}/${r}`, 'Forex', group, round(forex[l] / forex[r], digits), digits, move, 100000, 8, forex[r])
}
function synth(id: string, name: string, group: string, base: number, move?: number, min?: number) {
  add(id, name, 'Synthetic', group, base, 2, move, 1, 12, 1, min)
}
pair('EURUSD', .34)
pair('GBPUSD', -.18)
pair('USDJPY', .46)
add('frxXAUUSD', 'XAU/USD', 'Commodities', 'Metals', 2342.58, 2, .82, 100, 24)
add('cryBTCUSD', 'BTC/USD', 'Crypto', 'Cryptocurrencies', 67432.16, 2, -1.24, 1, 850)
synth('R_75', 'Volatility 75', 'Volatility indices', 46218.37, 1.56)
synth('BOOM1000', 'Boom 1000', 'Crash/Boom', 13527.42, .62, .2)
synth('CRASH500', 'Crash 500', 'Crash/Boom', 5371.25, -.87, .2)
add('cryETHUSD', 'ETH/USD', 'Crypto', 'Cryptocurrencies', 3547.12, 2, 1.18, 1, 120)
pair('AUDUSD', -.26)
add('OTC_NDX', 'US Tech 100', 'Stock indices', 'American indices', 18645.78, 2, .56, 1, 75)
synth('R_100', 'Volatility 100', 'Volatility indices', 1128.31, -.42)
pair('USDCAD', .32)
pair('USDCHF', -.12)
for (const code of `NZDUSD EURGBP EURJPY GBPAUD GBPJPY EURAUD AUDJPY CADJPY AUDCAD AUDCHF AUDNZD CADCHF CHFJPY EURCAD EURCHF EURNZD GBPCAD GBPCHF GBPNZD NZDCAD NZDCHF NZDJPY USDSGD USDMXN USDPLN USDZAR USDNOK USDSEK USDTRY USDHKD USDCNH USDDKK USDHUF EURPLN EURNOK EURSEK EURTRY EURSGD EURZAR GBPZAR GBPSGD`.split(' ')) pair(code)
for (const n of [10, 15, 25, 30, 50, 75, 90, 100, 150, 250]) {
  if ([10,25,50].includes(n)) synth('R_' + n, `Volatility ${n}`, 'Volatility indices', 3000 + 4.3 * n)
  synth(`1HZ${n}V`, `Volatility ${n} (1s)`, 'Volatility 1s', 2114 + 21.36 * n)
}
for (const n of [50, 100, 150, 200, 300, 500, 600, 900, 1000]) {
  if (n !== 1000) synth('BOOM' + n, `Boom ${n}`, 'Crash/Boom', 3500 + n * 9.2, undefined, .2)
  if (n !== 500) synth('CRASH' + n, `Crash ${n}`, 'Crash/Boom', 2211 + n * 6.43, undefined, .2)
}
for (const n of [10, 25, 50, 75, 100]) synth('JD' + n, `Jump ${n}`, 'Jump indices', 6100 + n * 133.17)
for (const n of [100, 200, 300, 400, 500]) synth(`STEP${n}`, n === 100 ? 'Step Index' : `Step ${n}`, 'Step indices', 10605 + n)
for (const n of [100, 200]) synth(`RB${n}`, `Range Break ${n}`, 'Range break', 1694 + n)
for (const n of [10, 20, 30]) synth(`DSI${n}`, `Drift Switch ${n}`, 'Drift switch', 1485 + n)
for (const dir of ['Up', 'Down']) {
  for (const n of [10, 15, 25]) synth(`DEX${dir}${n}`, `DEX ${n} ${dir}`, 'DEX indices', 5100 + n)
  for (const n of [80, 90]) synth(`SS${dir}${n}`, `Skew Step ${dir} ${n}`, 'Skew step', 2600 + n)
  synth(`TREK${dir}`, `Trek ${dir}`, 'Trek', 1136)
}
for (const n of [2,3,4]) synth(`MS${n}`, `Multi Step ${n}`, 'Multi step', 8104 + n)
for (const name of ['Bull', 'Bear']) synth('RD' + name.toUpperCase(), `${name} Market`, 'Daily reset', 1005)
for (const cur of ['EUR', 'GBP', 'USD', 'AUD', 'Gold']) add('BASKET' + cur, `${cur} Basket`, 'Baskets', 'Basket indices', 106.245, 3, undefined, 100)
for (const [name, value] of Object.entries({LTC: 81.22, XRP: .56185, SOL: 170.316, DOGE: .1549, ADA: .45, BCH: 481.26, BNB: 620.86, DOT: 6.94, AVAX: 36.31, LINK: 15.42, TRX: .13, XLM: .1062})) {
  add(`cry${name}USD`, name + '/USD', 'Crypto', 'Cryptocurrencies', value, value < 10 ? 5 : 3)
}
for (const [name, value] of Object.entries({XAG: 30.142, XPD: 995.73, XPT: 1035.12, XCU: 4.29, 'Brent Oil': 83.56, 'US Oil': 78.84, 'Natural Gas': 2.452})) {
  add(`frx${name}USD`, name + '/USD', 'Commodities', name.startsWith('X') ? 'Metals' : 'Energy', value, 3, undefined, 100)
}
for (const [name, value] of Object.entries({'US 500': 5320.57, 'Wall Street 30': 39042.13, 'Germany 40': 18784, 'UK 100': 8290.43, 'Japan 225': 38829.44, 'France 40': 8132.49, 'Australia 200': 7851, 'Euro 50': 5035, 'Hong Kong 50': 18316, 'Spain 35': 11311, 'Swiss 20': 11998})) {
  add(name.replaceAll(' ', ''), name, 'Stock indices', 'Equity indices', value, 2)
}
for (const [name, value] of Object.entries({Apple: 188.24, Amazon: 183.11, Alphabet: 174.98, AMD: 164.22, Nvidia: 120.46, Tesla: 184.72, Microsoft: 425.56, Meta: 482.88, Netflix: 656, Disney: 103.4, Intel: 30.01, Pfizer: 28.56, Visa: 279, Boeing: 183.66, Alibaba: 79.28, Uber: 66.84, Walmart: 65, Nike: 94.88, PayPal: 61.24, IBM: 170.94})) {
  add(name, name, 'Stocks', 'US equities', value, 2)
}
for (const [code, price] of Object.entries({SPY: 529.35, QQQ: 456.68, IWM: 203.14, GLD: 218.88, DIA: 389.3, ARKK: 44.68})) add(code, code, 'ETFs', 'Exchange traded funds', price, 2)
export const paperMarkets = list

export function paperQuote(s: Seed, price: number, time: number): Quote {
  const half = s.tickSize * s.spread / 2
  return { price, bid: round(price - half, s.digits), ask: round(price + half, s.digits), time,
    reference: s.base / (1 + s.change / 100) }
}
