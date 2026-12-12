import { spawn } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const mode = process.argv[2] || 'dev'

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const bin = path.join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
const child = spawn(process.execPath, [bin, mode, ...process.argv.slice(3)], {
  cwd: root,
  env,
  stdio: 'inherit'
})

child.on('exit', (code) => {
  process.exit(code ?? 0)
})
