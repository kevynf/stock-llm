import { defineTool, type ToolDefinition } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import type { CalculationOutput, WorkspaceAction } from '@stockllm/contracts'
import type { AgentOptions } from './agent-contract.js'
import { type describeReference, record } from './evidence.js'

const name = Type.String({minLength:1,maxLength:100})
const text = Type.String({maxLength:16000})
const offset = Type.Optional(Type.Integer({minimum:0}))
const strict = {additionalProperties:false}
const windowOptions = Type.Object({
  days:Type.Optional(Type.Integer({minimum:1,description:'末尾研究天数，默认整个 bars'})),
  before:Type.Optional(Type.Integer({minimum:0,description:'每行所需前置天数，自动衔接 history'})),
  after:Type.Optional(Type.Integer({minimum:0,description:'每行所需后续天数，不足时排除该行'})),
},{...strict,description:'日线滑动窗口。为各日线数据集增加 rows: {bar, prev: Bar[], next: Bar[]}[]，均按时间升序。'})
const ordering = Type.Object({
  by:Type.String({minLength:1,description:'返回记录中的数值或百分比字段'}),
  direction:Type.Enum(['asc','desc']),
},{...strict,description:'同步排序返回值和界面表格，空值排末尾。'})

export interface Dataset { data:unknown; references:string[] }

function daily(value:unknown) {
  if (!record(value)) return
  const source = record(value.prices) ? value.prices : value
  if (Array.isArray(source.bars) && Array.isArray(source.history)) {
    return {source,path:source===value ? '' : 'prices.', bars:source.bars, history:source.history}
  }
}

export function datasetPreview(value:unknown,compact:boolean) {
  const series = daily(value)
  if (!series || !record(value)) return value
  const {path,bars,history,source} = series
  const view = {
    ...source,bars:compact ? undefined : bars,history:undefined,
    history_count:history.length,history_start:history[0]?.date,history_end:history.at(-1)?.date,
    preview:compact ? {first:bars[0],last:bars.at(-1)} : undefined,
    access:compact ? {arrays:[path+'bars',path+'history'],dates:'inspect.dates',windowed:path+'rows',options:'calculate.window',
      prices:source.price_scale ? 'bar.ticks 为精确比较用的整数价，除以 price_scale 得元价' : undefined,
      prevClose:'前一交易日实际收盘价，含窗口首日，缺失为 null'} : undefined,
  }
  return path ? {...value,prices:view} : view
}

function describe(value:unknown) {
  const series = daily(value)
  if (series) return {code:series.source.code,path:series.path+'bars',
    count:series.bars.length,start:series.bars[0]?.date,end:series.bars.at(-1)?.date,
    history:series.history.length,price_scale:series.source.price_scale,sample:series.bars.at(-1)}
  const row = Array.isArray(value) ? value[0] : value
  if (!record(row)) return {type:typeof row}
  return {fields:Object.fromEntries(Object.entries(row).map(([key,item])=>[key,
    Array.isArray(item) ? {count:item.length,fields:record(item[0]) ? Object.keys(item[0]) : undefined} :
    record(item) ? Object.keys(item) : item===null ? null : typeof item]))}
}

type Register = (id:string,value:unknown)=>ReturnType<typeof describeReference>

function calculationOutput(output:CalculationOutput, register:Register) {
  const {table,value,evidence_id,...details} = output
  const rows = table?.rows
  const displayed = rows && record(value) && Array.isArray(value.rows) ? {...value,rows} : rows ?? value
  return {value:displayed,references:[register(evidence_id,displayed)],sort:table?.sort,...details}
}

export function workspaceTools(workspace:NonNullable<AgentOptions['workspace']>, datasets:Dataset[], register:Register):ToolDefinition[] {
  async function run(request:WorkspaceAction, data:unknown = []) {
    const value = await workspace.execute(request,data)
    const response = request.action === 'calculate' && record(value) && typeof value.evidence_id === 'string'
      ? calculationOutput(value as CalculationOutput,register) : value
    return {content:[{type:'text' as const,text:JSON.stringify(response)}],details:undefined}
  }
  const tools:ToolDefinition[] = [
    defineTool({
      name:'ls',label:'列出工作区文件',description:'列出本对话的文件，每次最多 100 项。',parameters:Type.Object({offset},strict),
      annotations:{readOnlyHint:true},execute:(_,input)=>run({action:'ls',...input}),
    }),
    defineTool({
      name:'find',label:'查找文件',description:'按文件名片段查找文件。',parameters:Type.Object({text,offset},strict),
      annotations:{readOnlyHint:true},execute:(_,input)=>run({action:'find',...input}),
    }),
    defineTool({
      name:'grep',label:'搜索文件内容',description:'按字面文本搜索工作区文件。',parameters:Type.Object({text,name:Type.Optional(name)},strict),
      annotations:{readOnlyHint:true},execute:(_,input)=>run({action:'grep',...input}),
    }),
    defineTool({
      name:'read',label:'读取文件',description:'读取本对话 UTF-8 文本，offset 为字符偏移。',parameters:Type.Object({name,offset},strict),
      annotations:{readOnlyHint:true},execute:(_,input)=>run({action:'read',...input}),
    }),
    defineTool({
      name:'inspect',label:'查看数据集与函数签名',
      description:'查看本轮数据集结构、按日期核对行情或分页读取日线。search 按函数名查签名。',
      parameters:Type.Object({
        search:Type.Optional(Type.String({maxLength:100})),
        dataset:Type.Optional(Type.Integer({minimum:1,description:'本轮数据集编号，读取日线时使用'})),
        dates:Type.Optional(Type.Array(Type.String({pattern:'^\\d{4}-\\d{2}-\\d{2}$'}),{
          minItems:1,uniqueItems:true,description:'按日期读取日线，默认查询本轮全部日线数据集',
        })),
        field:Type.Optional(Type.Enum(['bars','history'])),offset,
      },strict),
      annotations:{readOnlyHint:true},
      execute:async (_,input)=>{
        const selected = input.dataset ? datasets[input.dataset-1] : undefined
        if (input.dataset && !selected) throw new Error('未找到本轮数据集')
        const dates = input.dates
        if (dates) {
          const field = input.field ?? 'bars'
          const matches = datasets.flatMap(({data},i)=>{
            if (selected && i+1 !== input.dataset) return []
            const series = daily(data)
            if (!series) return []
            const byDay = new Map(series[field].map(bar=>[bar.date,bar]))
            return [{dataset:i+1,code:series.source.code,field,
              rows:dates.filter(date=>byDay.has(date)).map(date=>byDay.get(date)),
              unavailable:dates.filter(date=>!byDay.has(date))}]
          })
          if (!matches.length) throw new Error('当前范围没有日线数据集')
          return {content:[{type:'text' as const,text:JSON.stringify({datasets:matches})}],details:undefined}
        }
        if (input.field && !selected) throw new Error('分页读取日线需要 dataset 编号')
        const rows = selected && daily(selected.data)?.[input.field ?? 'bars']
        if (input.field && !rows) throw new Error('所选数据集不含日线')
        const start = input.offset ?? 0
        const page = rows?.slice(start,start+50)
        const library = !selected || input.search ? await workspace.execute({action:'inspect',text:input.search},[]) : undefined
        const available = datasets.flatMap(({data},i)=>!selected || i+1===input.dataset ? [{dataset:i+1,...describe(data)}] : [])
        const slice = rows && page ? {field:input.field ?? 'bars',offset:start,count:rows.length,rows:page,
          next:start+page.length<rows.length ? start+page.length : undefined} : undefined
        return {content:[{type:'text' as const,text:JSON.stringify({library,datasets:available,slice})}],details:undefined}
      },
    }),
    defineTool({
      name:'calculate',label:'运行计算脚本',
      description:'用 QuickJS 计算本轮数据。data 是完整数据集数组，ss 是 simple-statistics，files 按文件名索引。无网络或宿主 API。',
      parameters:Type.Object({
        datasets:Type.Optional(Type.Array(Type.Integer({minimum:1}),{maxItems:50,uniqueItems:true,description:'按编号选择并排列 data，默认全部'})),
        window:Type.Optional(windowOptions),
        script:Type.Optional(Type.String({minLength:1,maxLength:16000,description:'JavaScript 函数体，return 任意 JSON。记录数组支持表格与逐项引用。可调用 series(dataset, options)。'})),
        scriptFile:Type.Optional(Type.Object({name,version:Type.Optional(name)},strict)),
        files:Type.Optional(Type.Array(name,{maxItems:4,uniqueItems:true})),
        sort:Type.Optional(ordering),
      },strict),
      annotations:{readOnlyHint:true},executionMode:'sequential',
      execute:async (_,input)=>{
        if (!input.script && !input.scriptFile) throw new Error('缺少 script 或 scriptFile')
        const ids = input.datasets ?? datasets.map((_,i)=>i+1)
        if (ids.some(id=>id>datasets.length)) throw new Error('未找到本轮数据集')
        if (input.window && !ids.some(id=>daily(datasets[id-1].data))) throw new Error('窗口需要日线数据集，可通过 inspect 查看本轮数据')
        const inputs = ids.map(dataset=>({dataset,references:datasets[dataset-1].references}))
        const file = input.script ? undefined : input.scriptFile
        return run({action:'calculate',text:input.script,name:file?.name,version:file?.version,files:input.files,
          window:input.window,sort:input.sort,inputs},ids.map(id=>datasets[id-1].data))
      },
    }),
  ]
  if (!workspace.readonly) tools.push(
    defineTool({
      name:'write',label:'保存文件',description:'保存或更新本对话文件，保留历史。支持 md、txt、csv、json、js、tsv。AGENTS.md 仅用户可改。',
      parameters:Type.Object({name,text},strict),executionMode:'sequential',execute:(_,input)=>run({action:'write',...input}),
    }),
    defineTool({
      name:'edit',label:'编辑文件',description:'将唯一匹配的 before 替换成 text，更新原文件并保留历史。',
      parameters:Type.Object({name,before:text,text},strict),executionMode:'sequential',execute:(_,input)=>run({action:'edit',...input}),
    }),
  )
  return tools
}
