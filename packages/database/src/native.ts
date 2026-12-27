import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const executable = (bin: string, name: string) => join(bin, process.platform === 'win32' ? name + '.exe' : name)

function status(data: string) {
  try {
    const lines = readFileSync(join(data, 'postmaster.pid'), 'utf8').split(/\r?\n/)
    return {pid:Number(lines[0]), port:Number(lines[3]), ready:lines[7]?.trim() === 'ready'}
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export async function nativeDatabase(bin: string, home: string, port: number, password: string) {
  const data = join(home, 'pgdata')
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(?:SystemRoot|WINDIR|PATH|TEMP|TMP|TMPDIR|LANG|LC_ALL|COMSPEC|HOME|USERPROFILE|LOCALAPPDATA|APPDATA)$/i.test(name)))
  const options = { cwd:home, env, windowsHide:true, shell:false }
  const control = executable(bin, 'pg_ctl')
  const postgres = executable(bin, 'postgres')
  if (!existsSync(control) || !existsSync(postgres)) throw new Error('缺少 PostgreSQL 运行文件，请检查数据库安装目录。')
  const log = join(home, 'postgres.log')
  const registered = existsSync(join(data,'PG_VERSION'))
  const running = registered && spawnSync(control,['status','-D','pgdata'],{...options,stdio:'ignore'}).status === 0
  const close = (pid?: number) => {
    if (!pid || status(data)?.pid !== pid) return
    const result = spawnSync(control,['stop','-D','pgdata','-w','-t','15','-m','fast'],{...options,stdio:'ignore'})
    if (result.status !== 0 && status(data)?.pid === pid) throw new Error(`数据库未能正常退出，请查看 ${log}`)
  }
  if (registered && readFileSync(join(data,'PG_VERSION'),'utf8').trim() !== '16') {
    throw new Error('现有数据目录需要对应版本的 PostgreSQL，未改动原数据。')
  }
  if (running) {
    const current = status(data)
    if (!current?.ready || current.port !== port) throw new Error('数据库正在启动或端口已改变，请核对原数据库状态。')
    return
  }
  const fd = openSync(log,'a',0o600)
  try {
    if (!registered) {
      const name = `init-${randomUUID()}`
      writeFileSync(join(home,name),password,{flag:'wx',mode:0o600})
      try {
        const init = spawnSync(executable(bin,'initdb'),['-D','pgdata','-U','stockllm_admin','-A','scram-sha-256',
          '--pwfile',name,'--no-locale','--encoding=UTF8'],{...options,stdio:['ignore',fd,fd]})
        if (init.status !== 0) throw new Error(`数据库初始化失败，请查看 ${log}`)
      } finally {
        unlinkSync(join(home,name))
      }
    }
    const child = spawn(postgres,['-D','pgdata','-h','127.0.0.1','-p',String(port)],{
      ...options,stdio:['ignore',fd,fd],
    })
    let failed = false
    child.once('error',() => { failed = true })
    const deadline = Date.now()+60_000
    while (!failed && child.exitCode === null && !child.signalCode && Date.now() < deadline) {
      const current = status(data)
      if (current && current.pid === child.pid && current.port === port && current.ready) {
        child.unref()
        return () => close(child.pid)
      }
      await delay(150)
    }
    close(child.pid)
    throw new Error(`PostgreSQL 无法就绪，请检查端口 ${port} 和日志 ${log}`)
  } finally {
    closeSync(fd)
  }
}
