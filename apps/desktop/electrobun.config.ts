import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectrobunConfig } from 'electrobun'

const {version} = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
if (!version) throw new Error('找不到 StockLLM 版本')

const development = process.env.ELECTROBUN_BUILD_ENV === 'dev'
const workspace = development ? realpathSync(new URL('../../', import.meta.url)) : null
const resources: Record<string,string> = {
  '../../package.json': 'runtime/package.json',
  '../../LICENSE': 'runtime/LICENSE',
  '../../skills': 'runtime/skills',
  '../../plugins/python/worker.py': 'runtime/plugins/python/worker.py',
  '../web/dist': 'runtime/apps/web/dist',
  'dist/server/dist': 'runtime/apps/server/dist',
  'dist/server/node_modules/[a-zA-Z0-9@_]*/**/{*.js,*.mjs,*.cjs,*.json,*.sql,*.node,*.wasm,*.proto,*LICENSE*,*license*,*NOTICE*,*COPYING*}': 'runtime/apps/server/node_modules',
  'dist/runtime/Library/bin/{postgres,pg_ctl,initdb}.exe': 'runtime/Library/bin',
  'dist/runtime/Library/bin/{api-ms-*,*140*,ucrtbase,zlib*,libssl-*,libcrypto-*,*64,libxml2,libpq,icuuc??,icudt??,iconv,charset,liblzma}.dll': 'runtime/Library/bin',
  'dist/runtime/Library/lib/{plpgsql,vector,dict_snowball,utf8_and_*}.dll': 'runtime/Library/lib',
  'dist/runtime/Library/share': 'runtime/Library/share',
  'dist/runtime/python.exe': 'runtime/python.exe',
  'dist/runtime/LICENSE_PYTHON.txt': 'runtime/LICENSE_PYTHON.txt',
  'dist/runtime/*.dll': 'runtime',
  'dist/runtime/DLLs/*.pyd': 'runtime/DLLs',
  'dist/runtime/Lib/*.py': 'runtime/Lib',
  'dist/runtime/Library/bin/{ffi-*,libbz2,libexpat,sqlite3}.dll': 'runtime/Library/bin',
}

if (!development) {
  for (const name of ['runtime/python.exe','sdk/akshare','sdk/baostock','sdk/pandas','sdk/pypdf']) {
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
    if (pkg.name === 'nodejs') continue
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
