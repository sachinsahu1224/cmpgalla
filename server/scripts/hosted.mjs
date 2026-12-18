import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import EmbeddedPostgres from 'embedded-postgres'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let pg = null

if (!process.env.DATABASE_URL) {
  const port = Number(process.env.PG_PORT || 54331)
  const dir = path.join(root, 'data', 'pg-hosted')
  fs.mkdirSync(dir, { recursive: true })
  pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'galla',
    password: 'galla',
    port,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
  })
  if (!fs.existsSync(path.join(dir, 'PG_VERSION'))) {
    console.log('Preparing PostgreSQL for this server. The first start downloads the database engine.')
    await pg.initialise()
  }
  await pg.start()
  const admin = pg.getPgClient('postgres')
  await admin.connect()
  const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', ['galla'])
  if (existing.rowCount === 0) await pg.createDatabase('galla')
  await admin.end()
  process.env.DATABASE_URL = `postgresql://galla:galla@127.0.0.1:${port}/galla`
  console.log('No DATABASE_URL is set, so this server is using its own PostgreSQL. Data is kept only on this machine.')
}

if (!process.env.JWT_SECRET) {
  const file = path.join(root, 'data', 'jwt-secret')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (!fs.existsSync(file)) fs.writeFileSync(file, `galla-${Date.now()}-${process.pid}`)
  process.env.JWT_SECRET = fs.readFileSync(file, 'utf8').trim()
}

try {
  await run('npx', ['prisma', 'migrate', 'deploy'])
  await run('npx', ['tsx', 'prisma/seed.ts'])
  const code = await run('npx', ['tsx', 'src/index.ts'], true)
  process.exitCode = code
} finally {
  if (pg) await pg.stop()
}

function run(command, args, returnCode = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env: process.env, stdio: 'inherit', shell: true })
    child.on('exit', (status) => {
      const code = status ?? 1
      if (returnCode || code === 0) resolve(code)
      else reject(new Error(`${command} ${args.join(' ')} exited ${code}`))
    })
  })
}
