import * as esbuild from 'esbuild'
import fs from 'fs'

await esbuild.build({
  entryPoints: ['src/main.jsx'],
  bundle: true,
  format: 'iife',
  jsx: 'automatic',
  loader: { '.js': 'jsx', '.jsx': 'jsx' },
  define: { 'process.env.NODE_ENV': '"development"' },
  outfile: 'test-build/app.js',
  logLevel: 'warning'
})

const css = fs.readFileSync('dist/assets/' + fs.readdirSync('dist/assets').find(f => f.endsWith('.css')), 'utf8')
const js = fs.readFileSync('test-build/app.js', 'utf8')
fs.writeFileSync('test-build/index.html',
`<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`)
console.log('test build ok')
