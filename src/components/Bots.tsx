import { useEffect, useState } from 'react'
import { Activity, AlertTriangle, ArrowUpRight, ChevronRight, CircleHelp, Info, Play, ShieldCheck, Square } from 'lucide-react'
import { frameLabel, money, strategies, type RiskSettings, type Strategy } from '../core/model'
import { riskRemaining, type DeskState } from '../desk'
import { budgetFor, riskError } from '../core/orders'
import { family, hasExpiry, units } from '../core/contracts'
import { desk, IconButton, Select, SideTag, Strength } from './ui'
import { Logs } from './Activity'
import { SymbolIcon } from './SymbolIcon'

export function Warning({text}:{text:string}) {
  return <div className="warning"><AlertTriangle size={16}/><span>{text}</span></div>
}
export function Acknowledge({checked,onChange,auto=false}:{checked:boolean;onChange:(v:boolean)=>void;auto?:boolean}) {
  return <label className="acknowledge"><input type="checkbox" checked={checked} onChange={e=>onChange(e.target.checked)}/><span>I understand this uses real funds{auto?' and can place repeated trades without further confirmation':''}. Losses and slippage are possible.</span></label>
}
const controls: [Exclude<keyof RiskSettings,'strategy'>,string,number,number,number][] = [
  ['riskPct','Risk per trade (%)',.1,2,.1],['lossPct','Session loss limit (%)',.1,5,.1],
  ['minScore','Min. signal strength (%)',50,100,1],['maxTrades','Max. trades',1,50,1],['cooldown','Cooldown (seconds)',30,3600,1],
]
function RiskFields({value:r,change,disabled}:{value:RiskSettings;change:(v:RiskSettings)=>void;disabled?:boolean}) {
  return <fieldset className="risk-fields" disabled={disabled}>
    <div className="field"><label htmlFor="strategy">Strategy</label><Select id="strategy" value={r.strategy} onChange={e=>change({...r,strategy:e.target.value as Strategy})}>
      {strategies.map(o=><option key={o}>{o}</option>)}
    </Select></div>
    {controls.map(([k,label,min,max,step])=><label className="field" key={k}>{label}<input type="number" min={min} max={max} step={step} value={Number.isFinite(r[k])?r[k]:''} onChange={e=>change({...r,[k]:e.target.valueAsNumber})}/></label>)}
  </fieldset>
}
function Template({s}:{s:DeskState}) {
  const {ticket:t,instrument:i,frame} = s
  const option=t.platform==='Options', f=family(t.family), a=s.book.account
  return <div className="template">
    <SymbolIcon s={i} size={34}/><div><b>{i.name} · {frameLabel(frame)}</b>
      <small>{option ? `${t.family}${hasExpiry(f)?` · ${t.duration} ${units[t.unit]}`:''} · ${money(+t.amount,a.currency)} cap` : `MT5 · Market · ${t.lots} lot cap`}</small>
    </div>
    <span className="grow"/>
    {!s.bot && <button className="text-btn" onClick={()=>{desk.updateTicket({mode:'Auto'});desk.navigate('Terminal')}}>Edit <ChevronRight size={14}/></button>}
  </div>
}
export function Settings({s}:{s:DeskState}) {
  const [risk,setRisk] = useState(s.risk)
  const validation=riskError(risk)
  return <>
    <p>Signal and risk settings apply to the scanner, Semi-auto and Auto. Manual orders use the volume and price levels on the ticket.</p>
    <RiskFields value={risk} change={setRisk} disabled={!!s.bot}/>
    {validation && <Warning text={validation}/>}
    <button className="btn primary fill" disabled={!!s.bot||!!validation} onClick={()=>{if(desk.changeRisk(risk)) {desk.show();desk.notify('Trading settings saved.')}}}>{s.bot?'Stop the bot to edit':'Save settings'}</button>
    {s.book.account.source==='paper' && <button className="text-btn" disabled={!!s.bot} onClick={()=>desk.show('reset')}>Reset paper account</button>}
  </>
}
export function BotSetup({s}:{s:DeskState}) {
  const [risk,setRisk] = useState(s.risk),[confirmed,setConfirmed] = useState(false)
  const a=s.book.account, t=s.ticket, validation=riskError(risk)
  const label = a.source==='paper'?'paper':a.real?'real-money':'demo'
  const error=validation ?? (!s.online ? 'Reconnect to your account.' : s.book.positions.length ? 'Close all positions and pending orders before starting Auto.' :
    t.platform==='Options' && !family(t.family).directional?'Choose a directional contract. Digits, touch, tick selection, range and accumulators are manual only.':'')
  return <>
    <Template s={s}/>
    <RiskFields value={risk} change={setRisk}/>
    {!validation && <div className="details">
      <div><span>Account</span><b>{a.source==='paper'?'Paper':a.source==='public'?'Read only':`${a.real?'REAL':'Demo'} · ${a.id}`}</b></div>
      <div><span>Current risk budget / trade</span><b>{money(budgetFor(a,risk),a.currency)}</b></div>
      <div><span>Stop new entries after losing</span><b>{money(a.equity*risk.lossPct/100,a.currency)}</b></div>
    </div>}
    <p className="fine-print">The bot may enter immediately. It monitors this instrument for up to one hour while this tab is visible. One position at a time. Stopping does not close positions. Stops can slip; profit is not guaranteed.</p>
    {error && <Warning text={error}/>}
    {a.real && <Acknowledge checked={confirmed} onChange={setConfirmed} auto/>}
    {a.source==='public' ? <button className="btn primary fill" onClick={()=>desk.show('connect')}>Connect to trade</button> :
      <button className="btn primary fill" disabled={!!error || a.real&&!confirmed} onClick={()=>desk.startBot(risk,confirmed)}><Play size={15} fill="currentColor"/>Start {label} bot</button>}
  </>
}
export function BotsPage({s}:{s:DeskState}) {
  const [risk,setRisk]=useState(s.risk)
  useEffect(()=>{setRisk(s.risk)},[s.risk])
  const {bot,book:{account:a},instrument}=s, sig=s.signals[instrument.id], error=riskError(risk)
  return <div className="workspace-page">
    <div className="page-title"><div><h1>Trading bot</h1><p>Manage the strategy and limits for this trading session.</p></div>
      <button className="btn neutral" onClick={()=>desk.show('help')}><CircleHelp size={16}/>Bot guide</button></div>
    <div className="bot-workspace">
      <section className="panel setup-panel">
        <div className="section-title"><h2><ShieldCheck size={19}/>Bot configuration</h2></div>
        <Template s={s}/>
        <RiskFields value={risk} change={setRisk} disabled={!!bot}/>
        <p className="fine-print"><Info size={15}/>The ticket sets your volume or stake cap. Entries use closed candles; MT5 uses an ATR-based stop and target, Options use the selected contract terms.</p>
        {error && <Warning text={error}/>}
        {bot ? <button className="btn danger fill" onClick={()=>desk.stopBot()}><Square size={14} fill="currentColor"/>Stop bot</button> :
          <div className="action-row"><button className="btn neutral" disabled={!!error} onClick={()=>{if(desk.changeRisk(risk))desk.notify('Bot configuration saved.')}}>Save settings</button>
            <button className="btn primary" disabled={!!error} onClick={()=>{if(desk.changeRisk(risk))desk.show('bot')}}><Play size={15} fill="currentColor"/>Start bot</button></div>}
        {!bot && <button className="text-btn" onClick={()=>{if(desk.changeRisk(risk)){desk.updateTicket({mode:'Semi-auto'});desk.navigate('Terminal')}}}>Prefer to approve each entry? Use Semi-auto <ArrowUpRight size={14}/></button>}
      </section>
      <div className="bot-details">
        <div className="panel bot-summary"><div className="bot-dots"/><img src="/bot.webp" alt=""/>
          <div className="bot-heading"><h2>FxTra Bot</h2><span className={`bot-badge ${bot?'on':''}`}><i className="dot"/>{bot?'Running':'Idle'}</span></div>
          <p>{bot?.status ?? 'No automated trades are running.'}</p>
          <div className="signal-summary"><b>{instrument.name}</b><SideTag side={sig?.side??'wait'}/><Strength score={sig?.score??0}/></div>
          {!!bot && <p>Orders {bot.trades}/{s.risk.maxTrades} · Loss budget left {money(riskRemaining(s)??0,a.currency)}</p>}
        </div>
        <div className="panel bot-activity"><div className="section-title"><h2><Activity size={18}/>Activity log</h2><IconButton title="Open portfolio" onClick={()=>desk.navigate('Portfolio','Positions')}><ArrowUpRight size={17}/></IconButton></div><Logs logs={s.logs}/></div>
      </div>
    </div>
  </div>
}
