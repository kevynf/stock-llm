import { spawnSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const bin = resolve(dirname(require.resolve('electrobun/package.json')), 'bin')
const { main } = require(resolve(bin, 'electrobun.cjs'))
const { environmentWithPairedDefaults } = require(resolve(bin, 'resolve-hutch.cjs'))
const env = { ...process.env }
env.HUTCH_HOME ||= resolve(import.meta.dirname, '../../.tmp/hutch')
const [action, ...options] = process.argv.slice(2)
const localBuild = action === 'dev' || (action === 'build' && (!options.length || options.includes('--env=dev')))
env.STOCKLLM_DESKTOP_NODE = process.platform === 'win32' && localBuild ? realpathSync(process.execPath) : ''
const version = require('electrobun/package.json').version
const devkit = resolve(env.HUTCH_HOME, 'devkits', version, `${process.platform}-${process.arch}`)
if (existsSync(resolve(devkit, 'native-devkit.json'))) env.HUTCH_ELECTROBUN_DEVKIT_ROOT ||= devkit
process.exitCode = await main({
  environment: env,
  runHutch({ binary, args, environment }) {
    const result = spawnSync(binary, args, {
      cwd: import.meta.dirname,
      env: environmentWithPairedDefaults(environment),
      stdio: 'inherit',
      windowsHide: true,
      shell: false,
    })
    if (result.error) throw result.error
    return result.status ?? (result.signal === 'SIGINT' ? 130 : 1)
  },
})
