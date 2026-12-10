// 菜单行悬停高亮的黑盒验证。
//
// 为什么要真渲染：内联样式拼出来的按钮，和 DSH 用 CSS 类渲染的菜单项
// 在行高、内边距、圆角上很容易差一点点——代码里看不出来，截图上一眼就看出
// "这一行和别的不是一个东西"。所以把两边都渲染出来量像素。
//
// 用独立的 HTML 夹具（menu-harness.html）而不是模板字符串：
// 模板里的 `\n` 会被 JS 吃掉，测试页的脚本直接语法错误、整页静默不执行。
//
// 断言分两段：
//   1. 源码层面——悬停靠 state 而不是 CSS 文件（插件不注入样式表）
//   2. 渲染层面——把 client.js 里的样式对象现场转成 CSS 注入夹具，量真实像素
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

const client = readFileSync(path.join(here, '..', 'lib', 'client.js'), 'utf8')

// ---------------------------------------------------------------- 1. 源码
/** 从源码里抠出一个样式字面量（只含字面量，能安全 eval）。 */
function literalOf(name) {
  const start = client.indexOf(`const ${name} = {`)
  if (start < 0) return null
  const open = client.indexOf('{', start)
  let depth = 0
  let end = -1
  for (let i = open; i < client.length; i += 1) {
    if (client[i] === '{') depth += 1
    else if (client[i] === '}') {
      depth -= 1
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  return end < 0 ? null : client.slice(open, end + 1)
}

const baseSource = literalOf('menuItemStyle')
const hoverSource = literalOf('menuItemStyleHover')
check('menuItemStyle exists', baseSource !== null)
check('menuItemStyleHover exists', hoverSource !== null)

const base = new Function(`return ${baseSource}`)()
const hover = new Function(`return ${hoverSource}`)()

check('hover applies a background', typeof hover.background === 'string' && hover.background !== '', hover)
check(
  'hover uses the same token as the built-in rows',
  String(hover.background).includes('--dsw-alias-interactive-bg-hover'),
  hover.background,
)
check('base row has no background of its own', base.background === 'transparent', base.background)

// 内联样式写不出 :hover，必须靠 state
check('hover is tracked in state', /const \[hovered, setHovered\] = useState\(false\)/.test(client))
check('mouse enter/leave wired', client.includes('onMouseEnter') && client.includes('onMouseLeave'))
check('keyboard focus also highlights', client.includes('onFocus') && client.includes('onBlur'))
check('disabled wins over hover', /busy\s*\n?\s*\? menuItemStyleDisabled/.test(client))
check('hover style is merged only when not busy', client.includes('hovered ? Object.assign({}, menuItemStyle, menuItemStyleHover)'))

// ---------------------------------------------------------------- 2. 渲染
const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((candidate) => existsSync(candidate))

if (CHROME === undefined) {
  console.log('  SKIP  没有无头浏览器，跳过渲染验证')
} else {
  /**
   * 把样式对象转成 CSS 声明文本。
   *
   * 注意：不能无脑给数字补 `px`。`lineHeight: 1.4`、`opacity: 0.5`、`fontWeight: 600`
   * 这些是无单位值，补成 `1.4px` 会让行高变成 1.4 像素——整行塌成一条，
   * 而 React 的内联样式对这几个属性本来就不加单位。
   * （踩过：这个 bug 让「行高一致」那条断言误报。）
   */
  const UNITLESS = new Set([
    'lineHeight', 'opacity', 'fontWeight', 'zIndex', 'flexGrow', 'flexShrink',
    'order', 'zoom', 'columnCount', 'tabSize',
  ])
  const toCss = (style) =>
    Object.entries(style)
      .map(([key, value]) => {
        const cssKey = key.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)
        const needsPx = typeof value === 'number' && !UNITLESS.has(key)
        return `${cssKey}: ${needsPx ? `${value}px` : value}`
      })
      .join('; ')

  const harness = readFileSync(path.join(here, 'menu-harness.html'), 'utf8')
  // 两套规则：静止态和悬停态，都由 client.js 的真实样式对象生成
  const injected = [
    '<style id="injected">',
    `.mine { ${toCss(base)} }`,
    `.mine-hover { ${toCss({ ...base, ...hover })} }`,
    '</style>',
  ].join('\n')

  const page = harness.replace('</head>', `${injected}\n</head>`)

  const sandbox = mkdtempSync(path.join(os.tmpdir(), 'sm-menu-'))
  const file = path.join(sandbox, 'menu.html')
  writeFileSync(file, page, 'utf8')

  const render = (target) =>
    execFileSync(
      CHROME,
      ['--headless=new', '--disable-gpu', '--no-sandbox', '--virtual-time-budget=4000', '--dump-dom', `file:///${target.replace(/\\/g, '/')}`],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 },
    )

  /** 从渲染结果里取出页内断言。 */
  const verdict = (dom) => {
    const title = /<title>([^<]+)<\/title>/.exec(dom)?.[1] ?? ''
    const report = /<div id="report"[^>]*>([\s\S]*?)<\/div>/.exec(dom)?.[1] ?? ''
    const text = report.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    const passLine = /(\d+)\/(\d+) passed/.exec(text)
    return {
      title,
      text,
      failed: title === 'FAIL' || title === 'ERROR' || title === 'THROWN',
      passed: passLine === null ? 0 : Number(passLine[1]),
      total: passLine === null ? 0 : Number(passLine[2]),
    }
  }

  // 正向
  const good = verdict(render(file))
  check('harness renders a verdict', good.total > 0, { total: good.total, title: good.title })
  check('hover row passes every render assertion', good.title === 'PASS', good.title)
  check('all render assertions hold', good.passed === good.total, { passed: good.passed, total: good.total })
  if (good.failed || good.passed !== good.total) console.log(good.text)

  // 反向：去掉悬停底色，测试必须失败 —— 否则这套断言抓不到它（比没有更糟）
  const brokenPage = page.replace(
    `.mine-hover { ${toCss({ ...base, ...hover })} }`,
    `.mine-hover { ${toCss({ ...base, background: 'transparent' })} }`,
  )
  const brokenFile = path.join(sandbox, 'menu-broken.html')
  writeFileSync(brokenFile, brokenPage, 'utf8')
  const broken = verdict(render(brokenFile))
  check('reverse check: harness fails without the hover background', broken.failed === true, broken.title)

  rmSync(sandbox, { recursive: true, force: true })
}

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
if (failed.length > 0) {
  console.log('failed:', failed.map((item) => item.name).join(', '))
  process.exitCode = 1
}
