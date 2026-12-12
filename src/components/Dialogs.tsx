import { useEffect, useState, type ReactNode } from 'react'
import { BookOpen, CheckCircle2, ChevronRight, ExternalLink, Link2, LockKeyhole, Radio, RotateCcw, ShieldCheck, Unplug, Wallet } from 'lucide-react'
import type { DeskState } from '../desk'
import { formatPrice, message, money, type Preview } from '../core/model'
import { contractLabel, units } from '../core/contracts'
import { authenticatedBroker, DerivBroker, getAccounts, type DerivAccount } from '../brokers/deriv'
import { beginOAuth, completeOAuth, redirectUri } from '../brokers/deriv-oauth'
import { localOrigin, Mt5Broker } from '../brokers/mt5'
import { desk, Modal, Segments, Select, SideTag, Toast } from './ui'
import { SymbolIcon } from './SymbolIcon'
import { Markets } from './Markets'
import { Analysis, Logs } from './Activity'
import { Acknowledge, BotSetup, Settings, Warning } from './Bots'

function Details({items}:{items:(ReactNode[]|false|undefined)[]}) {
  return <div className="details">{items.map((pair,k)=>pair && <div key={k}><span>{pair[0]}</span><b>{pair[1]}</b></div>)}</div>
}
function Review({s,preview:p}:{s:DeskState;preview:Preview}) {
  const [ack,setAck] = useState(false)
  const {instrument:i,book:{account:a},busy}=s, c=a.currency, o=p.order, opt=o.option
  const expired=s.time-p.quoted>=20, readOnly=a.source==='public'
  const order=opt?contractLabel(opt.contract_type):`${o.side==='buy'?'Buy':'Sell'} · ${o.kind}`
  return <>
    <div className="instrument-heading"><SymbolIcon s={i} size={38}/><div><h2>{i.name}</h2><p>{o.platform} · {o.mode}</p></div><span className="grow"/>{opt?<span className="side buy">{order}</span>:<SideTag side={o.side}/>}</div>
    <Details items={[
      ['Account',accountName(s)],['Trade',order],['Entry estimate',formatPrice(o.entry,i)],
      !opt && ['Volume',`${o.size} lots`], !opt && ['Stop loss',formatPrice(o.sl,i)],!opt && ['Take profit',formatPrice(o.tp,i)],
      p.margin!=null && ['Estimated margin',money(p.margin,c)],
      opt && !!opt.duration && ['Duration',`${opt.duration} ${units[opt.duration_unit!]}`],
      opt?.barrier!=null && ['Barrier / prediction',`${opt.barrier}${opt.barrier2?' / '+opt.barrier2:''}`],
      !!opt?.selected_tick && ['Selected tick',opt?.selected_tick],!!opt?.multiplier && ['Multiplier',`×${opt?.multiplier}`],
      !!opt?.growth_rate && ['Growth',`${(opt?.growth_rate??0)*100}%`],!!opt?.payout_per_point && ['Payout per point',opt?.payout_per_point],
      !!opt?.limit_order?.take_profit && ['Take profit',money(opt?.limit_order?.take_profit??0,c)],!!opt?.limit_order?.stop_loss && ['Stop loss',money(opt?.limit_order?.stop_loss??0,c)],
      p.risk!=null && [opt?'Purchase price':'Estimated loss at SL',money(p.risk,c)],p.payout!=null && ['Potential payout',money(p.payout,c)],
    ]}/>
    {p.terms && <p className="fine-print">{p.terms}</p>}
    {!opt && !o.sl && <Warning text="No stop loss is set. Losses are not capped."/>}
    {o.mode==='Semi-auto' && <p className="fine-print">Size is capped by your risk settings. Approval applies to this one trade only.</p>}
    <p className="fine-print">{a.source==='paper'?'This is a simulated trade. No real money will be used.':'Market prices can change. A quote may expire or execution may differ.'}</p>
    {a.real && <Acknowledge checked={ack} onChange={setAck}/>}
    <div className="action-row">
      <button className="btn neutral" disabled={busy} onClick={()=>desk.show()}>Cancel</button>
      {readOnly ? <button className="btn primary" onClick={()=>desk.show('connect')}>Connect to trade</button> : expired ?
        <button className="btn primary" disabled={busy} onClick={()=>{desk.show();void desk.review(o.side)}}><RotateCcw size={15}/>Refresh quote</button>:
        <button className="btn primary" disabled={busy || a.real && !ack} onClick={()=>void desk.confirm(ack)}>{busy?'Submitting…':a.real?'Confirm real trade':a.source==='paper'?'Confirm paper trade':'Confirm demo trade'}</button>}
    </div>
  </>
}
function ClosePosition({s,id}:{s:DeskState;id:string}) {
  const [ack,setAck]=useState(false)
  const p=s.book.positions.find(p=>p.id===id), a=s.book.account
  if (!p) return <p>This position has already closed.</p>
  const m=s.markets.find(m=>m.id===p.symbol), pending=p.status==='pending'
  return <>
    <Details items={[
      ['Account',accountName(s)],['Instrument',m?.name??p.symbol],['Ticket',`#${p.id}`],
      ['Trade',p.option?contractLabel(p.option.contract_type):p.side],['Size',p.option?money(p.size,a.currency):`${p.size} lots`],
      !pending && ['Current P&L',money(p.profit,a.currency,true)],
    ]}/>
    <p>{pending?'Remove this pending order?':p.option?'Request a sale at the current market price? The final price can change.':'Close the full position at market? The final fill can differ from this quote.'}</p>
    {s.bot && <Warning text="The automatic bot is still running and may enter another trade."/>}
    {a.real && <Acknowledge checked={ack} onChange={setAck}/>}
    <div className="action-row"><button className="btn neutral" disabled={s.busy} onClick={()=>desk.show()}>Back</button><button className="btn danger" disabled={a.real&&!ack||!p.canClose||s.busy} onClick={()=>void desk.confirm(ack)}>{s.busy?'Submitting…':pending?'Cancel order':p.option?'Sell contract':'Close position'}</button></div>
  </>
}
export function accountName(s:DeskState) {
  const a=s.book.account
  if (a.source==='paper') return 'Paper · Simulated'
  if (a.source==='public') return 'Read-only · Deriv'
  return `${a.source==='mt5'?'MT5':'Options'} · ${a.real?'REAL':'Demo'} · ${a.id}`
}
function Account({s}:{s:DeskState}) {
  const {account:a}=s.book
  return <>
    <div className="info-banner"><Wallet size={22}/><div><b>{accountName(s)}</b><p>{a.source==='paper'?'Practice with local prices and virtual funds.':s.online?'Connected':'Disconnected · Last known values'}</p></div></div>
    {a.source!=='public' && <Details items={[["Balance",money(a.balance,a.currency)],["Equity",money(a.equity,a.currency)],["Available funds",money(a.freeMargin,a.currency)],['Open / pending',s.book.positions.length],!!a.server && ['Server',a.server]]}/>}
    {s.bot && <Warning text="Stop the running bot before switching accounts."/>}
    {a.source!=='paper' && <p>Disconnecting this workspace does not close trades at the broker.</p>}
    <button className="btn primary fill" disabled={!!s.bot} onClick={()=>desk.show('connect')}><Link2 size={17}/>{a.source==='paper'?'Connect Deriv':'Switch connection'}</button>
    {a.source==='paper'?<button className="text-btn" disabled={!!s.bot} onClick={()=>desk.show('reset')}>Reset paper account</button>:
      <button className="btn neutral fill" disabled={!!s.bot} onClick={()=>desk.paper()}><Unplug size={16}/>Disconnect &amp; use paper trading</button>}
  </>
}
let oauthReturn = completeOAuth().then(async token => token ? {token,accounts:await getAccounts({token})} : undefined)
  .catch(e=>({error:message(e)}))
void oauthReturn.then(result=>{if (result) desk.show('connect')})

function Connection({s}:{s:DeskState}) {
  const [tab,setTab]=useState<'Options'|'MT5'|'Market data'>(s.connectPlatform ?? 'Options')
  const [appId,setAppId]=useState(''), [token,setToken]=useState(''), [key,setKey]=useState('')
  const [accounts,setAccounts]=useState<DerivAccount[]>([]), [chosen,setChosen]=useState(0)
  const [feedback,setFeedback]=useState(''),[loading,setLoading]=useState(false),[ack,setAck]=useState(false)
  const [method,setMethod]=useState<'OAuth 2.0'|'Personal token'>('OAuth 2.0')
  const oauth=method==='OAuth 2.0'
  useEffect(()=>{
    let active=true
    void oauthReturn.then(result=>{
      if (!active || !result) return
      if ('error' in result) setFeedback(result.error ?? '')
      else {setToken(result.token);setAccounts(result.accounts)}
    })
    return ()=>{active=false}
  },[])
  const a = accounts[chosen]
  const mt5=tab==='MT5', data=tab==='Market data'
  const submit=async () => {
    if (loading || s.busy) return
    setLoading(true);setFeedback('')
    try {
      if (data) await desk.connect(new DerivBroker())
      else if (mt5) await desk.connect(new Mt5Broker(key))
      else if (!a && oauth) await beginOAuth(appId.trim())
      else if (!a) setAccounts(await getAccounts({appId,token}))
      else if (!a.account_type || a.account_type==='real'&&!ack) return
      else { await desk.connect(await authenticatedBroker({appId:oauth?undefined:appId,token},a)); if(oauth) oauthReturn = Promise.resolve(undefined) }
    } catch(e) {setFeedback(message(e))}
    finally {setLoading(false)}
  }
  const blocked = loading || !!s.bot || (!data && (mt5 ? !localOrigin() || !key.trim() : (!a && (!appId.trim() || !oauth && !token.trim())) || a?.account_type==='real'&&!ack))
  return <>
    <Segments label="Connection type" disabled={loading} value={tab} options={['Options','MT5','Market data'] as const} onChange={v=>{setTab(v);setFeedback('');setAck(false);setAppId('');setToken('');setAccounts([]);setChosen(0);setKey('')}}/>
    {data?<div className="info-banner"><Radio size={21}/><div><b>Public Deriv feed</b><p>Explore current Options markets, signals and price proposals. No token is needed. This connection cannot submit orders.</p></div></div> :
      mt5?<>
        <p>MT5 Standard uses a local Windows bridge, not an Options token. Sign in to your Deriv MT5 terminal on the same computer as the bridge.</p>
        <ol className="instructions"><li>Build FxTra with <code>npm run build</code>.</li><li>Install the MetaTrader5 Python package, then run <code>py bridge/mt5_server.py</code>.</li><li>Open the local address it prints, return to this tab and pair. Start with a demo account.</li></ol>
        {localOrigin()?<label className="field">Local pairing key<input type="password" placeholder="Key printed by your local bridge" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)}/></label>:
          <p className="fine-print"><LockKeyhole size={15}/>Pairing is available only in the app served by the local bridge. Never expose it to the internet.</p>}
      </>:<>
        {!a && <Segments label="Options authentication" disabled={loading} value={method} options={['OAuth 2.0','Personal token'] as const} onChange={v=>{setMethod(v);setFeedback('');setToken('')}}/>}
        {!a && oauth ? <>
          <p>Sign in on Deriv using a registered OAuth app ID with <b>trade</b> scope. Register this exact redirect URL: <code>{redirectUri()}</code>.</p>
          <label className="field">Deriv OAuth app ID<input value={appId} onChange={e=>setAppId(e.target.value)} disabled={loading}/></label>
          {window.top !== window.self && <a className="text-btn" href="/" target="_blank" rel="noopener noreferrer">Open FxTra in a separate tab <ExternalLink size={14}/></a>}
        </> : !a ? <>
          <p>Use a Deriv API application ID and a personal access token with <b>trade</b> scope. Choose your demo or real Options account next.</p>
          <label className="field">Deriv app ID<input type="text" value={appId} autoComplete="off" onChange={e=>setAppId(e.target.value)} placeholder="App ID" disabled={loading}/></label>
          <label className="field">Personal access token<input type="password" value={token} autoComplete="off" onChange={e=>setToken(e.target.value)} placeholder="Trade-scoped token" disabled={loading}/></label>
          <a className="text-btn" target="_blank" rel="noreferrer" href="https://developers.deriv.com/docs/authentication">Deriv authentication guide <ExternalLink size={14}/></a>
        </> : <>
          <div className="field"><label htmlFor="deriv-id">Options account</label><Select id="deriv-id" disabled={loading} value={chosen} onChange={e=>{setChosen(+e.target.value);setAck(false)}}>
            {accounts.map((v,i)=><option key={v.account_id} value={i}>{v.account_type.toUpperCase()} · {v.account_id} · {money(v.balance,v.currency)}</option>)}
          </Select></div>
          {a.account_type==='real' && <Acknowledge checked={ack} onChange={setAck}/>}
        </>}
        <p className="fine-print"><LockKeyhole size={14}/>Sent directly to Deriv to create a one-time session. FxTra does not store this token. Only connect on a device and deployment you trust.</p>
      </>}
    {feedback && <Warning text={feedback}/>}
    {s.bot && <Warning text="Stop the bot before changing the connection."/>}
    {(!mt5 || localOrigin()) && <button className="btn primary fill" disabled={blocked} onClick={submit}><Link2 size={16}/>{loading?'Connecting…':data?'Connect read-only feed':mt5?'Pair with MT5':a?'Connect account':oauth?'Sign in with Deriv':'Find accounts'}</button>}
    <button className="text-btn" disabled={!!s.bot || loading} onClick={()=>s.book.account.source==='paper'?desk.show():desk.paper()}>{s.book.account.source==='paper'?'Continue paper trading':'Return to paper trading'}</button>
  </>
}
function ResetPaper() {
  const [balance,setBalance]=useState('10000')
  return <>
    <p>This removes the paper positions and trade history in this tab. Connected accounts are not affected.</p>
    <label className="field">Starting balance (USD)<input type="number" min="1" max="1000000" step="1" value={balance} onChange={e=>setBalance(e.target.value)}/></label>
    <button className="btn primary fill" disabled={!Number.isInteger(+balance)|| +balance<1|| +balance>1e6} onClick={()=>desk.paper(+balance)}>Reset paper account</button>
  </>
}
function Guide() {
  return <div className="guide">
    <h3><BookOpen size={17}/> Start with paper trading</h3><p>Paper candles, tick volume and prices are simulated. Each interval has a practice history. The tab processes trades while open and remembers your practice book on refresh. Expiry, spreads, payout, margin and fills are simplified. They are not forecasts or broker quotes.</p>
    <h3><Radio size={17}/> Signals and execution</h3><p>Scalping weighs 9/21 EMAs, trend, RSI and a pullback. Smart Money uses breaks, wick sweeps and three-candle gaps as price patterns. Combined mode weights them 55/45. Only completed candles count. A score is agreement, not a win rate.</p>
    <p>Signals never place orders. Semi-auto sizes one directional setup for your approval. Auto monitors the selected symbol and timeframe, not every market. It sizes down to your risk limit, waits for fresh prices, and allows at most one position and one entry per candle. Digits, accumulator, tick selection, touch and range contracts require Manual.</p>
    <h3><ShieldCheck size={17}/> Control your risk</h3><p>Closing or hiding this tab stops Auto. The stop button prevents further submissions, not in-flight fills. Existing positions remain open. Monitor them in Portfolio or at the broker. Profit is never guaranteed. Spread, slippage, leverage, fees and gaps can increase losses. Synthetic indices are generated, not evidence of institutional flows.</p>
    <h3><CheckCircle2 size={17}/> Connect</h3><p>Options uses Deriv’s authenticated WebSocket. MT5 uses a separate local bridge. Each connection replaces the paper catalog with available symbols. Never share credentials in chat.</p>
    <button className="text-btn" onClick={()=>desk.show('connect')}>Connection options <ChevronRight size={15}/></button>
  </div>
}
export function Dialogs({s}:{s:DeskState}) {
  const o=s.overlay
  if (!o) return <Toast toast={s.toast}/>
  let title:string, body:ReactNode
  switch(o) {
    case 'markets':title='Explore markets';body=<Markets s={s} large/>;break
    case 'connect':title='Connect Deriv';body=<Connection s={s}/>;break
    case 'settings':title='Trading settings';body=<Settings s={s}/>;break
    case 'bot':title='Start trading bot';body=<BotSetup s={s}/>;break
    case 'account':title='Trading account';body=<Account s={s}/>;break
    case 'notifications':title='Notifications';body=<Logs logs={s.logs}/>;break
    case 'help':title='FxTra guide';body=<Guide/>;break
    case 'reset':title='Reset paper account';body=<ResetPaper/>;break
    default:
      if (o.type==='signal') {title='Signal analysis';body=<Analysis s={s} instrument={s.markets.find(i=>i.id===o.symbol)??s.instrument}/>}
      else if (o.type==='order') {title='Review order';body=<Review s={s} preview={o.preview}/>}
      else {title='Review exit';body=<ClosePosition s={s} id={o.id}/>}
  }
  return <Modal title={title} key={title} wide={o==='markets'} busy={s.busy}>
    {body}
    {s.toast?.error && <Toast toast={s.toast}/>}
  </Modal>
}
