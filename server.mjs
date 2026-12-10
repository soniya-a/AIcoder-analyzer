import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.resolve(__dirname, 'dist')
const INDEX_HTML_PATH = path.join(DIST_DIR, 'index.html')

const HOST = '0.0.0.0'
const parsedPort = Number.parseInt(process.env.PORT ?? '4173', 10)
const PORT = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 4173

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.task': 'application/octet-stream',
}

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  return MIME_TYPES[ext] || 'application/octet-stream'
}

function sendFile(res, filePath, method, cacheControl) {
  const stat = fs.statSync(filePath)
  res.writeHead(200, {
    'Content-Type': getContentType(filePath),
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  })
  if (method === 'HEAD') {
    res.end()
    return
  }
  const stream = fs.createReadStream(filePath)
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
    }
    res.end('Internal Server Error')
  })
  stream.pipe(res)
}

if (!fs.existsSync(INDEX_HTML_PATH)) {
  console.error('Missing dist/index.html. Run "npm run build" before starting the production server.')
  process.exit(1)
}

const server = http.createServer((req, res) => {
  const method = req.method || 'GET'
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Method Not Allowed')
    return
  }

  let pathname
  try {
    const requestUrl = new URL(req.url || '/', 'http://localhost')
    pathname = decodeURIComponent(requestUrl.pathname)
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Bad Request')
    return
  }

  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(method === 'HEAD' ? undefined : JSON.stringify({ status: 'ok' }))
    return
  }

  const relativePath = pathname.replace(/^\/+/, '')
  const candidatePath = path.resolve(DIST_DIR, relativePath)
  const isInsideDist = candidatePath === DIST_DIR || candidatePath.startsWith(DIST_DIR + path.sep)

  if (!isInsideDist) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Forbidden')
    return
  }

  try {
    if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
      const isImmutableAsset = pathname.startsWith('/assets/')
      const cacheControl = isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-cache'
      sendFile(res, candidatePath, method, cacheControl)
      return
    }
  } catch {
    // Fall through to asset 404 or SPA fallback
  }

  const looksLikeStaticAsset = pathname.startsWith('/assets/') || path.extname(pathname) !== ''
  if (looksLikeStaticAsset) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not Found')
    return
  }

  sendFile(res, INDEX_HTML_PATH, method, 'no-cache')
})

server.listen(PORT, HOST, () => {
  console.log(`AI Coder Analyzer production server listening on http://${HOST}:${PORT}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
  })
}
