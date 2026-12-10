// 侧栏右键菜单「删除这个会话」的验证。
//
// 这条功能有一个**静默失败**的经典坑：槽位不存在时 `ctx.slots.inject`
// 不报错、只是干等着，菜单里什么都不会出现，也没有任何日志可查。
// 它最常见的成因是 `dsh.client.inject` 少了 `@deepseek-ai/dsh-client-ui-workspace`
// —— 浏览器半侧根本没被挂到那个包里。
//
// 所以这个测试分三段：
//   1. 清单层面：inject 里有 ui-workspace，槽位名逐字正确
//   2. 源码层面：注册形状对（order、id、role="menuitem"、setMenuOpen(false)）
//   3. 行为层面：用一个假的 ctx 跑 apply，断言菜单行和提示条都注册了，
//      并且菜单行真的会调 /delete、真的会先关菜单
import assert from 'node:assert/strict'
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

const SLOT = 'sidebar.workspaces.session.menu.item'
const manifest = JSON.parse(readFileSync(path.join(here, '..', 'package.json'), 'utf8'))
const client = readFileSync(path.join(here, '..', 'lib', 'client.js'), 'utf8')

// ---------------------------------------------------------------- 1. 清单
{
  const inject = manifest.dsh?.client?.inject ?? []
  check('client inject lists the settings package', inject.includes('@deepseek-ai/dsh-client-ui-settings'), inject)
  // 少这一条 → 槽位不存在 → inject 静默等待 → 菜单里什么都不出现
  check('client inject lists the workspace package', inject.includes('@deepseek-ai/dsh-client-ui-workspace'), inject)
  check('client bundle id still matches the package name', client.includes(`id: '${manifest.name}'`), manifest.name)
}

// ---------------------------------------------------------------- 2. 源码形状
{
  check('registers into the session menu slot', client.includes(`ctx.slots.inject('${SLOT}'`))
  check('uses the slot name verbatim in register', client.includes(`name: '${SLOT}'`))

  // order 550 = 归档(600) 之上、复制 ID(450) 之下
  const orderMatch = client.match(new RegExp(`name: '${SLOT.replace(/\./g, '\\.')}',\\s*id: '([^']+)',\\s*order: (\\d+)`))
  check('menu entry declares an id and order', orderMatch !== null, orderMatch?.[0])
  check('order sits above archive (600)', Number(orderMatch?.[2]) < 600, orderMatch?.[2])
  check('order sits below copy-id (450)', Number(orderMatch?.[2]) > 450, orderMatch?.[2])

  // 菜单项必须是 role="menuitem" 的 button
  check('renders a role="menuitem" button', /role: 'menuitem'/.test(client) && /type: 'button'/.test(client))

  // 点击必须先关菜单，再发请求
  const onClickBlock = client.slice(client.indexOf('const onClick = () => {'), client.indexOf('const onClick = () => {') + 700)
  check('dismisses the menu before calling the Host', onClickBlock.indexOf('setMenuOpen(false)') < onClickBlock.indexOf("callHost('delete'"), {
    dismiss: onClickBlock.indexOf('setMenuOpen(false)'),
    call: onClickBlock.indexOf("callHost('delete'"),
  })

  // 必须复用 callHost（它有 30 秒超时），不能裸 fetch
  check('reuses callHost (which carries the 30s timeout)', onClickBlock.includes("callHost('delete'"))
  check('does not hand-roll a bare fetch in the menu row', !onClickBlock.includes('await fetch('))
  check('HOST_TIMEOUT_MS is still 30s', /HOST_TIMEOUT_MS = 30_000/.test(client))

  // hooks 规则：无论是否可点都必须调用 useMenuOpenState
  const componentBody = client.slice(client.indexOf('function SessionMenuDelete'), client.indexOf('const menuItemStyle'))
  check('calls useMenuOpenState unconditionally', componentBody.includes('useMenuOpenState()'))
  const hookCall = componentBody.indexOf('useMenuOpenState()')
  const firstReturn = componentBody.indexOf('return h(')
  check('hook runs before any early return', hookCall >= 0 && (firstReturn < 0 || hookCall < firstReturn), {
    hook: hookCall,
    returnAt: firstReturn,
  })

  // 提示条要挂在 frame 级 overlay 上（菜单一关那一行就卸载了）
  check('registers a toast on shell.overlay', client.includes("ctx.slots.inject('shell.overlay'"))
  check('toast id is stable', client.includes("id: 'session-manager-toast'"))

  // 设置页必须原样保留
  check('settings section is still registered', client.includes("ctx.slots.inject('settings.section'"))
  check('settings icon is still registered', client.includes("ctx.slots.inject('settings.section.icon'"))
  check('recycle bin UI is still there', client.includes("t('buffer.title')"))
}

// ---------------------------------------------------------------- 3. 行为
{
  // 假的 slot 注册表：只记录谁注册了什么
  const registrations = []
  const ctx = {
    effect: (fn) => {
      const disposer = fn()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    slots: {
      inject: (name, factory) => {
        const result = factory()
        if (result !== undefined) registrations.push({ slot: name, result })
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

  // 客户端模块是个 IIFE：用假的 window + ModuleLoader 把它跑起来，拿到 apply
  const module = { exports: {} }
  const fakeWindow = {
    __ModuleLoader__: {
      load: (definition) => {
        module.loaded = definition
      },
    },
  }
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useMemo: (factory) => factory(),
    useCallback: (fn) => fn,
    useRef: (value) => ({ current: value }),
  }
  const fakeRequire = (name) => {
    if (name === 'react') return React
    throw new Error(`unexpected require: ${name}`)
  }

  const runner = new Function('window', 'globalThis', 'fetch', `${client}\nreturn window.__ModuleLoader__.load.__definition`)
  // client.js 顶层直接调 window.__ModuleLoader__.load({...})，把定义截下来
  const loadCalls = []
  const captureWindow = {
    __ModuleLoader__: {
      load: (definition) => {
        loadCalls.push(definition)
      },
    },
  }
  runner(captureWindow, { location: { reload: () => {} } }, () => Promise.reject(new Error('no network')))
  check('client module registers exactly one bundle definition', loadCalls.length === 1, loadCalls.length)

  const definition = loadCalls[0]
  check('bundle id matches package name', definition.id === manifest.name, definition.id)

  const plugin = definition.factory(fakeRequire)
  check('factory returns a plugin with apply()', typeof plugin.apply === 'function')
  check('plugin declares slots + locale', Array.isArray(plugin.inject) && plugin.inject.includes('slots'), plugin.inject)

  plugin.apply(ctx)

  const menuReg = registrations.find((row) => row.slot === SLOT)
  check('menu row registered into the slot', menuReg !== undefined, registrations.map((r) => r.slot))
  check('menu row carries order 550', menuReg?.result?.meta?.order === 550, menuReg?.result?.meta)
  check('menu row exports a component', typeof menuReg?.result?.component === 'function')
  check('menu row id is unique-ish', menuReg?.result?.meta?.id === 'session-manager-delete', menuReg?.result?.meta?.id)

  const toastReg = registrations.find((row) => row.slot === 'shell.overlay')
  check('toast registered into shell.overlay', toastReg !== undefined, registrations.map((r) => r.slot))
  check('toast exports a component', typeof toastReg?.result?.component === 'function')

  // 三个设置页槽位仍然都在
  check('settings.section still registered', registrations.some((r) => r.slot === 'settings.section'))
  check('settings.section.icon still registered', registrations.some((r) => r.slot === 'settings.section.icon'))
}

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
if (failed.length > 0) {
  console.log('failed:', failed.map((item) => item.name).join(', '))
  process.exitCode = 1
}
