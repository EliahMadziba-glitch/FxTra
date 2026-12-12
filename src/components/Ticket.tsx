import { ArrowDownRight, ArrowUpRight, ChevronRight, CircleHelp, Hand, Layers, Play, Radio, Square, Timer } from 'lucide-react'
import type { DeskState } from '../desk'
import { availableFamilies, durationUnits, family, getSpecs, hasExpiry, limits, units } from '../core/contracts'
import { formatPrice, money, round, type Mode, type Side, type Ticket, type Unit } from '../core/model'
import { estimateMargin, lotDecimals } from '../core/orders'
import { desk, IconButton, Segments, Select, SideTag, Stepper, Strength } from './ui'

const modes:Mode[] = ['Manual','Semi-auto','Auto']
function change<K extends keyof Ticket>(key:K,value:Ticket[K]) {desk.updateTicket({[key]:value})}
function Volume({s}:{s:DeskState}) {
  const {instrument:i,ticket:t} = s
  const options = t.platform==='Options', field = options?'amount':'lots'
  const fixed = options ? 2:lotDecimals(i), min=options ? .01 : i.lotMin
  const presets = options ? [1,5,10,25,50] : [0.01,0.05,0.10,0.50,1].filter(v=>v>=min && v<=i.lotMax && Math.abs(Math.round(v/i.lotStep)-v/i.lotStep)<.00001)
  const label = options ? `Stake (${s.book.account.currency})` : 'Volume (lots)'
  return <div className="volume-control field">
    <span className="label">{t.mode!=='Manual'?'Max. ':''}{label}
      <span className="grow"/>
      {!options && <small>{min} min</small>}
    </span>
    <Stepper label={label} value={t[field]} min={min} max={options ? 1000000:i.lotMax} step={options?1:i.lotStep} onChange={v=>change(field,v)} fixed={fixed}/>
    {presets.length>1 && <div className="presets">{presets.map(n=><button key={n} className={+t[field]===n?'current':''} onClick={()=>change(field,n.toFixed(fixed))}>{options?n:n.toFixed(fixed)}</button>)}</div>}
  </div>
}
function CfdFields({s}:{s:DeskState}) {
  const {ticket:t, instrument:i, book:{account:a}} = s
  const q = s.quotes[i.id], signal = s.signals[i.id]
  const manual=t.mode==='Manual'
  const price = t.kind==='market' || !manual ? q?.price:Number(t.entry)
  const calc = a.source==='paper' && price && Number(t.lots)>0 ? estimateMargin(i,price,Number(t.lots),a.leverage) : undefined
  const spread = q ? round((q.ask-q.bid)*10**i.digits/(i.category==='Forex'?10:1),1) : undefined
  return <>
    {manual && <div className={t.kind==='market'?'':'field-row'}><div className="field">
      <label htmlFor="order-type">Order type</label>
      <Select id="order-type" value={t.kind} onChange={e=>change('kind',e.target.value as Ticket['kind'])}>
        <option value="market">Market execution</option><option value="limit">Limit order</option><option value="stop">Stop order</option>
      </Select>
    </div>
    {t.kind!=='market' && <label className="field">Entry price<input type="number" value={t.entry} placeholder="Price" step={i.tickSize} onChange={e=>change('entry',e.target.value)}/></label>}</div>}
    <Volume s={s}/>
    <div className="field-row">
      {(['sl','tp'] as const).map(key=><label className={`field protection ${key}`} key={key}>
        <span className="label">{key==='sl'?'Stop loss':'Take profit'}</span>
        {manual ? <input type="number" inputMode="decimal" step={i.tickSize} min="0" placeholder="Optional" value={t[key]} onChange={e=>change(key,e.target.value)}/>
          : <div className="readout">{signal && signal.side!=='wait'?formatPrice(signal[key],i):'—'}</div>}
      </label>)}
    </div>
    <div className="estimate"><span>Spread <b>{spread!=null ? `${spread} ${i.category==='Forex'?'pips':'pts'}`:'—'}</b></span>
      <span>{a.source==='paper'?'Est. margin':'Leverage'} <b>{a.source==='paper'?calc!=null?money(calc,a.currency):'—':`1:${a.leverage}`}</b></span></div>
  </>
}
function Choice({label,field,t,values,format=String}:{label:string;field:keyof Ticket;t:Ticket;values:(string|number)[];format?:(n:string|number)=>string}) {
  return <div className="field"><label htmlFor={field}>{label}</label><Select id={field} value={t[field]} onChange={e=>change(field,e.target.value)}>{values.map(n=><option key={n} value={n}>{format(n)}</option>)}</Select></div>
}
function OptionNumber({label,field,t,hint}:{label:string;field:keyof Ticket;t:Ticket;hint?:string}) {
  return <label className="field">{label}<input type="text" inputMode="decimal" autoComplete="off" placeholder={hint} value={t[field]} onChange={e=>change(field,e.target.value)}/></label>
}
function OptionFields({s}:{s:DeskState}) {
  const {ticket:t,specs} = s
  const f=family(t.family), choices=availableFamilies(specs), rule=getSpecs(f,specs), spec=rule?.[0]
  const allowed=durationUnits(f,rule), valid=limits(f,t.unit,rule)
  const setUnit = (unit:Unit) => {
    const r = limits(f,unit,rule)[0]
    desk.updateTicket({unit,duration:r ? String(Math.min(r.max,Math.max(r.min,+t.duration))):'5'})
  }
  const digits = spec?.last_digit_range
  const field=f.field
  return <>
    <div className="field"><label htmlFor="contract-type">Trade type</label>
      <Select id="contract-type" value={t.family} onChange={e=>change('family',e.target.value)}>
        {[...new Set(choices.map(f=>f.group))].map(g=><optgroup label={g} key={g}>{choices.filter(c=>c.group===g).map(c=><option key={c.name}>{c.name}</option>)}</optgroup>)}
      </Select>
    </div>
    {hasExpiry(f) && <div className="field"><span className="label">Duration<span className="grow"/>{valid[0] && valid[0].max<10000 && <small>{valid.map(r=>r.min===r.max?r.min:`${r.min}–${r.max}`).join(' / ')} {units[t.unit]?.toLowerCase()}</small>}</span>
      <div className="field-row"><Stepper label="Duration" value={t.duration} fixed={0} min={valid[0]?.min??1} max={Math.max(...valid.map(r=>r.max))} step={1} onChange={v=>change('duration',v)}/>
        <Select aria-label="Duration unit" value={t.unit} onChange={e=>setUnit(e.target.value as Unit)}>{allowed.map(u=><option key={u} value={u}>{units[u]}</option>)}</Select>
      </div>
    </div>}
    {field==='digit' && <Choice label="Last digit prediction" field="digit" t={t} values={digits?.length?digits:[0,1,2,3,4,5,6,7,8,9]}/>}
    {field==='tick' && <Choice label="Selected tick" field="tick" t={t} values={Array.from({length:Math.min(+t.duration,10)},(_,i)=>i+1)}/>}
    {field==='barrier' && <OptionNumber label="Barrier (+/− relative or absolute)" field="barrier" t={t}/>}
    {field==='range' && <div className="field-row"><OptionNumber label="High barrier" field="barrier" t={t}/><OptionNumber label="Low barrier" field="low" t={t}/></div>}
    {field==='strike' && (spec?.barrier_choices?.length ? <Choice label="Strike price" field="barrier" values={spec.barrier_choices} t={t}/> : <OptionNumber label="Strike price" field="barrier" t={t}/>)}
    {field==='turbo' && (spec?.payout_choices?.length ? <Choice label="Payout per point" field="payout" values={spec.payout_choices} t={t}/> : <OptionNumber label="Payout per point" field="payout" t={t}/>)}
    {field==='growth' && <Choice label="Growth rate" field="growth" t={t} values={spec?.growth_rate_range?.length ? spec.growth_rate_range : [.01,.02,.03,.04,.05]} format={n=>`${round(+n*100)}%`}/>}
    {field==='multiplier' && <Choice label="Multiplier" field="multiplier" t={t} values={spec?.multiplier_range?.length?spec.multiplier_range:[10,20,30,50,100,200,300,400,500,1000]} format={n=>`×${n}`}/>}
    <Volume s={s}/>
    {field==='multiplier' && !!spec?.cancellation_range?.length && <Choice label="Deal cancellation" field="cancellation" t={t} values={['',...spec.cancellation_range]} format={n=>String(n || 'Off')}/>}
    {!hasExpiry(f) && !t.cancellation && <div className={field==='multiplier'?'field-row':''}>
      {field==='multiplier' && <OptionNumber label="Stop loss" field="stop" hint="Amount" t={t}/>}
      <OptionNumber label="Take profit" field="take" hint="Amount" t={t}/>
    </div>}
    {s.book.account.source==='paper' && <small className="payout-note">Paper payouts are estimates, not broker quotes.</small>}
  </>
}
function TicketAction({s}:{s:DeskState}) {
  const {ticket:t,instrument:i,bot,specs} = s, q=s.quotes[i.id],sig=s.signals[i.id]
  const options = t.platform==='Options', f=family(t.family)
  const quoteOnly=s.book.account.source==='public'
  if (bot) return <button className="btn danger fill" onClick={()=>desk.stopBot()}><Square size={14} fill="currentColor"/>Stop bot</button>
  if (!s.online) return <button className="btn primary fill" onClick={()=>desk.show('connect')}>Reconnect</button>
  if (i.closed) return <button className="btn neutral fill" disabled>Market closed</button>
  if (t.mode!=='Manual' && options && !f.directional) return <button className="btn neutral fill" onClick={()=>change('mode','Manual')}><Hand size={16}/>Manual contract · Switch</button>
  if (t.mode==='Auto') return <button className="btn primary fill" onClick={()=>desk.show(quoteOnly?'connect':'bot')}><Play size={15} fill="currentColor"/>{quoteOnly?'Connect to trade':'Configure bot'}</button>
  if (t.mode==='Semi-auto') return <button className="btn primary fill" disabled={!sig || sig.side==='wait' || s.busy} onClick={()=>{if(sig?.side && sig.side!=='wait') void desk.review(sig.side)}}>
    {!sig || sig.side==='wait' ? 'Waiting for a signal' : `Review ${options ? f[sig.side]?.[1] ?? 'contract' : sig.side} ${quoteOnly?'quote':'order'}`} <ChevronRight size={17}/>
  </button>
  const sides:Side[]=['sell','buy']
  return <div className="trade-buttons">
    {sides.map(side=>{
      const sell=side==='sell', Arrow = sell?ArrowDownRight:ArrowUpRight
      if (options && (!f[side] || getSpecs(f,specs,side)?.length===0)) return null
      return <button key={side} className={`deal-button ${side}`} disabled={s.busy} onClick={()=>void desk.review(side)}>
        <span>{(!options || f.directional) && <Arrow size={18} strokeWidth={2.4}/>}{options?f[side]?.[1]:sell?'Sell':'Buy'}</span>
        <small>{options?quoteOnly?'Get quote':`${t.amount||'0'} ${s.book.account.currency}`:formatPrice(sell?q?.bid:q?.ask,i)}</small>
      </button>
    })}
  </div>
}
export function TicketPanel({s}:{s:DeskState}) {
  const {ticket:t,bot} = s
  const signal=s.signals[s.instrument.id], options=t.platform==='Options', offlineOptions = options && s.book.account.source!=='paper' && !s.specs
  const complex=options && (family(t.family).field || t.mode!=='Manual')
  return <section className={`panel ticket ${options?'options':''} ${complex?'complex':''}`} aria-label="Order ticket">
    <div className="platforms" role="group" aria-label="Trading account type">
      <button aria-pressed={!options} onClick={()=>desk.switchPlatform('MT5')}><Layers size={17}/>MT5 Standard</button>
      <button aria-pressed={options} onClick={()=>desk.switchPlatform('Options')}><Timer size={18}/>Options</button>
    </div>
    <div className="ticket-body">
      <Segments options={modes} label="Trading mode" value={t.mode} onChange={mode=>change('mode',mode)} disabled={!!bot}/>
      {s.specsError || offlineOptions ? <div className="ticket-message">{s.specsError ?? 'Loading contracts…'}</div> : <>
        <fieldset className="ticket-fields" disabled={!!bot || s.busy}>
          {t.mode!=='Manual' && <button className="signal-shortcut" onClick={()=>desk.show({type:'signal',symbol:s.instrument.id})}>
            <Radio size={17} className="positive"/>Signal <span className="grow"/><SideTag side={signal?.side ?? 'wait'}/><Strength score={signal?.score??0}/><ChevronRight size={15}/>
          </button>}
          {options ? <OptionFields s={s}/> : <CfdFields s={s}/>}
        </fieldset>
        <TicketAction s={s}/>
      </>}
      {s.specsError && <button className="btn neutral fill" onClick={()=>desk.show('markets')}>Browse markets</button>}
    </div>
  </section>
}
export function BotCard({s}:{s:DeskState}) {
  const {bot, risk} = s
  return <section className="bot-card panel">
    <div className="bot-dots"/>
    <img src="/bot.webp" className="bot-art" alt=""/>
    <div className="bot-body">
      <div className="bot-heading"><h2>FxTra Bot</h2><span className={`bot-badge ${bot?'on':''}`}><i className="dot"/>{bot?'Running':'Idle'}</span></div>
      <div className="bot-strategy"><small>{bot?'Session':'Strategy'}</small>
        <button onClick={()=>desk.navigate('Bots')}>{bot?`${bot.trades} / ${risk.maxTrades} trades`:risk.strategy}<ChevronRight size={14}/></button>
      </div>
      <div className="bot-controls">
        {bot?<button className="btn danger grow" onClick={()=>desk.stopBot()}><Square size={14} fill="currentColor"/>Stop bot</button>:
          <button className="btn launch grow" onClick={()=>desk.show('bot')}><Play size={15} fill="currentColor"/>Start bot</button>}
        <IconButton title="Bot guide" onClick={()=>desk.show('help')}><CircleHelp size={18}/></IconButton>
      </div>
    </div>
  </section>
}
