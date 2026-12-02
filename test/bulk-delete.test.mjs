// 批量删除的宿主行为验证。
//
// 关注点不是「能不能删」，而是**结果可解释**：
//   - 锁定的会话必须被拒绝，且不碰它的文件
//   - 正常会话进缓冲站
//   - 部分失败时 done / failed 两份清单都要如实给出
//   - 重复 id 只处理一次
//   - 空输入被拒
//
// 全程在临时目录跑，不碰任何真实会话。
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

import { sessionDirPath } from '../lib/migrate.js'

const checks = []
const check = (name, condition, detail) => {
  checks.push({ name, ok: Boolean(condition), detail })
  if (!condition) console.log(`  FAIL  ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  else console.log(`  ok    ${name}`)
}

const sandbox = mkdtempSync(path.join(os.tmpdir(), 'sm-bulk-'))
const dshHome = path.join(sandbox, 'home')
const workspaceDir = path.join(sandbox, 'ws')
const sessionsRoot = path.join(dshHome, 'sessions')
for (const dir of [dshHome, sessionsRoot, workspaceDir]) mkdirSync(dir, { recursive: true })

/** 造一个真实的会话目录（多帧 zstd 日志）。 */
function makeSession(id) {
  const dir = sessionDirPath(sessionsRoot, workspaceDir, id)
  mkdirSync(dir, { recursive: true })
  const header = JSON.stringify({ type: 'session', version: 4, id, createdAt: 1, cwd: workspaceDir })
  const frames = [
    zlib.zstdCompressSync(Buffer.from(`${header}\n`, 'utf8')),
    zlib.zstdCompressSync(Buffer.from(`${JSON.stringify({ type: 'turn/start', seq: 1, time: 2, data: { turn: 1 } })}\n`, 'utf8')),
  ]
  writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), Buffer.concat(frames))
  headers.set(id, { version: 4, id, createdAt: 1, cwd: workspaceDir, isSeeded: false })
  return dir
}

const headers = new Map()
const ids = ['session-a', 'session-b', 'session-c', 'session-locked']
const dirs = new Map()
for (const id of ids) dirs.set(id, makeSession(id))

const workspace = {
  id: 'ws-1',
  title: 'WS',
  path: workspaceDir,
  sessionIds: [...ids],
  attachSession: async () => {},
  detachSession: async () => {},
}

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
    if (name === 'workspaceRegistry') return { list: () => [workspace], archiveSession: async () => {}, unarchiveSession: async () => {} }
    if (name === 'sessionPersistence') {
      return {
        stat: async (id) => {
          const header = headers.get(id)
          const file = path.join(sessionDirPath(sessionsRoot, workspaceDir, id), 'session.v4.jsonl.zstd')
          if (header === undefined || !existsSync(file)) return undefined
          return { header, location: { kind: 'file', path: file } }
        },
      }
    }
    if (name === 'sessions') return { get: () => undefined, list: () => [], flush: async () => {} }
    if (name === 'agents') return { get: () => undefined }
    if (name === 'sessionQuery') return { listSessions: async () => [...headers.values()].map((h) => ({ sessionId: h.id })) }
    return undefined
  },
}

const request = (body) => ({
  headers: { host: '127.0.0.1:1234' },
  socket: { remoteAddress: '127.0.0.1' },
  async *[Symbol.asyncIterator]() {
    if (body !== undefined) yield Buffer.from(JSON.stringify(body), 'utf8')
  },
})
const respond = () => ({
  headersSent: false,
  status: undefined,
  payload: undefined,
  writeHead(status) {
    this.status = status
    this.headersSent = true
  },
  end(text) {
    this.payload = text === undefined ? undefined : JSON.parse(text)
  },
})
async function call(route, body) {
  const handler = routes.get(`/api/dsh-session-manager/${route}`)
  assert.ok(handler !== undefined, `route ${route} missing`)
  const response = respond()
  await handler(request(body), response)
  return { status: response.status, body: response.payload }
}

const { apply } = await import('../lib/index.js')
apply(ctx, { home: dshHome })
const { readState } = await import('../lib/state.js')

check('delete-many route registered', routes.has('/api/dsh-session-manager/delete-many'))

// 1. 先锁一个
//    这里只断言「锁写进状态了」，不看路由的 ok —— 那个 ok 还取决于能不能
//    重新读出会话列表，而假 ctx 没有完整的查询层。锁本身是同步落盘的。
{
  await call('lock', { sessionId: 'session-locked', locked: true })
  const state = readState(dshHome)
  check('locked one session', state.locks.includes('session-locked'), state.locks)
}

// 2. 空输入
{
  const result = await call('delete-many', { sessionIds: [] })
  check('empty list rejected', result.status === 400 && result.body.code === 'badBody', result)
}
{
  const result = await call('delete-many', {})
  check('missing field rejected', result.status === 400 && result.body.code === 'badBody', result)
}

// 3. 正常批量：三个能删，一个锁着
{
  const result = await call('delete-many', {
    sessionIds: ['session-a', 'session-b', 'session-c', 'session-locked'],
    titles: { 'session-a': 'A', 'session-b': 'B' },
  })
  check('batch returns ok', result.body.ok === true, result.body.code)
  check('three succeeded', result.body.done.length === 3, result.body.done.length)
  check('one failed', result.body.failed.length === 1, result.body.failed.length)
  check('the failure is the locked one', result.body.failed[0]?.sessionId === 'session-locked', result.body.failed[0])
  check('failure reason is locked', result.body.failed[0]?.code === 'locked', result.body.failed[0]?.code)

  const state = readState(dshHome)
  check('three entries in the buffer', state.buffer.length === 3, state.buffer.length)
  check('locked one is not in the buffer', !state.buffer.some((e) => e.sessionId === 'session-locked'))
  check('titles were stored', state.buffer.some((e) => e.title === 'A'))
}

// 4. 三个的日志目录都真的被搬走了，锁着的那个还在
{
  check('session-a log moved away', !existsSync(dirs.get('session-a')))
  check('session-b log moved away', !existsSync(dirs.get('session-b')))
  check('session-c log moved away', !existsSync(dirs.get('session-c')))
  check('locked session untouched on disk', existsSync(dirs.get('session-locked')))
}

// 5. 重复删除同一个会话：第二次应报 alreadyBuffered
{
  const result = await call('delete-many', { sessionIds: ['session-a'] })
  check('re-delete reports failure', result.body.failed.length === 1, result.body.failed)
  check('reason is alreadyBuffered', result.body.failed[0]?.code === 'alreadyBuffered', result.body.failed[0]?.code)
}

// 6. 重复 id 只处理一次
{
  makeSession('session-d')
  const result = await call('delete-many', { sessionIds: ['session-d', 'session-d', 'session-d'] })
  check('duplicate ids collapse to one', result.body.done.length === 1, result.body.done)
  const state = readState(dshHome)
  check('only one buffer entry for it', state.buffer.filter((e) => e.sessionId === 'session-d').length === 1)
}

// 7. 非字符串 id 被过滤掉
{
  const result = await call('delete-many', { sessionIds: [123, null, 'session-e'] })
  check('junk ids filtered out', result.status === 200, result.status)
  check('the valid one was processed', result.body.done.length + result.body.failed.length === 1, {
    done: result.body.done.length,
    failed: result.body.failed.length,
  })
}

// 8. 回档仍然可用（批量删进去的也能回）
{
  const result = await call('restore', { sessionId: 'session-a' })
  check('bulk-deleted session can be restored', result.body.ok === true, result.body.code)
  check('log came back', existsSync(dirs.get('session-a')))
}

rmSync(sandbox, { recursive: true, force: true })

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
if (failed.length > 0) {
  console.log('failed:', failed.map((item) => item.name).join(', '))
  process.exitCode = 1
}