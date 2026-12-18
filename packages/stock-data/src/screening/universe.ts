import { shanghai } from '../common.js'

export interface Security {
  code: string
  name: string
  quote?: { price:number; change:number; day:string; source:string }
}

type Spot = (signal:AbortSignal) => Promise<(Security & {amount:number;price:number})[]>
export type Universe = (day:string,signal:AbortSignal) => Promise<Security[]>

export function stockUniverse(spot:Spot,history:Universe,limit:number):Universe {
  const poolSize = Math.min(50,Math.max(8,limit || 24))

  return async (day,signal) => {
    if (day !== shanghai().slice(0,10)) return (await history(day,signal)).slice(0,poolSize)
    const stocks = await spot(signal)
    return stocks
      .filter(item => item.amount >= 5e7 && item.price > 0)
      .sort((left,right) => right.amount-left.amount || left.code.localeCompare(right.code))
      .slice(0,poolSize)
  }
}
