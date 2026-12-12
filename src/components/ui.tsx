import { useEffect, useRef, useState, type ReactNode, type SelectHTMLAttributes, type ButtonHTMLAttributes } from 'react'
import { ArrowDownRight, ArrowUpRight, Check, ChevronDown, CircleAlert, CircleCheck, Minus, Plus, X } from 'lucide-react'
import type { Bias } from '../core/signals'
import { TradingDesk } from '../desk'

export const desk = new TradingDesk()
export function IconButton({title,children,...rest}: ButtonHTMLAttributes<HTMLButtonElement> & {title:string}) {
  return <button {...rest} title={title} aria-label={title} type="button" className={`icon-btn ${rest.className ?? ''}`}>{children}</button>
}
export function Select({className, ...rest}: SelectHTMLAttributes<HTMLSelectElement>) {
  return <div className={`select ${className ?? ''}`}><select {...rest}/><ChevronDown size={15}/></div>
}
export function Segments<T extends string>({options, value, onChange, disabled = false, label}: {
  options:readonly T[]; value:T; onChange:(v:T)=>void; disabled?:boolean; label:string
}) {
  return <div className="segments" role="group" aria-label={label}>{options.map(o => <button key={o} type="button" disabled={disabled}
    onClick={() => onChange(o)} aria-pressed={value===o} className={value===o ? 'selected':''}>{o}</button>)}</div>
}
export function Stepper({label,value,onChange,step,min,max,fixed,disabled}: {
  label:string;value:string;onChange:(s:string)=>void;step:number;min:number;max:number;fixed:number;disabled?:boolean
}) {
  const shift = (d:number) => onChange(Math.min(max,Math.max(min,(Number(value)||0)+d*step)).toFixed(fixed))
  return <div className="stepper">
    <IconButton title={`Decrease ${label}`} disabled={disabled || +value <= min} onClick={() => shift(-1)}><Minus size={17}/></IconButton>
    <input aria-label={label} disabled={disabled} type="number" inputMode="decimal" min={min} max={max} step={step} value={value} onChange={e => onChange(e.target.value)}/>
    <IconButton title={`Increase ${label}`} disabled={disabled || +value >= max} onClick={() => shift(1)}><Plus size={17}/></IconButton>
  </div>
}
export function SideTag({side}:{side:Bias}) {
  const Arrow = side==='buy' ? ArrowUpRight : side === 'sell' ? ArrowDownRight : Minus
  return <span className={`side ${side}`}><Arrow size={14} strokeWidth={2.5}/>{side==='wait' ? 'Wait' : side==='buy' ? 'Buy' : 'Sell'}</span>
}
export function Strength({score}:{score:number}) {
  return <span className="strength" title="Rule agreement, not win probability"><span className="strength-track"><i style={{width:`${score}%`}}/></span>{score}%</span>
}
export function Empty({children,icon}:{children:ReactNode;icon:ReactNode}) {
  return <div className="empty-state">{icon}<div>{children}</div></div>
}
export function Toggle({checked,onChange,label}:{checked:boolean;onChange:(v:boolean)=>void;label:string}) {
  return <button type="button" className="switch" role="switch" aria-label={label} aria-checked={checked} onClick={() => onChange(!checked)}><span/></button>
}
export function Modal({title,children,wide=false, busy=false}:{title:string;children:ReactNode;wide?:boolean;busy?:boolean}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  },[])
  return <dialog ref={ref} className={wide ? 'wide-dialog' : ''} aria-labelledby="dialog-heading"
    onCancel={e => { e.preventDefault(); desk.show() }} onClick={e => {
      const rect = e.currentTarget.getBoundingClientRect()
      if (e.target === ref.current && (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)) desk.show()
    }}>
    <header className="modal-heading"><h2 id="dialog-heading">{title}</h2><IconButton disabled={busy} title="Close dialog" onClick={() => desk.show()}><X size={20}/></IconButton></header>
    <div className="modal-body">{children}</div>
  </dialog>
}
export function Popover({button,children,align='right',className=''}:{
  button:(open:boolean)=>ReactNode;children:(close:()=>void)=>ReactNode;align?:'left'|'right';className?:string
}) {
  const [open,setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e:PointerEvent) => {if (!ref.current?.contains(e.target as Node)) setOpen(false)}
    const escape = (e:KeyboardEvent) => {if (e.key==='Escape') setOpen(false)}
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape)
    return () => {document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)}
  },[open])
  return <div ref={ref} className={`popover ${className}`}>
    <div onClick={() => setOpen(!open)} className="popover-trigger">{button(open)}</div>
    {open && <div className={`menu ${align}`}>{children(() => setOpen(false))}</div>}
  </div>
}
export function MenuItem({active,children,onClick}:{active:boolean;children:ReactNode;onClick:()=>void}) {
  return <button type="button" onClick={onClick} className={active ? 'is-active':''}>{children}{active && <Check size={15} className="end"/>}</button>
}
export function Toast({toast}:{toast?:{text:string;error:boolean}}) {
  if (!toast) return null
  return <div role="status" className={`toast ${toast.error ? 'error':''}`}>{toast.error ? <CircleAlert size={18}/> : <CircleCheck size={18}/>}
    <span>{toast.text}</span><IconButton title="Dismiss" onClick={() => desk.dismiss()}><X size={16}/></IconButton></div>
}
