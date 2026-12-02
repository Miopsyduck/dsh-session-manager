// 会话行网格的结构约束。
//
// 背景：这个 bug 出现过两次（2026-11-20 删除缓冲站、2026-12-02 批量操作条）——
// 往会话行的 CSS 网格里塞了一个子元素，却没让它跨列。
// 后果不是「难看」，而是**整个会话行被压成一个字一行**，文字竖着排。
//
// 会话行的网格是：
//   gridTemplateColumns: 'auto minmax(0, 1fr) auto'
// 也就是三列：勾选框 / 主内容 / 操作按钮。
// 第一列和第三列是 auto（按内容撑），中间是 minmax(0, 1fr)。
// 任何**第 4 个及以后**的直接子节点都会落到第一列（auto），
// 把中间那列挤到接近 0 宽。
//
// 所以：第 4 个之后的子节点必须带 gridColumn: '1 / -1'。
//
// 单元测试抓不到这个 —— 它是纯 CSS 布局问题，DOM 结构完全合法。
// 只能在源码层面做静态约束。

import { readFileSync } from 'node:fs'

const checks = []
const check = (name, condition, detail) => {
  checks.push({ name, ok: Boolean(condition), detail })
  if (!condition) console.log(`  FAIL  ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  else console.log(`  ok    ${name}`)
}

const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

// 1. 会话行的列模板必须是三列（勾选框加进来之后）。
check(
  'session row is a 3-column grid',
  client.includes("gridTemplateColumns: 'auto minmax(0, 1fr) auto'"),
  client.match(/gridTemplateColumns: '[^']*'/g),
)

// 2. 批量操作条必须包在跨列的容器里。
//    直接调 bulkBarNode() 而不包 = 它会占进第一列 = 复现那个 bug。
{
  const lines = client.split('\n')
  const bare = []
  lines.forEach((line, index) => {
    if (!line.includes('bulkBarNode()')) return
    // 定义那行（const bulkBarNode = () => {）不算调用点
    if (line.includes('const bulkBarNode')) return
    // 同一行内必须带 gridColumn（说明包在跨列容器里，或直接把它渲染到跨列的位置）
    if (line.includes("gridColumn: '1 / -1'")) return
    bare.push(index + 1)
  })
  check('every bulkBarNode() render is full-row', bare.length === 0, bare)
}

// 3. 每一处「确认条」也必须跨列（这条规则之前就有，保留）。
{
  const lines = client.split('\n')
  const offenders = []
  lines.forEach((line, index) => {
    if (!line.includes('style.confirmBar')) return
    if (!line.includes("gridColumn: '1 / -1'")) offenders.push(index + 1)
  })
  check('every confirm bar spans the full row', offenders.length === 0, offenders)
}

// 4. 批量条自己要有 width: 100% 作为第二道保险 ——
//    将来有人把它挪出网格时，至少不会缩成一条窄缝。
{
  const at = client.indexOf('bulkBar: {')
  check('bulkBar style exists', at >= 0)
  if (at >= 0) {
    const block = client.slice(at, at + 700)
    check('bulkBar sets width 100%', block.includes("width: '100%'"), block.slice(0, 200))
    check('bulkBar uses border-box', block.includes('boxSizing:'), block.slice(0, 200))
  }
}

// 5. 会话行里出现的「第 4 个子节点」必须跨列。
//    注意：`isLastCheckedHere` 在行首定义、在行尾使用，中间隔着整段会话行
//    （勾选框、标题、操作按钮、两条确认条），所以不能截固定长度 —— 
//    直接在整个文件里按「定义处之后」找。
{
  const found = client.indexOf("return h('div', { key: session.sessionId, style: rowStyle }")
  check('session row render found', found >= 0)

  // 从这一行的 return 开始，到下一个顶层 `}),` 结束（用一个大窗口，够覆盖整段）
  const window = client.slice(found, found + 40000)
  const conditionalBars = window.match(/isLastCheckedHere[\s\S]{0,200}?bulkBarNode\(\)/g) ?? []
  // 只取「渲染处」那一次（第一次出现是 const 定义，不含 bulkBarNode）
  const renders = conditionalBars.filter((text) => text.includes('bulkBarNode()'))
  check('bulk bar is rendered conditionally in the row', renders.length >= 1, {
    matched: conditionalBars.length,
    renders: renders.length,
  })
  check(
    'bulk bar render carries gridColumn',
    renders.length >= 1 && renders.some((text) => text.includes("gridColumn: '1 / -1'")),
    renders,
  )
}

// 6. 反向保险：拿掉 gridColumn 时，上面第 2 条必须失败。
//    这不是跑真代码，而是确认检测逻辑本身不会「永远通过」。
{
  const broken = client.replace(
    /isLastCheckedHere\s*\n\s*\? h\('div', \{ style: \{ gridColumn: '1 \/ -1' \} \}, bulkBarNode\(\)\)/,
    "isLastCheckedHere ? bulkBarNode() : null",
  )
  const changed = broken !== client
  check('regression probe: removing gridColumn actually changes the source', changed)
  if (changed) {
    const lines = broken.split('\n')
    const bare = lines.filter((line) => line.includes('bulkBarNode()') && !line.includes('const bulkBarNode') && !line.includes("gridColumn: '1 / -1'")).length
    check('regression probe: detector catches the broken form', bare > 0, bare)
  }
}

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
if (failed.length > 0) {
  console.log('failed:', failed.map((item) => item.name).join(', '))
  process.exitCode = 1
}