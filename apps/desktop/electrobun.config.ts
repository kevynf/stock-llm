import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { ElectrobunConfig } from 'electrobun'

const {version} = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
if (!version) throw new Error('找不到 StockLLM 版本')

const development = process.env.ELECTROBUN_BUILD_ENV === 'dev'
const workspace = development ? realpathSync(new URL('../../', import.meta.url)) : null
const resources: Record<string,string> = {
  'mark-light.ico': 'mark-light.ico',
  'mark-dark.ico': 'mark-dark.ico',
  '../../package.json': 'runtime/package.json',
  '../../LICENSE': 'runtime/LICENSE',
  '../../skills': 'runtime/skills',
  '../../plugins/python/worker.py': 'runtime/plugins/python/worker.py',
  '../web/dist': 'runtime/apps/web/dist',
  'dist/runtime/Library/bin/{api-ms-*,*140*,ucrtbase,zlib*,libssl-*,libcrypto-*,liblzma,iconv,charset,libxml2}.dll': 'runtime/Library/bin',
  'dist/runtime/python.exe': 'runtime/python.exe',
  'dist/runtime/LICENSE_PYTHON.txt': 'runtime/LICENSE_PYTHON.txt',
  'dist/runtime/*.dll': 'runtime',
  'dist/runtime/DLLs/*.pyd': 'runtime/DLLs',
  'dist/runtime/Lib/*.py': 'runtime/Lib',
  'dist/runtime/Library/bin/{ffi-*,libbz2,libexpat,sqlite3}.dll': 'runtime/Library/bin',
}

const server = new URL(development ? '../server/' : './dist/server/',import.meta.url)
const external = ['pino','typebox','quickjs-wasi','simple-statistics']
const bundle = await Bun.build({
  entrypoints:[join(realpathSync(server),development ? 'src/desktop.ts' : 'dist/desktop.js')],
  target:'bun', format:'esm', splitting:true,
  conditions:development ? ['stockllm-dev'] : undefined,
  minify:development ? false : {whitespace:true,syntax:true},
  external:[...external,'@earendil-works/*','vite'],
  outdir:development ? join(realpathSync(server),'build') : join(import.meta.dirname,'dist/backend'),
})
if (!bundle.success) throw new AggregateError(bundle.logs,'桌面服务构建失败')

if (!development) {
  for (const output of bundle.outputs) {
    const name = basename(output.path)
    resources[`dist/backend/${name}`] = `runtime/apps/server/dist/${name}`
  }

  const modules = new Set<string>()
  const resolved = new Set<string>()
  function include(name:string, parents:URL[] = [server], required = true) {
    const relative = `node_modules/${name}/package.json`
    const index = parents.findIndex(parent=>existsSync(new URL(relative,parent)))
    if (index < 0) {
      if (required) throw new Error(`缺少桌面服务依赖 ${name}`)
      return
    }
    const manifest = new URL(relative,parents[index])
    if (resolved.has(manifest.href)) return
    resolved.add(manifest.href)
    modules.add(manifest.href.slice(server.href.length).split('/')[1])
    const pkg = JSON.parse(readFileSync(manifest,'utf8'))
    const roots = [new URL('.',manifest),...parents.slice(index)]
    for (const dependency of Object.keys(pkg.dependencies ?? {})) include(dependency,roots,!pkg.optionalDependencies?.[dependency])
    for (const dependency of Object.keys({...pkg.optionalDependencies,...pkg.peerDependencies})) include(dependency,roots,false)
  }
  for (const name of external) include(name)
  const agent = JSON.parse(readFileSync(new URL('node_modules/@stockllm/agent/package.json',server),'utf8'))
  for (const name of Object.keys(agent.dependencies)) {
    if (name.startsWith('@earendil-works/')) include(name)
  }
  const files = '{*.js,*.mjs,*.cjs,*.json,*.sql,*.node,*.wasm,*.proto}'
  resources['dist/server/node_modules/simple-statistics/**/*.d.ts'] = 'runtime/apps/server/node_modules/simple-statistics'
  resources[`dist/server/node_modules/{${[...modules].sort().join(',')}}/**/${files}`] = 'runtime/apps/server/node_modules'
  resources['dist/server/node_modules/[a-zA-Z0-9@_]*/**/{*LICENSE*,*license*,*NOTICE*,*COPYING*}'] = 'runtime/licenses/server'

  for (const name of ['runtime/python.exe','sdk/akshare','sdk/aktools/mcp_server.py','sdk/mcp','sdk/baostock','sdk/pandas','sdk/pypdf']) {
    if (!existsSync(new URL(`./dist/${name}`,import.meta.url))) throw new Error(`缺少桌面端依赖 dist/${name}，请先准备运行环境和数据插件`)
  }
  for (const entry of readdirSync(new URL('./dist/runtime/Lib/',import.meta.url),{withFileTypes:true})) {
    if (!entry.isDirectory() || ['site-packages','test','idlelib','tkinter','turtledemo','ensurepip','venv','__pycache__'].includes(entry.name)) continue
    resources[`dist/runtime/Lib/${entry.name}/**/*.py`] = `runtime/Lib/${entry.name}`
  }
  for (const name of readdirSync(new URL('./dist/sdk/',import.meta.url))) {
    if (name === 'bin' || name.startsWith('.') || name === '__pycache__') continue
    if (['pandas','numpy'].includes(name)) {
      for (const file of readdirSync(new URL(`./dist/sdk/${name}/`,import.meta.url))) {
        if (file !== 'tests') resources[`dist/sdk/${name}/${file}`] = `runtime/Lib/site-packages/${name}/${file}`
      }
      continue
    }
    resources[`dist/sdk/${name}`] = `runtime/Lib/site-packages/${name}`
  }

  const metadata = new URL('./dist/runtime/conda-meta/',import.meta.url)
  for (const name of readdirSync(metadata).filter(file => file.endsWith('.json'))) {
    const pkg = JSON.parse(readFileSync(new URL(name,metadata),'utf8'))
    const licenses = join(pkg.link.source,'info','licenses')
    if (existsSync(licenses)) resources[licenses] = `runtime/licenses/${pkg.name}`
  }
}

export default {
  app: { name: 'StockLLM', identifier: 'com.stockllm.desktop', version },
  build: {
    mainProcess: 'bun',
    copy: development ? {} : resources,
    bun: {
      entrypoint: 'src/index.ts',
      define: { __STOCKLLM_WORKSPACE__: JSON.stringify(workspace) },
    },
    win: {
      defaultRenderer: 'native',
      bundleCEF: false,
      bundleWGPU: false,
      icon: 'icon.ico',
    },
  },
  runtime: { exitOnLastWindowClosed: false, rpcTransport: 'native' },
} satisfies ElectrobunConfig
