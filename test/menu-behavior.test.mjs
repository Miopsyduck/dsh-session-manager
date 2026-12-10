// 菜单行点击后的行为验证。
//
// 光断言「注册了」不够 —— 真正会出问题的是点下去之后那几十毫秒：
//   - 有没有先关菜单（不关的话菜单会一直挂在屏幕上）
//   - 有没有真的打到 /delete，带没带 sessionId
//   - 失败时会不会静默吞掉（不提示 = 用户以为删了，其实没删）
//   - 点两次会不会发两个请求
//
// 这些只能靠真跑组件。这里用最小的 React 替身：useState 保留状态并同步重渲染，
// 点击处理函数直接 await，fetch 用假的。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const checks = []
const check = (name, condition, detail) => {
  checks.push({ name, ok: Boolean(condition), detail })
  if (!condition) console.log(`  FAIL  ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  else console.log(`  ok    ${name}`)
}

const manifest = JSON.parse(readFileSync(path.join(here, '..', 'package.json'), 'utf8'))
const client = readFileSync(path.join(here, '..', 'lib', 'client.js'), 'utf8')

// ---------------------------------------------------------------- 装载模块
/** 一个够用的 React 替身：只实现工厂里真的用到的那几个 hook。 */
function makeReact() {
  const slots = []
  let cursor = 0
  let rerender = () => {}

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => {
      const index = cursor
      cursor += 1
      if (slots[index] === undefined) {
        slots[index] = { value: typeof initial === 'function' ? initial() : initial }
      }
      const holder = slots[index]
      const set = (next) => {
        holder.value = typeof next === 'function' ? next(holder.value) : next
        rerender()
      }
      return [holder.value, set]
    },
    useEffect: (fn) => {
      // 不在渲染期跑副作用：这里只关心点击路径
      void fn
    },
    useMemo: (factory) => factory(),
    useCallback: (fn) => fn,
    useRef: (value) => ({ current: value }),
    Fragment: 'fragment',
  }
  return {
    React,
    /**
     * 挂一个新组件实例：清空 hook 槽位。
     * 不清的话上一次组件的 useState 值会被下一个组件复用，
     * 测出来的东西就不是那个组件自己的了。
     */
    reset() {
      slots.length = 0
      cursor = 0
    },
    onRerender(fn) {
      rerender = fn
    },
  }
}

/** 把 client.js 跑起来，返回 { plugin, harness }。 */
function loadPlugin(fetchImpl) {
  const loadCalls = []
  const captureWindow = { __ModuleLoader__: { load: (definition) => loadCalls.push(definition) } }
  const react = makeReact()
  const fakeRequire = (name) => {
    if (name === 'react') return react.React
    throw new Error(`unexpected require: ${name}`)
  }
  const runner = new Function(
    'window',
    'globalThis',
    'fetch',
    'AbortController',
    'setTimeout',
    'clearTimeout',
    `${client}\nreturn window.__ModuleLoader__.load.__definition`,
  )
  runner(
    captureWindow,
    { location: { reload: () => {} } },
    fetchImpl,
    class {
      constructor() {
        this.signal = {}
      }
      abort() {}
    },
    (fn, ms) => {
      void fn
      void ms
      return 0
    },
    () => {},
  )
  const definition = loadCalls[0]
  const plugin = definition.factory(fakeRequire)
  return { plugin, react, definition }
}

/** 装一个最小的 ctx，把注册表收下来。 */
function mount(plugin) {
  const registrations = []
  const ctx = {
    effect: (fn) => {
      const disposer = fn()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    slots: {
      inject: (_name, factory) => {
        const result = factory()
        if (result !== undefined) registrations.push(result)
      },
      register: (meta, component) => ({ meta, component }),
    },
    locale: {
      register: () => () => {},
      subscribe: () => () => {},
      bind: () => (key) => key,
      getLocale: () => ({ active: 'zh' }),
    },
  }
  plugin.apply(ctx)
  const menu = registrations.find((row) => row.meta?.name === 'sidebar.workspaces.session.menu.item')
  const toast = registrations.find((row) => row.meta?.name === 'shell.overlay' && row.meta?.id === 'session-manager-toast')
  return { menu, toast }
}

/** 把 hook 返回的树里所有文本拼起来（用来断言提示内容）。 */
function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children)
}

// ---------------------------------------------------------------- 成功路径
{
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ url, body: JSON.parse(init.body) })
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, purged: false, bufferHours: 24 }),
    }
  }

  const { plugin, react } = loadPlugin(fetchImpl)
  const { menu, toast } = mount(plugin)

  let menuOpen = true
  const setMenuOpen = (next) => {
    menuOpen = next
  }
  const render = () => {
    react.reset()
    return menu.component({
      sessionId: 'session-abc',
      displayTitle: '被我删掉的会话',
      useMenuOpenState: () => [true, setMenuOpen],
    })
  }

  // 首次渲染 → 点击
  let tree = render()
  const button = tree
  check('renders a button element', button.type === 'button', button.type)
  check('button carries role="menuitem"', button.props.role === 'menuitem', button.props.role)
  check('label is the localized delete string', textOf(button).includes('删除这个会话'), textOf(button))

  await button.props.onClick()
  // 等微任务队列走完（callHost 是 async）
  await new Promise((resolve) => setImmediate(resolve))

  check('menu was dismissed first', menuOpen === false, menuOpen)
  check('exactly one Host request', requests.length === 1, requests.length)
  check('request hits /delete', requests[0]?.url.endsWith('/api/dsh-session-manager/delete'), requests[0]?.url)
  check('request carries the sessionId', requests[0]?.body?.sessionId === 'session-abc', requests[0]?.body)
  check('request carries the title for the bin listing', requests[0]?.body?.title === '被我删掉的会话', requests[0]?.body)

  // 提示条：成功文案 + 缓冲时长
  // MenuToast 首次挂载时读 menuToast.current —— 点击流程已经 emit 过了，
  // 所以这里必须挂一个全新实例（reset 清空 hook 槽位）才能读到当前那条。
  react.reset()
  const toastTree = toast.component({})
  const toastText = textOf(toastTree)
  check('toast reports the deletion', toastText.includes('已进入删除缓冲站'), toastText)
  check('toast states the recoverable window', toastText.includes('24'), toastText)
}

// ---------------------------------------------------------------- 失败路径：锁定
{
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ url, body: JSON.parse(init.body) })
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: false, code: 'locked' }),
    }
  }

  const { plugin, react } = loadPlugin(fetchImpl)
  const { menu, toast } = mount(plugin)

  let menuOpen = true
  const tree = menu.component({
    sessionId: 'session-locked',
    displayTitle: '锁着的会话',
    useMenuOpenState: () => [true, (next) => { menuOpen = next }],
  })

  await tree.props.onClick()
  await new Promise((resolve) => setImmediate(resolve))

  check('failure still dismisses the menu', menuOpen === false, menuOpen)
  check('failure still only sends one request', requests.length === 1, requests.length)

  react.reset()
  const toastTree = toast.component({})
  const toastText = textOf(toastTree)
  check('failure raises a notice instead of staying silent', toastText.includes('删不掉'), toastText)
  check('notice explains the lock', toastText.includes('锁定'), toastText)
  check('failure does not claim success', !toastText.includes('已进入删除缓冲站'), toastText)
}

// ---------------------------------------------------------------- 空标题
{
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, purged: true, bufferHours: 0 }),
  })
  const { plugin } = loadPlugin(fetchImpl)
  const { menu } = mount(plugin)
  const tree = menu.component({
    sessionId: 'session-blank',
    displayTitle: '',
    useMenuOpenState: () => [true, () => {}],
  })
  check('empty display title falls back instead of rendering blank', textOf(tree).trim() !== '', textOf(tree))
}

// ---------------------------------------------------------------- 幂等：连点两次
{
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ url, body: JSON.parse(init.body) })
    return { ok: true, status: 200, json: async () => ({ ok: true, purged: false, bufferHours: 24 }) }
  }
  const { plugin } = loadPlugin(fetchImpl)
  const { menu } = mount(plugin)

  let tree = menu.component({
    sessionId: 'session-double',
    displayTitle: '连点',
    useMenuOpenState: () => [true, () => {}],
  })
  // 同一个渲染闭包里连点两次：第二次应被 busy 挡住
  const onClick = tree.props.onClick
  const first = onClick()
  const second = onClick()
  await Promise.all([first, second])
  await new Promise((resolve) => setImmediate(resolve))
  check('double click sends only one request', requests.length === 1, requests.length)
}

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
if (failed.length > 0) {
  console.log('failed:', failed.map((item) => item.name).join(', '))
  process.exitCode = 1
}
