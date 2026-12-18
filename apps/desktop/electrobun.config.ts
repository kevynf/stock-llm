import { readFileSync, realpathSync } from 'node:fs'
import type { ElectrobunConfig } from 'electrobun'

const {version} = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
if (!version) throw new Error('找不到 StockLLM 版本')

const node = process.env.STOCKLLM_DESKTOP_NODE
const workspace = node ? { root: realpathSync(new URL('../../', import.meta.url)), node } : null

export default {
  app: { name: 'StockLLM', identifier: 'com.stockllm.desktop', version },
  build: {
    mainProcess: 'bun',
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
