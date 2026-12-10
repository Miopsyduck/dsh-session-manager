// 端到端：删除 → 进缓冲站 → 回档 → 彻底删除。
//
// 用真的插件代码 + 真的磁盘会话日志（在 tmp 沙箱里造一份），
// 只有 ctx 是假的。这样走的是真实的 hideSession / restoreSession / purgeSession 路径，
// 而不是「假设它应该这样」。
//
// 断言的核心是**可逆性**：文件真的搬走了、真的搬回来了、到期真的销毁了。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const checks = []
const check = (name, condition, detail) => {
  checks.push({ name, ok: Boolean(condition), detail })
  if (!condition) console.log(`  FAIL  ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  else console.log(`  ok    ${name}`)
}

const sandbox = mkdtempSync(path.join(os.tmpdir(), 'sm-e2e-'))
const home = path.join(sandbox, 'home')
const sessionsRoot = path.join(sandbox, 'sessions', '--proj--')
const cwd = path.join(sandbox, 'proj')
const sessionId = 'session-e2e-0001-0000-0000-000000000001'
const sessionDir = path.join(sessionsRoot, sessionId)

mkdirSync(home, { recursive: true })
mkdirSync(sessionDir, { recursive: true })
mkdirSync(cwd, { recursive: true })
writeFileSync(
  path.join(sessionDir, 'session.v4.jsonl.zstd'),
  Buffer.from('fake-zstd-content-for-move-test'),
)

// 假的存储层：只认识这一个会话，搬走之后 stat 会返回 undefined
let present = true
const sessionsById = new Map()

const routes = new Map()
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  effect: (fn) => {
    const disposer = fn()
    return typeof disposer === 'function' ? disposer : () => {}
  },
  on: () => () => {},
  webServer: {
    register: (route) => {
      routes.set(route.path, route.handler)
      return () => routes.delete(route.path)
    },
  },
  get(name) {
    if (name === 'workspaceRegistry') {
      return {
        list: () => [
          {
            id: 'ws-proj',
            title: 'Proj',
            path: cwd,
            sessionIds: present ? [sessionId] : [],
            attachSession: async () => {},
            detachSession: async () => {},
          },
        ],
        // hideSession 要先把会话归档（这样存储层不再列它），搬完再摘登记
        archiveSession: async () => {},
        unarchiveSession: async () => {},
      }
    }
    if (name === 'sessions') return { get: (id) => sessionsById.get(id), list: () => [...sessionsById.values()] }
    if (name === 'agents') return { get: () => undefined }
    if (name === 'sessionQuery') {
      return {
        listSessions: async () =>
          present
            ? [{ header: { id: sessionId, cwd, createdAt: Date.now() } }]
            : [],
        readTitleSnapshots: async () => [],
      }
    }
    if (name === 'sessionPersistence') {
      return {
        list: async () => (present ? [{ header: { id: sessionId, cwd, createdAt: Date.now() } }] : []),
        // locateSessionLog 读的是 snapshot.location.path —— 少这一层就到不了文件
        stat: async (id) =>
          present && id === sessionId
            ? {
                header: { id, cwd, createdAt: Date.now() },
                location: { path: path.join(sessionDir, 'session.v4.jsonl.zstd') },
              }
            : undefined,
      }
    }
    if (name === 'sessionQuery') return undefined
    return undefined
  },
}

const { apply } = await import('../lib/index.js')
const { trashDir } = await import('../lib/trash.js')
apply(ctx, { home })

// 缓冲站目录名不是裸 sessionId —— encodeSegment 会把字母也转义
// （为了在大小写不敏感的文件系统上不撞名），所以用它的真实函数算路径。
const binDir = trashDir(home, sessionId)

const call = async (route, body) => {
  const handler = routes.get(`/api/dsh-session-manager/${route}`)
  if (handler === undefined) throw new Error(`route ${route} missing`)
  const response = {
    status: undefined,
    payload: undefined,
    writeHead(status) {
      this.status = status
    },
    end(text) {
      this.payload = text === undefined ? undefined : JSON.parse(text)
    },
  }
  const request = {
    headers: { host: '127.0.0.1:1234' },
    socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body), 'utf8')
    },
  }
  await handler(request, response)
  return { status: response.status, body: response.payload }
}

// ---------------------------------------------------------------- 1. 初始状态
{
  const view = await call('state')
  check('session is listed before deletion', view.body.sessions.some((s) => s.sessionId === sessionId))
  check('log file exists on disk', existsSync(path.join(sessionDir, 'session.v4.jsonl.zstd')))
}

// ---------------------------------------------------------------- 2. 删除
{
  const result = await call('delete', {
    sessionId,
    title: 'E2E 会话',
    workspaceId: 'ws-proj',
    workspaceTitle: 'Proj',
  })
  check('delete succeeds', result.body.ok === true, result.body)
  check('delete reports the buffer window', typeof result.body.bufferHours === 'number', result.body.bufferHours)
  check('delete did not purge (window > 0)', result.body.purged === false, result.body.purged)

  // 关键：日志真的搬走了
  check('log file is gone from the session folder', !existsSync(path.join(sessionDir, 'session.v4.jsonl.zstd')))
  check('log file landed in the recycle bin', existsSync(binDir), binDir)

  present = false
  const view = await call('state')
  check('session disappeared from the list', !view.body.sessions.some((s) => s.sessionId === sessionId))
  check('session appears in the recycle bin', view.body.buffer.some((e) => e.sessionId === sessionId))
  check('bin entry keeps the title', view.body.buffer.find((e) => e.sessionId === sessionId)?.title === 'E2E 会话')
  check('bin entry has a future expiry', (view.body.buffer.find((e) => e.sessionId === sessionId)?.expiresAt ?? 0) > Date.now())
}

// ---------------------------------------------------------------- 3. 重复删除
{
  const result = await call('delete', { sessionId, title: 'E2E 会话' })
  check('deleting twice is refused with alreadyBuffered', result.body.code === 'alreadyBuffered', result.body.code)
}

// ---------------------------------------------------------------- 4. 回档
{
  present = true
  const result = await call('restore', { sessionId })
  check('restore succeeds', result.body.ok === true, result.body)
  check('log file is back in the session folder', existsSync(path.join(sessionDir, 'session.v4.jsonl.zstd')))
  check('recycle bin entry is gone', !existsSync(binDir))

  const view = await call('state')
  check('session is listed again', view.body.sessions.some((s) => s.sessionId === sessionId))
  check('recycle bin is empty', view.body.buffer.length === 0, view.body.buffer.length)
}

// ---------------------------------------------------------------- 5. 缓冲时长为 0 → 立即彻底删除
{
  await call('settings', { bufferHours: 0 })
  writeFileSync(path.join(sessionDir, 'session.v4.jsonl.zstd'), Buffer.from('again'))
  const result = await call('delete', { sessionId, title: 'E2E 会话' })
  check('immediate mode purges right away', result.body.purged === true, result.body)
  check('log file is really gone', !existsSync(path.join(sessionDir, 'session.v4.jsonl.zstd')))
  check('nothing left in the recycle bin', !existsSync(binDir))
  const view = await call('state')
  check('buffer is empty after immediate purge', view.body.buffer.length === 0, view.body.buffer.length)
}

rmSync(sandbox, { recursive: true, force: true })

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
if (failed.length > 0) {
  console.log('failed:', failed.map((item) => item.name).join(', '))
  process.exitCode = 1
}
