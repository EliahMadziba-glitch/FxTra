import type { Broker, Update } from './broker'
import type { Account, Book, ContractSpec, Instrument, Order, Position, Preview, Proposal, Quote } from '../core/model'
import { check, message, now } from '../core/model'
import { contractSide } from '../core/contracts'
import { compactName, prettyGroup } from '../core/markets'

const base = 'https://api.derivws.com/trading/v1/options'
const publicUrl = 'wss://api.derivws.com/trading/v1/options/ws/public'
export interface Credentials {appId?: string; token: string}
export interface DerivAccount { account_id: string; currency: string; balance: number; account_type: 'demo' | 'real'; status: string }

// Only the two REST calls receive the access token. It is never passed to the socket,
// storage or an error/log event.
async function rest<T>(auth: Credentials, id?: string): Promise<T> {
  const res = await fetch(`${base}/accounts${id ? `/${encodeURIComponent(id)}/otp` : ''}`, {
    method:id ? 'POST' : 'GET', mode:'cors', credentials:'omit', redirect:'error', cache:'no-store',
    headers:{'Authorization':`Bearer ${auth.token.trim()}`, ...(auth.appId ? {'Deriv-App-ID':auth.appId.trim()} : {}), ...(id ? {'Content-Type':'application/json'} : {})},
    signal:AbortSignal.timeout(12000),
  })
  check(res.ok, `Deriv refused the ${id ? 'session' : 'account request'} (${res.status}). Check your app ID and trade permission.`)
  const json = await res.json()
  check(json.data, 'Missing response from Deriv.')
  return json.data
}
export async function getAccounts(auth: Credentials) {
  const data = await rest<DerivAccount[]>(auth)
  const active = data.filter(a => a.status === 'active' && ['demo','real'].includes(a.account_type))
  check(active.length, 'No active Options account was returned by Deriv.')
  return active.sort((a,b) => a.account_type.localeCompare(b.account_type))
}
export async function authenticatedBroker(auth: Credentials, account: DerivAccount) {
  const {url} = await rest<{url:string}>(auth, account.account_id)
  const u = new URL(url)
  check(u.origin === 'wss://api.derivws.com' && u.pathname === `/trading/v1/options/ws/${account.account_type}` && u.searchParams.has('otp'),
    'Unexpected Deriv trading endpoint or account type.')
  return new DerivBroker(url, account)
}

interface Wire { req_id?: number; subscription?: {id:string}; error?: {message:string}; [key:string]:unknown }
interface Pending { resolve: (data: Wire) => void; reject: (e: Error) => void }
export class OptionsSocket {
  private ws?: WebSocket
  private pending = new Map<number, Pending>()
  private streams = new Map<string, (data: Wire) => void>()
  private serial = 0
  private heartbeat?: ReturnType<typeof setInterval>
  private stopped = false

  connect(url: string, offline: (reason: string) => void) {
    const ws = this.ws = new WebSocket(url)
    return new Promise<void>((resolve,reject) => {
      const timer = setTimeout(() => ws.close(), 12000)
      ws.onopen = () => {
        clearTimeout(timer)
        this.heartbeat = setInterval(() => { this.request({ping:1}).catch(() => ws.close()) }, 25000)
        resolve()
      }
      ws.onmessage = event => {
        let data: Wire
        try { data = JSON.parse(event.data) } catch { return }
        const pending = this.pending.get(data.req_id ?? -1)
        if (pending) {
          if (data.error) pending.reject(new Error(data.error.message))
          else pending.resolve(data)
        } else if (data.subscription) this.streams.get(data.subscription.id)?.(data)
      }
      ws.onerror = () => ws.close()
      ws.onclose = () => {
        clearTimeout(timer)
        clearInterval(this.heartbeat)
        const error = new Error('Deriv connection closed. Reconnect and check your open contracts before retrying.')
        reject(error)
        for (const pending of this.pending.values()) pending.reject(error)
        this.streams.clear()
        if (!this.stopped) offline(error.message)
      }
    })
  }
  request<T extends object = Wire>(body: object): Promise<T> {
    const ws = this.ws
    if (!ws || ws.readyState !== 1) return Promise.reject(new Error('Deriv socket is not connected.'))
    const id = ++this.serial
    return new Promise<T>((resolve,reject) => {
      const clean = () => {this.pending.delete(id); clearTimeout(timer)}
      const timer = setTimeout(() => { clean(); reject(new Error('Broker request timed out. Check your account before retrying.')) }, 12000)
      this.pending.set(id, {resolve: data => {clean(); resolve(data as T)}, reject: e => {clean(); reject(e)}})
      try { ws.send(JSON.stringify({...body, req_id:id})) } catch (e) {clean(); reject(e)}
    })
  }
  async stream<T>(body: object, key: string, receive: (data:T) => void, fail: (reason:string) => void) {
    const initial = await this.request({...body,subscribe:1})
    const id = initial.subscription?.id
    const handle = (data: Wire) => {
      if (data.error) fail(data.error.message)
      else if (data[key]) receive(data[key] as T)
    }
    if (id) this.streams.set(id, handle)
    handle(initial)
    return () => {
      if (id && this.streams.delete(id)) void this.request({forget:id}).catch(() => {})
    }
  }
  dispose() { this.stopped = true; clearInterval(this.heartbeat); this.ws?.close() }
}

interface SymbolRow {
  underlying_symbol: string; underlying_symbol_name: string; market: string; submarket: string; pip_size: number
  exchange_is_open: number; is_trading_suspended: number
}
export function derivInstrument(row: SymbolRow): Instrument {
  const markets: Record<string,string> = {forex:'Forex', synthetic_index:'Synthetic', cryptocurrencies:'Crypto', cryptocurrency:'Crypto', indices:'Stock indices', stocks:'Stocks', commodities:'Commodities', basket_index:'Baskets'}
  const id = row.underlying_symbol, dec = +row.pip_size
  const digits = Math.max(0, Math.min(10, dec > 0 && dec < 1 ? Math.round(-Math.log10(dec)) : Math.floor(dec || 0)))
  return {id, name:compactName(row.underlying_symbol_name || id), category:markets[row.market] ?? prettyGroup(row.market), group:prettyGroup(row.submarket || row.market), digits,
    closed:!row.exchange_is_open || !!row.is_trading_suspended, lotMin:0, lotMax:0, lotStep:1, contractSize:0, valuePerUnit:0, tickSize:10 ** -digits}
}
interface ContractRow {
  contract_id: number; underlying_symbol?: string; contract_type?: string; buy_price: string | number; purchase_time?: number
  entry_spot?: string; exit_spot?: string; current_spot?: string; profit?: string; currency?: string; is_sold?: number; is_valid_to_sell?: number
  payout?: string | number; date_expiry?: number; expiry_time?: number; sell_time?: number; sell_price?: number; status?: string
  date_start?: number; tick_count?: number; tick_passed?: number
}
function position(row: ContractRow, account: Account, prior?: Position): Position {
  const symbol = row.underlying_symbol ?? prior?.symbol ?? 'Unknown', code = row.contract_type ?? prior?.option?.contract_type ?? 'Option'
  const size = +row.buy_price || prior?.size || 0
  const option: Proposal = prior?.option ?? {proposal:1, amount:size, basis:'stake', currency:account.currency, contract_type:code, underlying_symbol:symbol,
    ...(row.tick_count ? {duration:row.tick_count,duration_unit:'t'} : {})}
  return { id:String(row.contract_id), symbol, platform:'Options', mode:prior?.mode ?? 'Manual', kind:'market', side:contractSide(code), size, option,
    opened:row.purchase_time ?? row.date_start ?? prior?.opened ?? now(), price:Number(row.exit_spot || row.current_spot || prior?.price || 0),
    entry:Number(row.entry_spot || prior?.entry || 0), closed:row.sell_time, status:row.is_sold || row.sell_time ? 'closed' : 'open',
    profit:Number(row.profit ?? (row.sell_price != null ? row.sell_price - size : 0)), canClose:!!row.is_valid_to_sell,
    expires:row.date_expiry || row.expiry_time, ticks:row.tick_passed, payout:Number(row.payout) || undefined, reason:row.status }
}
interface Tick {quote: number; bid?: number; ask?: number; epoch: number}
interface Candle {epoch:number; open:number; close:number; low:number; high:number}
interface ProposalResponse {id:string; ask_price:number; payout?:number; longcode:string}

export class DerivBroker implements Broker {
  private rpc = new OptionsSocket()
  private emit!: (u: Update) => void
  private book!: Book
  private watches = new Map<string,{frame:number; cancel?:()=>void}>()
  private feeds = new Map<string,()=>void>()
  private url: string
  private account?: DerivAccount
  private offline!: (message:string) => void
  constructor(url = publicUrl, account?: DerivAccount) { this.url = url; this.account = account }

  async start(emit: (u:Update) => void, offline: (msg:string) => void) {
    this.emit = emit
    this.offline = offline
    await this.rpc.connect(this.url, offline)
    this.url = ''
    const {active_symbols} = await this.rpc.request<{active_symbols:SymbolRow[]}>({active_symbols:'full'})
    const markets = active_symbols.map(derivInstrument)
    check(markets.length, 'Deriv returned no active instruments.')
    const a = this.account
    const account: Account = {source:a ? 'deriv':'public', id:a?.account_id ?? 'Public feed', currency:a?.currency ?? 'USD',
      real:a?.account_type === 'real', balance:a?.balance ?? 0, leverage:1, freeMargin:0, equity:0}
    this.book = {account, positions:[], history:[]}
    if (a) {
      const [{portfolio}, {profit_table}] = await Promise.all([
        this.rpc.request<{portfolio:{contracts:ContractRow[]}}>({portfolio:1}),
        this.rpc.request<{profit_table:{transactions:ContractRow[]}}>({profit_table:1,limit:100,description:1,sort:'DESC'}),
      ])
      this.book.positions = portfolio.contracts.map(row => position(row, account))
      this.book.history = profit_table.transactions.filter(row => row.sell_time && row.contract_id).map(row => position(row,account))
      await this.rpc.stream<{balance:number;currency:string}>({balance:1},'balance', b => {
        if (b.currency !== account.currency || !Number.isFinite(+b.balance)) { offline('Account currency or balance changed unexpectedly. Reconnect.'); return }
        this.publish(+b.balance)
      },offline)
      for (const p of this.book.positions) this.monitor(p.id)
    }
    return {markets, book:this.book}
  }
  private publish(balance = this.book.account.balance) {
    const equity = balance + this.book.positions.reduce((sum,p) => sum + p.size + p.profit, 0)
    this.book = {...this.book,account:{...this.book.account,balance,equity,freeMargin:balance}}
    this.emit({book:this.book})
  }
  private monitor(id: string) {
    this.rpc.stream<ContractRow>({proposal_open_contract:1,contract_id:Number(id)},'proposal_open_contract', row => {
      const p = position(row,this.book.account,this.book.positions.find(p => p.id === id))
      const positions = this.book.positions.filter(v => v.id !== id)
      if (p.status === 'closed') {
        const history = [p,...this.book.history.filter(v => v.id !== id)]
        this.book = {...this.book,positions,history}
        this.feeds.get(id)?.()
        this.feeds.delete(id)
      } else this.book = {...this.book,positions:[p,...positions]}
      this.publish()
    },this.offline).then(stop => {
      if (this.book.positions.some(p => p.id === id)) this.feeds.set(id,stop)
      else stop()
    }).catch(e => this.offline(`Cannot track open contract: ${message(e)}`))
  }
  watch(ids: string[], frame: number) {
    for (const [id,entry] of this.watches) if (!ids.includes(id) || entry.frame !== frame) {
      entry.cancel?.(); this.watches.delete(id)
    }
    for (const id of ids) {
      if (this.watches.has(id)) continue
      const entry: {frame:number;cancel?:()=>void} = {frame}
      this.watches.set(id,entry)
      const current = () => this.watches.get(id) === entry
      const warning = (err: string) => { if (current()) this.emit({warning:`${id}: ${err}`}) }
      let reference: number | undefined
      this.rpc.request<{candles:Candle[]}>({ticks_history:id,style:'candles',end:'latest',count:320,granularity:frame,adjust_start_time:1}).then(({candles}) => {
        if (!current() || !candles?.length) return
        const series = candles.map(c => ({time:+c.epoch,open:+c.open,high:+c.high,low:+c.low,close:+c.close}))
        reference = series.find(c => c.time >= now() - 86400)?.open ?? series[0].open
        this.emit({series:{[id]:series}})
      }).catch(e => warning(message(e)))
      this.rpc.stream<Tick>({ticks:id},'tick', tick => {
        if (!current() || !(tick.quote > 0)) return
        const q: Quote = {price:tick.quote, bid:tick.bid ?? tick.quote, ask:tick.ask ?? tick.quote, time:tick.epoch, reference}
        this.emit({quotes:{[id]:q}})
      },warning).then(cancel => {if (current()) entry.cancel = cancel; else cancel()}).catch(e => warning(message(e)))
    }
  }
  async contracts(symbol: string) {
    const {contracts_for} = await this.rpc.request<{contracts_for:{available:ContractSpec[]}}>({contracts_for:symbol})
    return contracts_for.available
  }
  async preview(order: Order): Promise<Preview> {
    check(order.option && order.option.currency === this.book.account.currency, 'Select an Options contract in account currency.')
    const {proposal} = await this.rpc.request<{proposal:ProposalResponse}>(order.option)
    check(proposal?.id && proposal.ask_price > 0 && +proposal.ask_price <= order.size, 'Deriv did not return a price within your stake cap.')
    return {order, quoted:now(), proposalId:proposal.id, risk:+proposal.ask_price, payout:Number(proposal.payout) || undefined, terms:proposal.longcode}
  }
  async execute(pr: Preview) {
    check(this.account && pr.order.option && pr.proposalId && pr.risk && pr.risk <= pr.order.size && now() - pr.quoted < 20, 'Missing or expired authenticated proposal. Request a fresh quote.')
    const {buy} = await this.rpc.request<{buy:ContractRow & {balance_after:number}}>({buy:pr.proposalId,price:pr.risk})
    check(buy?.contract_id, 'Unconfirmed buy. Check your portfolio before trading again.')
    const p = position({...buy,underlying_symbol:pr.order.symbol,contract_type:pr.order.option.contract_type},this.book.account)
    this.book = {...this.book,positions:[{...p,mode:pr.order.mode,option:pr.order.option}, ...this.book.positions]}
    this.publish(+buy.balance_after)
    this.monitor(p.id)
    return p.id
  }
  async closePosition(p: Position) {
    check(this.account && this.book.positions.find(v => v.id === p.id)?.canClose, 'This contract cannot be sold now.')
    const {sell} = await this.rpc.request<{sell:{sold_for:number;balance_after:number}}>({sell:Number(p.id),price:0})
    check(sell, 'Unconfirmed sale. Check your portfolio.')
    if (this.book.positions.some(v => v.id === p.id)) {
      const closed: Position = {...p,status:'closed',closed:now(),profit:+sell.sold_for - p.size,canClose:false,reason:'Sold'}
      this.book = {...this.book,positions:this.book.positions.filter(v => v.id !== p.id),history:[closed,...this.book.history]}
      this.publish(+sell.balance_after)
    }
  }
  dispose() { this.watches.clear(); this.rpc.dispose() }
}
