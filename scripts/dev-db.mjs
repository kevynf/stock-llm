import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const image = 'pgvector/pgvector:pg16'

export function run(command, args, env = process.env, cwd = process.cwd()) {
  const result = spawnSync(command, args, { cwd, env, windowsHide: true, stdio: 'inherit' })
  if (result.error?.code === 'ENOENT' && command === 'docker') {
    throw new Error('未找到开发库。可使用项目内 PostgreSQL + pgvector、已有开发库、WSLc 或 Docker。详见 docs/deployment.md 的「本地运行」。')
  }
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} 执行失败（${result.status ?? result.signal}）`)
}

export function port(value, fallback) {
  const number = Number(value || fallback)
  if (!Number.isInteger(number) || number < 1 || number > 65535) throw new Error('端口须在 1 到 65535 之间')
  return String(number)
}

function credentials(config) {
  const names = ['STOCKLLM_ADMIN_DB_PASSWORD', 'STOCKLLM_APP_DB_PASSWORD', 'STOCKLLM_MARKET_DB_PASSWORD']
  const missing = names.filter(name => !config[name])
  if (!missing.length) return
  const lines = missing.map(name => {
    config[name] = randomBytes(32).toString('hex')
    return `${name}=${config[name]}`
  })
  appendFileSync('.env.dev', `\n${lines.join('\n')}\n`, { mode: 0o600 })
}

function withSecretFile(content, execute) {
  mkdirSync('.stockllm-dev', { recursive: true, mode: 0o700 })
  const file = resolve('.stockllm-dev', `init-${randomBytes(12).toString('hex')}`)
  writeFileSync(file, content, { flag: 'wx', mode: 0o600 })
  try {
    execute(file)
  } finally {
    unlinkSync(file)
  }
}

async function startWindowsDatabase(bin, data, databasePort, env, log) {
  const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const launcher = join(import.meta.dirname, 'start-postgres.ps1')
  const result = spawnSync(powershell, [
    '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-File', launcher,
    join(bin, 'postgres.exe'), data, databasePort,
  ], { env, detached: true, windowsHide: true, shell: false, encoding: 'utf8', timeout: 15000 })
  if (result.error) throw result.error
  const pid = Number(result.stdout.trim())
  if (result.status !== 0 || !Number.isSafeInteger(pid) || pid <= 0) {
    throw new Error(`无法启动本地 PostgreSQL，请检查 ${launcher} 的执行权限和数据库路径`)
  }
  const failed = new Error(`PostgreSQL 启动失败，请查看 ${log} 和同目录的 postgres-startup.log`)
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0)
      const lines = readFileSync(join(data, 'postmaster.pid'), 'utf8').split(/\r?\n/)
      if (Number(lines[0]) === pid && lines[3] === databasePort && lines[7]?.trim() === 'ready') return
    } catch (error) {
      if (error.code === 'ESRCH') throw failed
      if (error.code !== 'ENOENT') throw error
    }
    await delay(200)
  }
  throw failed
}

async function nativeDatabase(bin, databasePort, password, env, stop) {
  const data = resolve('.stockllm-dev/pgdata')
  const control = join(bin, 'pg_ctl')
  const options = ['-D', data, '-w']
  const status = spawnSync(control, ['status', '-D', data], { env, stdio: 'ignore', windowsHide: true })
  if (status.error) throw status.error
  if (stop) {
    if (status.status === 0) run(control, ['stop', ...options, '-m', 'fast'], env)
    return
  }
  if (!existsSync(join(data, 'PG_VERSION'))) {
    withSecretFile(password, file => {
      run(join(bin, 'initdb'), ['-D', data, '-U', 'stockllm_admin', '-A', 'scram-sha-256',
        '--pwfile', file, '--no-locale', '--encoding=UTF8'], env)
    })
  } else if (status.status === 0) {
    const current = readFileSync(join(data, 'postmaster.pid'), 'utf8').split(/\r?\n/)[3]
    if (current !== databasePort) throw new Error(`开发库正在监听 ${current}，修改端口前请先执行 pnpm db:down`)
  }
  if (status.status !== 0) {
    const log = resolve('.stockllm-dev/postgres.log')
    if (process.platform === 'win32') return startWindowsDatabase(bin, data, databasePort, env, log)
    const result = spawnSync(control, ['start', ...options, '-l', log, '-o', `-h 127.0.0.1 -p ${databasePort}`],
      { env, detached: true, windowsHide: true, stdio: 'ignore' })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(`PostgreSQL 启动失败，请查看 ${log}`)
  }
}

async function containerDatabase(engine, databasePort, password, env, stop) {
  const name = `stockllm-pg-${createHash('sha256').update(process.cwd()).digest('hex').slice(0, 10)}`
  const inspect = spawnSync(engine, ['container', 'inspect', name], { env, encoding: 'utf8', windowsHide: true })
  const container = inspect.status === 0 ? JSON.parse(inspect.stdout)[0] : null
  if (stop) {
    if (container?.State.Running) run(engine, ['stop', name], env)
    return
  }
  if (container) {
    const ports = container.Ports || container.HostConfig.PortBindings
    const binding = ports['5432/tcp']?.[0]
    if (binding?.HostIp !== '127.0.0.1' || String(binding.HostPort) !== databasePort) {
      throw new Error(`请核对 ${name} 的回环端口映射和 STOCKLLM_DEV_DB_PORT`)
    }
    if (!container.State.Running) run(engine, ['start', name], env)
  } else {
    run(engine, ['volume', 'create', `${name}-data`], env)
    withSecretFile(`POSTGRES_PASSWORD=${password}\n`, file => {
      run(engine, ['run', '-d', '--name', name, '--env-file', file, '-e', 'POSTGRES_USER=stockllm_admin',
        '-e', 'POSTGRES_DB=stockllm', '-p', `127.0.0.1:${databasePort}:5432`,
        '-v', `${name}-data:/var/lib/postgresql/data`, image], env)
    })
  }
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    const probe = spawnSync(engine, ['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'stockllm_admin', '-d', 'stockllm'],
      { env, windowsHide: true, stdio: 'ignore', timeout: 5000 })
    if (probe.status === 0) return
    await delay(500)
  }
  throw new Error(`PostgreSQL 未就绪，可执行 ${engine} logs ${name} 排查`)
}

export async function prepareDatabase(config, env, action) {
  const stop = action === 'db:down'
  const external = Boolean(config.DATABASE_URL || config.STOCKLLM_MARKET_DATABASE_URL || config.STOCKLLM_ADMIN_DATABASE_URL)
  if (external) {
    if (stop) return console.log('使用已有数据库，未停止外部服务。')
    if (!config.DATABASE_URL) {
      throw new Error('已有开发库需要 DATABASE_URL')
    }
    if (action !== 'db:up') return
    if (!config.STOCKLLM_ADMIN_DATABASE_URL || !config.STOCKLLM_MARKET_DATABASE_URL) {
      throw new Error('初始化已有开发库需要三条数据库连接串，已初始化可直接运行 pnpm dev')
    }
  } else {
    const bin = resolve(config.STOCKLLM_DEV_PG_BIN || (process.platform === 'win32' ? '.stockllm-dev/pg/Library/bin' : '.stockllm-dev/pg/bin'))
    let engine = config.STOCKLLM_DEV_DB
    if (!engine && (config.STOCKLLM_DEV_PG_BIN || existsSync(bin) || existsSync('.stockllm-dev/pgdata/PG_VERSION'))) engine = 'native'
    if (!engine && process.platform === 'win32' &&
      spawnSync('wslc', ['image', 'inspect', image], { env, stdio: 'ignore', windowsHide: true, timeout: 10000 }).status === 0) engine = 'wslc'
    engine ||= 'docker'
    if (!['native', 'wslc', 'docker'].includes(engine)) throw new Error('STOCKLLM_DEV_DB 应为 native、wslc 或 docker')
    const databasePort = port(config.STOCKLLM_DEV_DB_PORT, 55432)
    console.log(`PostgreSQL · ${engine} · 127.0.0.1:${databasePort}`)
    if (!stop) credentials(config)
    if (engine === 'native') {
      await nativeDatabase(bin, databasePort, config.STOCKLLM_ADMIN_DB_PASSWORD, env, stop)
    } else {
      await containerDatabase(engine, databasePort, config.STOCKLLM_ADMIN_DB_PASSWORD, env, stop)
    }
    if (stop) return
    const url = (user, password) => `postgresql://${user}:${encodeURIComponent(password)}@127.0.0.1:${databasePort}/${engine === 'native' ? 'postgres' : 'stockllm'}`
    config.STOCKLLM_ADMIN_DATABASE_URL = url('stockllm_admin', config.STOCKLLM_ADMIN_DB_PASSWORD)
    config.DATABASE_URL = url('stockllm_app', config.STOCKLLM_APP_DB_PASSWORD)
    config.STOCKLLM_MARKET_DATABASE_URL = url('stockllm_market', config.STOCKLLM_MARKET_DB_PASSWORD)
  }
  run(process.execPath, action === 'serve' ? ['dist/setup.js'] : ['--import', 'tsx', 'src/setup.ts'], {
    ...env,
    STOCKLLM_ADMIN_DATABASE_URL: config.STOCKLLM_ADMIN_DATABASE_URL,
    DATABASE_URL: config.DATABASE_URL,
    STOCKLLM_MARKET_DATABASE_URL: config.STOCKLLM_MARKET_DATABASE_URL,
  }, 'packages/database')
}
