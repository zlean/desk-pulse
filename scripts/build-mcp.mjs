import { build } from 'esbuild'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const entryFile = path.join(rootDir, 'mcp', 'server.mjs')
const outDir = path.join(rootDir, 'out', 'mcp')
const outFile = path.join(outDir, 'server.mjs')

fs.mkdirSync(outDir, { recursive: true })

await build({
  entryPoints: [entryFile],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node18',
  minify: false,
  banner: {
    js: "import { createRequire as __dpCreateRequire } from 'module';\nconst require = __dpCreateRequire(import.meta.url);"
  }
})

// Ensure executable permission on Unix
try {
  fs.chmodSync(outFile, 0o755)
} catch {
  // ignore on Windows
}

const stat = fs.statSync(outFile)
console.log(`[build-mcp] Bundled standalone MCP server -> ${path.relative(rootDir, outFile)} (${(stat.size / 1024).toFixed(1)} KB)`)
