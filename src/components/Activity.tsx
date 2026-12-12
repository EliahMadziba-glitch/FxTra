import { useState } from 'react'
import { Activity, ArrowRight, ArrowUpRight, Bot, BriefcaseBusiness, Check, ChevronRight, CircleAlert, ClipboardList, Download, History, Inbox, ListFilter, Radio, Search, SlidersHorizontal } from 'lucide-react'
import type { DeskState, LogEntry, Tab } from '../desk'
import { matchMarket } from '../core/markets'
import { contractLabel } from '../core/contracts'
import { formatPrice, frameLabel, frames, money, strategies, timeText, type Instrument, type Position, type Strategy } from '../core/model'
import type { Signal } from '../core/signals'
import { marketCategories } from './Markets'
import { SymbolIcon } from './SymbolIcon'
import { desk, Empty, IconButton, Select, SideTag, Strength } from './ui'

function Stats({items}:{items:[string,string,string?][]}) {
  return <div className="stats">{items.map(([title,value,color])=><div key={title}><span>{title}</span><b className={color}>{value}</b></div>)}</div>
}
const signalOpen = (symbol:string) => desk.show({type:'signal',symbol})
export function Analysis({s,instrument}:{s:DeskState;instrument:Instrument}) {
  const sig = s.signals[instrument.id], quote=s.quotes[instrument.id]
  const enter = !!sig && sig.side!=='wait'
  return <div className="analysis">
    <div className="instrument-heading"><SymbolIcon size={37} s={instrument}/><div><h2>{instrument.name}</h2><p>{frameLabel(s.frame)} · {s.risk.strategy}</p></div><span className="grow"/><SideTag side={sig?.side ?? 'wait'}/></div>
    {sig ? <>
      <div className="strength-info"><span>Signal strength</span><Strength score={sig.score}/></div>
      <Stats items={[[`Close · ${timeText(sig.time).slice(0,5)}`,formatPrice(sig.entry,instrument)],['Stop loss',enter?formatPrice(sig.sl,instrument):'—','negative'],['Take profit',enter?formatPrice(sig.tp,instrument):'—','positive']]}/>
      <div className="evidence">{sig.evidence.map(e=><div className="check-row" key={e.title}>
        <div><b>{e.title}</b><small>{e.detail}</small></div><SideTag side={e.bias}/>
      </div>)}</div>
      <p className="fine-print">ATR (14) {formatPrice(sig.atr,instrument)} · Strength measures agreement between rules, not the probability of profit. SL and TP apply to MT5 only. {instrument.category==='Synthetic'?'Synthetic prices are generated, not evidence of institutional orders.':''}</p>
    </> : <p className="fine-print">{instrument.closed?'This market is closed.':'Open the instrument and wait for at least 60 complete bars.'}</p>}
    <button className="btn primary fill" disabled={!!s.bot} onClick={()=>{desk.select(instrument,enter);desk.navigate('Terminal')}}>
      {s.bot?'Stop the bot to switch':enter?'Use signal in Semi-auto':'View chart'} <ArrowRight size={16}/>
    </button>
    {enter && <small className="analysis-foot">{quote?`Current price ${formatPrice(quote.price,instrument)} · `:''}Your confirmation is required</small>}
  </div>
}
function SignalTable({s,all=false,category='All',direction='all',query=''}:{s:DeskState;all?:boolean;category?:string;direction?:string;query?:string}) {
  const allowed = (sig:Signal) => direction==='all' ? all || sig.side!=='wait' : sig.side===direction
  const rows = s.markets.filter(m=> s.signals[m.id] && allowed(s.signals[m.id]) && (category==='All' || category===m.category) && (!query || matchMarket(m,query)))
  if (all) rows.sort((a,b)=>s.signals[b.id].score-s.signals[a.id].score)
  else {
    const index=rows.indexOf(s.instrument)
    if (index>0) rows.unshift(...rows.splice(index,1))
    rows.splice(14)
  }
  if (!rows.length) return <Empty icon={<Radio size={23}/>}>No signals match. Choose a different market or interval.</Empty>
  return <table className="signals-table"><thead><tr>
    <th>Instrument</th><th>Signal</th><th>Entry price</th><th>Strength</th>{all && <><th>Stop loss</th><th>Take profit</th></>}<th className="signal-time">Time</th><th aria-label="Action"/>
  </tr></thead><tbody>{rows.map(m=>{
    const sig=s.signals[m.id]
    return <tr key={m.id} onClick={()=>signalOpen(m.id)}>
      <td><span className="asset"><SymbolIcon s={m} size={24}/><b>{m.name}</b></span></td>
      <td><SideTag side={sig.side}/></td>
      <td>{formatPrice(sig.entry,m)}</td>
      <td><Strength score={sig.score}/></td>
      {all && <><td>{sig.side==='wait'?'—':formatPrice(sig.sl,m)}</td><td>{sig.side==='wait'?'—':formatPrice(sig.tp,m)}</td></>}
      <td className="muted signal-time">{timeText(sig.time)}</td>
      <td><IconButton title={`Review ${m.name} signal`}><ChevronRight size={16}/></IconButton></td>
    </tr>
  })}</tbody></table>
}
function describe(p:Position) {
  return p.option ? contractLabel(p.option.contract_type) : `${p.side==='buy'?'Buy':'Sell'}${p.kind!=='market' && p.status==='pending'?` ${p.kind}`:''}`
}
export function remaining(p:Position, time:number) {
  if (p.expires) {
    const d=Math.max(0,p.expires-time)
    return `${d>=3600?`${Math.floor(d/3600)}h `:''}${d>=60?`${Math.floor(d/60)%60}m `:''}${d%60}s`
  }
  if (p.option?.duration_unit==='t') return `${p.ticks ?? 0}/${p.option.duration} ticks`
  return 'Open-ended'
}
export function Positions({s,history=false,all=false}:{s:DeskState;history?:boolean;all?:boolean}) {
  const entries = history?s.book.history:s.book.positions, currency=s.book.account.currency
  if (!entries.length) return <Empty icon={history?<History size={23}/>:<BriefcaseBusiness size={23}/>}>
    {history?'No closed trades yet.':'No open positions or pending orders.'} {all && <button className="text-btn" onClick={()=>desk.navigate('Terminal')}>Go to terminal</button>}
  </Empty>
  return <table className="positions"><thead><tr><th>Instrument</th><th>Trade</th><th>Size</th><th>Entry</th>{all && <><th>{history?'Exit':'Price'}</th><th>{history?'Reason':'SL / TP or expiry'}</th></>}<th>P&amp;L</th><th>{history?'Closed':'Action'}</th></tr></thead>
    <tbody>{entries.map(p=>{
      const m=s.markets.find(i=>i.id===p.symbol)
      return <tr key={p.id}>
        <td><span className="asset"><SymbolIcon s={m} size={23}/><span><b>{m?.name ?? p.symbol}</b>{all && <small>#{p.id}</small>}</span></span></td>
        <td><span className={p.side==='sell'?'negative':'positive'}>{describe(p)}</span>{!history && <small>{p.status==='pending'?'Pending':p.option?remaining(p,s.time):'MT5'}</small>}</td>
        <td>{p.option ? money(p.size,currency):`${p.size} lot${p.size!==1?'s':''}`}</td><td>{formatPrice(p.entry,m)}</td>
        {all && <><td>{formatPrice(p.price,m)}</td><td>{history?p.reason:p.option?remaining(p,s.time):`${formatPrice(p.sl,m)} / ${formatPrice(p.tp,m)}`}</td></>}
        <td className={p.profit>0?'positive':p.profit<0?'negative':''}>{p.status==='pending'?'—':money(p.profit,currency,true)}</td>
        <td>{history?<><span>{timeText(p.closed ?? p.opened)}</span>{all && <small>{new Date((p.closed??p.opened)*1000).toISOString().slice(0,10)}</small>}</>:
          p.canClose?<button className="small-action" disabled={!s.online} onClick={()=>desk.show({type:'close',id:p.id})}>{p.status==='pending'?'Cancel':p.option?'Sell':'Close'}</button>:<span className="muted">Hold</span>}</td>
      </tr>
    })}</tbody>
  </table>
}
export function Logs({logs}:{logs:LogEntry[]}) {
  if (!logs.length) return <Empty icon={<Inbox size={22}/>}>There are no updates yet.</Empty>
  const icons = {error:CircleAlert,trade:Check,bot:Bot,info:Activity}
  return <div className="logs">{logs.map((l,i)=>{const Icon=icons[l.kind];return <div key={i} className={l.kind}><Icon size={16}/><span>{l.text}</span><time>{timeText(l.time)}</time></div>})}</div>
}
const tabs:Tab[]=['Signal feed','Positions','History','Bot log']
export function ActivityPanel({s}:{s:DeskState}) {
  const jump = () => desk.navigate(s.tab==='Signal feed'?'Signals':s.tab==='Bot log'?'Bots':'Portfolio',s.tab)
  return <section className="panel activity-panel">
    <div className="activity-tabs">
      {tabs.map(t=><button key={t} className={s.tab===t?'selected':''} onClick={()=>desk.setTab(t)}>
        {t==='Signal feed' && <Radio size={16}/>} {t}{t==='Positions' && <span className="count">{s.book.positions.length}</span>}
      </button>)}
      <span className="grow"/><button className="view-all" title="View all" onClick={jump}><span>View all</span><ArrowUpRight size={15}/></button>
    </div>
    <div className="table-scroll" key={s.tab}>
      {s.tab==='Signal feed'?<SignalTable s={s}/>:s.tab==='Bot log'?<Logs logs={s.logs.filter(l=>l.kind!=='info')}/>:<Positions s={s} history={s.tab==='History'}/>}
    </div>
  </section>
}
export function SignalsPage({s}:{s:DeskState}) {
  const [query,setQuery]=useState(''), [category,setCategory]=useState('All'), [direction,setDirection]=useState('all')
  const n=Object.values(s.signals)
  const count = (dir:string) => String(n.filter(sig=>sig.side===dir).length)
  const active=s.markets.find(m=>m.id===s.instrument.id)!
  return <div className="workspace-page">
    <div className="page-title"><div><h1>Signals</h1><p>Closed-candle scanner · {s.book.account.source==='paper'?'Simulated prices':'Streaming watchlist'} · UTC</p></div>
      <button className="btn neutral" onClick={()=>desk.show('settings')}><SlidersHorizontal size={17}/>Strategy settings</button>
    </div>
    <div className="page-grid">
      <section className="panel table-panel scanner">
        <Stats items={[["Markets scanned",String(n.length)],['Buy',count('buy'),'positive'],['Sell',count('sell'),'negative'],['Wait',count('wait')]]}/>
        <div className="filters">
          <div className="search"><Search size={16}/><input type="search" placeholder="Search signals" aria-label="Search signals" value={query} onChange={e=>setQuery(e.target.value)}/></div>
          <Select aria-label="Market category" value={category} onChange={e=>setCategory(e.target.value)}>{marketCategories(s.markets).map(c=><option key={c} value={c}>{c==='All'?'All markets':c}</option>)}</Select>
          <Select aria-label="Signal side" value={direction} onChange={e=>setDirection(e.target.value)}><option value="all">All signals</option><option value="buy">Buy</option><option value="sell">Sell</option><option value="wait">Wait</option></Select>
          <Select aria-label="Scan timeframe" value={s.frame} onChange={e=>desk.setFrame(+e.target.value)}>{frames.map(v=><option value={v} key={v}>{frameLabel(v)}</option>)}</Select>
          <Select aria-label="Scanner strategy" value={s.risk.strategy} onChange={e=>desk.changeRisk({...s.risk,strategy:e.target.value as Strategy})}>{strategies.map(st=><option key={st}>{st}</option>)}</Select>
        </div>
        <div className="table-scroll"><SignalTable s={s} all category={category} direction={direction} query={query}/></div>
      </section>
      <section className="panel analysis-panel"><div className="section-title"><h2><Radio size={19}/>Signal analysis</h2>
        <IconButton title="Change market" onClick={()=>desk.show('markets')}><ListFilter size={17}/></IconButton></div>
        <Analysis instrument={active} s={s}/></section>
    </div>
  </div>
}
function download(s:DeskState, history:boolean) {
  const rows = (history?s.book.history:s.book.positions).map(p=>[p.id,p.symbol,p.platform,describe(p),p.status,p.size,p.entry,p.price,p.profit,s.book.account.currency,new Date(p.opened*1000).toISOString(),p.closed?new Date(p.closed*1000).toISOString():''])
  const escape = (value:string|number) => `"${typeof value==='string' && /^[=+@\t\r-]/.test(value)?"'":''}${String(value).replaceAll('"','""')}"`
  const csv = ['ID,Symbol,Platform,Type,Status,Size,Entry,Price,Profit,Currency,Opened,Closed',...rows.map(row=>row.map(escape).join(','))].join('\r\n')
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}))
  a.href=url;a.download=`FxTra-${s.book.account.source}-${history?'history':'positions'}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
export function PortfolioPage({s}:{s:DeskState}) {
  const {account:a,positions,history}=s.book, closed=s.portfolioTab==='History', format=(n:number)=>money(n,a.currency)
  const pnl=positions.reduce((sum,p)=>sum+p.profit,0)
  return <div className="workspace-page">
    <div className="page-title"><div><h1>Portfolio</h1><p>{a.source==='paper'?'Paper trading':a.source==='public'?'Read-only feed':`${a.real?'Real':'Demo'} · ${a.id}`} · {a.currency} · UTC</p></div>
      <button className="btn neutral" disabled={!(closed?history:positions).length} onClick={()=>download(s,closed)}><Download size={16}/>Export CSV</button>
    </div>
    {a.source!=='public' && <section className="panel portfolio-stats"><Stats items={[["Balance",format(a.balance)],['Equity',format(a.equity)],['Available funds',format(a.freeMargin)],['Open P&L',format(pnl),pnl>0?'positive':pnl<0?'negative':'']]}/></section>}
    <section className="panel table-panel portfolio">
      <div className="activity-tabs"><button className={closed?'':'selected'} onClick={()=>desk.setTab('Positions')}><BriefcaseBusiness size={17}/>Positions <span className="count">{positions.length}</span></button>
        <button className={closed?'selected':''} onClick={()=>desk.setTab('History')}><ClipboardList size={17}/>Trade history</button>
      </div>
      <div className="table-scroll"><Positions s={s} all history={closed}/></div>
    </section>
  </div>
}
