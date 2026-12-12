import type { Book, ContractSpec, Instrument, Order, Position, Preview, Quotes, Series } from '../core/model'

export interface Update { book?: Book; quotes?: Quotes; series?: Series; warning?: string }
export interface Broker {
  start(emit: (update: Update) => void, offline: (reason: string) => void): Promise<{ markets: Instrument[]; book: Book }>
  watch(ids: string[], frame: number): void
  contracts?(symbol: string): Promise<ContractSpec[]>
  preview(order: Order): Promise<Preview>
  execute(preview: Preview): Promise<string>
  closePosition(position: Position): Promise<void>
  dispose(): void
}
