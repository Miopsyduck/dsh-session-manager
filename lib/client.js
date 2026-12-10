// dsh-session-manager（会话删除管理）的浏览器半侧：设置 → 「会话删除管理」一页。
//
// 三件事：
//   1. 按工作区分组列出所有会话，每行带「锁定」和「删除」；
//   2. 删除要二次确认，确认后不是立刻销毁，而是进下面的「删除缓冲站」；
//   3. 缓冲站里的会话可以回档，到期才由宿主彻底删除。
//
// 宿主调用走普通 HTTP 路由（lib/index.js 里的 `ctx.webServer.register`）。
// 样式全部用 `--dsw-alias-*` 主题变量，深浅色自动跟随；不 import 任何 Harness UI 包
// —— 那些包会随版本变动，自己写控件最稳。
//
// ⚠️ 这里的 id 必须逐字等于 package.json 的 name。
// client-modules 用**包名**当 entry id（dsh-client-modules/lib/index.js 的
// `graphRow(packageName, ...)`），浏览器端拿这个 id 去核对 bundle 是否注册过；
// 对不上就整个浏览器半侧作废，设置页里那一项根本不出现 —— 而且不报错、不崩溃，
// 只是静悄悄地没了。2026-11-18 因为包改名成 @psyduck25/dsh-session-manager
// 而这里还留着旧名，正是这么丢的。
window.__ModuleLoader__.load({
  id: '@psyduck25/dsh-session-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const SECTION_ID = 'session-manager'
    const ROUTE_PREFIX = '/api/dsh-session-manager'
    const LOCALE_NS = 'session-manager'
    /** 宿主最长要等 3 秒让会话退出内存，留足余量。 */
    const HOST_TIMEOUT_MS = 30_000

    // ---------------------------------------------------------------- 文案

    const DICT = {
      en: {
        'common.retry': 'Retry',
        'section.label': 'Session manager',
        'page.title': 'Session manager',
        'page.desc': 'List every session by workspace, lock the ones you want to keep, and delete the rest through a recycle bin.',
        'settings.title': 'Recycle bin window',
        'settings.hint': 'Deleted sessions stay recoverable for this long, then their logs are deleted for real. 0 means deleting for good on confirmation.',
        'settings.unit': 'hours',
        'settings.save': 'Save',
        'settings.reset': 'Restore default',
        'perf.title': 'Why the first visit is slow',
        'perf.hint': 'It is not a bug. It is the one-time cost of reading session titles, and it only happens once per DSH run.',
        'perf.whyActual': 'To show a title, DSH has to read each session’s full log and decompress every zstd frame inside it, just to find the last title event. On this machine that is {sessions} sessions and about {size} of logs; almost all of that time is decompression, not reading.',
        'perf.whyGeneric': 'To show a title, DSH has to read each session’s full log and decompress every zstd frame inside it, just to find the last title event. Almost all of that time is decompression, not reading.',
        'perf.after': 'This plugin caches the titles, so only the first visit after starting DSH pays that cost. After that each action answers in tens of milliseconds.',
        'perf.detail': 'The cache lasts {hours} hours (configurable below); renaming or moving a session refreshes its entry immediately. Technical details are in the “Performance” section at the top of lib/index.js.',
        'cache.title': 'Title cache',
        'cache.hint': 'How long cached titles stay valid, in hours. Longer means fewer slow rebuilds; 0 disables the cache and rebuilds every time. Renames and moves always refresh immediately, so a long window does not show stale names.',
        'cache.unit': 'hours',
        'cache.save': 'Save cache window',
        'cache.saved': 'Cache window saved. The next load rebuilds from scratch.',
        'settings.saved': 'Saved.',
        'settings.needNumber': 'Enter a whole number of hours first.',
        'settings.range': 'Allowed range: {min}–{max} hours',
        'reload.label': 'Reload interface',
        'reload.hint': 'Reloads this page and re-reads the session list, which clears rows left behind by the browser-side snapshot.',
        'reload.busy': 'Reloading…',
        'notice.reloadFailed': 'this page cannot reload itself; press F12 and then Ctrl+R instead',
        'sessions.title': 'Sessions',
        'sessions.empty': 'No sessions.',
        'sessions.refresh': 'Refresh',
        'sessions.unnamed': 'Untitled',
        'sessions.expand': 'Show all of {title}',
        'sessions.expandAll': 'Show all',
        'sessions.collapse': 'Collapse',
        'sessions.order': 'Sort',
        'sessions.order.newest': 'Newest first',
        'sessions.order.oldest': 'Oldest first',
        'sessions.fold': 'Collapse {title}',
        'sessions.unfold': 'Expand {title}',
        'bulk.selectOne': 'Select for deletion',
        'bulk.selectAll': 'Select all shown',
        'bulk.clear': 'Clear',
        'bulk.count': '{count} selected',
        'bulk.delete': 'Delete selected',
        'bulk.confirm': 'Delete {count} sessions? They go to the recycle bin and can be restored there.',
        'bulk.confirmYes': 'Delete {count}',
        'bulk.confirmNo': 'Cancel',
        'bulk.done': 'Deleted {done} session(s).',
        'bulk.partial': 'Deleted {done}, {failed} failed: {reason}',
        'bulk.nothing': 'Nothing selected.',
        'sessions.orphan': 'No workspace',
        'sessions.subagent': 'subagent',
        'sessions.locked': 'Locked',
        'sessions.live': 'open',
        'sessions.running': 'running',
        'sessions.missing': 'log missing',
        'action.lock': 'Lock',
        'action.unlock': 'Unlock',
        'action.delete': 'Delete',
        'action.adopt': 'File it',
        'adopt.hint': 'Its folder belongs to {workspace}',
        'notice.adopted': '“{title}” is filed under {workspace}.',
        'migrate.label': 'Move to workspace',
        'migrate.choose': 'Move to…',
        'migrate.current': 'current',
        'migrate.confirm': 'Move “{title}” from {from} to {to}?',
        'migrate.confirmHint': 'Its log folder on disk moves with it. This takes effect after DSH restarts.',
        'migrate.yes': 'Move',
        'migrate.no': 'Cancel',
        'notice.migrated': '“{title}” now belongs to {workspace}. Restart DSH to see it in the sidebar.',
        'notice.migratedNoRestart': '“{title}” now belongs to {workspace}.',
        'notice.registrationOnly': 'Only the registration changed. The log still sits under the old folder, so DSH will put “{title}” back under No workspace on the next restart.',
        'notice.migrateNeedRestart': 'Moved on disk. Restart DSH to finish the move in the sidebar.',
        'perm.title': 'Permission needed to move files',
        'perm.body': 'Moving “{title}” rewrites its session header and moves its log folder. The system refused one of those operations, so nothing was changed.',
        'perm.paths': 'From: {from}',
        'perm.pathsTo': 'To: {to}',
        'perm.cannotElevate': 'DSH cannot raise its own privileges. If the folders are read-only or owned by another account, fix that first — then try again.',
        'perm.allow': 'I understand, try again',
        'perm.registerOnly': 'Change registration only',
        'perm.cancel': 'Cancel',
        'notice.noWorkspaceForCwd': 'no workspace owns that folder',
        'notice.noCwd': 'the session records no folder',
        'notice.noHeader': 'the session log cannot be read',
        'notice.noRegistry': 'this profile has no workspace registry',
        'notice.adoptFailed': 'filing it failed',
        'confirm.delete': 'Delete “{title}”? It moves to the recycle bin and can be recovered for {hours} hours.',
        'confirm.now': 'Delete “{title}” for good? This cannot be undone.',
        'confirm.yes': 'Delete',
        'confirm.no': 'Cancel',
        'notice.locked': 'This session is locked. Unlock it first.',
        'notice.alreadyBuffered': 'This session is already in the recycle bin.',
        'notice.deleted': '“{title}” moved to the recycle bin.',
        'notice.purged': '“{title}” was deleted for good.',
        // 右键菜单那一行。菜单项不支持内联二次确认，所以「确认」改成
        // 「删完给一条带撤销提示的 Toast」—— 缓冲站本来就是可回档的。
        'menu.delete': 'Delete this session',
        'toast.deleted': '“{title}” moved to the recycle bin.',
        'toast.deletedHint': 'Recoverable for {hours} hours in Settings → Session manager.',
        'toast.failed': 'Could not delete “{title}”: {reason}',
        'notice.restored': '“{title}” is back where it was.',
        'notice.purgeFailed': '“{title}” could not be deleted yet: {reason}',
        'notice.notBuffered': 'This session is no longer in the recycle bin.',
        'buffer.title': 'Recycle bin',
        'buffer.desc': 'These sessions are gone from the workspace list. Restore one to bring it back exactly as it was, or delete it for good now.',
        'buffer.empty': 'Empty. Deleted sessions wait here.',
        'buffer.restore': 'Restore',
        'buffer.purge': 'Delete now',
        'buffer.purgeAll': 'Empty all ({count})',
        'buffer.purgeAllHint': 'Permanently delete every one of the {count} sessions waiting here.',
        'buffer.purgedAll': 'Emptied the recycle bin: {count} session(s) destroyed.',
        'buffer.purgeAllPartial': 'Destroyed {done}; {failed} could not be removed and stay in the bin.',
        'buffer.remaining': '{time} left',
        'buffer.pending': 'Expired, waiting: {note}',
        'buffer.purgeSoon': 'about to be deleted',
        'reason.running': 'it is in the middle of a turn; stop it and try again',
        'reason.archiveFailed': 'the workspace could not record the removal',
        'reason.moveFailed': 'the session log file could not be moved',
        'reason.noPersistence': 'this profile has no session storage',
        'reason.noLocation': 'the log file cannot be located',
        'reason.statFailed': 'could not locate the log file',
        'reason.readdirFailed': 'could not read the session folder',
        'reason.unlinkFailed': 'could not remove the log file',
        'reason.purgeFailed': 'deletion failed',
        'reason.liveBlocked': 'it is in the middle of a turn; stop it and try again',
        'reason.noMeta': 'the recycle bin is missing its restore information',
        'reason.missingLog': 'the session log file could not be found',
        'reason.deleteFailed': 'deletion failed',
        'reason.restoreFailed': 'restore failed',
        'reason.saveFailed': 'saving failed',
        'reason.readFailed': 'reading sessions failed',
        'reason.notLoopback': 'this page must be opened on the local address',
        'reason.badBody': 'the request was rejected',
        'reason.network': 'the Host could not be reached',
        'reason.timeout': 'the Host did not answer in time; try again',
        'reason.detachFailed': 'the workspace still lists it; try again',
        'reason.noRegistry': 'this profile has no workspace registry',
        'reason.noWorkspace': 'that workspace no longer exists',
        'reason.alreadyThere': 'it already belongs to that workspace',
        'reason.buffered': 'it is in the recycle bin; restore it first',
        'reason.noHeader': 'its stored header could not be read',
        'reason.noCwd': 'its header records no working directory, so it cannot be moved',
        'reason.migrateFailed': 'the move did not finish',
        'reason.needPermission': 'the system refused the file operation',
        'reason.noDirectory': 'the session folder on disk is missing',
        'time.minutes': '{n}m',
        'time.hours': '{n}h',
        'time.days': '{n}d',
        'time.justNow': 'just now',
        'time.ago': '{time} ago',
        'error.prefix': 'Request failed: ',
        'loading': 'Reading sessions…',
        'loading.failed': 'Could not read sessions.',
      },
      zh: {
        'common.retry': '重试',
        'section.label': '会话删除管理',
        'page.title': '会话删除管理',
        'page.desc': '按工作区列出所有会话，锁定的会话不能删除；删除先进缓冲站，到期才真正删掉。',
        'settings.title': '缓冲时长',
        'settings.hint': '进入缓冲站的会话在这段时间内都能回档，超时才真正删除日志。填 0 表示二次确认后立即彻底删除。',
        'settings.unit': '小时',
        'settings.save': '保存',
        'settings.reset': '恢复默认',
        'perf.title': '首次打开为什么慢',
        'perf.hint': '这不是 bug，是读会话标题的一次性开销，每次启动 DSH 只发生一次。',
        'perf.whyActual': '为了显示标题，DSH 要把每个会话的完整日志读出来、把所有 zstd 帧解开，只为从里面找到最后一条标题事件。这台机器上是 {sessions} 个会话、约 {size} 日志，耗时几乎全在解压上，读文件本身很快。',
        'perf.whyGeneric': '为了显示标题，DSH 要把每个会话的完整日志读出来、把所有 zstd 帧解开，只为从里面找到最后一条标题事件。耗时几乎全在解压上，读文件本身很快。',
        'perf.after': '插件把标题缓存了下来，所以只有启动后的第一次要付这个代价。之后每个操作都是几十毫秒。',
        'perf.detail': '缓存有效期 {hours} 小时（可在下面调整）；会话被改名或迁移时会立刻刷新它那一条。技术细节见 lib/index.js 文件头的「性能」一节。',
        'cache.title': '标题缓存',
        'cache.hint': '缓存多久之内有效，单位小时。调大 = 更少重建；填 0 = 不缓存、每次都重读（最慢但永远最新）。改名和迁移会立刻刷新，所以有效期长也不会显示旧名字。',
        'cache.unit': '小时',
        'cache.save': '保存缓存时长',
        'cache.saved': '已保存。下一次加载会重新构建缓存。',
        'settings.saved': '已保存。',
        'settings.needNumber': '先填一个整数的时长。',
        'settings.range': '可填范围 {min}–{max} 小时',
        'reload.label': '刷新界面',
        'reload.hint': '重新加载这个页面并重新读取会话列表；删除后仍然显示的那一行就是靠它清掉的。',
        'reload.busy': '正在刷新…',
        'notice.reloadFailed': '这个页面不能自己刷新，请按 F12 打开开发者工具后按 Ctrl+R',
        'sessions.title': '会话',
        'sessions.empty': '没有会话。',
        'sessions.refresh': '刷新',
        'sessions.unnamed': '未命名',
        'sessions.expand': '展开 {title} 的全部会话',
        'sessions.expandAll': '展开全部',
        'sessions.collapse': '收起',
        'sessions.order': '排序',
        'sessions.order.newest': '最新在前',
        'sessions.order.oldest': '最早在前',
        'sessions.fold': '收起 {title}',
        'sessions.unfold': '展开 {title}',
        'bulk.selectOne': '勾选以待删除',
        'bulk.selectAll': '勾选当前显示的全部',
        'bulk.clear': '清空',
        'bulk.count': '已选 {count} 个',
        'bulk.delete': '删除选中的',
        'bulk.confirm': '删除这 {count} 个会话？它们会进删除缓冲站，缓期之内可以回档。',
        'bulk.confirmYes': '删除 {count} 个',
        'bulk.confirmNo': '取消',
        'bulk.done': '已删除 {done} 个会话。',
        'bulk.partial': '删掉了 {done} 个，{failed} 个没删成：{reason}',
        'bulk.nothing': '还没勾选任何会话。',
        'sessions.orphan': '未归属工作区',
        'sessions.subagent': '子代理',
        'sessions.locked': '已锁定',
        'sessions.live': '打开中',
        'sessions.running': '运行中',
        'sessions.missing': '日志缺失',
        'action.lock': '锁定',
        'action.unlock': '解锁',
        'action.delete': '删除',
        'action.adopt': '归位',
        'adopt.hint': '它的目录属于 {workspace}',
        'notice.adopted': '「{title}」已归位到 {workspace}。',
        'migrate.label': '迁移到工作区',
        'migrate.choose': '迁到…',
        'migrate.current': '当前',
        'migrate.confirm': '把「{title}」从 {from} 迁到 {to}？',
        'migrate.confirmHint': '磁盘上的日志目录会一起搬过去。需要重启 DSH 才会生效。',
        'migrate.yes': '迁移',
        'migrate.no': '取消',
        'notice.migrated': '「{title}」现在属于 {workspace}。重启 DSH 后左侧列表会跟着变。',
        'notice.migratedNoRestart': '「{title}」现在属于 {workspace}。',
        'notice.registrationOnly': '只改了归属。日志还在旧目录里，所以 DSH 下次重启后会把它放回「未分组」。',
        'notice.migrateNeedRestart': '磁盘已搬完，重启 DSH 后左侧列表才会更新。',
        'perm.title': '需要权限才能搬文件',
        'perm.body': '迁移「{title}」要改写会话头、并把日志目录搬到新位置。系统拒绝了其中一步，所以什么都没改。',
        'perm.paths': '从：{from}',
        'perm.pathsTo': '到：{to}',
        'perm.cannotElevate': 'DSH 没法给自己提权。如果那两个目录是只读的、或者属于别的账户，请先解决，再试一次。',
        'perm.allow': '我知道了，再试一次',
        'perm.registerOnly': '只改变归属',
        'perm.cancel': '取消',
        'notice.noWorkspaceForCwd': '没有工作区认领它的目录',
        'notice.noCwd': '这个会话没有记录目录',
        'notice.noHeader': '读不到这个会话的日志',
        'notice.noRegistry': '这个配置没有工作区注册表',
        'notice.adoptFailed': '归位失败',
        'confirm.delete': '确认删除「{title}」？会先进入删除缓冲站，{hours} 小时内可以回档。',
        'confirm.now': '确认彻底删除「{title}」？此操作无法撤销。',
        'confirm.yes': '确认删除',
        'confirm.no': '取消',
        'notice.locked': '这个会话已锁定，先解锁再删除。',
        'notice.alreadyBuffered': '这个会话已经在删除缓冲站里了。',
        'notice.deleted': '「{title}」已进入删除缓冲站。',
        'notice.purged': '「{title}」已彻底删除。',
        'menu.delete': '删除这个会话',
        'toast.deleted': '「{title}」已进入删除缓冲站。',
        'toast.deletedHint': '{hours} 小时内可在「设置 → 会话删除管理」里回档。',
        'toast.failed': '删不掉「{title}」：{reason}',
        'notice.restored': '「{title}」已回档到原来的位置。',
        'notice.purgeFailed': '「{title}」暂时删不掉：{reason}',
        'notice.notBuffered': '这个会话已经不在删除缓冲站里了。',
        'buffer.title': '删除缓冲站',
        'buffer.desc': '这些会话已经从工作区列表消失。回档会原样恢复；「彻底删除」则立即销毁日志，不再等待到期。',
        'buffer.empty': '空。删除的会话会先在这里等一会儿。',
        'buffer.restore': '回档',
        'buffer.purge': '彻底删除',
        'buffer.purgeAll': '清空全部（{count}）',
        'buffer.purgeAllHint': '把这 {count} 个等待中的会话全部销毁，不再等到期。',
        'buffer.purgedAll': '缓冲站已清空，销毁了 {count} 个会话。',
        'buffer.purgeAllPartial': '销毁了 {done} 个；{failed} 个没能删掉，仍留在缓冲站里。',
        'buffer.remaining': '还剩 {time}',
        'buffer.pending': '已到期，等待清理：{note}',
        'buffer.purgeSoon': '即将删除',
        'reason.running': '它正在跑一个回合，停下来再删',
        'reason.archiveFailed': '工作区没能记录这次移除',
        'reason.moveFailed': '会话日志文件搬不动',
        'reason.noPersistence': '这个配置没有挂会话存储',
        'reason.noLocation': '定位不到日志文件',
        'reason.statFailed': '定位不到日志文件',
        'reason.readdirFailed': '读不了会话目录',
        'reason.unlinkFailed': '删不掉日志文件',
        'reason.purgeFailed': '删除失败',
        'reason.liveBlocked': '它正在跑一个回合，停下来再删',
        'reason.noMeta': '回收站里缺少还原信息',
        'reason.missingLog': '找不到会话日志文件',
        'reason.deleteFailed': '删除失败',
        'reason.restoreFailed': '回档失败',
        'reason.saveFailed': '保存失败',
        'reason.readFailed': '读取会话列表失败',
        'reason.notLoopback': '这个页面必须从本机地址打开',
        'reason.badBody': '请求被拒绝',
        'reason.network': '连不上宿主',
        'reason.timeout': '宿主迟迟没有响应，请重试',
        'reason.detachFailed': '工作区里还挂着它，请重试',
        'reason.noRegistry': '这个配置没有挂工作区登记表',
        'reason.noWorkspace': '那个工作区已经不在了',
        'reason.alreadyThere': '它已经属于那个工作区了',
        'reason.buffered': '它在删除缓冲站里，先回档再迁移',
        'reason.noHeader': '读不到它的会话头',
        'reason.noCwd': '会话头里没有工作目录，没法迁移',
        'reason.migrateFailed': '迁移没有完成',
        'reason.needPermission': '系统拒绝了文件操作',
        'reason.noDirectory': '磁盘上的会话目录不见了',
        'error.prefix': '请求失败：',
        'time.minutes': '{n}分',
        'time.hours': '{n}小时',
        'time.days': '{n}天',
        'time.justNow': '刚刚',
        'time.ago': '{time}前',
        'loading': '正在读取会话…',
        'loading.failed': '读取会话失败。',
      },
    }

    function format(dict, key, vars) {
      const template = dict[key] ?? key
      if (vars === undefined) return template
      return template.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match))
    }

    /** 语言包优先用 Harness 的 locale 服务，取不到就退回包内字典。 */
    function makeTranslate(locale, active) {
      const fallback = DICT[String(active || 'zh').slice(0, 2)] ?? DICT.zh
      const bound = locale === undefined ? undefined : locale.bind(LOCALE_NS)
      const translator = (key, vars) => {
        let value
        if (bound !== undefined) {
          try {
            value = bound(key, vars)
          } catch {
            value = undefined
          }
        }
        if (typeof value === 'string' && value !== key) return value
        return format(fallback, key, vars)
      }
      translator.dict = fallback
      return translator
    }

    /**
     * 把宿主返回的错误翻译成当前语言。
     * 宿主只给错误码（code）和原始消息，句子由界面拼，英文界面里不会冒出中文。
     */
    function describeError(t, result) {
      const code = result && typeof result.code === 'string' ? result.code : ''
      if (code !== '') {
        // 归位相关的错误码用 notice.* 文案，其余用 reason.*。
        const asNotice = t(`notice.${code}`)
        if (asNotice !== `notice.${code}`) return asNotice
        const known = t(`reason.${code}`)
        if (known !== `reason.${code}`) return known
      }
      const detail = result && typeof result.error === 'string' ? result.error : ''
      return detail !== '' ? t('error.prefix') + detail : t('error.prefix') + 'HTTP'
    }

    // ---------------------------------------------------------------- 宿主调用

    /**
     * 统一成 {ok, ...}；页面只处理一种形状。
     *
     * 一定要有超时：宿主那边的删除要等会话退出内存（最长 3 秒，见 DETACH_TIMEOUT_MS），
     * 万一它卡住不回，fetch 会一直挂着，`busy` 就永远不为 null——页面上所有按钮
     * 从此点不动，只能刷新。这里 30 秒兜底，超时按 network 错误报出去。
     */
    async function callHost(action, payload) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), HOST_TIMEOUT_MS)
      try {
        const response = await fetch(`${ROUTE_PREFIX}/${action}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload ?? {}),
          signal: controller.signal,
        })
        let parsed = null
        try {
          parsed = await response.json()
        } catch {
          parsed = null
        }
        if (parsed === null || typeof parsed !== 'object') {
          return { ok: false, status: response.status }
        }
        if (!response.ok && parsed.ok !== false) {
          return { ...parsed, ok: false, status: response.status }
        }
        return parsed
      } catch (error) {
        if (error && error.name === 'AbortError') return { ok: false, code: 'timeout' }
        return { ok: false, code: 'network', error: error && error.message ? error.message : String(error) }
      } finally {
        clearTimeout(timer)
      }
    }

    // ---------------------------------------------------------------- 小图标

    function TrashGlyph({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M4 7h16', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
        h('path', { d: 'M9.5 7V5.2c0-.66.54-1.2 1.2-1.2h2.6c.66 0 1.2.54 1.2 1.2V7', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
        h('path', { d: 'M6.6 7l.8 11.2c.05.98.88 1.8 1.86 1.8h5.48c.98 0 1.81-.82 1.86-1.8L17.4 7', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('path', { d: 'M10.4 11.2v5.4M13.6 11.2v5.4', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
      )
    }

    function LockGlyph({ locked, size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('rect', {
          x: 5, y: 10.5, width: 14, height: 9.5, rx: 2.2,
          stroke: 'currentColor', strokeWidth: 1.7,
          fill: locked ? 'currentColor' : 'none',
          fillOpacity: locked ? 0.14 : 0,
        }),
        h('path', {
          d: locked ? 'M8.4 10.5V8.2a3.6 3.6 0 0 1 7.2 0v2.3' : 'M8.4 10.5V8.2a3.6 3.6 0 0 1 6.6-2',
          stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round',
        }),
      )
    }

    function FolderGlyph({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M3.6 7.2c0-1 .8-1.8 1.8-1.8h3.4l1.6 1.9h8.2c1 0 1.8.8 1.8 1.8v7.7c0 1-.8 1.8-1.8 1.8H5.4c-1 0-1.8-.8-1.8-1.8V7.2Z',
          stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round',
        }),
      )
    }

    function RestoreGlyph({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M4.6 12a7.4 7.4 0 1 0 2.3-5.35', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
        h('path', { d: 'M4.2 4.6v4.1h4.1', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    /** 实心三角，朝下：工作区展开着。DSH 侧栏用的就是这个形状。 */
    function TriangleDownGlyph({ size = 10 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 12 12', 'aria-hidden': 'true', style: { flexShrink: 0 } },
        h('path', { d: 'M1 3.2h10L6 9.4z', fill: 'currentColor' }),
      )
    }

    /** 实心三角，朝右：工作区已收起。 */
    function TriangleRightGlyph({ size = 10 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 12 12', 'aria-hidden': 'true', style: { flexShrink: 0 } },
        h('path', { d: 'M3.2 1v10L9.4 6z', fill: 'currentColor' }),
      )
    }

    /** 单箭头向下：展开。 */
    function ExpandGlyph({ size = 12 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M6 9.5 12 15.5 18 9.5', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    /** 单箭头向上：收起。 */
    function CollapseGlyph({ size = 12 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M6 14.5 12 8.5 18 14.5', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    /** 上下双箭头：排序方向。箭头亮的那一侧表示「新的在哪头」。 */
    function SortGlyph({ newestFirst, size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M8 10.5 12 6l4 4.5',
          stroke: 'currentColor',
          strokeWidth: newestFirst ? 2.1 : 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          opacity: newestFirst ? 1 : 0.45,
        }),
        h('path', {
          d: 'M8 13.5 12 18l4-4.5',
          stroke: 'currentColor',
          strokeWidth: newestFirst ? 1.6 : 2.1,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          opacity: newestFirst ? 0.45 : 1,
        }),
      )
    }

    /** 双向循环箭头：刷新整页。 */
    function ReloadGlyph({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M20 11.2a8 8 0 0 0-13.6-5.1L4 8.5',
          stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', { d: 'M4 4.2v4.3h4.3', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('path', {
          d: 'M4 12.8a8 8 0 0 0 13.6 5.1L20 15.5',
          stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', { d: 'M20 19.8v-4.3h-4.3', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    // ---------------------------------------------------------------- 样式

    let styleCache = null
    function pageStyles() {
      if (styleCache !== null) return styleCache
      const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
      styleCache = {
        page: {
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          width: '100%',
          maxWidth: 720,
          color: 'var(--dsw-alias-label-primary)',
          font: '13px/1.6 -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
        },
        head: { display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: 10, rowGap: 2, alignItems: 'center' },
        glyph: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, gridRow: 'span 2', color: 'var(--dsw-alias-label-primary)' },
        title: { margin: 0, fontSize: 15, fontWeight: 600, lineHeight: 1.4 },
        desc: { margin: 0, fontSize: 12, lineHeight: 1.55, color: 'var(--dsw-alias-label-secondary)' },
        card: {
          padding: '14px 16px 16px',
          borderRadius: 'var(--dsw-radius-xl)',
          // 设置页的卡片用 settings-card-* 这一对：浅色主题下 bg-layer-1/2 是同一个
          // 白色，只有它能让卡片和页面分开。
          border: '1px solid var(--dsw-alias-settings-card-stroke)',
          background: 'var(--dsw-alias-settings-card-fill)',
        },
        cardHead: { display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 4px' },
        cardTitle: { margin: 0, fontSize: 12.5, fontWeight: 600 },
        cardHint: { margin: '0 0 10px', fontSize: 11.5, lineHeight: 1.55, color: 'var(--dsw-alias-label-secondary)' },
        // 性能说明的正文：比 cardHint 稍大一点，因为是要读的段落而不是一句提示。
        perfBody: {
          margin: '0 0 8px',
          fontSize: 12,
          lineHeight: 1.65,
          color: 'var(--dsw-alias-label-primary)',
        },
        // 输入框前面的小标签。
        fieldLabel: { fontSize: 12.5, color: 'var(--dsw-alias-label-primary)', whiteSpace: 'nowrap' },
        row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 },
        input: {
          width: 88,
          height: 32,
          padding: '0 8px',
          boxSizing: 'border-box',
          textAlign: 'right',
          fontSize: 13,
          fontFamily: mono,
          color: 'var(--dsw-alias-label-primary)',
          background: 'var(--dsw-alias-bg-layer-2)',
          border: '1px solid var(--dsw-alias-border-l2)',
          borderRadius: 'var(--dsw-radius-md)',
        },
        unit: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
        buttonPrimary: {
          height: 32,
          padding: '0 16px',
          fontSize: 12.5,
          fontWeight: 600,
          borderRadius: 'var(--dsw-radius-md)',
          cursor: 'pointer',
          color: 'var(--dsw-alias-label-primary-foreground)',
          background: 'var(--dsw-alias-button-primary-fill)',
          border: '1px solid transparent',
        },
        buttonGhost: {
          height: 30,
          padding: '0 12px',
          fontSize: 12.5,
          borderRadius: 'var(--dsw-radius-md)',
          cursor: 'pointer',
          color: 'var(--dsw-alias-label-secondary)',
          background: 'transparent',
          border: '1px solid var(--dsw-alias-border-l2)',
        },
        buttonDanger: {
          height: 30,
          padding: '0 12px',
          fontSize: 12.5,
          borderRadius: 'var(--dsw-radius-md)',
          cursor: 'pointer',
          color: 'var(--dsw-alias-state-error-primary)',
          background: 'transparent',
          border: '1px solid var(--dsw-alias-border-l2)',
        },
        buttonDangerSolid: {
          height: 30,
          padding: '0 12px',
          fontSize: 12.5,
          fontWeight: 600,
          borderRadius: 'var(--dsw-radius-md)',
          cursor: 'pointer',
          color: 'var(--dsw-alias-label-primary-foreground)',
          background: 'var(--dsw-alias-state-error-primary)',
          border: '1px solid transparent',
        },
        buttonIcon: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
        },
        buttonDisabled: { opacity: 0.45, cursor: 'not-allowed' },
        // 迁移下拉：和 ghost 按钮同高，跟着主题走，不自绘箭头。
        pick: {
          height: 32,
          padding: '0 8px',
          fontSize: 13,
          boxSizing: 'border-box',
          color: 'var(--dsw-alias-label-primary)',
          background: 'var(--dsw-alias-bg-layer-2)',
          border: '1px solid var(--dsw-alias-border-l2)',
          borderRadius: 'var(--dsw-radius-md)',
          cursor: 'pointer',
        },
        // 工作区标题行右侧的展开/收起：做成一颗小胶囊，比灰字按钮更明确可点。
        groupToggle: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          height: 20,
          padding: '0 7px',
          fontSize: 11,
          fontVariantNumeric: 'tabular-nums',
          color: 'var(--dsw-alias-label-secondary)',
          background: 'var(--dsw-alias-bg-layer-2)',
          border: '1px solid var(--dsw-alias-border-l1)',
          borderRadius: 'var(--dsw-radius-sm)',
          cursor: 'pointer',
        },
        select: {
          height: 30,
          maxWidth: 150,
          padding: '0 8px',
          fontSize: 12.5,
          boxSizing: 'border-box',
          color: 'var(--dsw-alias-label-primary)',
          background: 'var(--dsw-alias-bg-layer-2)',
          border: '1px solid var(--dsw-alias-border-l2)',
          borderRadius: 'var(--dsw-radius-md)',
          cursor: 'pointer',
        },
        dialog: {
          padding: '14px 16px 16px',
          borderRadius: 'var(--dsw-radius-xl)',
          border: '1px solid var(--dsw-alias-state-warn-primary)',
          background: 'var(--dsw-alias-settings-card-fill)',
        },
        dialogTitle: { margin: '0 0 6px', fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-state-warn-primary)' },
        dialogBody: { margin: '0 0 8px', fontSize: 12.5, lineHeight: 1.6 },
        dialogHint: { margin: '0 0 10px', fontSize: 11.5, lineHeight: 1.55, color: 'var(--dsw-alias-label-secondary)' },
        pathBox: {
          margin: '0 0 10px',
          padding: '8px 10px',
          fontSize: 11.5,
          fontFamily: mono,
          lineHeight: 1.6,
          overflowX: 'auto',
          whiteSpace: 'pre',
          color: 'var(--dsw-alias-label-primary)',
          background: 'var(--dsw-alias-bg-layer-2)',
          border: '1px solid var(--dsw-alias-border-l1)',
          borderRadius: 'var(--dsw-radius-md)',
        },
        group: { marginTop: 12 },
        groupHead: {
          display: 'flex',
          alignItems: 'center',
          gap: 7,
          padding: '4px 2px 6px',
          fontSize: 12,
          fontWeight: 600,
          color: 'var(--dsw-alias-label-secondary)',
        },
        groupPath: { fontSize: 11, fontWeight: 400, color: 'var(--dsw-alias-label-secondary)', opacity: 0.75, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        // 整行可点折叠：加圆角和悬停色，让它看起来像能点，
        // 而不是像一段纯文字标题。
        groupHeadClickable: {
          borderRadius: 'var(--dsw-radius-sm)',
          cursor: 'pointer',
          userSelect: 'none',
        },
        list: { display: 'flex', flexDirection: 'column', gap: 4 },
        sessionRow: {
          display: 'grid',
          // 三列：勾选框 / 标题与元信息 / 操作按钮。
          // 第一列是定宽，加勾选框前后标题不会左右跳。
          gridTemplateColumns: 'auto minmax(0, 1fr) auto',
          columnGap: 10,
          alignItems: 'center',
          padding: '7px 10px',
          borderRadius: 'var(--dsw-radius-md)',
          background: 'var(--dsw-alias-bg-layer-2)',
          border: '1px solid var(--dsw-alias-border-l1)',
        },
        sessionRowConfirm: { outline: '1px solid var(--dsw-alias-state-error-primary)' },
        // 勾选中的行：左边加一条强调色，比整行换背景更轻，也不和「确认删除」的红框打架。
        sessionRowChecked: { boxShadow: 'inset 3px 0 0 0 var(--dsw-alias-brand-primary)' },
        checkbox: {
          width: 14,
          height: 14,
          margin: 0,
          cursor: 'pointer',
          accentColor: 'var(--dsw-alias-brand-primary)',
        },
        // 批量操作条：贴在列表卡片底部，和上面的行同一套圆角。
        bulkBar: {
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
          // 撑满整行：外面已经用 gridColumn: '1 / -1' 跨列了，
          // 这里再兜一层，免得将来谁把它挪出网格时又缩成一条窄缝。
          width: '100%',
          boxSizing: 'border-box',
          marginTop: 8,
          padding: '8px 10px',
          borderRadius: 'var(--dsw-radius-md)',
          background: 'var(--dsw-alias-bg-layer-2)',
          border: '1px solid var(--dsw-alias-border-l2)',
        },
        bulkCount: { fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap' },
        sessionMain: { minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 },
        sessionTitle: { fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        sessionMeta: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', display: 'flex', gap: 8, flexWrap: 'wrap' },
        sessionActions: { display: 'flex', alignItems: 'center', gap: 6 },
        badge: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: 3,
          padding: '0 6px',
          height: 18,
          borderRadius: 'var(--dsw-radius-sm)',
          fontSize: 10.5,
          lineHeight: '18px',
          color: 'var(--dsw-alias-label-secondary)',
          background: 'var(--dsw-alias-bg-layer-1)',
          border: '1px solid var(--dsw-alias-border-l2)',
        },
        badgeLocked: { color: 'var(--dsw-alias-label-primary)' },
        badgeWarn: { color: 'var(--dsw-alias-state-warn-primary)' },
        confirmBar: {
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
          padding: '8px 10px',
          borderRadius: 'var(--dsw-radius-md)',
          fontSize: 12,
          lineHeight: 1.5,
          color: 'var(--dsw-alias-label-primary)',
          background: 'var(--dsw-alias-bg-layer-1)',
          border: '1px solid var(--dsw-alias-border-l2)',
        },
        confirmText: { flex: '1 1 220px', minWidth: 0 },
        notice: {
          marginTop: 8,
          padding: '7px 9px',
          borderRadius: 'var(--dsw-radius-md)',
          fontSize: 11.5,
          lineHeight: 1.55,
          whiteSpace: 'pre-line',
          border: '1px solid var(--dsw-alias-border-l2)',
          background: 'var(--dsw-alias-bg-layer-2)',
        },
        noticeError: { color: 'var(--dsw-alias-state-error-primary)' },
        noticeOk: { color: 'var(--dsw-alias-label-primary)' },
        empty: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', padding: '6px 2px' },
      }
      return styleCache
    }

    // ---------------------------------------------------------------- 时间

    /**
     * 把字节数说成人话（MB / GB）。
     * 拿不到准确值时返回空串，调用方会退化成不写具体数字。
     */
    function humanBytes(bytes) {
      if (!Number.isFinite(bytes) || bytes <= 0) return ''
      const mb = bytes / 1024 / 1024
      if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`
      if (mb >= 1) return `${Math.round(mb)} MB`
      return `${Math.max(1, Math.round(bytes / 1024))} KB`
    }

    /** 相对时间；单位走语言包，英文界面不会冒出「小时前」。 */
    function relativeTime(timestamp, now, t) {
      if (!Number.isFinite(timestamp) || timestamp <= 0) return ''
      const diff = Math.max(0, now - timestamp)
      const minute = 60_000
      const hour = 60 * minute
      const day = 24 * hour
      if (diff < minute) return t('time.justNow')
      let time
      if (diff < hour) time = t('time.minutes', { n: Math.floor(diff / minute) })
      else if (diff < day) time = t('time.hours', { n: Math.floor(diff / hour) })
      else if (diff < 30 * day) time = t('time.days', { n: Math.floor(diff / day) })
      else return new Date(timestamp).toLocaleDateString()
      return t('time.ago', { time })
    }

    function remainingTime(expiresAt, now, t) {
      const left = expiresAt - now
      if (left <= 0) return t('buffer.purgeSoon')
      const totalMinutes = Math.ceil(left / 60_000)
      const days = Math.floor(totalMinutes / (60 * 24))
      const hours = Math.floor((totalMinutes - days * 60 * 24) / 60)
      const minutes = totalMinutes % 60
      // 只显示两级：天+小时 / 小时+分 / 分，单位跟语言走。
      // 两级之间用 ' ' 隔开：直接拼会是「1天3小时」「1d3h」，读起来糊成一团。
      if (days > 0) return `${t('time.days', { n: days })} ${t('time.hours', { n: hours })}`
      if (hours > 0) return `${t('time.hours', { n: hours })} ${t('time.minutes', { n: minutes })}`
      return t('time.minutes', { n: minutes })
    }

    // ---------------------------------------------------------------- 设置页

    function SessionManagerSection() {
      const { useCallback, useEffect, useMemo, useRef, useState } = React
      const style = useMemo(pageStyles, [])
      const [view, setView] = useState(null)
      const [draft, setDraft] = useState(null)
      const [busy, setBusy] = useState(null)
      const [notice, setNotice] = useState(null)
      const [confirming, setConfirming] = useState(null)
      // 迁移确认：{ sessionId, workspaceId, title }，选定目标工作区后出现。
      const [migrateConfirm, setMigrateConfirm] = useState(null)
      // 权限申请：{ sessionId, workspaceId, title, plan }，宿主报 needPermission 时出现。
      const [migrateAsk, setMigrateAsk] = useState(null)
      const [reloading, setReloading] = useState(false)
      // 哪些工作区被手动展开了（默认只显示 showCount 个）。
      const [expandedGroups, setExpandedGroups] = useState(() => new Set())
      // 标题缓存时长的编辑草稿；null 表示还没改过，显示宿主里的值。
      const [cacheDraft, setCacheDraft] = useState(null)
      // 哪些工作区被整块收起了（连 5 个都不显示，只留标题行）。
      // 工作区多的时候靠它把不关心的那几栏折掉，不用一路滚到底。
      const [foldedGroups, setFoldedGroups] = useState(() => new Set())
      // 批量删除：选中的会话 id 集合。非空时底部出现操作条。
      const [selected, setSelected] = useState(() => new Set())
      // 批量删除的二次确认：null 表示没在确认，否则是待处理的 id 数组。
      const [bulkConfirm, setBulkConfirm] = useState(null)
      // 会话排序：'newest' = 最新在前（默认），'oldest' = 最早在前。
      // 只存在内存里：这是个看东西的角度，不是配置，刷新回默认更符合直觉。
      const [order, setOrder] = useState('newest')
      const [now, setNow] = useState(() => Date.now())
      const aliveRef = useRef(true)

      const translate = useTranslate()
      const t = translate

      const applyView = useCallback((next) => {
        if (!aliveRef.current) return
        if (next && next.ok === true) {
          setView(next)
          setDraft((current) => (current === null ? String(next.settings.bufferHours) : current))
          setNow(Date.now())
        }
      }, [])

      const refresh = useCallback(async () => {
        const next = await callHost('state', {})
        if (!next.ok) {
          if (aliveRef.current) setNotice({ tone: 'error', text: describeError(t, next) })
          return next
        }
        applyView(next)
        return next
      }, [applyView, t])

      useEffect(() => {
        aliveRef.current = true
        void refresh()
        return () => {
          aliveRef.current = false
        }
      }, [refresh])

      // 只负责刷新「还剩多久」的本地时钟，不重复拉数据。
      useEffect(() => {
        const timer = setInterval(() => {
          if (aliveRef.current) setNow(Date.now())
        }, 15_000)
        return () => clearInterval(timer)
      }, [])

      // 有条目到点时拉一次，让宿主把真正删掉的会话移出缓冲站。
      const dueSignature = view === null
        ? ''
        : view.buffer.filter((entry) => entry.expiresAt <= now).map((entry) => entry.sessionId).join(',')
      useEffect(() => {
        if (dueSignature === '') return
        const timer = setTimeout(() => void refresh(), 3_000)
        return () => clearTimeout(timer)
      }, [dueSignature, refresh])

      const run = useCallback(
        async (key, action, payload, onDone, onFail) => {
          if (busy !== null) return
          setBusy(key)
          setNotice(null)
          const result = await callHost(action, payload)
          if (!aliveRef.current) return
          setBusy(null)
          if (result.ok !== true) {
            // 有些失败不是错误，而是需要用户先做一个决定（比如「要不要为此申请权限」）。
            // onFail 返回 true 表示它已经接管了这条结果。
            if (onFail !== undefined && onFail(result) === true) return
            setNotice({ tone: 'error', text: describeError(t, result) })
            return
          }
          if (result.view !== undefined) applyView(result.view)
          else applyView(result)
          if (onDone !== undefined) onDone(result)
        },
        [busy, applyView, t],
      )

      const noticeNode = notice === null
        ? null
        : h('div', {
            role: notice.tone === 'error' ? 'alert' : 'status',
            style: Object.assign(
              {},
              style.notice,
              { marginTop: 0 },
              notice.tone === 'error' ? style.noticeError : style.noticeOk,
            ),
          }, notice.text)

      // 权限申请框：只有真去搬文件、而系统拒绝了那一步时才出现。
      // 这里说的「申请权限」不是提权（DSH 提不了权），而是把要做的每一步
      // 和真实路径摆清楚，让用户明白自己在同意什么，然后再试一次。
      const permissionNode = migrateAsk === null
        ? null
        : h('div', { style: style.dialog },
            h('h3', { style: style.dialogTitle }, t('perm.title')),
            h('p', { style: style.dialogBody }, t('perm.body', { title: migrateAsk.title })),
            h('div', { style: style.pathBox },
              t('perm.paths', { from: migrateAsk.plan?.fromDir ?? migrateAsk.plan?.fromCwd ?? '?' }),
              '\n',
              t('perm.pathsTo', { to: migrateAsk.plan?.toDir ?? migrateAsk.plan?.toCwd ?? '?' }),
            ),
            h('p', { style: style.dialogHint }, t('perm.cannotElevate')),
            h('div', { style: style.row },
              h('button', {
                type: 'button',
                style: Object.assign({}, style.buttonPrimary, busy !== null ? style.buttonDisabled : null),
                disabled: busy !== null,
                onClick: () => {
                  const ask = migrateAsk
                  setMigrateAsk(null)
                  void run(`migrate:${ask.sessionId}`, 'migrate', {
                    sessionId: ask.sessionId,
                    workspaceId: ask.workspaceId,
                    mode: 'full',
                  }, (result) => {
                    const to = (view.workspaces.find((item) => item.workspaceId === ask.workspaceId) ?? {}).title ?? ''
                    if (result.mode === 'full') setNotice({ tone: 'ok', text: t('notice.migrated', { title: ask.title, workspace: to }) })
                    else setNotice({ tone: 'ok', text: t('notice.registrationOnly', { title: ask.title }) })
                  }, (failure) => {
                    if (failure.code !== 'needPermission') return false
                    setMigrateAsk({ ...ask, plan: failure.plan ?? ask.plan, detail: failure.detail ?? '' })
                    return true
                  })
                },
              }, t('perm.allow')),
              h('button', {
                type: 'button',
                style: Object.assign({}, style.buttonGhost, busy !== null ? style.buttonDisabled : null),
                disabled: busy !== null,
                onClick: () => {
                  const ask = migrateAsk
                  setMigrateAsk(null)
                  void run(`migrate:${ask.sessionId}`, 'migrate', {
                    sessionId: ask.sessionId,
                    workspaceId: ask.workspaceId,
                    mode: 'registrationOnly',
                  }, () => setNotice({ tone: 'ok', text: t('notice.registrationOnly', { title: ask.title }) }))
                },
              }, t('perm.registerOnly')),
              h('button', { type: 'button', style: style.buttonGhost, onClick: () => setMigrateAsk(null) }, t('perm.cancel')),
            ),
          )

      if (view === null) {
        // 首次读取失败必须能看见也能重试，否则只会永远停在「正在读取会话…」。
        return h('div', { style: style.page },
          h('div', { style: style.card },
            notice !== null ? t('loading.failed') : t('loading'),
            noticeNode,
            notice === null
              ? null
              : h('div', { style: style.row },
                  h('button', {
                    type: 'button',
                    style: style.buttonPrimary,
                    onClick: () => {
                      setNotice(null)
                      void refresh()
                    },
                  }, t('common.retry')),
                ),
          ),
        )
      }

      const settings = view.settings
      const limits = view.limits?.bufferHours ?? { min: 0, max: 720, step: 1 }
      const bufferHours = settings.bufferHours
      // 每个工作区默认展开 5 个。这个数字和 DSH 侧栏自身的折叠保持一致，
      // 不是可配项（改它得连侧栏一起换掉，代价远大于收益）。
      const showCount = 5
      // 标题缓存：有效期可配，默认 7 天。老宿主没有这个字段时退回默认。
      const cacheSettings = view.settings ?? {}
      const cacheHoursValue = Number.isFinite(cacheSettings.titleCacheHours) ? cacheSettings.titleCacheHours : 168
      const cacheLimits = view.limits?.titleCacheHours ?? { min: 0, max: 8760, step: 1 }
      // 宿主实时算出来的会话数 / 日志体积；拿不到就不显示具体数字（见 perf.whyGeneric）。
      const cacheInfo = view.titleCacheInfo === undefined ? null : view.titleCacheInfo
      const groups = buildGroups(view, t, order)
      // 最后一个被勾中的会话 id。批量条就挂在它下面 —— 用户眼睛在那儿，
      // 按钮就该在那儿，而不是滚到列表最底部才看得到。
      // 按会话在工作区里的显示顺序取，而不是按点击顺序：
      // 按点击顺序的话，用户回头再勾一个靠上的行，条会跳到上面去，反而更乱。
      let lastCheckedKey = null
      if (selected.size > 0) {
        for (let index = groups.length - 1; index >= 0; index -= 1) {
          const list = groups[index].sessions
          for (let at = list.length - 1; at >= 0; at -= 1) {
            if (selected.has(list[at].sessionId)) {
              lastCheckedKey = list[at].sessionId
              break
            }
          }
          if (lastCheckedKey !== null) break
        }
      }
      const showSecondConfirm = bufferHours > 0

      /**
       * 保存缓存时长。
       *
       * 空输入不当成 0：0 意味着「完全不缓存」，那会让每次操作都重新解压全部日志，
       * 是这里最糟的配置，不能因为用户误清空就静默打开它。
       */
      const saveCacheWindow = () => {
        if (busy !== null) return
        const raw = cacheDraft ?? String(cacheHoursValue)
        if (raw === '') {
          setNotice({ tone: 'error', text: t('settings.needNumber') })
          return
        }
        const value = Number(raw)
        if (value < cacheLimits.min || value > cacheLimits.max) {
          setNotice({
            tone: 'error',
            text: t('settings.range', { min: cacheLimits.min, max: cacheLimits.max }),
          })
          return
        }
        void run('cache', 'settings', { titleCacheHours: value }, () => {
          setCacheDraft(null)
          setNotice({ tone: 'ok', text: t('cache.saved') })
        })
      }

      const confirmText = (session) => {
        const title = session.title.trim() === '' ? t('sessions.unnamed') : session.title
        return showSecondConfirm
          ? t('confirm.delete', { title, hours: bufferHours })
          : t('confirm.now', { title })
      }

      /**
       * 批量删除操作条。挂在「本组最后一个勾选行」下面，不再固定在页面底部。
       *
       * 跨工作区勾选时，每一组都会各自在自己的最后一行下面出一条同样的条 ——
       * 它们操作的是**同一份全局选择**，所以在哪一条上点效果都一样。
       * 这样无论用户勾的是最上面那栏还是最下面那栏，按钮都在他刚才点的地方附近。
       */
      const bulkBarNode = () => {
        if (selected.size === 0) return null
        if (bulkConfirm !== null) {
          return h('div', { style: style.bulkBar },
            h('span', { style: Object.assign({}, style.bulkCount, { flex: '1 1 220px', whiteSpace: 'normal' }) },
              t('bulk.confirm', { count: bulkConfirm.length })),
            h('button', {
              type: 'button',
              style: Object.assign({}, style.buttonDangerSolid, busy !== null ? style.buttonDisabled : null),
              disabled: busy !== null,
              onClick: () => {
                const ids = bulkConfirm
                setBulkConfirm(null)
                const titles = {}
                const meta = {}
                for (const session of view.sessions) {
                  if (!ids.includes(session.sessionId)) continue
                  titles[session.sessionId] = session.title
                  meta[session.sessionId] = {
                    workspaceId: session.workspaceId ?? '',
                    workspaceTitle: (view.workspaces.find((w) => w.workspaceId === session.workspaceId) ?? {}).title ?? '',
                  }
                }
                void run('bulk', 'delete-many', { sessionIds: ids, titles, meta }, (result) => {
                  const ok = Array.isArray(result.done) ? result.done.length : 0
                  const bad = Array.isArray(result.failed) ? result.failed : []
                  setSelected(new Set())
                  if (bad.length === 0) {
                    setNotice({ tone: 'ok', text: t('bulk.done', { done: ok }) })
                    return
                  }
                  // 部分失败逐类说清楚，不能笼统报「删除失败」——
                  // 用户需要知道哪几个没删、为什么（大多是锁着或正在跑）。
                  const reasons = [...new Set(bad.map((item) => describeError(t, item)))].join('；')
                  setNotice({
                    tone: 'error',
                    text: t('bulk.partial', { done: ok, failed: bad.length, reason: reasons }),
                  })
                })
              },
            }, t('bulk.confirmYes', { count: bulkConfirm.length })),
            h('button', {
              type: 'button',
              style: style.buttonGhost,
              disabled: busy !== null,
              onClick: () => setBulkConfirm(null),
            }, t('bulk.confirmNo')),
          )
        }
        return h('div', { style: style.bulkBar },
          h('span', { style: style.bulkCount }, t('bulk.count', { count: selected.size })),
          h('span', { style: { flex: 1 } }),
          h('button', {
            type: 'button',
            style: style.buttonGhost,
            disabled: busy !== null,
            onClick: () => {
              setSelected(new Set())
              setBulkConfirm(null)
            },
          }, t('bulk.clear')),
          h('button', {
            type: 'button',
            style: Object.assign({}, style.buttonDangerSolid, busy !== null ? style.buttonDisabled : null),
            disabled: busy !== null,
            onClick: () => setBulkConfirm([...selected]),
          }, h(TrashGlyph, { size: 13 }), t('bulk.delete')),
        )
      }

      return h('div', { style: style.page },
        h('div', { style: style.head },
          h('span', { style: style.glyph }, h(TrashGlyph, { size: 24 })),
          h('h2', { style: style.title }, t('page.title')),
          h('p', { style: style.desc }, t('page.desc')),
        ),

        // 性能说明：放在最上面。用户一进页面就会先感觉到「慢」，
        // 所以解释也要在他还困惑的时候出现在视线里，而不是滚到下面才看见。
        //
        // 里面的会话数和日志体积是**实时算的**（宿主返回 titleCacheInfo），
        // 不能写死我这台机器的数字 —— 别人装的会话数不一样，写死就是错的。
        h('div', { style: style.card },
          h('div', { style: style.cardHead }, h('h3', { style: style.cardTitle }, t('perf.title'))),
          h('p', { style: style.cardHint }, t('perf.hint')),
          h('p', { style: style.perfBody },
            cacheInfo === null
              ? t('perf.whyGeneric')
              : t('perf.whyActual', {
                  sessions: cacheInfo.sessions,
                  size: humanBytes(cacheInfo.logBytes),
                }),
          ),
          h('p', { style: style.perfBody }, t('perf.after')),
          h('p', { style: Object.assign({}, style.cardHint, { margin: '8px 0 0' }) },
            t('perf.detail', { hours: cacheHoursValue })),

          // 缓存时长就在这张卡片里改：说明和它能调的旋钮放在一起，
          // 用户读完「为什么会慢」的下一眼就能看到「怎么让它少慢几次」。
          h('p', { style: Object.assign({}, style.cardHint, { marginTop: 12 }) }, t('cache.hint')),
          h('div', { style: style.row },
            h('label', { style: style.fieldLabel }, t('cache.title')),
            h('input', {
              type: 'text',
              inputMode: 'numeric',
              pattern: '[0-9]*',
              style: style.input,
              value: cacheDraft ?? String(cacheHoursValue),
              maxLength: String(cacheLimits.max).length,
              'aria-label': t('cache.title'),
              onChange: (event) => setCacheDraft(event.target.value.replace(/[^\d]/g, '')),
              onKeyDown: (event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                saveCacheWindow()
              },
            }),
            h('span', { style: style.unit }, t('cache.unit')),
            h('span', { style: { flex: 1 } }),
            h('button', {
              type: 'button',
              style: Object.assign({}, style.buttonPrimary, busy !== null ? style.buttonDisabled : null),
              disabled: busy !== null,
              onClick: () => saveCacheWindow(),
            }, t('cache.save')),
          ),
        ),

        // 刷新整页：DSH 的会话清单在浏览器里是一份内存快照，删掉的会话要等它重新
        // 拉一次才会从左侧消失。DSH 自己在升级提示里就是用 location.reload() 做的，
        // 桌面版正式发行的菜单里没有「刷新页面」，所以这里给一个入口。
        h('div', { style: style.card },
          h('div', { style: style.cardHead }, h('h3', { style: style.cardTitle }, t('reload.label'))),
          h('p', { style: style.cardHint }, t('reload.hint')),
          h('div', { style: style.row },
            h('button', {
              type: 'button',
              style: Object.assign({}, style.buttonGhost, style.buttonIcon, reloading ? style.buttonDisabled : null),
              disabled: reloading,
              onClick: () => {
                if (reloading) return
                setReloading(true)
                const reload = globalThis.location && globalThis.location.reload
                if (typeof reload === 'function') {
                  try {
                    reload.call(globalThis.location)
                  } catch {
                    setReloading(false)
                    setNotice({ tone: 'error', text: t('notice.reloadFailed') })
                  }
                } else {
                  setReloading(false)
                  setNotice({ tone: 'error', text: t('notice.reloadFailed') })
                }
              },
            }, h(ReloadGlyph, { size: 13 }), reloading ? t('reload.busy') : t('reload.label')),
          ),
        ),

        // 提示放在页头下面：动作可能来自列表中间，提示得在看得见的地方。
        noticeNode,
        permissionNode,

        // 缓冲时长
        h('div', { style: style.card },
          h('div', { style: style.cardHead }, h('h3', { style: style.cardTitle }, t('settings.title'))),
          h('p', { style: style.cardHint }, t('settings.hint')),
          h('div', { style: style.row },
            // 用 text + inputMode 而不是 number：数字框会把滚轮当成改值，
            // 设置页一滚就悄悄改掉缓冲时长。
            h('input', {
              type: 'text',
              inputMode: 'numeric',
              pattern: '[0-9]*',
              style: style.input,
              value: draft ?? String(bufferHours),
              maxLength: String(limits.max).length,
              'aria-label': t('settings.title'),
              title: t('settings.range', { min: limits.min, max: limits.max }),
              onChange: (event) => {
                const next = event.target.value.replace(/[^\d]/g, '')
                setDraft(next)
              },
            }),
            h('span', { style: style.unit }, t('settings.unit')),
            h('span', { style: { flex: 1 } }),
            h('button', {
              type: 'button',
              style: Object.assign({}, style.buttonPrimary, busy === 'settings' ? style.buttonDisabled : null),
              disabled: busy !== null,
              onClick: () => {
                // 空输入不能当成 0：那等于把每次删除都变成不可撤销。
                const raw = draft ?? String(bufferHours)
                if (raw === '') {
                  setNotice({ tone: 'error', text: t('settings.needNumber') })
                  return
                }
                void run('settings', 'settings', { bufferHours: Number(raw) }, () => {
                  setDraft(null)
                  setNotice({ tone: 'ok', text: t('settings.saved') })
                })
              },
            }, t('settings.save')),
            h('button', {
              type: 'button',
              style: Object.assign({}, style.buttonGhost, busy !== null ? style.buttonDisabled : null),
              disabled: busy !== null,
              onClick: () =>
                void run('settings', 'settings', { reset: true }, (result) => {
                  setDraft(String(result?.settings?.bufferHours ?? 24))
                  setNotice({ tone: 'ok', text: t('settings.saved') })
                }),
            }, t('settings.reset')),
          ),
        ),

        // 会话列表
        h('div', { style: style.card },
          h('div', { style: style.cardHead },
            h('h3', { style: style.cardTitle }, t('sessions.title')),
            h('span', { style: style.badge }, String(view.sessions.length)),
            h('span', { style: { flex: 1 } }),
            // 排序：切成「最新在前」或「最早在前」。
            // 它决定默认露出来的那 5 个是谁，所以放在列表标题这一行，靠近数据本身。
            h('button', {
              type: 'button',
              style: Object.assign({}, style.buttonGhost, style.buttonIcon, { height: 26, padding: '0 9px', fontSize: 12 }),
              disabled: busy !== null,
              title: order === 'newest' ? t('sessions.order.oldest') : t('sessions.order.newest'),
              onClick: () => setOrder(order === 'newest' ? 'oldest' : 'newest'),
            },
              h(SortGlyph, { newestFirst: order === 'newest', size: 12 }),
              h('span', null, order === 'newest' ? t('sessions.order.newest') : t('sessions.order.oldest')),
            ),
            h('button', {
              type: 'button',
              style: Object.assign({}, style.buttonGhost, busy !== null ? style.buttonDisabled : null),
              disabled: busy !== null,
              onClick: () => void run('refresh', 'state', {}, () => setConfirming(null)),
            }, t('sessions.refresh')),
          ),
          groups.length === 0
            ? h('div', { style: style.empty }, t('sessions.empty'))
            : groups.map((group) => {
                // 每个工作区只展开 showCount 个，其余折在后面。
                // 这个数字和 DSH 自己侧栏的折叠保持一致（都写死成 5），
                // 两边看起来才是一个东西。
                const isExpanded = expandedGroups.has(group.key)
                // 整块折叠：把整个工作区的会话列表收起来，只留标题。
                // 和上面那个「展开其余 N 个」是两件事，各管一层：
                //   - 工作组收起：这一栏全都不显示（工作区多的时候靠它省滚动）
                //   - 展开其余：这一栏显示，但只露前 5 个
                const isFolded = foldedGroups.has(group.key)
                const visible = isExpanded ? group.sessions : group.sessions.slice(0, showCount)
                const stillHidden = group.sessions.length - visible.length
                const canToggle = group.sessions.length > showCount
                return h('div', { key: group.key, style: style.group },
                  h('div', {
                    style: Object.assign({}, style.groupHead, style.groupHeadClickable),
                    role: 'button',
                    tabIndex: 0,
                    'aria-expanded': !isFolded,
                    title: isFolded ? t('sessions.unfold', { title: group.title }) : t('sessions.fold', { title: group.title }),
                    onClick: () => {
                      setFoldedGroups((current) => {
                        const next = new Set(current)
                        if (isFolded) next.delete(group.key)
                        else next.add(group.key)
                        return next
                      })
                    },
                    onKeyDown: (event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      setFoldedGroups((current) => {
                        const next = new Set(current)
                        if (isFolded) next.delete(group.key)
                        else next.add(group.key)
                        return next
                      })
                    },
                  },
                    canToggle ? h(isFolded ? TriangleRightGlyph : TriangleDownGlyph, { size: 10 }) : h('span', { style: { width: 10 } }),
                    h(FolderGlyph, { size: 13 }),
                    h('span', { style: { whiteSpace: 'nowrap' } }, group.title),
                    group.path === '' ? null : h('span', { style: style.groupPath }, group.path),
                    h('span', { style: { flex: 1 } }),
                    // 内层：展开其余 N 个（只在工作组没被整块收起来时才有意义）
                    canToggle && !isFolded
                      ? h('button', {
                          type: 'button',
                          style: Object.assign({}, style.groupToggle, busy !== null ? style.buttonDisabled : null),
                          disabled: busy !== null,
                          title: isExpanded ? t('sessions.collapse') : t('sessions.expand', { title: group.title }),
                          onClick: (event) => {
                            // 别让点击冒泡到标题行，否则会连带把整个工作区收起
                            event.stopPropagation()
                            setExpandedGroups((current) => {
                              const next = new Set(current)
                              if (isExpanded) next.delete(group.key)
                              else next.add(group.key)
                              return next
                            })
                          },
                        },
                          h(isExpanded ? CollapseGlyph : ExpandGlyph, { size: 12 }),
                          h('span', null, isExpanded ? t('sessions.collapse') : t('sessions.expandAll')),
                        )
                      : h('span', { style: style.badge }, `${group.sessions.length}`),
                  ),
                  isFolded
                    ? null
                    : h('div', { style: style.list },
                    visible.map((session) => {
                      const title = session.title.trim() === '' ? t('sessions.unnamed') : session.title
                      const locked = session.locked
                      const isConfirming = confirming === session.sessionId
                      const isMigrating = migrateConfirm !== null && migrateConfirm.sessionId === session.sessionId
                      const isChecked = selected.has(session.sessionId)
                      const rowStyle = isConfirming || isMigrating
                        ? Object.assign({}, style.sessionRow, style.sessionRowConfirm)
                        : isChecked
                          ? Object.assign({}, style.sessionRow, style.sessionRowChecked)
                          : style.sessionRow
                      // 批量操作条只跟「本组最后被勾中的那一个」走：
                      // 同一个工作区内勾了几个，就在这一组最后一个勾选行下面出条；
                      // 跨工作区勾了，就每一组各自在自己的最后一行下面出条。
                      // 这样不用滚到页面最底部去找按钮。
                      const isLastCheckedHere = isChecked && lastCheckedKey === session.sessionId
                      return h('div', { key: session.sessionId, style: rowStyle },
                        // 批量删除的勾选框。放在最左边，和标题同一行。
                        // 锁定的会话勾不上 —— 宿主也会拒绝，这里只是提前拦住，
                        // 免得用户勾了一片、点了删除才发现有几个删不掉。
                        h('input', {
                          type: 'checkbox',
                          style: Object.assign({}, style.checkbox, locked ? style.buttonDisabled : null),
                          checked: isChecked,
                          disabled: locked || busy !== null,
                          title: locked ? t('sessions.locked') : t('bulk.selectOne'),
                          'aria-label': t('bulk.selectOne'),
                          onChange: () => {
                            setSelected((current) => {
                              const next = new Set(current)
                              if (isChecked) next.delete(session.sessionId)
                              else next.add(session.sessionId)
                              return next
                            })
                          },
                        }),
                        h('div', { style: style.sessionMain },
                          h('span', { style: style.sessionTitle, title }, title),
                          h('span', { style: style.sessionMeta },
                            session.updatedAt > 0 ? h('span', null, relativeTime(session.updatedAt, now, t)) : null,
                            // 两个状态分开显示：「正在运行」是硬拦（这时候动日志会丢对话），
                            // 「打开中」只是还挂在内存里，删除会走「先归档、退出内存后补搬」。
                            session.running === true
                              ? h('span', { style: Object.assign({}, style.badge, style.badgeWarn) }, t('sessions.running'))
                              : null,
                            session.running !== true && session.live === true
                              ? h('span', { style: style.badge }, t('sessions.live'))
                              : null,
                            locked ? h('span', { style: Object.assign({}, style.badge, style.badgeLocked) }, h(LockGlyph, { locked: true, size: 11 }), t('sessions.locked')) : null,
                            session.subagent === true ? h('span', { style: style.badge }, t('sessions.subagent')) : null,
                            session.missing === true ? h('span', { style: style.badge }, t('sessions.missing')) : null,
                            // 未分组、但目录属于某个工作区：告诉用户它本来该在哪。
                            session.adoptIntoTitle ? h('span', { style: style.badge }, t('adopt.hint', { workspace: session.adoptIntoTitle })) : null,
                          ),
                        ),
                        h('div', { style: style.sessionActions },
                          // 迁移目标下拉：列出当前 DSH 的所有工作区，选中一个就弹确认条。
                          // 锁定的会话不允许迁移，这里直接禁用并说明原因。
                          h('select', {
                            style: Object.assign({}, style.select, locked || busy !== null ? style.buttonDisabled : null),
                            value: '',
                            disabled: locked || busy !== null,
                            title: locked ? t('sessions.locked') : t('migrate.label'),
                            'aria-label': t('migrate.label'),
                            onChange: (event) => {
                              const workspaceId = event.target.value
                              if (workspaceId === '') return
                              setConfirming(null)
                              setMigrateConfirm({ sessionId: session.sessionId, workspaceId, title })
                              // 让下拉回到占位项，否则选过一次就再也选不动同一个工作区。
                              event.target.value = ''
                            },
                          },
                            h('option', { value: '' }, t('migrate.choose')),
                            view.workspaces.map((workspace) =>
                              h('option', {
                                key: workspace.workspaceId,
                                value: workspace.workspaceId,
                                disabled: workspace.workspaceId === session.workspaceId,
                              },
                                `${workspace.title}${workspace.workspaceId === session.workspaceId ? ` (${t('migrate.current')})` : ''}`,
                              ),
                            ),
                          ),
                          session.adoptIntoTitle
                            ? h('button', {
                                type: 'button',
                                style: Object.assign({}, style.buttonGhost, style.buttonIcon, busy !== null ? style.buttonDisabled : null),
                                disabled: busy !== null,
                                title: t('adopt.hint', { workspace: session.adoptIntoTitle }),
                                onClick: () =>
                                  void run(`adopt:${session.sessionId}`, 'adopt', { sessionId: session.sessionId }, () => {
                                    setNotice({ tone: 'ok', text: t('notice.adopted', { title, workspace: session.adoptIntoTitle }) })
                                  }),
                              }, h(FolderGlyph, { size: 13 }), t('action.adopt'))
                            : null,
                          h('button', {
                            type: 'button',
                            style: Object.assign({}, style.buttonGhost, style.buttonIcon, busy !== null ? style.buttonDisabled : null),
                            disabled: busy !== null,
                            title: locked ? t('action.unlock') : t('action.lock'),
                            onClick: () =>
                              void run(`lock:${session.sessionId}`, 'lock', { sessionId: session.sessionId, locked: !locked }, () => setConfirming(null)),
                          }, h(LockGlyph, { locked, size: 13 }), locked ? t('action.unlock') : t('action.lock')),
                          h('button', {
                            type: 'button',
                            style: Object.assign(
                              {},
                              locked ? style.buttonGhost : style.buttonDanger,
                              style.buttonIcon,
                              locked || busy !== null ? style.buttonDisabled : null,
                            ),
                            disabled: locked || busy !== null,
                            title: locked ? t('sessions.locked') : t('action.delete'),
                            onClick: () => setConfirming(isConfirming ? null : session.sessionId),
                          }, h(TrashGlyph, { size: 13 }), t('action.delete')),
                        ),
                        isConfirming
                          ? h('div', { style: Object.assign({}, style.confirmBar, { gridColumn: '1 / -1' }) },
                              h('span', { style: style.confirmText }, confirmText(session)),
                              h('button', {
                                type: 'button',
                                style: Object.assign({}, style.buttonDangerSolid, busy !== null ? style.buttonDisabled : null),
                                disabled: busy !== null,
                                onClick: () =>
                                  void run(`delete:${session.sessionId}`, 'delete', {
                                    sessionId: session.sessionId,
                                    title: session.title,
                                    workspaceId: session.workspaceId ?? '',
                                    workspaceTitle: group.title,
                                  }, (result) => {
                                    setConfirming(null)
                                    if (result.purged === true) {
                                      setNotice({ tone: 'ok', text: t('notice.purged', { title }) })
                                    } else if (typeof result.code === 'string' && result.code !== '') {
                                      setNotice({
                                        tone: 'error',
                                        text: t('notice.purgeFailed', { title, reason: describeError(t, result) }),
                                      })
                                    } else {
                                      setNotice({ tone: 'ok', text: t('notice.deleted', { title }) })
                                    }
                                  }),
                              }, t('confirm.yes')),
                              h('button', {
                                type: 'button',
                                style: style.buttonGhost,
                                disabled: busy !== null,
                                onClick: () => setConfirming(null),
                              }, t('confirm.no')),
                            )
                          : null,
                        isMigrating
                          ? h('div', { style: Object.assign({}, style.confirmBar, { gridColumn: '1 / -1' }) },
                              h('span', { style: style.confirmText },
                                t('migrate.confirm', {
                                  title,
                                  from: group.title,
                                  to: (view.workspaces.find((item) => item.workspaceId === migrateConfirm.workspaceId) ?? {}).title ?? '?',
                                }),
                                ' ',
                                h('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, t('migrate.confirmHint')),
                              ),
                              h('button', {
                                type: 'button',
                                style: Object.assign({}, style.buttonPrimary, busy !== null ? style.buttonDisabled : null),
                                disabled: busy !== null,
                                onClick: () => {
                                  const target = migrateConfirm
                                  setMigrateConfirm(null)
                                  void run(`migrate:${session.sessionId}`, 'migrate', {
                                    sessionId: session.sessionId,
                                    workspaceId: target.workspaceId,
                                    mode: 'full',
                                  }, (result) => {
                                    const to = (view.workspaces.find((item) => item.workspaceId === target.workspaceId) ?? {}).title ?? ''
                                    if (result.mode === 'full') {
                                      setNotice({ tone: 'ok', text: t('notice.migrated', { title, workspace: to }) })
                                    } else {
                                      setNotice({ tone: 'ok', text: t('notice.registrationOnly', { title }) })
                                    }
                                  }, (failure) => {
                                    // 权限不够：不是报错，而是先问用户。把将要做的每一步
                                    // 和真实的两个路径摆在对话框里，让他知道自己在同意什么。
                                    if (failure.code !== 'needPermission') return false
                                    setMigrateAsk({ ...target, plan: failure.plan ?? {}, detail: failure.detail ?? '' })
                                    return true
                                  })
                                },
                              }, t('migrate.yes')),
                              h('button', {
                                type: 'button',
                                style: style.buttonGhost,
                                disabled: busy !== null,
                                onClick: () => setMigrateConfirm(null),
                              }, t('migrate.no')),
                            )
                          : null,
                      // 批量操作条：挂在本组最后一个勾选行的正下方。
                      // 跨工作区时每组各出一条，条上都是同一份全局选择，
                      // 所以在哪一条上点「删除选中的」效果一样。
                      //
                      // ⚠️ 必须带 gridColumn: '1 / -1'，和上面两条确认条同理：
                      // 会话行是三列网格（勾选框 / 主内容 / 操作），
                      // 批量条若不跨列，会占进第一列（auto 宽），
                      // 把中间那列 minmax(0,1fr) 挤到几乎 0 ——
                      // 于是「2天前」「它的目录属于 hpc」被压成竖排一个字一行。
                      // 2026-12-02 发版就是这么坏的。
                      isLastCheckedHere
                        ? h('div', { style: { gridColumn: '1 / -1' } }, bulkBarNode())
                        : null,
                    )
                    }),
                  ),
                )
              }),
        ),

        // 删除缓冲站
        h('div', { style: style.card },
          h('div', { style: style.cardHead },
            h('h3', { style: style.cardTitle }, t('buffer.title')),
            h('span', { style: style.badge }, String(view.buffer.length)),
            h('span', { style: { flex: 1 } }),
            // 一键清空：缓冲站里的东西已经被删过一次了，这里不再问第二遍，
            // 但按钮会明确写出「全部」和数量，不会让人误以为是清空当前某一条。
            view.buffer.length > 0
              ? h('button', {
                  type: 'button',
                  style: Object.assign({}, style.buttonDanger, style.buttonIcon, busy !== null ? style.buttonDisabled : null),
                  disabled: busy !== null,
                  title: t('buffer.purgeAllHint', { count: view.buffer.length }),
                  onClick: () =>
                    void run('purgeAll', 'purge-all', {}, (result) => {
                      const ok = Array.isArray(result.done) ? result.done.length : 0
                      const bad = Array.isArray(result.failed) ? result.failed : []
                      if (bad.length === 0) {
                        setNotice({ tone: 'ok', text: t('buffer.purgedAll', { count: ok }) })
                        return
                      }
                      setNotice({
                        tone: 'error',
                        text: t('buffer.purgeAllPartial', { done: ok, failed: bad.length }),
                      })
                    }),
                }, h(TrashGlyph, { size: 13 }), t('buffer.purgeAll', { count: view.buffer.length }))
              : null,
          ),
          h('p', { style: style.cardHint }, t('buffer.desc')),
          view.buffer.length === 0
            ? h('div', { style: style.empty }, t('buffer.empty'))
            : h('div', { style: style.list },
                view.buffer.map((entry) => {
                  const title = entry.title.trim() === '' ? t('sessions.unnamed') : entry.title
                  return h('div', { key: entry.sessionId, style: style.sessionRow },
                    h('div', { style: style.sessionMain },
                      h('span', { style: style.sessionTitle, title }, title),
                      h('span', { style: style.sessionMeta },
                        entry.workspaceTitle === '' ? null : h('span', null, entry.workspaceTitle),
                        entry.pending === true
                          ? h('span', null, t('buffer.pending', { note: describeError(t, { code: entry.note, error: entry.noteDetail }) }))
                          : h('span', null, t('buffer.remaining', { time: remainingTime(entry.expiresAt, now, t) })),
                      ),
                    ),
                    h('div', { style: style.sessionActions },
                      h('button', {
                        type: 'button',
                        style: Object.assign({}, style.buttonGhost, style.buttonIcon, busy !== null ? style.buttonDisabled : null),
                        disabled: busy !== null,
                        title: t('buffer.restore'),
                        onClick: () =>
                          void run(`restore:${entry.sessionId}`, 'restore', { sessionId: entry.sessionId }, () => {
                            setNotice({ tone: 'ok', text: t('notice.restored', { title }) })
                          }),
                      }, h(RestoreGlyph, { size: 13 }), t('buffer.restore')),
                      // 这里**不做二次确认**：会话能出现在缓冲站，本身就已经过一次确认了。
                      // 再问一遍是重复劳动 —— 而且缓冲站的语义就是「已经删过了，只是还没销毁」。
                      h('button', {
                        type: 'button',
                        style: Object.assign({}, style.buttonDanger, style.buttonIcon, busy !== null ? style.buttonDisabled : null),
                        disabled: busy !== null,
                        title: t('buffer.purge'),
                        onClick: () =>
                          void run(
                            `purge:${entry.sessionId}`,
                            'purge',
                            { sessionId: entry.sessionId },
                            () => setNotice({ tone: 'ok', text: t('notice.purged', { title }) }),
                          ),
                      }, h(TrashGlyph, { size: 13 }), t('buffer.purge')),
                    ),
                  )
                }),
              ),
        ),
      )
    }

    /** 按工作区分组；不在任何工作区里的会话落到最后一组。 */
    function buildGroups(view, t, sortOrder) {
      // 排序决定「默认露出来的那 5 个是谁」，所以必须在这里就排好，
      // 不能留到渲染时再切 —— 否则 slice(0, 5) 取到的还是旧顺序。
      const compare = sortOrder === 'oldest'
        ? (left, right) => left.updatedAt - right.updatedAt
        : (left, right) => right.updatedAt - left.updatedAt
      const byWorkspace = new Map()
      for (const workspace of view.workspaces) byWorkspace.set(workspace.workspaceId, [])
      const orphans = []
      const order = view.workspaces.map((workspace) => workspace.workspaceId)
      for (const session of view.sessions) {
        const bucket = byWorkspace.get(session.workspaceId)
        if (bucket === undefined) orphans.push(session)
        else bucket.push(session)
      }
      const groups = []
      for (const workspaceId of order) {
        const sessions = byWorkspace.get(workspaceId) ?? []
        if (sessions.length === 0) continue
        const workspace = view.workspaces.find((item) => item.workspaceId === workspaceId)
        groups.push({
          key: workspaceId,
          title: workspace?.title ?? '',
          path: workspace?.path ?? '',
          sessions: [...sessions].sort(compare),
        })
      }
      if (orphans.length > 0) {
        groups.push({
          key: '__orphan__',
          title: t('sessions.orphan'),
          path: '',
          sessions: [...orphans].sort(compare),
        })
      }
      return groups
    }

    /** 当前语言：优先 Harness 的 locale 服务，切换语言时重新渲染。 */
    const localeState = { service: undefined, active: 'zh' }

    function useTranslate() {
      const { useEffect, useMemo, useState } = React
      const [revision, setRevision] = useState(0)
      useEffect(() => {
        const service = localeState.service
        if (service === undefined || typeof service.subscribe !== 'function') return undefined
        return service.subscribe(() => setRevision((value) => value + 1))
      }, [])
      // 必须 memo：translate 的身份变化会让所有 useCallback/useEffect 依赖它，
      // 每次渲染都重建会退化成不停重拉数据。
      return useMemo(() => makeTranslate(localeState.service, localeState.active), [revision])
    }

    // ---------------------------------------------------------------- 右键菜单行

    /**
     * 侧栏会话右键菜单里的一行「删除这个会话」。
     *
     * 槽位 `sidebar.workspaces.session.menu.item` 是 DSH 专门留给外部插件往
     * 会话右键菜单插行的（list / root 作用域，owner 给 `{ sessionId, displayTitle }`，
     * hook 给 `useMenuOpenState`）。它现在没有任何内置占用者，所以插进去不会冲突。
     *
     * 三个容易踩的点：
     *  1. `package.json` 的 `dsh.client.inject` 必须包含
     *     `@deepseek-ai/dsh-client-ui-workspace`。少了它，`ctx.slots.inject`
     *     不报错、就是干等着 —— 菜单里什么都不会出现，而且没有任何日志。
     *  2. 每次渲染都必须调用 `useMenuOpenState()`（React hooks 规则），
     *     即使这一行最终不可点。
     *  3. 菜单项不支持内联二次确认，所以确认环节交给「Toast + 缓冲站」：
     *     删完立刻提示「已进缓冲站、多少小时内可回档」，并给一个跳过去的按钮。
     *     缓冲站本身就是可撤销的（回档），所以这里不算放松安全性。
     */
    function SessionMenuDelete({ sessionId, displayTitle, useMenuOpenState }) {
      const { useRef, useState } = React
      const [, setMenuOpen] = useMenuOpenState()
      const [busy, setBusy] = useState(false)
      const [hovered, setHovered] = useState(false)
      // busy 这个 state 在同一次渲染的闭包里是旧的：快速连点两下时，
      // 两次 onClick 读到的是同一个 false，会发出两个删除请求。
      // 用 ref 兜一层——它跨渲染共享，第二次立刻就能看到 true。
      const inFlight = useRef(false)
      const t = useTranslate()

      const title = typeof displayTitle === 'string' && displayTitle.trim() !== ''
        ? displayTitle.trim()
        : t('sessions.unnamed')

      const onClick = () => {
        if (inFlight.current) return
        inFlight.current = true
        setMenuOpen(false)
        setBusy(true)
        // 走和其他操作同一条 callHost：它有 30 秒 AbortController。
        // 宿主那边的删除要等会话退出内存（最长 3 秒），没有超时会一直挂着。
        void callHost('delete', { sessionId, title }).then((result) => {
          inFlight.current = false
          setBusy(false)
          reportMenuOutcome(result, title, t)
        })
      }

      // 悬停高亮必须靠 state：内联 style 写不出 `:hover`，而这里又不能引 CSS 文件
      // （插件不带样式表，只注入 DOM）。用和 DSH 菜单项同一个主题变量，
      // 深浅色自动跟随，看起来才是同一套控件。
      const style = busy
        ? menuItemStyleDisabled
        : (hovered ? Object.assign({}, menuItemStyle, menuItemStyleHover) : menuItemStyle)

      return h('button', {
        type: 'button',
        role: 'menuitem',
        disabled: busy,
        style,
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
        onFocus: () => setHovered(true),
        onBlur: () => setHovered(false),
        onClick,
      }, t('menu.delete'))
    }

    // 菜单行样式：尽量贴近 DSH 自带菜单项（按钮铺满、无边框、悬停高亮），
    // 但只用主题变量，不 import 任何 UI 包。
    // 菜单行样式：和 DSH 自带菜单项对齐（13px 字号、7px/10px 内边距、6px 圆角）。
    // 差 0.5px 字号、差 1px 内边距，肉眼就看得出「这一行和别的不是一个东西」，
    // 所以这几个数字是有依据的，不是随手写的（test/menu-hover.test.mjs 会量）。
    // 只用主题变量，不 import 任何 UI 包。
    const menuItemStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      width: '100%',
      padding: '7px 10px',
      fontSize: 13,
      lineHeight: 1.4,
      textAlign: 'left',
      color: 'var(--dsw-alias-label-primary)',
      background: 'transparent',
      border: 'none',
      borderRadius: 'var(--dsw-radius-sm)',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
    }
    const menuItemStyleDisabled = Object.assign({}, menuItemStyle, { opacity: 0.5, cursor: 'default' })
    // 悬停高亮：用 DSH 自己菜单项那个变量（浅色 rgba(38,49,72,.06) / 深色 rgba(255,255,255,.08)），
    // 这样它和旁边几行看起来是同一种控件，而不是一个贴上去的白块。
    const menuItemStyleHover = { background: 'var(--dsw-alias-interactive-bg-hover)' }

    /**
     * 菜单删完之后的反馈。
     *
     * 走 Toast 而不是设置页里的内联 notice：菜单一关，那一行就卸载了，
     * 局部状态活不过这一次点击。DSH 的 `workspace.toast` 是 keyed 槽位，
     * 需要自己的 key，并不适合直接借用；所以这里用一条挂在自己 shell.overlay
     * 上的极简提示条 —— 不依赖任何 workspace 内部机制，卸载后也能自己消失。
     */
    const menuToast = { current: null, listeners: new Set() }

    function emitMenuToast(payload) {
      menuToast.current = payload
      for (const listener of menuToast.listeners) listener(payload)
    }

    function reportMenuOutcome(result, title, t) {
      if (result && result.ok === false && typeof result.code === 'string' && result.code !== '') {
        emitMenuToast({
          tone: 'warning',
          text: t('toast.failed', { title, reason: describeError(t, result) }),
        })
        return
      }
      emitMenuToast({
        tone: 'success',
        text: t('toast.deleted', { title }),
        hint: t('toast.deletedHint', { hours: result && Number.isFinite(result.bufferHours) ? result.bufferHours : 24 }),
      })
    }

    /** 挂在 shell.overlay 上的提示条：自己计时消失，不打断任何操作。 */
    function MenuToast() {
      const { useEffect, useState } = React
      const [payload, setPayload] = useState(() => menuToast.current)

      useEffect(() => {
        const listener = (next) => setPayload(next)
        menuToast.listeners.add(listener)
        return () => { menuToast.listeners.delete(listener) }
      }, [])

      useEffect(() => {
        if (payload === null) return undefined
        const timer = setTimeout(() => {
          menuToast.current = null
          setPayload(null)
        }, 6000)
        return () => clearTimeout(timer)
      }, [payload])

      if (payload === null) return null
      const accent = payload.tone === 'warning'
        ? 'var(--dsw-alias-state-warn-primary)'
        : 'var(--dsw-alias-state-success-primary)'
      return h('div', { style: toastLayer },
        h('div', { style: Object.assign({}, toastCard, { borderColor: accent }) },
          h('span', { style: toastText }, payload.text),
          payload.hint === undefined ? null : h('span', { style: toastHint }, payload.hint),
        ),
      )
    }

    const toastLayer = {
      position: 'fixed',
      left: '50%',
      bottom: 28,
      transform: 'translateX(-50%)',
      zIndex: 2147483000,
      pointerEvents: 'none',
    }
    const toastCard = {
      display: 'flex',
      flexDirection: 'column',
      gap: 3,
      maxWidth: 460,
      padding: '10px 14px',
      border: '1px solid',
      borderRadius: 'var(--dsw-radius-lg)',
      background: 'var(--dsw-alias-bg-overlay)',
      boxShadow: '0 8px 28px rgba(0, 0, 0, 0.24)',
    }
    const toastText = { fontSize: 12.5, color: 'var(--dsw-alias-label-primary)' }
    const toastHint = { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)' }


    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        // 语言包：en / zh 各一份，其余语言沿 fallback 链回落到 en。
        const dicts = DICT
        for (const [localeId, dict] of Object.entries(dicts)) {
          ctx.effect(() => ctx.locale.register(LOCALE_NS, localeId, dict), `dsh-session-manager: locale ${localeId}`)
        }
        localeState.service = ctx.locale
        localeState.active = ctx.locale.getLocale?.().active ?? 'zh'

        ctx.effect(() => {
          const dispose = ctx.locale.subscribe?.(() => {
            localeState.active = ctx.locale.getLocale?.().active ?? localeState.active
          })
          return () => {
            if (typeof dispose === 'function') dispose()
          }
        }, 'dsh-session-manager: locale tracking')

        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: SECTION_ID,
              order: 50,
              label: () => makeTranslate(ctx.locale, ctx.locale.getLocale?.().active ?? 'zh')('section.label'),
            },
            SessionManagerSection,
          ),
        )

        // 导航图标按 id 派发，两处 id 必须逐字相同
        ctx.slots.inject('settings.section.icon', () =>
          ctx.slots.register({ name: 'settings.section.icon', id: SECTION_ID }, (props) =>
            h(TrashGlyph, { size: props && props.size ? props.size : 16 }),
          ),
        )

        // 侧栏会话右键菜单：多一行「删除这个会话」。
        //
        // order 550 让它落在 DSH 自带的「复制会话 ID」(450) 和「归档」(600) 之间，
        // 也就是归档上面一行。
        //
        // 槽位不存在时 `ctx.slots.inject` 会静默等待、不报错 —— 所以
        // package.json 的 dsh.client.inject 里必须有 @deepseek-ai/dsh-client-ui-workspace，
        // 少了它菜单里什么都不出现，而且查不到任何日志。
        ctx.slots.inject('sidebar.workspaces.session.menu.item', () =>
          ctx.slots.register(
            { name: 'sidebar.workspaces.session.menu.item', id: 'session-manager-delete', order: 550 },
            SessionMenuDelete,
          ),
        )

        // 菜单删除后的提示条。挂在 frame 级 overlay 上：菜单一关那一行就卸载了，
        // 提示必须活得比它久。
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({ name: 'shell.overlay', id: 'session-manager-toast' }, MenuToast),
        )
      },
    }
  },
})
