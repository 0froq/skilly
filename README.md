# skilly

在终端里管理 AI agent skills。列表、上游、检查、更新、删除都交给 [`npx skills`](https://github.com/vercel-labs/skills)，skilly 不自己实现安装器。添加时走默认的 **symlink**，不会传 `--copy`。

## 仓库结构

一个 pnpm workspace，包和站点各占一层：

```
skilly/       主包：Ink + React 的 TUI，源码在 src/
site/         文档站（Nuxt + @nuxt/content），生成到 dist/
pnpm-workspace.yaml
cloudflare.config.ts
```

```bash
pnpm dev          # 跑 TUI
pnpm test         # node:test
pnpm typecheck
pnpm site         # 本地起文档站
pnpm site:generate # 生成静态站点到 dist/
pnpm deploy       # site:generate + cf deploy
```

## 安装

需要 Node.js 20+ 和 [pnpm](https://pnpm.io)。

```bash
pnpm install
pnpm skilly
```

构建后直接跑产物（`package.json` 的 bin 也是这个文件）：

```bash
pnpm build
node dist/cli.js
```

## 作用域

裸跑 `skilly` 只看你当前所在的仓库，不读全局、也不扫 glob：

```bash
skilly              # 只读当前仓库
skilly -g           # 当前仓库 + 全局（~/.agents/skills）
skilly --all        # 全局 + project_globs 匹配到的所有仓库
skilly --cwd <path> # 换成另一个目录再跑（等价于先 cd，-C 同义）
```

当前仓库是按 git 根认的：在 `repo/site` 里跑读的是 `repo`。不在 work tree 里就按字面意义用当前目录。

`-g` 只负责把全局目录加进来；`--all` 是「字面意义的全部」，它自带全局，所以 `--all -g` 和 `--all` 等价。`--cwd` 走的是 `process.chdir`，所以 git、skills CLI 和项目读取都从那个目录解析。

## 配置

首次运行会写下 `~/.config/skilly/config.toml`（尊重 `$XDG_CONFIG_HOME`，也可用 `SKILLY_CONFIG` 或 `--config`）：

```toml
project_globs = ["~/code/0froq/**"]
```

在 TUI 里按 `g` 编辑这些 glob。发现项目时只保留像项目的目录：带 `.git`、`package.json`、`.agents/skills` 或 `skills-lock.json`。嵌在 git 仓库里、自己没有 skills 目录的子目录会跳过。

- 全局：只在给了 `-g` 时读，`npx skills list -g --json`（`~/.agents/skills`）
- 项目：默认只读当前目录；给了 `--all` 才在每个发现的目录里执行 `npx skills list --json`
- 仓库自带的 `skills/<name>/SKILL.md` 只用来发布，不是本项目里已安装的 skill（在该目录开的 agent 读不到它），skilly 直接跳过，不列、不管、不恢复
- 扫描时只显示进度（当前路径和计数），不把 npm 警告或 list JSON 打到界面上
- 右侧在简短元数据下面显示该技能 `SKILL.md` 正文（frontmatter 之后的 markdown）
- 删除只复查该技能所在的全局目录或那一个项目，不再重扫所有 glob。命令退出成功但技能还在列表里时，保留这一项并标明没删掉。若剩下的是规范路径上的未跟踪符号链接，只 `unlink` 这一条，不删除它指向的源目录

`SKILLY_SKILLS_BIN` 可以指向本机的 `skills` 可执行文件，用来代替 `npx --yes skills`。

配色不写在代码里，全部来自屏幕上正在跑的那份 skin：fzf 的 `--color=` 一行。当前变体（`~/.local/state/lig/variant`）决定读 `~/.config/fzf/themes/lig-<variant>.fzfrc`，`SKILLY_SKIN` 可以指向别的文件或者直接给一段 `--color=` 字符串。角色对应关系：正文 `fg`、标签 `info`、强调 `hl`、标题 `fg+`、链接 `marker`、更新箭头 `spinner`、光标行 `bg+` / `fg+`、竖条 `border`。

这样做是因为 ANSI 颜色名在深浅皮肤下语义会翻转（LiG 的浅色皮肤里 `black` 是浅灰、`whiteBright` 是深墨），写死任何一个名字都会在切换外观时出错；hex 也会和实际皮肤脱节。

skin 里没有的颜色就不画：正文退回终端默认前景，光标行退回终端自己的反显（`inverse`），而不是猜一个颜色。

浅色/深色按这个顺序定：`SKILLY_THEME` → `~/.local/state/lig/variant` → `LIG_VARIANT` → OSC 11 → `COLORFGBG` → macOS 外观（`AppleInterfaceStyle`）→ 深色。

状态文件排在环境变量前面，因为环境变量是进程启动那一刻的值。`App` 里开出来的 pane、跑了一上午的 shell、被父进程继承的那份环境，切了外观也不会变；`_lig_sync` 每个 prompt 都会重写这个文件，所以它才是当下的答案。

`LIG_VARIANT` 排在 OSC 11 前面是有原因的：Zellij 这类多路复用器会拿**自己的 chrome 主题**回答 OSC 11，而 panes 下面透出来的可能正好是另一套皮肤。我这台就是 Zellij 用 `lig-dark-paper` 的 chrome，Ghostty 是 `light-paper`，问 OSC 11 得到 `#111113`，照它画就会在浅色页面上落一块黑底。`LIG_VARIANT` 是 shell 记录的当前皮肤，说的一定是 panes 那一层。

没有 `LIG_VARIANT` 时（大多数人）行为不变：问终端、不行看 `COLORFGBG`、再不行看桌面外观、最后深色。终端从来不回答 OSC 11（被复用器包住、嵌在面板里）时，桌面外观那一步是最后一道保险。任何一步答错都可以 `SKILLY_THEME=light` / `SKILLY_THEME=dark` 直接压过。

## 标记

一个槽位只表达一件事：字色只表示 git 对这条路径说了什么，其余维度都在详情页。

| 位置 | 标记 | 含义 |
| --- | --- | --- |
| 左侧竖条 | `█` 和文字同色 | 光标停在已标记的行上（全宽块，批量动作会命中它） |
| 左侧竖条 | `▌` 和文字同色 | 光标所在行（fzf 的 pointer 也是这个色） |
| 左侧竖条 | `▌` 深灰 | 已标记（`space`） |
| 左侧竖条 | `▌` 呼吸 | 属于光标所在的目录：光标停在分区标题上时，这一组在底色和选中色之间呼吸，避免看成像已标记 |
| 字重 | 粗 | 光标所在行，和 fzf 的 `fg+` 一样粗 |
| 名字左边第 5 格 | `↑` | 上游有更新；黄色表示这次更新会改写 git 跟踪的 lock，按下会先问一句 |
| 名字左边第 5 格 | `⠋` | check 还没给这行答案，在转；答完就停，没更新则留空 |
| 字色 | 绿 | `A`：技能目录刚 `git add`，还没提交 |
| 字色 | 黄 | `M` / `R` / `C` / `U`：已追踪的目录有未提交改动 |
| 字色 | 红 | `D`：已追踪的目录被删了，包括整目录删掉、lock 里还留着的那行 |
| 字色 | 灰 | 声明了但没装上，而且 git 里没有它的删除记录 |

颜色用的是 git 自己的字母，不是健康评分。判据只有两个字段：有安装路径的行看 `gitCode`，没有路径的行（`status=missing`）看 `removedSkills` 里有没有它。所以干净的、`??` 的、`!!` 的目录都不上色，留在终端自己的墨色里。

两列的码按工作区那一列算，因为行展示的是盘上的样子：`AM`（新增后又改）算改动，`MD`（改过又删）算删除。

`status` 是上游对 lock 条目的说法，不是 git：`tracked` 只表示 `skills-lock.json` 里有这条，`untracked` 表示没有，`missing` 表示 lock 里有但盘上没有。git 那边只有 `workspace` 和 `gitCode`。两个 `tracked` 互不相干，所以「lock 里有、目录被 ignore」会同时是 `status=tracked` 和 `workspace=ignored`。

只有上了色的行才特殊，其余行安静，这样一屏里 git 有话说的地方才找得出来。声明来源（`package.json` / `skills-lock.json`）、git 分类、lock 自己的 git 码、agent 链接、lock 归属都在详情页各占一行。详情页的 git 码保留两位，git 空着的那列写成 `_`，所以 `_D`（工作区删了）和 `D_`（索引里删了）分得开。列表里不占列：装过的包必然是 symlink，canonical 目录必然是 `skills add` 装进来的，路径没了本来就是灰行或红行。

依赖扫描从项目根开始。monorepo 里技能只挂在子包依赖上时，要 `skills-npm.config.ts` 里写 `recursive: true` 才会跟着扫，`S` 也会带同样的 `-r` 给 `experimental_sync`。

分区标题上的锁标记把 lock 在 git 里的位置拆成两件事：字形只回答 HEAD 里有没有这份声明，颜色只回答工作区跟上了没有。锁标记跟标题分开渲染，路径太长时只截断路径，锁本身留着。

| 标记 | 含义 |
| --- | --- |
| `🔒` 绿 | 已提交，工作区和 HEAD 一致 |
| `🔒` 黄 | 已提交，工作区还有没提交的改动 |
| `🔓` 黄 | 盘上有，还没 `git add` |
| `🔓` 灰 | 被 git 忽略，或者项目根本没有仓库 |
| `🔒` 正文色 | `global` 的锁不属于任何仓库，没有提交状态可说 |

详情页的 `lock` 行直接印 git 自己的 porcelain 码（`??`、`!!`、`M`、`clean`、`—`），和 `git` 行同一种写法。

进 TUI 时跟列表同时开工查更新（发现目录就查，不等列表跑完；每个 scope 查完就落到行上，没答案的行详情页写 `checking…`），`c` 是手动重查，`u` / `U` 更新；更新需要来源，且不会改写提交在 HEAD 里的 lock。`d` 对任何行都可用：删除已提交的路径会改到仓库，删除 package 行会动到依赖装下来的副本，所以确认框会把这两种情况直接写出来，而不是拒绝操作。

## 命令行

```bash
skilly tree
skilly preflight [path...] [--fix] [--dry-run] [--json]
skilly ignore [path...] [--dry-run | --write]
skilly hook [path...] [--strict | --warn] [--dry-run]
```

`preflight` 只看 git，不看 skills 的 lock，回答一个问题：这次提交会带上什么不该带的东西。它只碰两处：skill 安装目录（`.agents/skills` 和各 agent 的 skills 目录）和 `skills-lock.json`。源码、`skills/` 目录、README 一概不碰，`--fix` 也不会 `git restore` 它们。

- 被跟踪且改过的安装路径 → `restore`，`--fix` 时 `git restore`；`preflight` 只做这一件事
- 未跟踪的安装路径 → 只报告，不写 exclude；挡提交用 `.gitignore`，或者显式 `skilly ignore --write`（写本地块，不提交、不跟踪）
- `skilly hook --strict|--warn` 写 `.git/hooks/pre-commit`，模式烧进 hook 文件本身；`strict` 拦下暂存的 lock 和安装目录改动，`warn` 只喊一声放行，默认 `warn`。hook 只拦不改

`--dev`（或 `SKILLY_DEV=1`）是开发模式：`shift+R` 把 `src/` 下所有模块从磁盘重新 import，并用当前状态重新挂载整个 App，不重扫。改 UI、配色、分组逻辑都能直接看到效果；进程外的东西（配置、skills 目录）还是要重启。

## 按键

| 键 | 作用 |
| --- | --- |
| `j` / `k`，方向键 | 移动 |
| `f`，`Tab` | 切换范围：全部 / 全局 / 各个项目 |
| `/` | 按名字或来源过滤 |
| `r` | 刷新 |
| `c` | 手动重查更新（`npx skills check`），不切屏，行上的转圈变成箭头；进 TUI 时已经自动查过一次 |
| `u` | 更新选中的可更新 skill（有标记时更新标记的） |
| `U` | 更新当前范围内的可更新 skill |
| `space` | 标记 / 取消标记，用于批量；光标在分区标题上时标记整组 |
| `d` | 删除标记的（或选中的），二次确认 |
| `a` | 添加（symlink，`-y`，不传 `--copy`）；在 plan 或 checklist 上应用选中的改动 |
| `S` | 让安装匹配声明：lock 有条目就跑 `experimental_install`，依赖带了 skill 就跑 `experimental_sync`，两者都有就都跑。不动 git，不回滚 lock |
| `p` | 检查页：生成一致性计划（dry run） |
| `v` | 覆盖率：选中 skill 的 agent 清单 |
| `space` / `enter` | plan：勾选 promote / 打开一个冲突 |
| `u` / `l` / `s` | 冲突页：用上游、用本地副本、跳过 |
| `esc` | 返回上一层（check、plan、checklist、diff） |
| `g` | 编辑 project globs |
| `[` / `]` | 滚动右侧 SKILL.md 正文 |
| 滚轮 | 指针在哪一侧就滚哪一侧：左侧移动光标，右侧滚动正文 |
| `l` | 查看上一条命令输出 |
| `?` | 帮助 |
| `q` | 退出 |

`list` 和 `add` 会解析 `--json`。`check` / `update` / `remove` 也会带上 `--json`；当前 CLI 会忽略这个旗标，skilly 再解析文本（例如 `↑ name has an update`）。

添加时默认 `-a '*'`。多个 agent 目录不一样时，skills CLI 会做 symlink。如果目标都落在同一个目录（比如只装给 Cursor，项目里就是 `.agents/skills`），CLI 自己会改用 copy，因为没有第二份目录可链接。skilly 不会额外传 `--copy`，也不会把已经是 symlink 的 skill 改成 copy。

## English

skilly is a terminal UI over the Vercel skills CLI. It lists global skills and project skills discovered from `project_globs`, grouped under `global` and each project path. The list is the first screen on every run: it mounts at once and fills in one directory at a time while the footer spins, so npm warnings and list JSON never cover it. The detail pane shows a short metadata block and the selected skill's `SKILL.md` body, read from disk. Deleting a skill relists only that scope and keeps the row when it is still installed. If that remaining install is an untracked symlink at `.agents/skills/<name>`, skilly unlinks that entry only and leaves the source directory in place. It shows tracked status and whether a skill folder is a symlink or a real directory, and runs check, update, remove, and add through `npx skills`. It never passes `--copy`. The CLI itself copies only when every selected agent shares one directory, because there is no second path to symlink.

## License

MIT
