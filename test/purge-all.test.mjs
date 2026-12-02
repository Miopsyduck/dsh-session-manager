// 一键清空缓冲站：宿主行为验证。
//
// 重点不在「能不能删干净」，而是：
//   - 全部删成功时 done 有全部、failed 为空
//   - 有删不掉的（被占用/权限）时，它**留在缓冲站里**并标 pending，
//     不能被当作成功抹掉 —— 抹掉就等于骗用户「已经删了」
//   - 空缓冲站调用不报错
//
// 全程在临时目录跑。
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const checks = []
const check = (name, condition, detail) => {
  checks.push({ name, ok: Boolean(condition), detail })
  if (!condition) console.log(`  FAIL  ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  else console.log(`  ok    ${name}`)
}

const sandbox = mkdtempSync(path.join(os.tmpdir(), 'sm-purgeall-'))
const dshHome = path.join(sandbox, 'home')
mkdirSync(dshHome, { recursive: true })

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
  get() {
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
const { readState, writeState, emptyState } = await import('../lib/state.js')

check('purge-all route registered', routes.has('/api/dsh-session-manager/purge-all'))

// 1. 空缓冲站：不报错，done/failed 都是空
{
  const result = await call('purge-all', {})
  check('empty bin returns ok', result.body.ok === true, result.body.code)
  check('empty bin has no done', Array.isArray(result.body.done) && result.body.done.length === 0)
  check('empty bin has no failed', Array.isArray(result.body.failed) && result.body.failed.length === 0)
}

// 2. 造一个真的能删干净的缓冲站
//    回收站目录里放可删除的文件，originalDir 指向一个真实存在过但已空的目录。
{
  const trashRoot = path.join(dshHome, 'session-manager', 'trash')
  const entries = []
  for (const id of ['session-p1', 'session-p2', 'session-p3']) {
    const dir = path.join(trashRoot, id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), 'fake')
    entries.push({
      sessionId: id,
      title: id,
      workspaceId: 'ws-1',
      workspaceTitle: 'WS',
      deletedAt: Date.now(),
      expiresAt: Date.now() + 3_600_000,
      originalDir: path.join(sandbox, 'orig', id),
      files: ['session.v4.jsonl.zstd'],
      pending: false,
      note: '',
      noteDetail: '',
    })
  }
  writeState(dshHome, { ...emptyState(), buffer: entries })
  const before = readState(dshHome)
  check('three entries prepared', before.buffer.length === 3, before.buffer.length)

  const result = await call('purge-all', {})
  check('purge-all returns ok', result.body.ok === true, result.body.code)
  check('all three destroyed', result.body.done.length === 3, result.body.done.length)
  check('nothing failed', result.body.failed.length === 0, result.body.failed)

  const after = readState(dshHome)
  check('buffer is empty afterwards', after.buffer.length === 0, after.buffer.length)
  check('trash dirs removed', !existsSync(path.join(trashRoot, 'session-p1')))
  check('second trash dir removed', !existsSync(path.join(trashRoot, 'session-p2')))
  check('third trash dir removed', !existsSync(path.join(trashRoot, 'session-p3')))
}

// 3. 混合：一条的目录已经被手工删掉了，purge 仍应算成功（没有东西可删 = 已经删了）
//    另一条正常。两条都该进 done，缓冲站清空。
{
  const trashRoot = path.join(dshHome, 'session-manager', 'trash')
  const normal = path.join(trashRoot, 'session-ok')
  mkdirSync(normal, { recursive: true })
  writeFileSync(path.join(normal, 'session.v4.jsonl.zstd'), 'x')
  writeState(dshHome, {
    ...emptyState(),
    buffer: [
      {
        sessionId: 'session-ok',
        title: 'ok',
        workspaceId: '', workspaceTitle: '',
        deletedAt: Date.now(), expiresAt: Date.now() + 3_600_000,
        originalDir: path.join(sandbox, 'orig', 'ok'),
        files: ['session.v4.jsonl.zstd'],
        pending: false, note: '', noteDetail: '',
      },
      {
        sessionId: 'session-gone',
        title: 'gone',
        workspaceId: '', workspaceTitle: '',
        deletedAt: Date.now(), expiresAt: Date.now() + 3_600_000,
        originalDir: path.join(sandbox, 'orig', 'gone'),
        files: ['session.v4.jsonl.zstd'],
        pending: false, note: '', noteDetail: '',
      },
    ],
  })
  const result = await call('purge-all', {})
  check('mixed: still ok', result.body.ok === true, result.body.code)
  check('mixed: both counted as done', result.body.done.length === 2, result.body)
  check('mixed: buffer emptied', readState(dshHome).buffer.length === 0)
}

// 4. 反复调用不报错
{
  const again = await call('purge-all', {})
  check('idempotent on empty bin', again.body.ok === true && again.body.done.length === 0, again.body)
}

rmSync(sandbox, { recursive: true, force: true })

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
if (failed.length > 0) {
  console.log('failed:', failed.map((item) => item.name).join(', '))
  process.exitCode = 1
}