import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowDownWideNarrow, ChevronDown, ChevronRight, ListFilter, Plus, Search, Star, X } from 'lucide-react'
import type { DeskState } from '../desk'
import { categories, matchMarket } from '../core/markets'
import { change, formatPrice, percent, type Bar, type Instrument, type Quote } from '../core/model'
import { desk, Empty, IconButton, MenuItem, Popover } from './ui'
import { SymbolIcon } from './SymbolIcon'

function Sparkline({bars,up}:{bars:Bar[];up:boolean}) {
  const id = useId(), points = bars.slice(-42).map(b => b.close)
  if (points.length < 3) return <span/>
  const min = Math.min(...points), spread = Math.max(...points) - min || 1
  const path = points.map((p,i) => `${i===0?'M':'L'}${(i*70/(points.length-1)).toFixed(1)},${(25-(p-min)/spread*22).toFixed(1)}`).join(' ')
  return <svg viewBox="0 0 70 32" preserveAspectRatio="none" className={`spark ${up?'positive':'negative'}`} aria-hidden>
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop stopColor="currentColor" stopOpacity=".26"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient></defs>
    <path d={`${path} V32 H0 Z`} fill={`url(#${id})`}/><path d={path} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
  </svg>
}
export function marketCategories(items:Instrument[]) {
  const set = new Set(items.map(s => s.category))
  return ['All', ...new Set([...categories.filter(c => set.has(c)), ...set])]
}
const MarketRow = memo(function MarketRow({s, q, bars, active, starred, large}:{s:Instrument;q?:Quote;bars?:Bar[];active:boolean;starred:boolean;large:boolean}) {
  const move = change(q)
  return <div className={`market-row ${active ? 'active' : ''}`}>
    <button className={`instrument ${s.name.length>13?'long-name':''}`} onClick={() => desk.select(s)} title={`${s.name} · ${s.group}`} aria-current={active}>
      <SymbolIcon s={s} size={33}/>
      <span className="market-name"><b>{s.name}</b><small>{large ? `${s.category} · ${s.group}` : s.category==='Commodities' ? s.group:s.category}</small></span>
      {!!bars && <Sparkline bars={bars} up={(move ?? 0)>=0}/>}
      <span className="market-quote"><b>{formatPrice(q?.price ?? bars?.at(-1)?.close,s)}</b>
        <small className={s.closed || move == null ? '' : move >= 0 ? 'positive':'negative'}>{s.closed ? 'Closed' : move == null ? '—' : percent(move)}</small>
      </span>
    </button>
    {large && <IconButton title={`${starred?'Unpin':'Pin'} ${s.name}`} className={starred?'starred':''} onClick={() => desk.favorite(s.id)}><Star size={17} fill={starred?'currentColor':'none'}/></IconButton>}
  </div>
})
export function Markets({s,large=false}:{s:DeskState;large?:boolean}) {
  const [filter,setFilter] = useState('All'), [query,setQuery] = useState(''), [group,setGroup] = useState(''), [fav,setFav] = useState(false)
  const [sort,setSort] = useState('Default')
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null)
  const [count,setCount] = useState(22), [offset,setOffset] = useState(0)
  const cats = useMemo(() => marketCategories(s.markets),[s.markets])
  const items = useMemo(() => s.markets.filter(i => (filter==='All' || i.category===filter) &&
    (!fav || s.favorites.includes(i.id)) && (!query || matchMarket(i,query))),[s.markets,filter,fav,query,s.favorites])
  const groups = useMemo(() => [...new Set(items.map(i=>i.group))],[items])
  const visible = group ? items.filter(i => i.group === group) : items.slice()
  if (sort==='A–Z') visible.sort((a,b)=>a.name.localeCompare(b.name))
  if (sort==='Gainers' || sort==='Losers') visible.sort((a,b) => ((change(s.quotes[b.id])??0)-(change(s.quotes[a.id])??0)) * (sort==='Gainers'?1:-1))
  const watchKey = visible.slice(offset,offset+10).map(i=>i.id).join('\n')
  useEffect(() => {
    if (s.book.account.source==='paper' || (!large && s.overlay==='markets')) return
    const timer=setTimeout(()=>desk.watch(watchKey.split('\n')),350)
    return () => clearTimeout(timer)
  },[watchKey,large,s.overlay,s.book.account.source])
  useEffect(() => {
    setOffset(0);setCount(22);list.current?.scrollTo(0,0)
  },[query,filter,group,fav,sort])
  useEffect(() => {
    if (large) {input.current?.focus();return}
    const key = (e:KeyboardEvent) => {
      if (e.key==='/' && !desk.snapshot().overlay && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) {
        e.preventDefault()
        if (input.current?.offsetWidth) input.current?.focus();else desk.show('markets')
      }
    }
    document.addEventListener('keydown',key)
    return () => document.removeEventListener('keydown',key)
  },[large])
  const choose = (category:string) => {setFilter(category);setGroup(''); setFav(false);setQuery('')}
  const chips = large ? cats : [...cats.slice(0,3)]
  if (!large && !chips.includes(filter)) chips[2]=filter
  return <section className={large?'market-browser':'panel markets'} aria-label="Markets">
    {!large && <div className="markets-title"><h2>Markets</h2>
      <IconButton title="Favorites" aria-pressed={fav} className={fav?'starred':''} onClick={() => {setFav(!fav);setGroup('');setFilter('All');setQuery('')}}><Star fill={fav?'currentColor':'none'} size={18}/></IconButton>
      <IconButton title="Browse all markets" onClick={() => desk.show('markets')}><Plus size={21}/></IconButton>
    </div>}
    <div className="search"><Search size={16}/><input aria-label="Search markets" ref={input} placeholder="Search markets" value={query} onChange={e => {setQuery(e.target.value);setGroup('')}}/>
      {query ? <IconButton title="Clear search" onClick={()=>setQuery('')}><X size={15}/></IconButton> : !large && <kbd>/</kbd>}
    </div>
    <div className="market-cats">
      {chips.map(c => <button key={c} onClick={() => choose(c)} className={c===filter && !fav?'chosen':''}>{c}</button>)}
      {large ? <button onClick={()=>{choose('All');setFav(!fav)}} className={fav?'chosen':''}><Star size={13}/> Favorites</button> :
        <Popover button={open => <button title="More market categories" aria-label="More market categories" aria-expanded={open}>More<ChevronDown size={13}/></button>}>
          {close => <>{cats.map(c => <MenuItem key={c} active={filter===c} onClick={() => {choose(c);close()}}>{c}<small>{c==='All'?s.markets.length:s.markets.filter(i=>i.category===c).length}</small></MenuItem>)}
          <hr/><button onClick={() => {desk.show('markets');close()}}><ListFilter size={15}/> Market explorer <ChevronRight size={14} className="end"/></button></>}
        </Popover>}
    </div>
    {large && <div className="market-filters">
      <select aria-label="Market group" value={group} onChange={e=>setGroup(e.target.value)}><option value="">All groups ({visible.length})</option>{groups.map(g=><option key={g}>{g}</option>)}</select>
      <span className="grow"/><ArrowDownWideNarrow size={16}/><select aria-label="Sort markets" value={sort} onChange={e=>setSort(e.target.value)}>{['Default','A–Z','Gainers','Losers'].map(o=><option key={o}>{o}</option>)}</select>
    </div>}
    <div className="market-list" ref={list} onScroll={e => {
      const el=e.currentTarget, height=el.firstElementChild?.clientHeight || 60
      setOffset(Math.floor(el.scrollTop/height))
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 200) setCount(c=>c+22)
    }}>
      {visible.slice(0,count).map(i => <MarketRow s={i} key={i.id} q={s.quotes[i.id]} bars={s.series[i.id]} active={i.id===s.instrument.id} starred={s.favorites.includes(i.id)} large={large}/>)}
      {!visible.length && <Empty icon={<Search size={24}/>}>{fav?'Star a market to add it to your favorites.':'No matching markets.'}<br/><button className="text-btn" onClick={()=>choose('All')}>Show all markets</button></Empty>}
    </div>
  </section>
}
