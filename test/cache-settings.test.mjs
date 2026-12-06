// 缓存时长设置 + 动态数字的验证。
//
// 三件事要保证：
//   1. 默认值是 7 天（168 小时），不是原来那个 10 分钟
//   2. 设置路由真的能改它，且非法值被拒、不写盘
//   3. 「首次慢」那段文案里的会话数 / 日志体积是宿主实时算的，
//      不能写死 —— 写死对别人下载的插件就是错的
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const checks = []
const check = (name, condition, detail) => {
  checks.push({ name, ok: Boolean(condition), detail })
  if (!condition) console.log(`  FAIL  ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  else console.log(`  ok    ${name}`)
}

// ---------------------------------------------------------------- 1. 默认值
{
  const state = await import('../lib/state.js')
  check('default title cache is 168 hours (7 days)', state.DEFAULTS.titleCacheHours === 168, state.DEFAULTS.titleCacheHours)
  check('limits allow 0 (cache off)', state.LIMITS.titleCacheHours.min === 0, state.LIMITS.titleCacheHours.min)
  check('limits allow up to a year', state.LIMITS.titleCacheHours.max === 8760, state.LIMITS.titleCacheHours.max)

  const normalized = state.normalizeSettings({})
  check('normalize keeps the default', normalized.titleCacheHours === 168, normalized.titleCacheHours)
  // 越界要收敛到边界，不能抛错（状态文件可能被手改坏）
  check('over-range clamps to max', state.normalizeSettings({ titleCacheHours: 99999 }).titleCacheHours === 8760)
  check('negative clamps to 0', state.normalizeSettings({ titleCacheHours: -5 }).titleCacheHours === 0)
  // 垃圾值退回默认
  check('junk falls back to default', state.normalizeSettings({ titleCacheHours: 'abc' }).titleCacheHours === 168)
  check('null falls back to default', state.normalizeSettings({ titleCacheHours: null }).titleCacheHours === 168)
}

// ---------------------------------------------------------------- 2. 设置路由
const sandbox = mkdtempSync(path.join(os.tmpdir(), 'sm-cache-'))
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
  get(name) {
    if (name === 'sessionPersistence') {
      // 冒充一个有体积信息的存储层，验证 totalLogBytes 能读到
      return {
        list: async () => [
          { header: { id: 'a' }, size: 1024 * 1024 },
          { header: { id: 'b' }, size: 2 * 1024 * 1024 },
        ],
      }
    }
    if (name === 'workspaceRegistry') return { list: () => [] }
    if (name === 'sessions') return { get: () => undefined, list: () => [] }
    if (name === 'agents') return { get: () => undefined }
    if (name === 'sessionQuery') {
      return {
        listSessions: async () => [],
        readTitleSnapshots: async () => [],
      }
    }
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

{
  const state = readState(dshHome)
  check('new profile starts at 7 days', state.settings.titleCacheHours === 168, state.settings.titleCacheHours)
}

// 2a. 改成 24 小时
{
  const result = await call('settings', { titleCacheHours: 24 })
  check('settings accepts titleCacheHours', result.status === 200, result.status)
  check('value persisted', readState(dshHome).settings.titleCacheHours === 24, readState(dshHome).settings.titleCacheHours)
  check('bufferHours untouched by that call', readState(dshHome).settings.bufferHours === 24, readState(dshHome).settings.bufferHours)
}

// 2b. 0 = 关闭缓存，这是合法值
{
  const result = await call('settings', { titleCacheHours: 0 })
  check('0 is accepted (cache off)', result.status === 200, result.status)
  check('0 persisted', readState(dshHome).settings.titleCacheHours === 0)
}

// 2c. 非法值要拒，且不写盘
{
  const before = readState(dshHome).settings
  for (const [label, payload, code] of [
    ['string', { titleCacheHours: '24' }, 'badNumber'],
    ['null', { titleCacheHours: null }, 'badNumber'],
    ['NaN', { titleCacheHours: Number.NaN }, 'badNumber'],
    ['negative', { titleCacheHours: -1 }, 'outOfRange'],
    ['too large', { titleCacheHours: 8761 }, 'outOfRange'],
  ]) {
    const result = await call('settings', payload)
    const after = readState(dshHome).settings
    check(`rejects ${label}`, result.status === 400 && result.body.code === code, {
      status: result.status,
      code: result.body.code,
    })
    check(`${label} leaves state untouched`, after.titleCacheHours === before.titleCacheHours, after.titleCacheHours)
  }
}

// 2d. 两个字段一起提交，任一不合法则整次不写
{
  const before = readState(dshHome).settings
  const result = await call('settings', { bufferHours: 48, titleCacheHours: -1 })
  const after = readState(dshHome).settings
  check('mixed request rejected', result.status === 400, result.status)
  check('neither field written', after.bufferHours === before.bufferHours && after.titleCacheHours === before.titleCacheHours, after)
}

// 2e. reset 把两个都回默认
{
  await call('settings', { reset: true })
  const state = readState(dshHome)
  check('reset restores both defaults',
    state.settings.bufferHours === 24 && state.settings.titleCacheHours === 168,
    state.settings)
}

// ---------------------------------------------------------------- 3. 动态数字
{
  await call('settings', { titleCacheHours: 72 })
  const view = await call('state')
  check('state exposes titleCacheInfo', view.body.titleCacheInfo !== undefined, Object.keys(view.body))
  const info = view.body.titleCacheInfo
  if (info !== undefined) {
    check('titleCacheInfo reports the configured ttl', info.ttlHours === 72, info.ttlHours)
    check('titleCacheInfo reports a session count', typeof info.sessions === 'number', info.sessions)
    // 假存储层给了 3 MB，应该被汇总出来
    check('titleCacheInfo sums log bytes', info.logBytes === 3 * 1024 * 1024, info.logBytes)
    check('no hardcoded machine numbers leak in', info.sessions !== 47 || info.logBytes !== 165.6 * 1024 * 1024)
  }
}

// ---------------------------------------------------------------- 4. 文案里不写死
{
  const fs = await import('node:fs')
  const client = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  // 之前写死了「47 个会话」「165 MB」，别人装了就是错的
  check('client no longer hardcodes 47 sessions', !client.includes('47 个会话'))
  check('client no longer hardcodes 165 MB', !client.includes('165 MB'))
  check('client uses the live placeholder', client.includes('sessions: cacheInfo.sessions'))
  check('client uses the live size placeholder', client.includes('size: humanBytes(cacheInfo.logBytes)'))
  check('client has a generic fallback', client.includes("'perf.whyGeneric'"))
}

rmSync(sandbox, { recursive: true, force: true })

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
if (failed.length > 0) {
  console.log('failed:', failed.map((item) => item.name).join(', '))
  process.exitCode = 1
}