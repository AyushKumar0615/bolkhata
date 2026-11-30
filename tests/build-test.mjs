/**
 * Builds the test bundle the jsdom smoke test mounts.
 *
 * jsdom cannot execute <script type="module">, so the app is bundled as a
 * single IIFE and inlined into a tiny HTML page.
 *
 * The CSS is bundled here too, straight from src/styles.css via the import in
 * main.jsx. Reading it out of dist/ instead used to look tidier, but it coupled
 * the UI test to a prior `vite build` and picked whichever .css file happened to
 * be listed first -- after a build that cannot empty its output directory, that
 * is a stale stylesheet, and the test would silently assert against old styles.
 */
import * as esbuild from 'esbuild'
import fs from 'fs'

fs.mkdirSync('test-build', { recursive: true })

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

const css = fs.readFileSync('test-build/app.css', 'utf8')
const js = fs.readFileSync('test-build/app.js', 'utf8')
fs.writeFileSync('test-build/index.html',
`<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`)
console.log('test build ok (' + (css.length / 1024).toFixed(1) + 'kB css, ' + (js.length / 1024).toFixed(1) + 'kB js)')
