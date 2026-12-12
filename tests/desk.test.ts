import {test} from 'node:test'
import assert from 'node:assert/strict'
import {TradingDesk, orderFor} from '../src/desk'
import {advancePaper, openPaper, paperPreview} from '../src/core/simulator'
import {analyse} from '../src/core/signals'

test('paper MT5 requires confirmation and supports manual close without expiry', async () => {
  const d = new TradingDesk()
  await d.review('buy')
  assert.equal(d.snapshot().book.positions.length, 0)
  await d.confirm(false)
  const [position] = d.snapshot().book.positions
  assert.ok(position)
  assert.equal(position.expires, undefined)
  d.show({type:'close',id:position.id})
  await d.confirm(false)
  assert.equal(d.snapshot().book.positions.length, 0)
  assert.equal(d.snapshot().book.history[0]?.id, position.id)
})

test('paper options deduct stake and settle after the specified number of ticks', () => {
  const d = new TradingDesk()
  d.switchPlatform('Options')
  d.updateTicket({unit:'t',duration:'5'})
  const s = d.snapshot(), order = orderFor(s,'buy')
  assert.equal(order.option?.duration_unit,'t')
  let book = openPaper(s.book,paperPreview(order,s.book,s.time),s.time,'test-contract')
  assert.equal(book.account.balance,s.book.account.balance-order.size)
  const q = s.quotes[order.symbol]
  for(let i=1;i<=5;i++) {
    assert.equal(book.positions.length,1)
    book = advancePaper(book,{[order.symbol]:{...q,time:s.time+i,price:order.entry+.001}},s.time+i)
  }
  assert.equal(book.positions.length,0)
  assert.ok(book.history[0].profit>0)
})

test('stale quotes and stops on the wrong side are rejected', () => {
  const d = new TradingDesk(), s = d.snapshot(), q = s.quotes[s.instrument.id]
  assert.throws(()=>orderFor({...s,quotes:{...s.quotes,[s.instrument.id]:{...q,time:s.time-60}}},'buy'),/quote|price/i)
  d.updateTicket({sl:String(q.price+1)})
  assert.throws(()=>orderFor(d.snapshot(),'buy'),/stop loss/i)
})

test('changing the forming candle does not change the signal', () => {
  const s = new TradingDesk().snapshot(), bars = s.series[s.instrument.id]
  const altered = [...bars.slice(0,-1),{...bars.at(-1)!,close:99,high:99}]
  const run = (data:typeof bars) => analyse(s.instrument,data,s.frame,s.risk.strategy)
  assert.ok(run(bars))
  assert.deepEqual(run(bars),run(altered))
})

test('Auto enters a qualifying paper signal and stops at the trade limit', async () => {
  const d = new TradingDesk()
  d.startBot({...d.snapshot().risk,maxTrades:1}, false)
  await new Promise(resolve=>setImmediate(resolve))
  const s = d.snapshot()
  assert.equal(s.book.positions[0]?.mode,'Auto')
  assert.equal(s.bot,undefined)
  assert.ok(s.logs.some(entry=>entry.text.includes('Session trade limit reached')))
})
