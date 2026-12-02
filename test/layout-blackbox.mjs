// 黑盒布局测试：用无头浏览器真的渲染页面、量元素尺寸。
//
// 为什么需要它：单元测试跑的是逻辑，抓不到 CSS 布局问题。
// 2026-12-02 那个 bug 就是这样漏出去的 —— 逻辑全对、测试全绿，
// 但页面上会话行被压成一个字一行。只有真渲染才看得见。
//
// 做法：把 pageStyles() 里被测的那几条 CSS 抄进一个独立 HTML，
// 造出和真实组件同构的 DOM，用 headless Chrome 量 getBoundingClientRect。
// 正向跑一次（必须全过），再把 bug 塞回去跑一次（必须失败），
// 两边都对才算这套测试有效 —— 只会通过的测试等于没有测试。
//
// 用法：node test/layout-blackbox.mjs
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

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
  console.log('  SKIP  no headless browser found; layout black-box test not run')
  console.log('\n0/0 passed (skipped)')
  process.exit(0)
}

const checks = []
const check = (name, condition, detail) => {
  checks.push({ name, ok: Boolean(condition), detail })
  if (!condition) console.log(`  FAIL  ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  else console.log(`  ok    ${name}`)
}

const sandbox = mkdtempSync(path.join(os.tmpdir(), 'sm-layout-'))

/** 用无头浏览器渲染一个 HTML 文件，返回它的 DOM 文本。 */
function render(htmlPath) {
  const url = `file:///${htmlPath.replace(/\\/g, '/')}`
  return execFileSync(
    browser,
    ['--headless=new', '--disable-gpu', '--no-sandbox', '--virtual-time-budget=4000', '--dump-dom', url],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 },
  )
}

/** 从 DOM 里取出测试页面写进去的结论。 */
function verdict(dom) {
  const title = /<title>([^<]+)<\/title>/.exec(dom)?.[1] ?? ''
  const report = /<div id="report"[^>]*>([\s\S]*?)<\/div>/.exec(dom)?.[1] ?? ''
  const text = report.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  const passLine = /(\d+)\/(\d+) passed/.exec(text)
  return {
    title,
    text,
    failed: title.startsWith('FAIL'),
    passed: passLine === null ? 0 : Number(passLine[1]),
    total: passLine === null ? 0 : Number(passLine[2]),
  }
}

// ---------------------------------------------------------------- 正向
const original = readFileSync(path.join(here, 'layout-harness.html'), 'utf8')
const goodPath = path.join(sandbox, 'good.html')
writeFileSync(goodPath, original, 'utf8')

const good = verdict(render(goodPath))
check('harness renders', good.total > 0, { total: good.total })
check('harness reports PASS on the fixed source', good.title === 'PASS', good.title)
check('all layout assertions hold', good.passed === good.total, {
  passed: good.passed,
  total: good.total,
})
if (good.failed) console.log(good.text)

// ---------------------------------------------------------------- 反向
// 把「跨整行」那条去掉，还原成出 bug 的形态。测试必须因此失败，
// 否则说明这套断言根本抓不到它 —— 那种「永远通过」的测试比没有更糟。
const brokenPath = path.join(sandbox, 'broken.html')
writeFileSync(brokenPath, original.replace('grid-column: 1 / -1;', '/* removed to reproduce the bug */'), 'utf8')

const broken = verdict(render(brokenPath))
check('reverse check: harness fails on the broken source', broken.failed === true, broken.title)
check(
  'reverse check: the specific bug is detected',
  /checked row is not squeezed/.test(broken.title) || /bulk bar spans/.test(broken.title),
  broken.title,
)

rmSync(sandbox, { recursive: true, force: true })

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
if (failed.length > 0) {
  console.log('failed:', failed.map((item) => item.name).join(', '))
  process.exitCode = 1
}