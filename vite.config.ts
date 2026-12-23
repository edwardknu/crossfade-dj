import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { linkPlugin } from './server/link.ts'

/**
 * `import code from './x.worklet.ts?worklet'` bundles an AudioWorklet entry to one plain script and
 * hands it back as a string. The engine loads it from a Blob URL, so it behaves the same in dev, in
 * production and offline, and never picks up dev-server client code (which breaks in a worklet scope).
 */
function workletPlugin(): Plugin {
  const suffix = '?worklet'
  return {
    name: 'worklet-string',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (!id.endsWith(suffix)) return
      const r = await this.resolve(id.slice(0, -suffix.length), importer, { skipSelf: true })
      return r ? '\0worklet:' + r.id + '.js' : undefined
    },
    async load(id) {
      if (!id.startsWith('\0worklet:')) return
      const entry = id.slice('\0worklet:'.length, -'.js'.length)
      const out = await build({
        entryPoints: [entry], bundle: true, write: false, format: 'iife', target: 'es2022', minify: true, metafile: true,
      })
      for (const f of Object.keys(out.metafile.inputs)) this.addWatchFile(resolve(f))
      return `export default ${JSON.stringify(out.outputFiles[0].text)}`
    },
  }
}

/** Emits a service worker that precaches every built file, so the app opens with no network. */
function offlinePlugin(): Plugin {
  return {
    name: 'offline-sw',
    apply: 'build',
    generateBundle(_o, bundle) {
      const files = [...Object.keys(bundle).filter((f) => !f.endsWith('.map')), ...readdirSync('public')]
      const list = ['./', ...new Set(files.map((f) => './' + f))]
      const version = createHash('sha1').update(list.join('|')).digest('hex').slice(0, 10)
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `const CACHE='dj-${version}';const FILES=${JSON.stringify(list)};
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('dj-')&&n!==CACHE).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
if(e.request.mode==='navigate'){e.respondWith(fetch(e.request).catch(()=>caches.match('./',{ignoreVary:true})));return}
e.respondWith(caches.match(e.request,{ignoreSearch:true,ignoreVary:true}).then(r=>r||fetch(e.request)))});`,
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  base: './',
  // One fixed address: browsers keep a separate library for each port.
  server: { port: 4747, strictPort: true },
  preview: { port: 4747, strictPort: true },
  plugins: [workletPlugin(), react(), offlinePlugin(), linkPlugin(), ...(mode === 'lan' ? [basicSsl()] : [])],
  worker: { format: 'es' as const },
  build: { target: 'es2022', chunkSizeWarningLimit: 900, rolldownOptions: { input: { index: 'index.html', remote: 'remote.html' } } },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60000 },
}))
