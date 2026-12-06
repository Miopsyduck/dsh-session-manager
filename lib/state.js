/**
 * 插件的持久状态：`$DSH_HOME/session-manager/state.json`。
 *
 * 结构（只存插件自己的数据）：
 *   {
 *     version: 1,
 *     settings: { bufferHours },
 *     locks:    [sessionId],          // 锁定后禁止删除
 *     buffer:   [entry],              // 删除缓冲站
 *     updatedAt
 *   }
 *
 * entry = {
 *   sessionId, title, workspaceId, workspaceTitle,
 *   deletedAt,                      // 进入缓冲站的时间
 *   expiresAt,                      // 到期后彻底删除
 *   pending, note, noteDetail       // 到期但删不掉时（会话还在跑）的原因代码与细节
 * }
 *
 * 为什么不写进 `cordis.patch.yml`：这些是用户点界面产生的运行数据，不是插件配置；
 * 写进配置层会让每次点按钮都变成一次配置编辑。读取时任何损坏都退回默认值，
 * 绝不让插件因为一个坏文件起不来。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * 没写过状态文件时使用的值。
 *
 * 标注成 `number` 而不是让它自己推断：`Object.freeze({ bufferHours: 24 })`
 * 会被推断成字面量 `24`，之后 `settings.bufferHours = 任何别的数字` 都会报类型错。
 * @type {Readonly<{ bufferHours: number, titleCacheHours: number }>}
 */
export const DEFAULTS = /** @type {Readonly<{ bufferHours: number, titleCacheHours: number }>} */ (Object.freeze({
  bufferHours: 24,
  /**
   * 会话标题缓存的有效期（小时），默认 7 天 = 168。
   *
   * 为什么这么长：标题几乎不变（只在会话首次生成标题、或用户手动改名时变），
   * 而重新读标题的代价是解压全部会话日志（本机 47 会话 / 165 MB 约 4 秒）。
   * 缓存 10 分钟意味着「一天删几个会话、每次都重新解压 4 秒」，得不偿失。
   *
   * 改名、迁移这类会真正改变标题的操作，插件会直接作废那一条缓存，
   * 所以有效期长不会导致显示旧名字 —— 靠的是精确失效，不是靠短 TTL。
   */
  titleCacheHours: 168,
}))

/** 界面可改的范围。 */
export const LIMITS = Object.freeze({
  // 0 小时表示二次确认后立即彻底删除，720 小时 = 30 天。
  bufferHours: { min: 0, max: 720, step: 1 },
  // 0 = 不用缓存（每次都重新读，最慢但永远最新）。上限一年。
  titleCacheHours: { min: 0, max: 8760, step: 1 },
})

export const STATE_VERSION = 1

/** `$DSH_HOME`，与 DSH 自身的解析顺序一致：显式覆盖优先，否则 `~/.dsh`。 */
export function resolveDshHome(env = process.env) {
  const override = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  return override === '' ? path.join(os.homedir(), '.dsh') : path.resolve(override)
}

export function stateFile(home) {
  return path.join(home, 'session-manager', 'state.json')
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

/**
 * 把任意候选值收成合法设置。
 *
 * 这里不做报错、只做收敛：状态文件是插件自己的运行数据，用户改坏了、被别的程序写坏了，
 * 都应该退回默认值继续用，而不是让设置页打不开。超出范围的数字直接掐到边界。
 */
export function normalizeSettings(candidate) {
  const input = isRecord(candidate) ? candidate : {}
  /** @type {{ bufferHours: number, titleCacheHours: number }} */
  const settings = { ...DEFAULTS }
  // 两个数值字段用同一套收敛规则，逐条写就是两份复制粘贴的 if。
  for (const key of /** @type {const} */ (['bufferHours', 'titleCacheHours'])) {
    const limit = LIMITS[key]
    const raw = input[key]
    if (raw === undefined || raw === null) continue
    const value = typeof raw === 'number' ? raw : Number(raw)
    if (!Number.isFinite(value)) continue
    settings[key] = clamp(Math.round(value), limit.min, limit.max)
  }
  return settings
}

function normalizeEntry(entry) {
  if (!isRecord(entry)) return undefined
  if (typeof entry.sessionId !== 'string' || entry.sessionId === '') return undefined
  const deletedAt = Number.isFinite(entry.deletedAt) ? Number(entry.deletedAt) : Date.now()
  // 缺失 expiresAt 时绝对不能回落到 deletedAt：那样条目立刻「已到期」，
  // 下一次巡检就会把一个本该还能回档的会话永久删掉。
  // 退回默认缓冲时长，宁可多留一会儿。
  const expiresAt = Number.isFinite(entry.expiresAt)
    ? Number(entry.expiresAt)
    : deletedAt + DEFAULTS.bufferHours * 3_600_000
  return {
    sessionId: entry.sessionId,
    title: typeof entry.title === 'string' ? entry.title : '',
    workspaceId: typeof entry.workspaceId === 'string' ? entry.workspaceId : '',
    workspaceTitle: typeof entry.workspaceTitle === 'string' ? entry.workspaceTitle : '',
    deletedAt,
    expiresAt,
    // 日志被搬到回收站之前的所在目录，以及搬了哪些文件；meta.json 丢了也能靠它还原。
    originalDir: typeof entry.originalDir === 'string' ? entry.originalDir : '',
    files: Array.isArray(entry.files) ? entry.files.filter((name) => typeof name === 'string') : [],
    pending: entry.pending === true,
    note: typeof entry.note === 'string' ? entry.note : '',
    noteDetail: typeof entry.noteDetail === 'string' ? entry.noteDetail : '',
  }
}

/**
 * 一条「迁移已落盘、但本进程还没登记上」的记录。
 *
 * 会话头的 cwd 改了之后，工作区的内存索引要等下次启动才会重读，所以这一步
 * 只能排队等到重启后再补。**不能省**：不补的话会话重启后会掉进「未分组」，
 * 因为它已经不属于旧工作区、也还没被记进新工作区。
 */
function normalizePending(entry) {
  if (!isRecord(entry)) return undefined
  if (typeof entry.sessionId !== 'string' || entry.sessionId === '') return undefined
  if (typeof entry.workspaceId !== 'string' || entry.workspaceId === '') return undefined
  return {
    sessionId: entry.sessionId,
    workspaceId: entry.workspaceId,
    fromWorkspaceId: typeof entry.fromWorkspaceId === 'string' ? entry.fromWorkspaceId : '',
    at: Number.isFinite(entry.at) ? Number(entry.at) : Date.now(),
  }
}

function normalize(candidate) {
  const input = isRecord(candidate) ? candidate : {}
  const settings = normalizeSettings(input.settings)
  const locks = Array.isArray(input.locks)
    ? input.locks.filter((id) => typeof id === 'string' && id !== '')
    : []
  const buffer = Array.isArray(input.buffer)
    ? input.buffer.map(normalizeEntry).filter((entry) => entry !== undefined)
    : []
  const pending = Array.isArray(input.pending)
    ? input.pending.map(normalizePending).filter((entry) => entry !== undefined)
    : []
  return { version: STATE_VERSION, settings, locks, buffer, pending, updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : '' }
}

export function emptyState() {
  return { version: STATE_VERSION, settings: { ...DEFAULTS }, locks: [], buffer: [], pending: [], updatedAt: '' }
}

/** 读状态文件；缺失或损坏时返回默认值。 */
export function readState(home) {
  const file = stateFile(home)
  if (!existsSync(file)) return emptyState()
  try {
    return normalize(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return emptyState()
  }
}

/** 原子写入（先写临时文件再替换），避免半个文件把状态弄坏。 */
export function writeState(home, candidate) {
  const state = normalize(candidate)
  state.updatedAt = new Date().toISOString()
  const file = stateFile(home)
  mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.tmp`
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
  return state
}
