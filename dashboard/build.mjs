import { build } from 'esbuild'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'

function endpoint(name, service) {
  const url = new URL(process.env[name])
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.neon.tech') ||
      !url.hostname.includes('.' + service + '.') || url.username || url.password ||
      url.search || url.hash || url.port) throw Error('Invalid public endpoint for ' + name)
  return url
}

const auth = endpoint('NEON_AUTH_BASE_URL', 'neonauth')
const stats = endpoint('OI_STATS_URL', 'compute')
await mkdir('dist', { recursive: true })
await build({
  entryPoints: ['browser.js'], outfile: 'dist/dashboard.js', bundle: true,
  platform: 'browser', format: 'esm', minify: true, target: 'es2022',
  define: { AUTH_URL: JSON.stringify(auth.href), STATS_URL: JSON.stringify(stats.href) }
})
const html = await readFile('index.html', 'utf8')
await writeFile('dist/index.html', html.replace('PUBLIC_ORIGINS', auth.origin + ' ' + stats.origin))
await copyFile('dashboard.css', 'dist/dashboard.css')
