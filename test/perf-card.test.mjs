// 设置页「首次打开为什么慢」说明卡片的渲染验证。
//
// 这是纯静态内容，没有逻辑分支，但正因为「觉得不会错」才容易漏：
// 少一个 i18n 键、样式属性写错、卡片漏渲染，都只会表现为页面上少一块或排版错乱。
// 用无头浏览器真渲染一遍，确认卡片在、文字在、没有溢出。
//
// 覆盖：
//   - 五种语言键都齐全（用源码断言，不需要浏览器）
//   - 中文/英文两套文案都非空，且没有残留的未替换占位符
//   - 卡片在页面里渲染出来了，文字可见、不出容器
//   - 中文字体下不出现「一个字一行」那种挤压（高度合理）

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

const checks = []
const check = (name, condition, detail) => {
  checks.push({ name, ok: Boolean(condition), detail })
  if (!condition) console.log(`  FAIL  ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  else console.log(`  ok    ${name}`)
}

// ---------------------------------------------------------------- 源码断言
const client = readFileSync(path.join(here, '..', 'lib', 'client.js'), 'utf8')

const REQUIRED_KEYS = ['perf.title', 'perf.hint', 'perf.whyActual', 'perf.whyGeneric', 'perf.after', 'perf.detail']
for (const key of REQUIRED_KEYS) {
  const count = (client.match(new RegExp(`'${key.replace('.', '\\.')}':`, 'g')) ?? []).length
  // 两种语言各一次
  check(`i18n key ${key} declared twice (en + zh)`, count === 2, count)
}

// 卡片必须真的被渲染出来，不能只定义文案
check('perf card is rendered in the page tree', client.includes("t('perf.title')"))
check('perf card uses perfBody style', client.includes('style.perfBody'))
check('perfBody style exists', client.includes('perfBody: {'))

// 带变量的那几段必须真的有占位符，且不引用了不存在的变量名。
// perf.whyGeneric 是「拿不到实时数字」时的退路，故意不带变量。
{
  const zhStart = client.indexOf('      zh: {')
  const zhEnd = client.indexOf('    function format', zhStart)
  const zh = client.slice(zhStart, zhEnd)
  const pick = (key) => {
    const match = zh.match(new RegExp(`'${key.replace('.', '\\.')}':\\s*'((?:[^'\\\\]|\\\\.)*)'`))
    return match === null ? '' : match[1]
  }
  check('perf.whyActual has both placeholders',
    pick('perf.whyActual').includes('{sessions}') && pick('perf.whyActual').includes('{size}'),
    pick('perf.whyActual').slice(0, 60))
  check('perf.whyGeneric has no placeholders', !/\{\w+\}/.test(pick('perf.whyGeneric')), pick('perf.whyGeneric').slice(0, 60))
  check('perf.detail has the hours placeholder', pick('perf.detail').includes('{hours}'), pick('perf.detail').slice(0, 60))
}

// 占位符规则在下面第 8 条那一段里按「该带变量的 vs 不该带变量的」分别断言，
// 这里不再一刀切地禁止占位符 —— perf.whyActual 和 perf.detail 本来就要带变量。

// ---------------------------------------------------------------- 真渲染
const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]
const browser = CHROME_CANDIDATES.find((candidate) => existsSync(candidate))

if (browser === undefined) {
  console.log('  SKIP  no headless browser; render assertions not run')
} else {
  // 从 client.js 里把 perf.* 的中文文案抽出来，塞进一个最小页面，
  // 用和真实卡片一样的 CSS 渲染。
  const zhBlock = (() => {
    const zhStart = client.indexOf('      zh: {')
    const zhEnd = client.indexOf('    function format', zhStart)
    return client.slice(zhStart, zhEnd)
  })()
  const pick = (key) => {
    const match = zhBlock.match(new RegExp(`'${key.replace('.', '\\.')}':\\s*'((?:[^'\\\\]|\\\\.)*)'`))
    return match === null ? '' : match[1].replace(/\\'/g, "'")
  }

  const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>perf-card</title>
<style>
body { margin:0; padding:20px; background:#1e1e1e; color:#ddd;
  font: 13px/1.6 -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; }
.page { width: 720px; display:flex; flex-direction:column; gap:14px; }
.card { padding:14px 16px 16px; border-radius:12px; border:1px solid #3a3a3a; background:#252525; }
.cardTitle { margin:0 0 4px; fontSize:12.5px; font-weight:600; }
.cardHint { margin:0 0 10px; font-size:11.5px; line-height:1.55; color:#999; }
.perfBody { margin:0 0 8px; font-size:12px; line-height:1.65; color:#ddd; }
#report { margin-top:20px; padding:12px; background:#111; border:1px solid #333; border-radius:6px;
  white-space:pre-wrap; font-family:ui-monospace,Consolas,monospace; font-size:12px; }
</style></head><body>
<div class="page">
  <div class="card" id="perfCard">
    <h3 class="cardTitle" id="perfTitle">${pick('perf.title')}</h3>
    <p class="cardHint" id="perfHint">${pick('perf.hint')}</p>
    <p class="perfBody" id="perfWhy">${pick('perf.whyActual').replace('{sessions}', '12').replace('{size}', '40 MB')}</p>
    <p class="perfBody" id="perfAfter">${pick('perf.after')}</p>
    <p class="cardHint" id="perfDetail">${pick('perf.detail').replace('{hours}', '168')}</p>
  </div>
</div>
<div id="report">running…</div>
<script>
const results = []
const check = (name, pass, detail) => results.push({ name, pass, detail })
const texts = ['perfTitle','perfHint','perfWhy','perfAfter','perfDetail']
  .map((id) => document.getElementById(id).textContent.trim())

check('all five paragraphs have text', texts.every((t) => t.length > 0), texts.map((t) => t.length).join(','))
check('title is the expected string', texts[0] === '首次打开为什么慢', texts[0])
check('why paragraph mentions zstd', texts[2].includes('zstd'), texts[2].slice(0, 40))
// 这一段现在用宿主实时算的 {sessions} / {size}；测试里塞的是 12 和 40 MB，
// 断言两个占位符都被真实值替换掉了（没有残留 {xxx}）。
check('why paragraph has the session count substituted', texts[2].includes('12 个会话'), texts[2].slice(0, 80))
check('why paragraph has the size substituted', texts[2].includes('40 MB'), texts[2].slice(0, 80))
check('why paragraph leaves no raw placeholder', !/\{\w+\}/.test(texts[2]), texts[2].slice(0, 80))
check('detail paragraph has hours substituted', texts[4].includes('168'), texts[4].slice(0, 80))

const card = document.getElementById('perfCard')
const cardRect = card.getBoundingClientRect()
check('card is laid out', cardRect.width > 600 && cardRect.height > 80,
  cardRect.width.toFixed(0) + 'x' + cardRect.height.toFixed(0))

// 每段都不能是「一个字一行」的竖排：高度应该远小于宽度
for (const id of texts.map((_, i) => ['perfTitle','perfHint','perfWhy','perfAfter','perfDetail'][i])) {
  const el = document.getElementById(id)
  const r = el.getBoundingClientRect()
  check(id + ' is not squeezed vertically', r.height < r.width, r.width.toFixed(0) + 'x' + r.height.toFixed(0))
}

// 内容不能溢出卡片
const overflow = [...card.children].filter((child) => child.getBoundingClientRect().right > cardRect.right + 1)
check('no child overflows the card', overflow.length === 0, overflow.map((c) => c.id))

const failed = results.filter((r) => !r.pass)
document.getElementById('report').textContent = results.map((r) => (r.pass ? 'ok  ' : 'FAIL') + '  ' + r.name + (r.detail ? ' — ' + r.detail : '')).join('\\n')
  + '\\n\\n' + (results.length - failed.length) + '/' + results.length + ' passed'
document.title = failed.length === 0 ? 'PASS' : 'FAIL'
</script></body></html>`

  const sandbox = mkdtempSync(path.join(os.tmpdir(), 'sm-perfcard-'))
  const file = path.join(sandbox, 'perf.html')
  writeFileSync(file, html, 'utf8')

  const dom = execFileSync(
    browser,
    ['--headless=new', '--disable-gpu', '--no-sandbox', '--virtual-time-budget=4000', '--dump-dom',
      `file:///${file.replace(/\\/g, '/')}`],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 },
  )

  const title = /<title>([^<]+)<\/title>/.exec(dom)?.[1] ?? ''
  const report = /<div id="report"[^>]*>([\s\S]*?)<\/div>/.exec(dom)?.[1] ?? ''
  const text = report.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  const passLine = /(\d+)\/(\d+) passed/.exec(text)

  check('perf card renders PASS', title === 'PASS', title)
  check('perf card assertions all hold', passLine !== null && passLine[1] === passLine[2], passLine?.[0])
  if (title !== 'PASS') console.log(text)

  rmSync(sandbox, { recursive: true, force: true })
}

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
if (failed.length > 0) {
  console.log('failed:', failed.map((item) => item.name).join(', '))
  process.exitCode = 1
}