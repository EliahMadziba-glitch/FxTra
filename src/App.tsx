import { useEffect, useSyncExternalStore } from 'react'
import { Bell, Bot, BriefcaseBusiness, ChartCandlestick, ChevronDown, CircleHelp, Clock3, Link2, Radio, Search, Settings, Signal, SignalZero, Square } from 'lucide-react'
import type { DeskState, Page } from './desk'
import { money, timeText } from './core/model'
import { desk, IconButton } from './components/ui'
import { Markets } from './components/Markets'
import { Chart } from './components/Chart'
import { BotCard, TicketPanel } from './components/Ticket'
import { ActivityPanel, PortfolioPage, SignalsPage } from './components/Activity'
import { BotsPage } from './components/Bots'
import { Dialogs } from './components/Dialogs'

const pages: [Page,typeof Bot][] = [['Terminal',ChartCandlestick],['Signals',Radio],['Bots',Bot],['Portfolio',BriefcaseBusiness]]
function Header({s}:{s:DeskState}) {
  const {account:a}=s.book
  const paper=a.source==='paper', readOnly=a.source==='public'
  const label=paper?'Demo':readOnly?'Feed':a.real?'Real':'Demo'
  return <header className="top-bar">
    <button className="wordmark" aria-label="FxTra home" onClick={()=>desk.navigate('Terminal')}><img src="/fxtra.svg" alt=""/>FxTra</button>
    <span className="v-line"/>
    <nav aria-label="Main navigation">
      <button className="mobile-markets" onClick={()=>desk.show('markets')}><Search size={18}/>Markets</button>
      {pages.map(([page,Icon])=><button key={page} className={s.page===page?'active':''} aria-current={s.page===page?'page':undefined}
        onClick={()=>{desk.navigate(page,page==='Portfolio'?'Positions':undefined);window.scrollTo(0,0)}}>
        <Icon size={18}/>{page}{page==='Bots' && s.bot && <i className="dot"/>}
      </button>)}
    </nav>
    <div className="grow"/>
    {s.bot && <button className="halt" onClick={()=>desk.stopBot()}><Square size={12} fill="currentColor"/> Stop bot</button>}
    <IconButton title="Notifications" className="alert-icon" onClick={()=>desk.show('notifications')}><Bell size={19}/>{!!s.unread && <i/>}</IconButton>
    <IconButton title="Trading settings" className="settings-icon" onClick={()=>desk.show('settings')}><Settings size={19}/></IconButton>
    <span className="v-line right-divider"/>
    <button className="account-btn" title="Trading account" onClick={()=>desk.show('account')}>
      <span className={`account-badge ${a.real?'real':''}`}>{label}</span>
      <b>{readOnly?'Read only':money(a.balance,a.currency)}</b><ChevronDown size={15}/>
    </button>
    {!s.bot && <button className={`btn connect-btn ${paper?'primary':'neutral'}`} disabled={s.busy} aria-label={paper?'Connect Deriv':'Manage connection'} onClick={()=>desk.show(paper?'connect':'account')}>
      <Link2 size={17}/><span>{paper?'Connect Deriv':!s.online?'Disconnected':'Connected'}</span>
    </button>}
  </header>
}
function StatusBar({s}:{s:DeskState}) {
  const {account:a,positions}=s.book
  const pnl=positions.reduce((sum,p)=>sum+p.profit,0)
  const feed=a.source==='paper'?'Simulated feed':a.source==='mt5'?'MT5 feed':'Deriv feed'
  return <footer className="status-bar">
    <button className={s.online?'feed':'feed offline'} onClick={()=>desk.show('account')}>
      {s.online?<Signal size={16} strokeWidth={2.6}/>:<SignalZero size={16}/>}{s.online?feed:'Disconnected'}
    </button>
    {a.source!=='public' && <><span className="v-line"/>
      <span>Equity <b>{money(a.equity,a.currency)}</b></span><span>Free margin <b>{money(a.freeMargin,a.currency)}</b></span><span>Open P&amp;L <b className={pnl>=0?'positive':'negative'}>{money(pnl,a.currency,true)}</b></span>
    </>}
    <span className="grow"/>
    <span className="clock"><Clock3 size={13}/>{timeText(s.time)} UTC</span>
    <span className="v-line"/><button onClick={()=>desk.show('help')}><CircleHelp size={14}/>Help</button>
  </footer>
}
function Terminal({s}:{s:DeskState}) {
  return <div className="terminal">
    <Markets s={s} key={s.book.account.source + s.book.account.id}/>
    <Chart s={s}/>
    <TicketPanel s={s}/>
    <ActivityPanel s={s}/>
    <BotCard s={s}/>
  </div>
}
export default function App() {
  const state=useSyncExternalStore(desk.subscribe,desk.snapshot)
  useEffect(()=>desk.startClock(),[])
  return <div className="app">
    <Header s={state}/>
    <main>{state.page==='Terminal'?<Terminal s={state}/>:state.page==='Signals'?<SignalsPage s={state}/>:state.page==='Bots'?<BotsPage s={state}/>:<PortfolioPage s={state}/>}</main>
    <StatusBar s={state}/>
    <Dialogs s={state}/>
  </div>
}
