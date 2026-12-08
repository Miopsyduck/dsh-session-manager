// 官方插件市场索引的兼容性验证。
//
// 这个文件防的是一个**只在发布后才会暴露**的问题：
// 官方索引由 scripts/probe-npm.mjs 生成，它有一道交叉校验：
//
//     const repoField = repository?.url ?? ''
//     const linked = repoField.toLowerCase().includes(repo.toLowerCase())
//     if (!linked) return { npm: null, ... }   // 记成「没有 npm 包」，不进索引
//
// 2026-12-08 就踩了：GitHub 账号改名成 Miopsyduck 后，我把 package.json 的
// repository.url 也改了，而官方条目的 url 还是 psyduck25 —— 两边对不上，
// 插件在 npm 上一切正常、在「发现」页却搜不到。改了三天才发现。
//
// 所以这里静态断言：package.json 的仓库地址必须与官方条目的 url 一致。
// 官方条目变了（维护者改条目），这个测试会提醒我们同步。
import { readFileSync } from 'node:fs'

const checks = []
const check = (name, condition, detail) => {
  checks.push({ name, ok: Boolean(condition), detail })
  if (!condition) console.log(`  FAIL  ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  else console.log(`  ok    ${name}`)
}

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

// 官方条目里的 url（2026-12-08 的值）。维护者改条目后这里要同步更新。
const CATALOG_ENTRY_URL = 'https://github.com/psyduck25/dsh-session-manager'

/** 从 package.json 的 repository 字段取出可比较的 owner/repo。 */
function repoOf(manifest) {
  const url = typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url ?? ''
  const match = /github\.com[/:]([^/]+\/[^/.]+)/.exec(url)
  return match === null ? null : match[1]
}

const repo = repoOf(manifest)
check('package.json declares a github repository', repo !== null, manifest.repository)
check('repository is owner/repo shaped', /^[^/]+\/[^/]+$/.test(repo ?? ''), repo)

// 核心断言：与官方条目对齐
const catalogRepo = /github\.com\/([^/]+\/[^/]+)/.exec(CATALOG_ENTRY_URL)?.[1]
check('repository matches the catalog entry url', repo === catalogRepo, { package: repo, catalog: catalogRepo })

// 如果两者不一致，说明 probe-npm.mjs 的 includes() 会失败 —— 直接算出结论
if (repo !== catalogRepo) {
  const wouldPass = (manifest.repository?.url ?? '').toLowerCase().includes(catalogRepo.toLowerCase())
  check('cross-check would still pass by accident', wouldPass, {
    repoField: manifest.repository?.url,
    lookingFor: catalogRepo,
  })
} else {
  check('cross-check passes by construction', true)
}

// homepage / bugs 也指向同一个仓库，避免三处不一致
{
  const homepage = manifest.homepage ?? ''
  const bugs = manifest.bugs?.url ?? manifest.bugs ?? ''
  const hpRepo = /github\.com\/([^/]+\/[^/#]+)/.exec(homepage)?.[1]
  const bugRepo = /github\.com\/([^/]+\/[^/#]+)/.exec(bugs)?.[1]
  check('homepage points at the same repository', hpRepo === repo, { homepage: hpRepo, repo })
  check('bugs points at the same repository', bugRepo === repo, { bugs: bugRepo, repo })
}

// npm 包名必须仍是 @psyduck25/... —— npm 账号没改名，包名跟着 npm 走。
// 这条不是形式主义：索引脚本用 package.json 的 name 去查 npm，改错就查不到。
check(
  'npm package name keeps the npm account scope',
  manifest.name === '@psyduck25/dsh-session-manager',
  manifest.name,
)

const failed = checks.filter((item) => !item.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
if (failed.length > 0) {
  console.log('failed:', failed.map((item) => item.name).join(', '))
  process.exitCode = 1
}
