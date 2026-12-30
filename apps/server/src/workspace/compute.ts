import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import type { SeriesWindow } from '@stockllm/contracts'
import { problem } from '../support.js'

const manifest = import.meta.resolve('simple-statistics/package.json')
const libraryVersion = readFile(new URL(manifest),'utf8').then(text=>String(JSON.parse(text).version))
const declarations = readFile(new URL('index.d.ts',manifest),'utf8').then(text=>
  [...text.matchAll(/default\s+as\s+(\w+)\s*}\s*from\s*"\.\/src\/(\w+)"/g)].map(([,name,file])=>({name,file})))

export async function inspectLibrary(search:string) {
  const entries = await declarations
  const term = search.trim().replace(/^ss\./i,'').toLowerCase()
  const names = entries.filter(entry=>entry.name.toLowerCase().includes(term))
  const signatures = search ? await Promise.all(names.slice(0,20).map(async ({name,file})=>{
    const source = await readFile(new URL('src/'+file+'.d.ts',manifest),'utf8')
    return {name,signature:source.replace(/\/\*[\s\S]*?\*\//g,'').replace(/\s+/g,' ').trim().slice(0,600)}
  })) : undefined
  const helpers = 'series'.includes(term) ? ['series(dataset, {days?,before?,after?}) → {rows:[{bar,prev:Bar[],next:Bar[]}],excluded,window}'] : []
  return {library:'simple-statistics',version:await libraryVersion,namespace:'ss',exports:names.map(item=>item.name),signatures,helpers}
}

let compiled:Promise<WebAssembly.Module> | undefined
let statistics:Promise<string> | undefined

const seriesRuntime = `
const windows = new Set()
const used = new Set()
function series(dataset, {days=dataset.bars.length, before=0, after=0}={}) {
  if (![days,before,after].every(n=>Number.isSafeInteger(n) && n>=0)) throw new TypeError()
  const bars = dataset.bars
  const all = (dataset.history ?? []).concat(bars)
  const start = all.length-Math.min(days,bars.length)
  const rows = [], excluded = []
  const gaps = dataset.missing_dates ?? []
  for (let i=start;i<all.length;i++) {
    const bar = all[i]
    const left = i-before, right = i+after
    const reason = left<0 ? '前置数据不足' : right>=all.length ? '后续数据不足' :
      gaps.some(date=>date>=all[left].date && date<=all[right].date) ? '区间缺失行情' : null
    if (reason) excluded.push({date:bar.date,reason})
    else rows.push({bar,prev:all.slice(left,i),next:all.slice(i+1,right+1)})
  }
  const window = {code:dataset.code,start:all[start]?.date,end:all.at(-1)?.date,days,before,after,
    available:all.length-start,eligible:rows.length,excluded}
  windows.add(JSON.stringify(window))
  return {rows,excluded,window}
}
if (input.window) {
  for (const dataset of input.data) {
    const daily = Array.isArray(dataset?.prices?.bars) ? dataset.prices : dataset
    if (!Array.isArray(daily?.bars) || !Array.isArray(daily.history)) continue
    const {rows,window,excluded} = series(daily,input.window)
    Object.assign(daily,{window,excluded})
    Object.defineProperty(daily,'rows',{enumerable:true,configurable:true,get(){
      used.add(daily.code)
      return rows
    }})
  }
}
`

const serializeResult = `
const omitted = new Set()
const serialized = JSON.stringify(result,(key,value)=>{
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('nonfinite')
  if (typeof value === 'function' || typeof value === 'symbol' || value === undefined) omitted.add(key)
  return value
})
return JSON.stringify({json:serialized,omitted:[...omitted],windows:[...windows],windowReads:[...used]})
`

export async function calculate(script:string,input:{data:unknown;files:Record<string,string>;window?:SeriesWindow},signal:AbortSignal) {
  const data = JSON.stringify(input)
  if (script.length > 16000 || Buffer.byteLength(data) > 4*1024*1024) throw problem(413,'计算输入过大，请缩小范围')
  const {QuickJS,JSException} = await import('quickjs-wasi')
  compiled ??= readFile(createRequire(import.meta.url).resolve('quickjs-wasi/quickjs.wasm'))
    .then(bytes => WebAssembly.compile(new Uint8Array(bytes)))
  statistics ??= readFile(new URL('./dist/simple-statistics.min.js',manifest),'utf8')
  const [wasm,library] = await Promise.all([compiled,statistics])
  signal.throwIfAborted()
  let deadline = Infinity
  const vm = await QuickJS.create({wasm,memoryLimit:32*1024*1024,
    interruptHandler:() => signal.aborted || performance.now() >= deadline})
  try {
    vm.evalCode(library).dispose()
    const calls = new Map<string,number>()
    const track = vm.newFunction('track',key=>{
      const name = key.toString()
      calls.set(name,(calls.get(name) ?? 0)+1)
      return vm.undefined
    })
    vm.setProp(vm.global,'__track',track)
    track.dispose()
    vm.evalCode('((log)=>{delete globalThis.__track;for(const [name,fn] of Object.entries(ss)){if(typeof fn==="function")ss[name]=new Proxy(fn,{apply(target,self,args){log(name);return Reflect.apply(target,self,args)}})}})(globalThis.__track)').dispose()
    deadline = performance.now()+750
    const program = `((input)=>{ "use strict";
      ${seriesRuntime}
      const result=(({data,files})=>{
        ${script}
      })(input)
      ${serializeResult}
    })(JSON.parse(${JSON.stringify(data)}))`
    const entry = JSON.parse(vm.evalCode(program).toString())
    if (entry.json === undefined) throw problem(422,'脚本没有可序列化的返回值，请用 return 返回 JSON 数据')
    if (Buffer.byteLength(entry.json)>32000) throw problem(413,'计算结果过大，请只返回需要的统计量')
    const windows = (entry.windows as string[]).map(item=>JSON.parse(item))
    return {result:JSON.parse(entry.json) as unknown,windows,windowReads:entry.windowReads as string[],
      omitted:entry.omitted.length ? entry.omitted as string[] : undefined,
      library:'simple-statistics',version:await libraryVersion,calls:Object.fromEntries(calls)}
  } catch (error) {
    signal.throwIfAborted()
    if (performance.now() >= deadline) throw problem(422,'计算已超时')
    if (error instanceof Error && 'statusCode' in error) throw error
    if (error instanceof JSException) {
      if (error.message === 'nonfinite') throw problem(422,'脚本返回了非有限数值，请核对空样本或分母')
      const variable = error.message.match(/^([a-zA-Z_$][\w$]*) is not defined$/)?.[1]
      if (variable && error.name === 'ReferenceError') {
        throw problem(422,`变量 ${variable} 未定义。可用输入为 data 和 files，区分大小写。`)
      }
      if (error.name === 'SyntaxError') throw problem(422,'JavaScript 语法错误，请检查脚本')
      if (error.name === 'TypeError') throw problem(422,'数据类型或字段访问错误，请检查所选数据集结构')
    }
    throw problem(422,'计算失败，请检查脚本和返回值是否为有限数值')
  } finally { vm.dispose() }
}
