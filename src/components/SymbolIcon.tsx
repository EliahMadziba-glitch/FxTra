import { Bitcoin, ChartNoAxesCombined, ChartSpline, ChartColumn, Layers, TrendingDown, TrendingUp } from 'lucide-react'
import type { Instrument } from '../core/model'
import eu from 'circle-flags/flags/eu.svg'
import us from 'circle-flags/flags/us.svg'
import gb from 'circle-flags/flags/gb.svg'
import jp from 'circle-flags/flags/jp.svg'
import au from 'circle-flags/flags/au.svg'
import nz from 'circle-flags/flags/nz.svg'
import ch from 'circle-flags/flags/ch.svg'
import ca from 'circle-flags/flags/ca.svg'
import sg from 'circle-flags/flags/sg.svg'
import za from 'circle-flags/flags/za.svg'
import pl from 'circle-flags/flags/pl.svg'
import mx from 'circle-flags/flags/mx.svg'
import no from 'circle-flags/flags/no.svg'
import se from 'circle-flags/flags/se.svg'
import tr from 'circle-flags/flags/tr.svg'
import hk from 'circle-flags/flags/hk.svg'
import cn from 'circle-flags/flags/cn.svg'
import dk from 'circle-flags/flags/dk.svg'
import hu from 'circle-flags/flags/hu.svg'
import de from 'circle-flags/flags/de.svg'
import fr from 'circle-flags/flags/fr.svg'
import es from 'circle-flags/flags/es.svg'

const flags:Record<string,string> = {EUR:eu,USD:us,GBP:gb,JPY:jp,AUD:au,NZD:nz,CHF:ch,CAD:ca,SGD:sg,ZAR:za,PLN:pl,MXN:mx,NOK:no,SEK:se,TRY:tr,HKD:hk,CNH:cn,DKK:dk,HUF:hu,US:us,Wall:us,Japan:jp,Germany:de,France:fr,Euro:eu,UK:gb,Swiss:ch,Australia:au,Spain:es,Hong:hk}
export function SymbolIcon({s,size=32}:{s?:Instrument;size?:number}) {
  const name = s?.name ?? '', code = name.toUpperCase().replace(/[^A-Z]/g,'')
  const a = flags[code.slice(0,3)], b=flags[code.slice(3,6)]
  const pair = a && b && s?.category==='Forex'
  const stockFlag = s?.category === 'Stock indices' && flags[name.split(' ')[0]]
  function artwork() {
    if (pair) return <><img src={a} alt=""/><img src={b} alt=""/></>
    if (stockFlag) return <img src={stockFlag} alt=""/>
    if (code.startsWith('BTC')) return <span className="coin btc"><Bitcoin size="80%" strokeWidth={2.8}/></span>
    if (code.startsWith('ETH')) return <span className="coin eth"><svg viewBox="0 0 28 28" fill="white"><path d="m14 2-7 12 7 4zM7 15.5l7 10V20z"/><path opacity=".65" d="m14 2 7 12-7 4zm7 13.5-7 10V20z"/></svg></span>
    if (/XAU|GOLD|XAG|SILVER/.test(code)) return <span className={`coin ${/XAG|SILVER/.test(code)?'silver':'gold'}`}>
      <svg viewBox="0 0 32 32" fill="white"><path d="M13 8h6l2 7H11zm-6 9h7l1.5 6H5zm11 0h7l2 6H16.5z"/></svg></span>
    if (/BOOM|CRASH/.test(code)) return code.includes('BOOM') ? <span className="coin boom"><TrendingUp size="69%" strokeWidth="2.6"/></span> : <span className="coin crash"><TrendingDown size="69%" strokeWidth="2.6"/></span>
    if (s?.category==='Synthetic') return <span className="coin synth"><ChartSpline size="66%" strokeWidth={2.5}/></span>
    if (s?.category==='ETFs') return <span className="coin"><Layers size="60%"/></span>
    if (s?.category==='Stocks' || s?.category==='Crypto') return <span className="coin">{code[0]}</span>
    if (s?.category==='Commodities') return <span className="coin gold"><ChartColumn size="70%"/></span>
    return <span className="coin"><ChartNoAxesCombined size="65%"/></span>
  }
  return <span className={`symbol-icon ${pair?'pair':''}`} style={{width:size,height:size,fontSize:size*.5}} aria-hidden>{artwork()}</span>
}
