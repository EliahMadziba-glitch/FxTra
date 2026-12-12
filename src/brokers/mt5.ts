import { check, message, now, type Book, type Instrument, type Order, type Position, type Preview } from '../core/model'
import type { Broker, Update } from './broker'

// The Windows bridge serves the production build itself. No remote bridge URL,
// terminal password, CORS exception or internet-exposed MT5 endpoint is needed.
export const localOrigin = () => ['127.0.0.1','localhost','[::1]'].includes(location.hostname)
export class Mt5Broker implements Broker {
  private key: string
  private timer?: ReturnType<typeof setInterval>
  private version = 0
  private ids: string[] = []
  private frame = 300
  private emit!: (data:Update) => void
  private offline!: (reason:string) => void
  private pending = false
  private lastHistory = 0
  constructor(key:string) { this.key = key.trim() }

  private async post<T>(action: string, payload: object = {}): Promise<T> {
    check(localOrigin() && this.key, 'Open the local FxTra MT5 bridge on your terminal computer.')
    const res = await fetch('/api/mt5', {method:'POST', credentials:'omit', redirect:'error', cache:'no-store',
      headers:{'Content-Type':'application/json',Authorization:`Bearer ${this.key}`}, body:JSON.stringify({action,...payload}), signal:AbortSignal.timeout(12000)})
    check(res.headers.get('Content-Type')?.includes('application/json'), 'Run the Windows bridge and open the address it prints.')
    const response = await res.json()
    check(res.ok && !response.error, response.error ?? 'The MT5 bridge rejected this request.')
    return response
  }
  async start(emit:(data:Update) => void, offline:(reason:string) => void) {
    this.emit = emit; this.offline = offline
    const data = await this.post<{markets:Instrument[];book:Book}>('connect')
    check(data.markets?.length && data.book.account.source === 'mt5', 'No tradable MT5 instruments were returned.')
    this.timer = setInterval(() => void this.poll(), 1500)
    return data
  }
  watch(ids:string[], frame:number) {
    this.ids = ids; this.frame = frame; this.version++; this.lastHistory = 0
    void this.poll()
  }
  private async poll() {
    if (!this.ids.length || this.pending || !this.key) return
    this.pending = true
    const v = this.version
    const history = now() - this.lastHistory > 30
    try {
      const data = await this.post<Update>('snapshot',{ids:this.ids,frame:this.frame,history})
      if (v !== this.version) return
      this.emit(data)
      if (history && data.series) this.lastHistory = now()
    } catch (e) { if (v === this.version) this.offline(message(e)) }
    finally { this.pending = false }
  }
  async preview(order:Order): Promise<Preview> {
    const data = await this.post<{margin:number;risk?:number;entry:number}>('preview',{order})
    return {order:{...order,entry:data.entry},quoted:now(),margin:data.margin,risk:data.risk}
  }
  private async deal(action:string, payload:object) {
    const result = await this.post<{id:string;book:Book}>(action,{...payload,requestId:crypto.randomUUID()})
    this.version++ // Do not let a pre-fill poll overwrite the result.
    this.emit({book:result.book})
    return result.id
  }
  execute(preview:Preview) { return this.deal('execute',{order:preview.order}) }
  async closePosition(p:Position) {
    await this.deal('close',{id:p.id,status:p.status,symbol:p.symbol,volume:p.size,side:p.side})
  }
  dispose() {clearInterval(this.timer); this.version++; this.key = ''}
}
