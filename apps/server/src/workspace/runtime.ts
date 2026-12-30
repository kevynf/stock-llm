import type { WorkspaceAction } from '@stockllm/contracts'
import { digest, problem } from '../support.js'
import { calculate, inspectLibrary } from './compute.js'
import { exclusive, workspace } from './files.js'

export async function runWorkspace(id:string,signal:AbortSignal,readonly:boolean,cwd:string) {
  const files = workspace(id)
  const items = await files.list()
  const rules = items.find(file => file.name.toUpperCase()==='AGENTS.MD')
  const instructions = rules && (await files.read(rules.name)).slice(0,12000)
  return {
    cwd,
    instructions,
    readonly,
    async execute(request:WorkspaceAction, data:unknown) {
      return exclusive(id,async () => {
        signal.throwIfAborted()
        const {action,name='',text='',before='',offset=0} = request
        if (action === 'inspect') return inspectLibrary(text)
        if (action === 'calculate') {
          if (name && !name.toLowerCase().endsWith('.js')) throw problem(422,'仅可运行工作区 JavaScript 文件')
          const script = name ? await files.read(name,request.version) : text
          const inputs:Record<string,string> = {}
          for (const file of request.files ?? []) inputs[file] = await files.read(file)
          const versions = Object.fromEntries(Object.entries(inputs).map(([key,value])=>[key,digest(value)]))
          const result = await calculate(script,{data,files:inputs,window:request.window},signal)
          return {...result,window:request.window,sort:request.sort,script,scriptFile:name || undefined,scriptVersion:digest(script),files:versions,
            inputs:request.inputs?.map((item,i)=>({...item,snapshot:digest((data as unknown[])[i])}))}
        }
        if (action === 'ls' || action === 'find' || action === 'grep') {
          const entries = await files.list()
          if (action !== 'grep') return entries.filter(file => file.name.toLowerCase().includes(text.toLowerCase()))
            .slice(offset,offset+100).map(({name,bytes,modified}) => ({name,bytes,modified}))
          const matches = []
          for (const file of entries) {
            signal.throwIfAborted()
            if (name && name !== file.name) continue
            const lines = (await files.read(file.name)).split('\n')
            for (const [index,line] of lines.entries()) {
              const start = line.indexOf(text)
              if (start >= 0) matches.push({name:file.name,line:index+1,text:line.slice(Math.max(0,start-80),start+180)})
              if (matches.length >= 40) return matches
            }
          }
          return matches
        }
        if (action === 'read') {
          const body = await files.read(name)
          return {length:body.length,text:body.slice(offset,offset+16000)}
        }
        if (readonly) throw problem(403,'试跑和自动化不允许修改文件')
        if (action === 'edit') {
          const body = await files.read(name)
          if (!before || body.indexOf(before)<0 || body.indexOf(before)!==body.lastIndexOf(before)) throw problem(409,'被替换的内容必须唯一')
          await files.write(name,body.replace(before,()=>text))
        } else if (action === 'write') await files.write(name,text)
        else throw problem(422,'未知文件操作')
        return {name,saved:true}
      })
    },
  }
}
