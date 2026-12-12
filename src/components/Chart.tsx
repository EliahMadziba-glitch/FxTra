import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { Camera, ChartCandlestick, ChartNoAxesCombined, Check, ChevronDown, Crosshair, Expand, LineChart, Maximize2, Minimize2, Minus, MousePointer2, Pencil, Plus, RotateCcw, Spline, Star, Trash2, TrendingUp, Undo2 } from 'lucide-react'
import type { DeskState } from '../desk'
import { change, formatPrice, frameLabel, frames, percent, timeText, type Bar } from '../core/model'
import { ema } from '../core/series'
import { desk, IconButton, MenuItem, Popover } from './ui'
import { SymbolIcon } from './SymbolIcon'

const green = '#20d8a0', red = '#fa566c'
const averages = [{n:9,color:'#ffb54b'}, {n:21,color:'#a082ff'}, {n:50,color:'#57a3ff'}]
const indicators = ['EMA 9','EMA 21','EMA 50','Tick volume','12-bar range','Position levels']
const styles = ['Candles','Line','Area'] as const
const styleIcons = [ChartCandlestick,LineChart,Spline]
const defaultTools = ['EMA 9','EMA 21','Tick volume','Position levels']
const drawings = { Pan:MousePointer2, 'Trend line':TrendingUp, 'Horizontal line':Minus, Crosshair }
type Tool = keyof typeof drawings
type Pt = {x:number;y:number}
type Drawing = {start:Pt;end:Pt}
const last = <T,>(v:T[]) => v[v.length-1]
const color = (b:Bar) => b.close >= b.open ? green : red
const path = (points:Pt[]) => points.map(({x,y},i)=>`${i?'L':'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
const nice = (d:number) => {
  const magnitude = 10 ** Math.floor(Math.log10(d))
  return ([1,1.25,1.5,2,2.5,3,4,5,6,7.5,8,10].find(k => k >= d / magnitude) ?? 10) * magnitude
}
function timeLabel(t:number, frame:number) {
  if (frame < 3600) return timeText(t).slice(0,5)
  const date = new Date(t * 1000)
  return frame >= 14400 || date.getUTCHours() === 0 ? date.toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'}) : timeText(t).slice(0,5)
}
function useSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size,setSize] = useState({width:0,height:0})
  useLayoutEffect(() => {
    const element=ref.current!
    const observer = new ResizeObserver(([entry]) => {
      setSize({width:Math.floor(entry.contentRect.width),height:Math.floor(entry.contentRect.height)})
    })
    observer.observe(element)
    return () => observer.disconnect()
  },[])
  return {ref,...size}
}

export function Chart({s}:{s:DeskState}) {
  const {instrument:market,frame} = s
  const bars = s.series[market.id], q = s.quotes[market.id]
  const mark = q?.price ?? bars?.at(-1)?.close
  const move = change(q)
  const [expanded,setExpanded] = useState(false)
  const [style,setStyle] = useState<typeof styles[number]>('Candles')
  const [selected,setSelected] = useState(defaultTools)
  const [tool,setTool] = useState<Tool>('Pan')
  const [lines,setLines] = useState<Drawing[]>([])
  const [first,setFirst] = useState<Pt>()
  const [cursor,setCursor] = useState<Pt>()
  const [zoom,setZoom] = useState(1)
  const [scroll,setScroll] = useState(0)
  const drag = useRef<{start:number;offset:number}|undefined>(undefined)
  const svg = useRef<SVGSVGElement>(null)
  const {width,height,ref} = useSize()
  const uid = useId(), starred = s.favorites.includes(market.id)
  const StyleIcon = styleIcons[styles.indexOf(style)]
  const toggle = (id:string) => setSelected(active => active.includes(id) ? active.filter(i => i!==id):[...active,id])
  const reset = () => { setZoom(1);setScroll(0);setCursor(undefined);setFirst(undefined);setTool('Pan') }
  function zoomBy(factor:number) { setZoom(z => Math.min(3.25,Math.max(.32,z*factor)));setCursor(undefined) }
  useEffect(() => { reset(); setLines([]) },[market.id,frame])
  useEffect(() => {
    const element = ref.current!
    const wheel = (e:WheelEvent) => {e.preventDefault();zoomBy(e.deltaY < 0?1.14:1/1.14)}
    const key = (e:KeyboardEvent) => {
      if (e.key !== 'Escape' || desk.snapshot().overlay) return
      if (tool!=='Pan') {setFirst(undefined);setTool('Pan')}
      else setExpanded(false)
    }
    element.addEventListener('wheel',wheel,{passive:false});document.addEventListener('keydown',key)
    return () => {element.removeEventListener('wheel',wheel);document.removeEventListener('keydown',key)}
  },[tool,ref])
  const studies = useMemo(()=>averages.map(a => ({...a, data:ema(bars?.map(b => b.close) ?? [],a.n)})),[bars])
  const snapshot = () => {
    if (!svg.current) return
    const markup = new XMLSerializer().serializeToString(svg.current)
    const file = new Blob([markup],{type:'image/svg+xml'})
    const url = URL.createObjectURL(file), image = new Image()
    image.onload=()=>{
      const canvas=document.createElement('canvas'); canvas.width=width*2;canvas.height=(height+46)*2
      const ctx=canvas.getContext('2d')!
      ctx.scale(2,2);ctx.fillStyle='#10141c';ctx.fillRect(0,0,width,height+46);ctx.fillStyle='#eef3fa';ctx.font='bold 15px Arial'
      ctx.fillText(`FxTra   ${market.name}   ·   ${frameLabel(frame)}   ·   ${s.book.account.source==='paper'?'Simulated':'Broker'}   ·   ${new Date().toISOString().slice(0,16)} UTC`,15,26)
      ctx.drawImage(image,0,46);URL.revokeObjectURL(url)
      const a=document.createElement('a');a.download=`FxTra-${market.id}-${frameLabel(frame)}.png`;a.href=canvas.toDataURL('image/png');a.click()
    }
    image.src=url
  }
  function renderPlot() {
    if (!width || !height || !bars?.length || !mark) return <span className="chart-wait">{s.online ? 'Waiting for price history…':'Feed disconnected'}</span>
    const axisWidth = Math.max(62,formatPrice(mark,market).length * 7 + 20)
    const right = width-axisWidth, base = height-27, ending = 5
    const count = Math.min(bars.length,Math.max(16,Math.round(Math.min(105,right/6.9)/zoom)))
    const offset = Math.min(bars.length-count, scroll)
    const start = bars.length-count-offset, end = start+count, visible = bars.slice(start,end)
    const active = studies.filter(a=>selected.includes(`EMA ${a.n}`))
    const seriesValues = active.flatMap(a=>a.data.slice(start,end))
    const low = Math.min(...visible.map(b=>b.low),...seriesValues), high = Math.max(...visible.map(b=>b.high),...seriesValues)
    const range = Math.max(high-low,market.tickSize*3)
    const volume = selected.includes('Tick volume') && visible.some(b=>b.volume)
    const highY = height < 300 ? 32 : 44, lowY = Math.max(highY+10,base * (volume ? .80 : .93))
    const dy = (lowY-highY)/range, dx = right/(count+ending)
    const x = (i:number) => (i+.5)*dx
    const y = (v:number) => highY+(high-v)*dy
    const invY = (p:number) => high-(p-highY)/dy
    const maxVol = Math.max(1,...visible.map(b=>b.volume??0))
    const fill = Math.max(1.3,dx * (dx<5 ? .82 : .72))
    const tick = Math.max(market.tickSize,nice(49/dy))
    const hGrid:number[] = []
    for (let v=Math.ceil(invY(base)/tick)*tick;v<=invY(0) && hGrid.length<36;v+=tick) hGrid.push(v)
    const step = [60,120,180,300,600,900,1800,3600,7200,10800,14400,21600,43200,86400,172800,345600,604800,1209600,2592000]
      .find(seconds=>seconds%frame===0 && seconds/frame*dx>=(right<400?52:65)) ?? frame*30
    const vGrid = visible.map((_,i)=>i).filter(i=>visible[i].time%step === 0 && x(i)>20)
    const i = cursor ? Math.max(0, Math.min(count-1,Math.floor(cursor.x/dx))) : count-1
    const bar=visible[i], activeColor=color(last(bars)), priceY=y(mark)
    const closeLine = path(visible.map((b,i)=>({x:x(i),y:y(b.close)})))
    const pointFor = (e:PointerEvent<SVGSVGElement>) => {
      const r=e.currentTarget.getBoundingClientRect()
      return {x:e.clientX-r.left,y:e.clientY-r.top}
    }
    const coord = (pt:Pt) => ({x:bars[start].time + pt.x/dx*frame,y:invY(pt.y)})
    const plotted = (pt:Pt) => ({x:(pt.x-bars[start].time)/frame*dx,y:y(pt.y)})
    const draw = (e:PointerEvent<SVGSVGElement>) => {
      const p = pointFor(e)
      if (p.x > right || p.y > base) return
      if (tool === 'Pan') {e.currentTarget.setPointerCapture(e.pointerId);drag.current = {start:p.x,offset};return}
      if (tool === 'Crosshair') {setCursor(p);return}
      const pt = coord(p)
      if (tool === 'Horizontal line') setLines([...lines,{start:{x:0,y:pt.y},end:{x:10_000_000_000,y:pt.y}}])
      else if (first) setLines([...lines,{start:first,end:pt}])
      else {setFirst(pt);return}
      setFirst(undefined);setTool('Pan')
    }
    const moveCursor = (e:PointerEvent<SVGSVGElement>) => {
      const p = pointFor(e)
      if (drag.current) {
        setScroll(Math.min(bars.length-count,Math.max(0,drag.current.offset+Math.round((p.x-drag.current.start)/dx))))
        setCursor(undefined)
      } else setCursor(p.x>right||p.y>base?undefined:p)
    }
    const tag = (price:number, text:string, bg:string, fg:string) => <g>
      <rect x={right+1} y={price-10.5} width={axisWidth-3} height={21} rx={3} fill={bg}/>
      <text x={right+axisWidth/2} y={price+4} textAnchor="middle" fill={fg} fontWeight="600">{text}</text>
    </g>
    return <>
      <svg className="chart-svg" ref={svg} width={width} height={height} aria-label={`${market.name} ${frameLabel(frame)} ${style} chart`}
        fill="#8d99aa" fontFamily="Inter Variable, Arial, sans-serif" fontSize={11} onPointerDown={draw} onPointerMove={moveCursor}
        onDoubleClick={reset} onPointerUp={()=>drag.current=undefined} onPointerCancel={()=>drag.current=undefined}
        onPointerLeave={()=>{drag.current=undefined;setCursor(undefined)}}>
        <defs>
          <clipPath id={uid}><rect width={right} height={base}/></clipPath>
          <linearGradient id={`${uid}-a`} x1="0" x2="0" y1="0" y2="1"><stop stopColor={green} stopOpacity=".25"/><stop offset="1" stopColor={green} stopOpacity=".015"/></linearGradient>
        </defs>
        <g stroke="#212732" strokeWidth="1" shapeRendering="crispEdges">
          {hGrid.map(v=><line key={v} x1={0} x2={right} y1={y(v)} y2={y(v)}/>)}
          {vGrid.map(k=><line key={k} x1={x(k)} x2={x(k)} y1={0} y2={base}/>)}
          <path d={`M0 ${base}H${right}V0`} fill="none"/>
        </g>
        {hGrid.map(v=>Math.abs(y(v)-priceY)>14 && y(v)>8 && y(v)<base-7 && <text key={v} x={right+axisWidth/2} y={y(v)+4} textAnchor="middle">{formatPrice(v,market)}</text>)}
        {vGrid.map(k=><text key={k} x={x(k)} y={height-9} textAnchor="middle">{timeLabel(visible[k].time,frame)}</text>)}
        <g clipPath={`url(#${uid})`}>
          {volume && visible.map((b,k) => <rect key={k} x={x(k)-fill/2} y={base-base*.17*(b.volume??0)/maxVol} width={fill} height={base} fill={color(b)} opacity=".34"/>)}
          {style==='Candles' ? visible.map((b,k) => <g key={k} fill={color(b)}>
            <line x1={x(k)} y1={y(b.low)} x2={x(k)} y2={y(b.high)} stroke={color(b)} strokeWidth={Math.max(.9,Math.min(1.5,dx*.14))}/>
            <rect x={x(k)-fill/2} y={y(Math.max(b.open,b.close))} width={fill} height={Math.max(1.25,Math.abs(y(b.open)-y(b.close)))} rx=".45"/>
          </g>) : <>
            {style==='Area'&&<path d={`${closeLine} V${base} H${x(0)} Z`} fill={`url(#${uid}-a)`}/>}
            <path d={closeLine} stroke={green} strokeWidth="2" strokeLinejoin="round" fill="none"/>
          </>}
          {active.map(a=><path key={a.n} d={path(a.data.slice(start,end).map((p,i)=>({x:x(i),y:y(p)})))} stroke={a.color} opacity=".97" strokeWidth="1.65" strokeLinejoin="round" fill="none"/>)}
          {selected.includes('12-bar range') && [Math.max(...visible.slice(-13,-1).map(b=>b.high)),Math.min(...visible.slice(-13,-1).map(b=>b.low))].map((v,k)=><line key={k} x1={x(count-13)} x2={right} y1={y(v)} y2={y(v)} stroke="#60abff" strokeDasharray="5 3"/>)}
          {selected.includes('Position levels') && s.book.positions.filter(p=>p.symbol===market.id).map(p=>
            <g key={p.id}>{[p.entry,p.sl,p.tp].map((v,k) => v && <g key={k} fill={['#78bdff',red,green][k]}>
              <line x1={0} x2={right} y1={y(v)} y2={y(v)} stroke={['#78bdff',red,green][k]} strokeDasharray="6 4"/>
              <text x="12" y={y(v)-5} fontWeight="600">{['Entry','SL','TP'][k]} {formatPrice(v,market)}</text>
            </g>)}</g>)}
          {[...lines,...(first&&cursor?[{start:first,end:coord(cursor)}]:[])].map((l,k) => {
            const a=plotted(l.start), b=plotted(l.end)
            return <line key={k} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#5abaff" strokeWidth="1.8"/>
          })}
          <line x2={right} y1={priceY} y2={priceY} stroke={activeColor} opacity=".92" strokeDasharray="4 3"/>
        </g>
        {priceY>9 && priceY<base-7 && tag(priceY,formatPrice(mark,market),activeColor,'#051615')}
        {cursor && <g>
          <path d={`M0 ${cursor.y} H${right} M${x(i)} 0 V${base}`} stroke="#9099af" strokeDasharray="4 4"/>
          {tag(cursor.y,formatPrice(invY(cursor.y),market),'#384558','#fff')}
          <rect x={Math.max(0,x(i)-32)} y={base} width={64} height="24" rx={3} fill="#384558"/>
          <text x={Math.max(32,x(i))} y={base+16} textAnchor="middle" fill="#fff">{timeLabel(bar.time,frame)}</text>
        </g>}
      </svg>
      <div className="chart-legend">
        {cursor ? <span className="ohlc">{(['open','high','low','close'] as const).map(k=><span key={k}>{k[0].toUpperCase()} <b style={{color:color(bar)}}>{formatPrice(bar[k],market)}</b></span>)}</span> :
          active.map(a=><span key={a.n}><span className="sample" style={{background:a.color}}/>EMA {a.n} <b style={{color:a.color}}>{formatPrice(a.data[start+i],market)}</b></span>)}
      </div>
    </>
  }
  return <section className={`chart panel ${expanded ? 'expanded':''}`}>
    <div className="chart-head">
      <button className="pair-select" title="Choose instrument" aria-label={`Choose instrument: ${market.name}`} onClick={()=>desk.show('markets')}><SymbolIcon size={37} s={market}/><span>{market.name}</span><ChevronDown size={16}/></button>
      <IconButton title={starred?'Remove favorite':'Add favorite'} className={`chart-star ${starred?'starred':''}`} onClick={()=>desk.favorite(market.id)}><Star size={17} fill={starred?'currentColor':'none'}/></IconButton>
      <span className="v-line"/>
      <div className="chart-price"><b>{formatPrice(mark,market)}</b>
        {move!=null && <span className={move>=0?'positive':'negative'}>{percent(move)}</span>}
      </div>
      <span className="grow"/>
      <IconButton title="Download chart" className="snapshot" onClick={snapshot} disabled={!bars?.length}><Camera size={18}/></IconButton>
      <IconButton title={expanded?'Exit full screen':'Expand chart'} onClick={()=>setExpanded(!expanded)}>{expanded?<Minimize2 size={18}/>:<Maximize2 size={18}/>}</IconButton>
    </div>
    <div className="chart-tools">
      <div className="timeframes">{[60,300,900,1800,3600,14400,86400].map(v=><button key={v} className={`${frame===v?'selected':''} frame-${v}`} onClick={()=>desk.setFrame(v)}>{frameLabel(v)}</button>)}
        <Popover align="left" className="more-frames" button={open=><button title="All intervals" aria-expanded={open}>{![60,300,900,1800,3600,14400,86400].includes(frame) && frameLabel(frame)}<ChevronDown size={13}/></button>}>
          {close=>frames.map(v=><MenuItem key={v} active={v===frame} onClick={()=>{desk.setFrame(v);close()}}>{frameLabel(v)}</MenuItem>)}
        </Popover>
      </div>
      <span className="v-line"/>
      <Popover button={open=><button className="chart-tool" title="Chart style" aria-expanded={open}><StyleIcon size={18}/><ChevronDown size={12}/></button>}>
        {close=>styles.map((v,i)=>{const Icon=styleIcons[i];return <MenuItem key={v} active={v===style} onClick={()=>{setStyle(v);close()}}><Icon size={16}/>{v}</MenuItem>})}
      </Popover>
      <span className="v-line"/>
      <Popover button={open=><button title="Indicators" className="chart-tool indicators-button" aria-expanded={open}><span className="fx">ƒ<span>x</span></span><span>Indicators</span></button>}>
        {()=> <><strong>Indicators</strong>{indicators.map((v,i)=><button key={v} onClick={()=>toggle(v)} aria-pressed={selected.includes(v)}><i className="study-color" style={{background:averages[i]?.color}}/>{v}{selected.includes(v)&&<Check size={15} className="end positive"/>}</button>)}</>}
      </Popover>
      <span className="grow"/>
      <Popover button={open=><IconButton className={tool==='Pan'?'':'positive'} title="Drawing tools" aria-expanded={open}><Pencil size={16}/></IconButton>}>
        {close=><>{(Object.keys(drawings) as Tool[]).map(name=>{const Icon=drawings[name];return <MenuItem key={name} active={tool===name} onClick={()=>{setTool(name);setFirst(undefined);close()}}><Icon size={16}/>{name}</MenuItem>})}
          <hr/><button disabled={!lines.length} onClick={()=>{setLines(lines.slice(0,-1));close()}}><Undo2 size={16}/>Undo</button>
          <button onClick={()=>{setLines([]);reset();close()}}><Trash2 size={16}/>Clear drawings</button></>}
      </Popover>
      <IconButton title="Reset chart" className="reset-chart" onClick={reset}><RotateCcw size={16}/></IconButton>
    </div>
    <div className={`plot ${tool==='Pan'?'':'drawing'}`} ref={ref}>{renderPlot()}
      {!bars?.length && <ChartNoAxesCombined className="waiting-icon" size={28}/>}
      {!!bars?.length && <div className={`chart-zoom ${scroll||zoom!==1?'moved':''}`}>
        <IconButton title="Zoom out" onClick={()=>zoomBy(.8)}><Minus size={14}/></IconButton>
        <IconButton title="Fit chart" onClick={reset}><Expand size={14}/></IconButton>
        <IconButton title="Zoom in" onClick={()=>zoomBy(1.25)}><Plus size={14}/></IconButton>
      </div>}
      {tool!=='Pan' && <button className="tool-hint" onClick={()=>{setFirst(undefined);setTool('Pan')}}>{tool} · {first?'Choose end point':'Click on chart'} · Cancel</button>}
    </div>
  </section>
}
