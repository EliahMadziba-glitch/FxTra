import type { Broker, Update } from './brokers/broker'
import { availableFamilies, contractDefaults, family, initialTicket } from './core/contracts'
import { paperMarkets } from './core/markets'
import { check, defaultRisk, frames, message, now, round, type Book, type ContractSpec, type Instrument,
  type Order, type Platform, type Preview, type Quotes, type RiskSettings, type Series, type Side, type Ticket } from './core/model'
import { buildOrder, priceFresh, riskError } from './core/orders'
import { nextPracticeQuote, practiceBars, practiceQuotes, withTick } from './core/series'
import { analyse, type Signal } from './core/signals'
import { advancePaper, closePaper, openPaper, paperBook, paperPreview } from './core/simulator'

export type Page = 'Terminal' | 'Signals' | 'Bots' | 'Portfolio'
export type Tab = 'Signal feed' | 'Positions' | 'History' | 'Bot log'
export type Overlay = 'markets' | 'connect' | 'account' | 'notifications' | 'settings' | 'help' | 'bot' | 'reset'
  | {type:'order';preview:Preview} | {type:'close';id:string} | {type:'signal';symbol:string}
export interface LogEntry {time:number; text:string; kind:'bot'|'trade'|'info'|'error'}
interface Session {
  started: number
  equity: number
  trades: number
  lastOrder: number
  lastBar: number
  status: string
}
export interface DeskState {
  time: number
  page: Page
  tab: Tab
  portfolioTab: 'Positions' | 'History'
  connectPlatform?: Platform
  markets: Instrument[]
  instrument: Instrument
  frame: number
  quotes: Quotes
  series: Series
  signals: Record<string,Signal>
  specs?: ContractSpec[]
  specsError?: string
  ticket: Ticket
  book: Book
  risk: RiskSettings
  favorites: string[]
  online: boolean
  busy: boolean
  bot?: Session
  overlay?: Overlay
  logs: LogEntry[]
  unread: number
  toast?: {text:string; error:boolean}
}

function save(key:string, value:unknown, tab = false) {
  try { (tab ? sessionStorage : localStorage).setItem(`fxtra.${key}`,JSON.stringify(value)) } catch { /* Storage is optional. */ }
}
function load<T>(key:string, fallback:T, tab = false): T {
  try {return JSON.parse((tab ? sessionStorage : localStorage).getItem(`fxtra.${key}`) || 'null') ?? fallback} catch {return fallback}
}
function restorePaper(): Book {
  const b = load<Book | undefined>('practice', undefined, true)
  if (b?.account?.source === 'paper' && Number.isFinite(b.account.balance) && Array.isArray(b.history) && Array.isArray(b.positions) &&
      b.positions.every(p => paperMarkets.some(s => s.id === p.symbol) && (!p.option || p.path))) return b
  return paperBook()
}
function practice(frame:number, time:number, book:Book) {
  const quotes = practiceQuotes(time, Object.fromEntries(book.positions.filter(p => p.status === 'open').map(p => [p.symbol,p.price])))
  const series = paperSeries(quotes,frame)
  return {markets:paperMarkets, instrument:paperMarkets[0], quotes, series, book}
}
function paperSeries(quotes:Quotes,frame:number) {
  return Object.fromEntries(paperMarkets.map(s => [s.id,practiceBars(s,quotes[s.id],frame)]))
}
function scan(state: Pick<DeskState,'markets'|'frame'|'series'|'risk'>) {
  const signals: Record<string,Signal> = {}
  for (const s of state.markets) {
    const sig = analyse(s,state.series[s.id],state.frame,state.risk.strategy)
    if (sig && !s.closed) signals[s.id] = sig
  }
  return signals
}
export function riskRemaining(s: DeskState) {
  if (!s.bot) return
  const loss = Math.max(0,s.bot.equity - s.book.account.equity)
  return Math.floor((s.bot.equity * s.risk.lossPct / 100 - loss) * 100) / 100
}
export function orderFor(s:DeskState, side:Side): Order {
  check(s.online, 'Reconnect before trading.')
  check(!s.specsError && (s.book.account.source === 'paper' || s.ticket.platform !== 'Options' || s.specs), s.specsError ?? 'Loading available contracts.')
  return buildOrder({account:s.book.account, instrument:s.instrument, quote:s.quotes[s.instrument.id], time:now(),
    settings:s.risk, frame:s.frame, specs:s.specs, signal:s.signals[s.instrument.id], remaining:riskRemaining(s)},s.ticket,side)
}

export class TradingDesk {
  private state: DeskState
  private listeners = new Set<() => void>()
  private broker?: Broker
  private contractRequest = 0
  private feedIds: string[] = []
  private toastTimer?: ReturnType<typeof setTimeout>
  private lastCheck = 0
  private countdown?: ReturnType<typeof setInterval>
  private serial = 0
  private run = 0
  constructor() {
    const frame = 300, time = now()
    const data = practice(frame,time,restorePaper())
    const saved = load('risk',defaultRisk)
    const risk = riskError(saved) ? defaultRisk : saved
    const favorites = load<string[]>('favorites', [])
    this.state = {time, frame, ...data, risk, favorites:Array.isArray(favorites) ? favorites : [],
      signals:scan({...data,frame,risk}), ticket:initialTicket(data.instrument,data.quotes[data.instrument.id].price),
      page:'Terminal',tab:'Signal feed',portfolioTab:'Positions',busy:false,online:true,unread:1,
      logs:[{time, text:'Paper trading is active. Prices, fills and payouts are simulated.', kind:'info'}]}
  }
  snapshot = () => this.state
  subscribe = (fn:()=>void) => {this.listeners.add(fn); return () => {this.listeners.delete(fn)}}
  private set(patch:Partial<DeskState>) {
    this.state = {...this.state, ...patch}
    this.listeners.forEach(fn => fn())
  }
  startClock() {
    if (!this.countdown) this.countdown = setInterval(() => this.tick(),1000)
    const hide = () => { if (document.hidden && this.state.bot) this.stopBot('Stopped because the tab is hidden.') }
    const unload = () => { if (this.state.bot) this.stopBot('Stopped on navigation.') }
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',unload)
    return () => { clearInterval(this.countdown); this.countdown = undefined; document.removeEventListener('visibilitychange',hide); window.removeEventListener('pagehide',unload) }
  }
  private tick() {
    const s = this.state, time = now()
    if (s.time === time) return
    if (s.book.account.source === 'paper') {
      const quotes: Quotes = {}, series: Series = {}
      for (const item of paperMarkets) {
        const q = quotes[item.id] = nextPracticeQuote(item,s.quotes[item.id],time)
        series[item.id] = withTick(s.series[item.id],q,s.frame)
      }
      const boundary = Math.floor(time / s.frame) !== Math.floor(s.time / s.frame)
      this.set({quotes,series,time,...(boundary ? {signals:scan({...s,series})} : {})})
      if (s.book.positions.length) this.updateBook(advancePaper(s.book,quotes,time))
    } else this.set({time})
    if (this.state.bot) void this.evaluate()
  }
  show(overlay?:Overlay) {
    if (this.state.busy) return
    this.set({overlay, connectPlatform:undefined, ...(overlay === 'notifications' ? {unread:0} : {})})
  }
  navigate(page:Page, tab?:Tab) {
    this.set({page,overlay:undefined})
    if (tab) this.setTab(tab)
  }
  setTab(tab:Tab) {
    if(this.state.page==='Portfolio' && (tab==='Positions'||tab==='History')) this.set({portfolioTab:tab})
    else this.set({tab})
  }
  notify(text:string,error = false) {
    clearTimeout(this.toastTimer)
    this.set({toast:{text,error}})
    this.toastTimer = setTimeout(() => this.set({toast:undefined}),error ? 5700 : 3200)
  }
  dismiss() {this.set({toast:undefined})}
  private log(text:string, kind:LogEntry['kind'], toast = true) {
    const logs = [{text,kind,time:now()},...this.state.logs].slice(0,200)
    this.set({logs,unread:this.state.overlay === 'notifications' ? 0 : this.state.unread + 1})
    if (toast) this.notify(text,kind === 'error')
  }
  favorite(id:string) {
    const list = this.state.favorites
    const favorites = list.includes(id) ? list.filter(s => s !== id) : [...list,id]
    save('favorites',favorites)
    this.set({favorites}); this.watch()
  }
  private editable() {
    if (this.state.bot) {this.notify('Stop the running bot before changing its settings or market.',true); return false}
    return !this.state.busy
  }
  changeRisk(risk:RiskSettings) {
    if (!this.editable()) return false
    const error = riskError(risk)
    if (error) {this.notify(error,true);return false}
    save('risk',risk)
    this.set({risk,signals:scan({...this.state,risk})})
    return true
  }
  updateTicket(change:Partial<Ticket>) {
    if (!this.editable()) return
    const s = this.state
    const reset = change.family ? contractDefaults(family(change.family),s.instrument,s.quotes[s.instrument.id]?.price ?? 0,s.specs) : {}
    this.set({ticket:{...s.ticket,...reset,...change}})
  }
  switchPlatform(platform:Platform) {
    if (this.state.ticket.platform === platform || !this.editable()) return
    if (this.broker) { this.set({overlay:'connect',connectPlatform:platform}); return }
    this.updateTicket({platform})
  }
  setFrame(frame:number) {
    if (frame === this.state.frame || !frames.includes(frame) || !this.editable()) return
    const series = this.broker ? {} : paperSeries(this.state.quotes,frame)
    this.set({series,frame,signals:scan({...this.state,series,frame})})
    this.watch()
  }
  select(s:Instrument, semi = false) {
    if (!this.editable()) return
    if (s.id !== this.state.instrument.id) {
      const quote = this.state.quotes[s.id]
      const {ticket:t} = this.state
      const fresh = initialTicket(s, quote?.price ?? 0)
      this.set({instrument:s, specs:undefined, specsError:undefined, ticket:{...fresh, platform:t.platform, mode:t.mode,amount:t.amount}})
      this.watch()
      void this.loadContracts()
    }
    if (semi) {
      this.updateTicket({mode:'Semi-auto'})
      this.navigate('Terminal')
    }
    this.show(undefined)
  }
  private async loadContracts() {
    const api = this.broker, id = ++this.contractRequest, s = this.state.instrument
    if (!api?.contracts) return
    try {
      const specs = await api.contracts(s.id)
      if (id !== this.contractRequest || api !== this.broker) return
      const selected = availableFamilies(specs)[0]
      check(selected, 'No supported contracts for this account and market.')
      const defaults = contractDefaults(selected,s,this.state.quotes[s.id]?.price ?? 0,specs)
      this.set({specs,specsError:undefined,ticket:{...this.state.ticket,...defaults}})
    } catch (e) {if (id === this.contractRequest && api === this.broker) this.set({specs:[],specsError:message(e)})}
  }
  watch(visible?:string[]) {
    if (visible) this.feedIds = visible
    if (!this.broker || !this.state.online) return
    const {instrument,markets,frame,favorites} = this.state
    const available = new Set(markets.map(s => s.id))
    const ids = new Set([instrument.id, ...this.feedIds.slice(0,10), ...favorites, ...markets.filter(s => !s.closed).map(s => s.id)])
    this.broker.watch([...ids].filter(id => available.has(id)).slice(0,14),frame)
  }
  private receive(data:Update) {
    const s = this.state
    if (data.warning && data.warning.startsWith(s.instrument.id + ':')) this.log(data.warning,'error')
    if (data.series || data.quotes) {
      const series = {...s.series,...data.series}, quotes = {...s.quotes}
      let rescan = !!data.series && Object.keys(data.series).length > 0
      for (const [id,q] of Object.entries(data.quotes ?? {})) {
        const bars = series[id] ?? []
        const reference = q.reference ?? quotes[id]?.reference ?? (bars.find(b => b.time >= q.time - 86400) ?? bars[0])?.open
        quotes[id] = {...q,reference}
        if (!data.series?.[id]) series[id] = withTick(bars,q,s.frame)
        if (series[id].at(-1)?.time !== bars.at(-1)?.time) rescan = true
      }
      this.set({series,quotes,...(rescan ? {signals:scan({...s,series})} : {})})
    }
    if (data.book) this.updateBook(data.book)
  }
  private updateBook(book:Book) {
    const prev = this.state.book
    if (book.account.source === 'paper') save('practice',book,true)
    this.set({book})
    for (const p of prev.positions) {
      if (!book.positions.some(v => v.id === p.id)) {
        const closed = book.history.find(v => v.id === p.id)
        this.log(`${this.name(p.symbol)} · ${closed?.reason ?? 'Position closed'}${closed ? ` · ${round(closed.profit)} ${book.account.currency}` : ''}`,'trade')
      } else if (p.status === 'pending' && book.positions.some(v => v.id === p.id && v.status === 'open')) this.log(`${this.name(p.symbol)} · Pending order filled`,'trade')
    }
  }
  private name(id:string) {return this.state.markets.find(v => v.id === id)?.name ?? id}
  async connect(broker:Broker) {
    check(this.editable(), 'Stop the bot before switching accounts.')
    this.set({busy:true})
    let lost = false
    try {
      const {markets,book} = await broker.start(data => {
        if (broker === this.broker && !lost) this.receive(data)
      }, reason => {
        lost = true
        if (broker !== this.broker) return
        this.stopBot('Bot stopped on disconnection.')
        broker.dispose()
        this.set({online:false,overlay:undefined})
        this.log(reason,'error')
      })
      check(!lost && markets.length, 'Connection lost. Reconnect to load markets.')
      const instrument = markets.find(m => !m.closed && ['R_75','EURUSD'].includes(m.id)) ?? markets.find(s => !s.closed) ?? markets[0]
      this.broker?.dispose()
      this.broker = broker
      this.feedIds = []
      const platform:Platform = book.account.source === 'mt5' ? 'MT5':'Options'
      this.set({book,markets,instrument,online:true,quotes:{},series:{},signals:{},specs:undefined,specsError:undefined,
        ticket:{...initialTicket(instrument,0),platform},overlay:undefined,page:'Terminal',tab:'Signal feed',logs:[],unread:0})
      this.log(`Connected to ${book.account.real ? 'REAL' : book.account.source === 'public' ? 'read-only' : 'demo'} ${platform}.`,'info')
      this.watch(); void this.loadContracts()
    } catch (e) { broker.dispose(); throw e }
    finally { this.set({busy:false}) }
  }
  paper(balance?:number) {
    if (!this.editable()) return
    this.broker?.dispose(); this.broker = undefined
    const book = balance == null ? restorePaper() : paperBook(balance)
    const data = practice(this.state.frame,now(),book)
    save('practice',book,true)
    this.set({...data, online:true,overlay:undefined,page:'Terminal',tab:'Signal feed',signals:scan({...this.state,...data}),
      specs:undefined,specsError:undefined,ticket:initialTicket(data.instrument,data.quotes[data.instrument.id].price),logs:[],unread:0})
    this.log('Paper trading is active. Prices, fills and payouts are simulated.','info')
  }
  private async quote(order:Order) {
    return this.broker ? this.broker.preview(order) : paperPreview(order,this.state.book,now())
  }
  async review(side:Side) {
    if (!this.editable() || this.state.ticket.mode === 'Auto') return
    this.set({busy:true})
    try {
      const preview = await this.quote(orderFor(this.state,side))
      check(this.state.online, 'Account disconnected.')
      this.set({overlay:{type:'order',preview}})
    } catch (e) { this.notify(message(e),true) }
    finally { this.set({busy:false}) }
  }
  private async submit(pr:Preview) {
    const {order:o} = pr
    const s = this.state
    check(now() - pr.quoted < 20 && s.book.account.source !== 'public', 'Refresh the quote with a trading account.')
    // Re-evaluate freshness, exposure, price levels and signal immediately before routing.
    const fresh = orderFor(s,o.side)
    check(o.symbol === fresh.symbol && o.platform === fresh.platform && o.mode === fresh.mode && o.size <= fresh.size &&
      o.sl === fresh.sl && o.tp === fresh.tp && o.kind === fresh.kind && JSON.stringify(o.option) === JSON.stringify(fresh.option),
    'The order or signal changed. Review a new quote.')
    if (o.budget != null) check(pr.risk != null && pr.risk <= fresh.budget! + 1e-7, 'Order is over budget.')
    if (this.broker) await this.broker.execute(pr)
    else this.updateBook(openPaper(s.book,paperPreview(fresh,s.book,now()),now(),`P${now()}${++this.serial}`))
    this.log(`${this.name(o.symbol)} · ${o.option?.contract_type ?? o.side.toUpperCase()} ${o.kind === 'market' ? 'submitted' : 'pending'} · ${o.mode}`,'trade')
    this.set({tab:'Positions',overlay:undefined})
  }
  async confirm(acknowledged:boolean) {
    const {overlay, busy, book, online, bot} = this.state
    if (busy || !online || typeof overlay !== 'object' || (book.account.real && !acknowledged)) return
    this.set({busy:true})
    try {
      if (overlay.type === 'order' && !bot) await this.submit(overlay.preview)
      if (overlay.type === 'close') {
        const p = book.positions.find(p => p.id === overlay.id)
        check(p?.canClose,'Position is no longer available to close.')
        if (this.broker) await this.broker.closePosition(p)
        else this.updateBook(closePaper(book,p.id,now()))
      }
    } catch (e) {this.log(message(e),'error')}
    finally {this.set({overlay:undefined,busy:false})}
  }
  startBot(settings:RiskSettings, acknowledged:boolean) {
    const s = this.state
    if (!this.editable() || s.book.account.real && !acknowledged) return
    try {
      check(s.online && s.book.account.source !== 'public', 'Connect a trading account or use paper trading.')
      check(!s.book.positions.length, 'Close all positions and pending orders before starting Auto.')
      check(s.book.account.equity > 0 && s.book.account.freeMargin > 0, 'Insufficient available balance.')
      check(!s.instrument.closed && priceFresh(s.quotes[s.instrument.id],now()), 'No fresh quote. Wait for the market to open.')
      check(s.series[s.instrument.id]?.length >= 61,'Waiting for enough price history.')
      const t = s.ticket, options = t.platform === 'Options'
      const cap = Number(options ? t.amount : t.lots)
      check(Number.isFinite(cap) && cap > 0 && (options || cap >= s.instrument.lotMin && cap <= s.instrument.lotMax),'Set a valid volume or stake cap on the ticket.')
      if (options) {
        check(family(t.family).directional, 'Select a directional options contract for Auto.')
        check(!s.specsError && (!this.broker || s.specs?.length), 'Wait for available contracts.')
      }
      if (!this.changeRisk(settings)) return
      this.run++
      this.lastCheck = 0
      this.set({ticket:{...t,mode:'Auto'},bot:{started:now(), equity:s.book.account.equity,trades:0,lastOrder:0,lastBar:0,status:'Scanning closed candles'},overlay:undefined,tab:'Bot log'})
      this.log(`${s.instrument.name} · ${settings.strategy} bot started.`,'bot')
      void this.evaluate()
    } catch (e) { this.notify(message(e),true) }
  }
  stopBot(reason = 'Bot stopped. Existing positions remain open.') {
    if (!this.state.bot) return
    this.run++
    this.set({bot:undefined})
    this.log(reason,'bot')
  }
  private botStatus(status:string) {
    const bot = this.state.bot
    if (!bot || bot.status === status) return
    this.set({bot:{...bot,status}})
    this.log(status,'bot',false)
  }
  private async evaluate() {
    const s = this.state, session = s.bot, time = now(), generation = this.run
    if (!session || s.busy) return
    if (!s.online || !priceFresh(s.quotes[s.instrument.id],time)) return this.stopBot('Stopped: stale price feed.')
    if (time - session.started >= 3600) return this.stopBot('One-hour session complete.')
    if (session.trades >= s.risk.maxTrades) return this.stopBot('Session trade limit reached.')
    if ((riskRemaining(s) ?? 0) <= 0) return this.stopBot('Session loss limit reached.')
    if (s.book.positions.length) return this.botStatus('Monitoring open positions')
    if (time - session.lastOrder < s.risk.cooldown) return this.botStatus('Cooling down before next entry')
    const sig = s.signals[s.instrument.id]
    if (!sig || sig.time === session.lastBar) return this.botStatus('Waiting for next candle')
    if (sig.side === 'wait' || sig.score < s.risk.minScore) return this.botStatus(`Waiting for ${s.risk.minScore}% strength · current ${sig.score}%`)
    if (time - this.lastCheck < 5) return
    this.lastCheck = time
    let order:Order
    try {order = orderFor(s,sig.side)} catch (e) {this.botStatus(message(e)); return}
    this.set({busy:true})
    try {
      const preview = await this.quote(order)
      if (this.run !== generation || !this.state.bot) return
      check(!this.state.book.positions.length && this.state.signals[s.instrument.id]?.time === sig.time,'Account or signal changed during price check.')
      await this.submit(preview)
      if (this.run !== generation || !this.state.bot) return
      this.set({bot:{...session,trades:session.trades + 1,lastOrder:now(),lastBar:sig.time,status:'Monitoring open positions'},tab:'Bot log'})
      this.log(`${sig.side.toUpperCase()} on ${sig.score}% agreement · ${s.instrument.name}`,'bot',false)
      if (session.trades + 1 >= s.risk.maxTrades) this.stopBot('Session trade limit reached. Existing positions remain open.')
    } catch (e) { this.stopBot(`Bot stopped: ${message(e)} Check your portfolio.`) }
    finally { this.set({busy:false}) }
  }
}
