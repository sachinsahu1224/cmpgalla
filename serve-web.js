import { spawn } from 'node:child_process'
import express from 'express'
import { request as httpRequest } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const dist = path.join(root, 'web', 'dist')
const serverDir = path.join(root, 'server')
const publicPort = Number(process.env.PORT || 4173)
const host = process.env.HOST || '0.0.0.0'
const apiPort = Number(process.env.API_PORT || (publicPort === 4000 ? 4001 : 4000))
const app = express()
let apiError = ''

const apiReady = fs.existsSync(path.join(serverDir, 'node_modules', 'express'))
if (apiReady) {
  const child = spawn('node', ['scripts/hosted.mjs'], {
    cwd: serverDir,
    env: { ...process.env, PORT: String(apiPort), HOST: '127.0.0.1' },
    stdio: 'inherit',
  })
  child.on('exit', (status) => {
    apiError = `Billing API stopped (${status ?? 1}).`
    console.error(apiError)
  })
} else {
  apiError = 'Billing API is not installed. On the server, run npm install so the API dependencies are installed.'
  console.error(apiError)
}

app.use('/api', (req, res) => {
  const proxy = httpRequest({
    hostname: '127.0.0.1',
    port: apiPort,
    path: req.originalUrl,
    method: req.method,
    headers: { ...req.headers, host: `127.0.0.1:${apiPort}` },
  }, (upstream) => {
    res.writeHead(upstream.statusCode || 502, upstream.headers)
    upstream.pipe(res)
  })
  proxy.on('error', () => {
    if (res.headersSent) return
    res.status(503).json({ error: apiError || 'Billing API is still starting. Try again in a moment.' })
  })
  req.pipe(proxy)
})

app.use(express.static(dist, { index: false }))
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next()
  res.sendFile(path.join(dist, 'index.html'), (error) => {
    if (error) next(error)
  })
})

app.listen(publicPort, host, () => {
  console.log(`CMP GallaBill http://${host}:${publicPort}`)
})
