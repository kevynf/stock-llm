import { shanghai, version } from '../common.js'
import { DataError, sampleLimit } from '../contracts.js'

export interface Security {
  code: string
  name: string
  quote?: { price:number; change:number; day:string; source:string }
}

type Spot = (signal:AbortSignal) => Promise<Security[]>
type History = (day:string,signal:AbortSignal) => Promise<Security[]>
export type Universe = ReturnType<typeof stockUniverse>

export function requestedCodes(codes:string[] = []) {
  const unique = [...new Set(codes)]
  if (unique.length > sampleLimit) throw new DataError(422,`单次筛选最多指定 ${sampleLimit} 家公司`)
  return unique
}

export function stockUniverse(spot:Spot,history:History,limit:number) {
  const poolSize = Math.min(sampleLimit,Math.max(8,Math.trunc(limit || 24)))

  return async (day:string,signal:AbortSignal) => {
    const today = day === shanghai().slice(0,10)
    const directory = today ? await spot(signal) : await history(day,signal)
    const unique = [...new Map(directory.map(stock => [stock.code,stock])).values()]
    const ranked = ['00','30','60','68'].flatMap(prefix => {
      const group = unique.filter(stock => stock.code.startsWith(prefix))
        .map(stock => ({stock,key:version(stock.code)}))
        .sort((a,b) => a.key.localeCompare(b.key))
      return group.map(({stock},index) => ({stock,rank:index/group.length}))
    }).sort((a,b) => a.rank-b.rank || a.stock.code.localeCompare(b.stock.code))
    return {
      stocks:ranked.slice(0,poolSize).map(item => item.stock),
      scope:{method:'stratified' as const,population:ranked.length,source:today ? '新浪沪深 A 股目录' : 'BaoStock 沪深 A 股目录'},
    }
  }
}
