# JOJO 🦜

**JOJO** 是一个独立的终端 org-mode 编辑器（不是 DSH-TUI 插件），使用与当前 DSH-TUI 相同的图形技术栈构建：**React 19 + Ink 终端渲染器（react-reconciler）**，配合**真彩色半块像素画**渲染金太阳鹦鹉 logo 与小动画。它融合标准 Emacs 快捷键与 `cua-mode` 习惯，支持带实时候选弹窗的自动补全（文件路径、日期、标签、优先级、M-x 命令）、顶部多文件标签栏（点击/中键关闭/快捷键切换）、行号显示、鼠标点击、欢迎界面、标题折叠、TODO、标签、优先级、日程/截止日期、议程、表格编辑与 `#+TBLFM` 公式、时钟计时、代码块执行和 `#+RESULTS:` 回写。

```
                                       ▄▄▀▀▄▄▀▀     ▄
                                    ▄▀▀▀▀▀▀▀▀▀▀▄
                                  ▄▀▀▀▀▀▀▀▀▀▀▀▀▀▀
                                 ▄▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀
                                 ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀
                               ▄▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀
                                ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▄▄
                                 ▄▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▄
                                     ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀
                                ▄▄▀▀  ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀
                               ▀▀▀▀▄   ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▄
                                 ▀▀▀▄▄▄▄▀▀▀▀▀▀▀▀▄▄▄▄▀▀▀▀▄
                                 ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀
                                      ◈  J O J O  ◈
```

（欢迎页实际显示的是 24 位真彩色金太阳鹦鹉：黄色身体、橙红脸颊、黑色喙、白眼圈、绿色翅膀 + 蓝色翼尖、青蓝色长尾，站在带叶子的树枝上，并有眨眼、轻微起伏、尾羽摆动、星光闪烁的小动画。）

---

## 使用 Makefile

项目根目录提供 `Makefile`，常用目标：

```bash
make help          # 查看所有目标
make install       # 装依赖 → 构建原生二进制 → 复制到 ~/.local/bin/jojo（终端直接 jojo 可跑）
make deps          # 只安装依赖（含 devDependencies）并校验 esbuild 可用
make deps-check    # 打印 node/npm 与依赖状态（不安装）
make build         # 构建 dist/jojo.js
make binary        # 构建 dist/jojo 原生可执行文件、dist/jojo-standalone.mjs 与 release/ 压缩包
make all           # build + binary
make check         # 类型检查 + 全部测试
make smoke         # tmux 端到端冒烟测试（会先 make all）
make run FILE=~/org/todo.org   # 以 JS 入口运行
make run-binary FILE=~/org/todo.org
make link          # 把 dist/jojo.js 软链到 ~/.local/bin/jojo（开发用）
make clean         # 清理 dist/ release/ 与临时文件
make distclean     # clean 并删除 node_modules
```

`make run` 默认使用 `node dist/jojo.js`；`make run-binary` 会先构建再执行 `./dist/jojo`。`make binary` 需要 Node.js ≥ 25.5（当前环境 Node 26.13.1）。

`make install` 等价于 `make deps` + `make binary`，再把 `dist/jojo` 以 `install -m 755` 复制到 `$(HOME)/.local/bin/jojo`，随后执行该文件验证并检查目录是否已在 `PATH` 中（不在则打印 `WARN` 与 bash/fish 两种加法）。目标目录可用 `BINDIR=` 覆盖，例如 `make install BINDIR=/usr/local/bin`（通常需 root）。注意 `install` 是**复制**，与 `link` 的**软链**互斥：`make link` 会用 `dist/jojo.js` 的符号链接覆盖同名文件，改动源码后重新 `make build` 即生效，代价是依赖本仓库位置与 `node_modules`。

所有构建类目标（`build` / `binary` / `typecheck` / `test` / `smoke` / `run` / `link`）都会先确保依赖就绪：`node_modules` 缺失，或 `package.json` / `package-lock.json` 比安装戳 `node_modules/.jojo-deps.stamp` 更新时，会自动执行 `npm install --include=dev` 并校验依赖齐全、esbuild 原生二进制可用（npm 的 install-scripts 策略可能拦截 esbuild 的 postinstall，此时用 `npm rebuild esbuild` 修复），因此全新克隆的仓库直接 `make all` 即可。`make clean` 保留依赖，`make distclean` 会连同 `node_modules` 一起删除。缺少 `node` / `npm`、Node 版本过低（构建 < 20，SEA < 25.5）或缺少 `tmux` 时，Makefile 会先给出带修复命令的错误提示，而不是抛 `ERR_MODULE_NOT_FOUND`。

## 安装与运行

要求：Node.js ≥ 20（开发环境 Node 26），以及支持真彩色和鼠标上报的终端（kitty / foot / alacritty / wezterm / ghostty / tmux 内均可；无真彩色终端会自动降级到 256/16 色）。

### 方式一：直接运行已编译的原生可执行程序（推荐）

`dist/jojo` 是通过 Node.js SEA（Single Executable Application）打包的独立可执行文件，**运行时不需要安装 Node.js，也不需要 `node_modules`**：

```bash
cd /home/wei/Work/jojo
./dist/jojo                 # 启动 JOJO
./dist/jojo ~/org/todo.org  # 带文件启动
./dist/jojo --logo
```

装进 PATH（一条命令：装依赖 + 构建 + 复制到 `~/.local/bin` + 验证）：

```bash
make install
jojo
```

等价的底层做法（已有 `dist/jojo` 时）：

```bash
install -m 755 dist/jojo ~/.local/bin/jojo   # 若 ~/.local/bin 在 PATH 中
jojo
```

发布压缩包位于 `release/jojo-1.0.0-linux-x64.tar.gz`（含 `jojo`、`README.md`、`LICENSE` 及 `.sha256` 校验文件）：

```bash
tar -xzf release/jojo-1.0.0-linux-x64.tar.gz -C ~/.local/bin jojo
```

说明：当前预编译二进制面向 `linux-x64`（当前机器 ABI），由系统 Node 二进制注入应用包生成，因此依赖当前系统提供的基础共享库（glibc/libuv 等）；在其他发行版/架构上请重新执行 `npm run build:binary`，或使用下面的单文件 JS 版本。

### 方式二：单文件 JS（只有 Node.js、没有 `node_modules` 时）

`dist/jojo-standalone.mjs` 已内联 React/Ink/yoga 等全部依赖：

```bash
node dist/jojo-standalone.mjs
node dist/jojo-standalone.mjs ~/org/todo.org
```

### 方式三：源码/开发构建

```bash
cd /home/wei/Work/jojo
npm install
npm run build          # 生成 dist/jojo.js（依赖 node_modules 的轻量入口）
npm run build:binary   # 重新生成 dist/jojo 原生可执行文件、dist/jojo-standalone.mjs 与 release/ 压缩包
npm run build:all      # 同时执行以上两步

# 直接运行：
node dist/jojo.js
node dist/jojo.js ~/org/todo.org

# 安装成全局命令 jojo：
make link              # 软链 dist/jojo.js 到 ~/.local/bin（用户级，无需 root）
make install           # 或复制 SEA 原生二进制到 ~/.local/bin（见方式一）
npm link               # 以下两种装进 npm 全局前缀（本机为 /usr），需要 root
npm install -g .
jojo
```

`npm run build:binary` 使用 Node.js 内置的 `--build-sea`（需要 Node.js ≥ 25.5；当前环境为 Node 26.13.1）；若 Node 版本较旧，仍会生成可独立运行的 `dist/jojo-standalone.mjs`，之后用 `node dist/jojo-standalone.mjs` 运行。原生二进制包含完整的 Node.js 运行时与全部应用代码，体积约 65 MB。

常用命令：

```bash
jojo [文件.org]     # 启动并显示欢迎页；带文件参数时按任意键进入该文件
jojo --logo         # 在终端打印金太阳鹦鹉像素 logo（真彩色半块字符）
jojo --help
jojo --version
```

环境变量：

| 变量 | 作用 |
| --- | --- |
| `JOJO_DIR` | 默认 org 目录（默认 `~/org`），也是欢迎页“打开文件”和议程扫描的根目录 |
| `XDG_CONFIG_HOME` | 决定状态文件位置：`$XDG_CONFIG_HOME/jojo/state.json`（默认 `~/.config/jojo/state.json`） |
| `NO_COLOR=1` | 禁用彩色输出 |

---

## 欢迎界面

每次启动都会显示欢迎页（即使命令行带了文件）：

- 金太阳鹦鹉像素画 + `JOJO` 标题 + 小动画（约 150ms 一帧，眨眼约每 3.9 秒一次）。
- 可点击按钮：`[ 新建笔记 ]`（在 `~/org/YYYY-MM-DD.org` 新建/打开当日笔记）、`[ 打开文件 ]`（浏览 `~/org` 文件选择器）、`[ 退出 ]`。
- **最近文件**：最多 5 条，默认高亮/聚焦第一条；`↑`/`↓`（或 `k`/`j`）移动选择，`Enter` 打开选中项，也可鼠标悬停/点击或按 `1`–`9` 直接打开对应序号。
- 快捷键速查和底部提示条。
- 启动时停留在欢迎页且不会自动打开上次文档；有最近文件时按键保持在列表焦点上（不会默认新建空白文件），需显式选择打开。若没有最近文件，按任意键进入未命名缓冲区；命令行带文件参数时按任意键进入该文件。
- 欢迎页也支持 `C-x C-f` 新建/打开文件（输入不存在的路径即创建新文件缓冲区，首次保存时写入磁盘）、`C-x C-n` 新建文件、`C-x C-d` 浏览 `~/org` 和 `C-x C-c` 退出。
- 欢迎页也遵循 `C-c` 退出（有未保存修改会弹确认框）。

---

## 键盘操作

JOJO 实现了标准 Emacs 的 **前缀键状态机**（`C-x`、`C-c`、`C-c C-x` 等；状态栏下方回显区显示当前前缀，`C-g` 取消），同时启用 **CUA 习惯** 的剪贴板/撤销：

> **CUA 与 Emacs 前缀的协调规则**：有选区时 `C-c` = 复制、`C-x` = 剪切、`C-z` = 撤销、`C-v` = 粘贴；没有选区时 `C-c`/`C-x` 作为 Emacs 前缀（如 `C-c C-t`、`C-x C-s`）。`Shift+方向键` 与 `C-SPC` 设置标记/扩展选区。

### 文件

| 按键 | 功能 |
| --- | --- |
| `C-x C-f` | 打开文件（find-file；相对路径基于当前文件目录或 `~/org`；输入目录会打开文件选择器） |
| `C-x C-s` | 保存（save-buffer） |
| `C-x C-w` | 另存为（write-file） |
| `C-x C-n` | 新建文件缓冲区 |
| `C-x C-d` | 浏览 `~/org` 文件选择器 |
| `C-x o` | 切换到下一个已打开缓冲区（other-buffer；顶部标签栏高亮当前文件，状态栏显示 `[当前/总数]`） |
| `C-x Left` / `C-x Right` | 上一个 / 下一个标签（tab-previous / tab-next） |
| `M-1` … `M-9` | 直接跳到标签栏里的第 N 个文件 |
| `M-x switch-to-buffer` | 按名称补全并挑选已打开的标签 |
| `C-x k` | 关闭当前文件/缓冲区（kill-buffer；有修改时弹出保存确认） |
| `C-x C-c` | 退出（有修改时弹出 `[ Save ] [ Don't Save ] [ Cancel ]`，可键盘或鼠标点击） |

### 编辑 / CUA

| 按键 | 功能 |
| --- | --- |
| `C-z` / `C-/` | 撤销；`C-y` 重做 |
| `C-v` | 粘贴（优先系统剪贴板 `wl-paste`/`xclip`/`pbcopy`，失败回退内部剪贴板） |
| `C-c`（有选区） / `M-w` | 复制选区（同时写入系统剪贴板） |
| `C-x`（有选区） / `C-w` | 剪切选区 |
| `C-SPC` / `C-@` | 设置/取消标记（mark active：之后移动光标会扩展选区） |
| `Shift+方向键` / `Shift+Home/End` | 扩展选区 |
| `C-x h` | 全选 |
| `C-g` | 取消前缀 / 清除选区 / 关闭搜索（Esc 取消搜索） |
| `C-p`/`C-n`/`↑`/`↓` | 上/下（按可见行移动，折叠隐藏的行会跳过） |
| `C-b`/`C-f`/`←`/`→` | 左/右 |
| `C-a` / `C-e` | 行首（首次到首个非空白，再按到第 0 列）/ 行尾 |
| `M-f` / `M-b` | 按词前进/后退 |
| `C-v` / `M-v` | 注意：`C-v` 是 CUA 粘贴；翻页用 `PgDn`/`PgUp`；`M-v` 向上翻页（兼容 Emacs） |
| `M-<` / `M->` | 文件开头/结尾 |
| `C-d` / `Delete` | 删除光标处字符（行尾时合并下一行） |
| `Backspace` | 删除前一个字符/合并上一行 |
| `C-k` | 删除到行尾（空行时合并下一行），内容放入剪贴板 |
| `C-s` | 增量搜索（`Enter` 接受，`Esc`/`C-g` 取消并恢复光标与折叠状态；`C-s` 再按跳下一个） |
| `M-x` | 命令面板（输入筛选，`↑↓` 选择，`Enter` 执行，`Tab` 补全命令名，支持鼠标点击） |
| `C-h` / `F1` | 打开帮助（可用 `↑↓/PgUp/PgDn` 滚动，`Esc/Enter/q` 或点击底栏关闭） |
| `C-l` | 将当前行居中 |
| `Enter` | 换行；列表项自动续写（`-`/`+`/`*` 或有序列表递增）；表格内新增一行 |
| `Tab` | 标题上：折叠/展开；表格内：下一单元格（末格新增行）；普通行：插入两个空格 |
| `S-Tab` | 标题上：全局折叠循环；表格内：上一单元格 |
| `M-RET` | 标题上插入同级新标题；列表项上新建项；复选框行新建 `- [ ]`；表格内插入行 |
| `M-Left` / `M-Right` | 提升/降低当前标题级别 |
| `M-Up` / `M-Down` | 上移/下移当前标题子树（与同级标题交换） |

### Org

| 按键 | 功能 |
| --- | --- |
| `TAB` / `S-TAB` | 折叠/展开标题（折叠后编辑标题不会丢失折叠状态） |
| `C-c C-t` | 循环当前标题的 TODO 状态（默认：`TODO → NEXT → WAITING → DONE → CANCELLED → 无`；支持文件内 `#+TODO:` 自定义） |
| `C-c C-q` | 设置标签（冒号分隔，空清除） |
| `C-c C-,` / `C-c p` | 设置优先级 `[#A]`–`[#Z]`（`C-c p` 是兼容快捷键，因为很多终端无法发送 `Ctrl+,`） |
| `C-c C-s` | 设置 `SCHEDULED:`（支持 `2026-12-25`、`2026-12-25 14:30`、`today`、`tomorrow`、`+3d`、`+2w`、`mon` 等） |
| `C-c C-d` | 设置 `DEADLINE:`（同上，已过期会显示红色） |
| `C-c C-a` | 议程视图（聚合当前文件与 `~/org` 下 `.org` 文件） |
| `C-c C-c` | 上下文操作：表格内对齐/重算公式、代码块内执行代码、复选框行切换 `[ ] ↔ [X]` |
| `C-c C-x C-i`（实际终端通常发送为 `C-c C-x TAB`） | 在当前标题下开始时钟计时（自动结束之前的计时并写入 `CLOCK:` 行） |
| `C-c C-x C-o` | 停止计时并写入 `CLOCK: [start]--[end] => H:MM` |
| `C-c C-x C-r` | 显示计时报表（每个标题合计、百分比条、总计与今日合计） |
| 鼠标点击 TODO 关键词 / 复选框 | 循环 TODO / 切换复选框 |
| 鼠标点击议程条目 | 跳转到对应文件与标题（自动展开祖先折叠；若当前文件未保存会弹确认框） |

### 议程视图

- 顶部汇总总计时与今日计时、运行中的计时（实时刷新）。
- 分组：`Overdue`、`Today`、`Next 7 days`、`Later`、`Unscheduled TODOs`。
- 键位：`↑/↓` 或 `j/k` 移动，`PgUp/PgDn` 翻页，`Enter` 跳转，`r` 刷新，`c` 计时报表，`q`/`Esc` 返回，`Home/End` 或 `M-</M->` 首尾。
- 鼠标：点击任意条目直接跳转；滚轮滚动列表。

### 标签栏

编辑器第 0 行是**标签栏**：按打开顺序列出所有已打开的缓冲区，当前标签高亮，未保存的标签带 `●`；右侧保留运行中的计时、`当前/总数` 与 `CUA` 指示。

- **鼠标**：左键点击标签切换文件；中键点击标签关闭它（未保存时同样先弹 `[ Save ] [ Don't Save ] [ Cancel ]` 确认）。
- **快捷键**：`C-x o` / `C-x Right` 下一个，`C-x Left` 上一个，`M-1`…`M-9` 直达第 N 个，`C-x k` 关闭当前，`M-x switch-to-buffer` / `next-tab` / `previous-tab` / `close-tab` 也可从命令面板执行。
- **宽度不足**：过长的文件名截断为 `…`，放不下的标签折叠成 `+N` 计数，并且标签窗口会自动滚动以保证当前标签始终可见。
- **同名文件**（如 `~/org/a/note.org` 与 `~/org/b/note.org`）在标签上改用完整显示路径（`~/org/a/note.org`）以便区分。
- 关闭最后一个标签会回到欢迎页；欢迎页与议程视图沿用各自的顶栏，不显示标签栏。

### 行号与大纲高亮

- 编辑器左侧默认显示**绝对行号**（按文件总行数动态调整宽度、右对齐，当前行行号高亮），行号右侧是标题折叠标记（`▾`/`▸`）与内容区。
- 打开文档时默认**折叠全部大纲**（所有含子节点/正文的标题初始均为折叠状态，只显示顶层标题；展开外层后内层仍保持折叠）。
- **多级标题按大纲等级着色**：1–10 级使用互不相同的颜色（橙、金、绿、青、蓝、紫、粉、红、黄绿、灰蓝，超过 10 级循环），星号与标题文字同色加粗，一级标题额外加下划线；TODO/优先级/标签仍保持独立配色。
- **`#+` 指令高亮**（不区分大小写）：`#+TITLE`/`#+AUTHOR`/`#+DATE` 等文档头、`#+TODO`（活动/完成状态分色）、`#+TAGS`/`#+FILETAGS`、`#+TBLFM`（公式）、`#+RESULTS`、`#+PROPERTY`/`#+OPTIONS`/`#+STARTUP`/`#+COLUMNS`、`#+NAME`/`#+CAPTION`/`#+HEADER`/`#+ATTR_*`、`#+begin_*`/`#+end_*` 及 `:参数` 都会按类别着色。
- 折叠隐藏子标题时，可见行仍显示其真实文件行号。
- 可通过 `M-x toggle-line-numbers` 临时开启/关闭行号显示（关闭后恢复紧凑的 2 列折叠栏）。
- 水平滚动、鼠标点击定位、TODO/复选框点击区域都会自动适配行号栏宽度。

### 自动补全（内置命令行 / 输入框）

所有内置输入框（`C-x C-f` 打开文件、`C-x C-w` 另存为、`C-x C-n` 新建文件、`C-c C-q` 标签、`C-c p` 优先级、`C-c C-s`/`C-c C-d` 日期）以及 `M-x` 命令面板、`C-x C-d` 文件选择器都支持自动补全：

- **实时候选**：打开输入框或输入字符时，在回显行上方弹出候选列表（最多 8 行，标题显示候选数量），随输入实时过滤。
- **`Tab` / `S-Tab`**：正向/反向循环候选并填入输入框；文件补全中目录以 `/` 结尾，`Tab`/`Enter` 会进入子目录继续补全。
- **`↑` / `↓`**：在候选列表中上下选择（选中后回填到输入框，`Enter` 确认/打开；若选中的是目录则进入目录）。
- **`Enter`**：提交当前输入；如果已通过 `↑↓` 选中了候选，则提交/打开该候选（目录会先进入而不是提交）。直接输入一个不存在的文件名再 `Enter` 仍可新建缓冲区（`C-x C-f`）或新建文件（`C-x C-n`/`C-x C-w`）。
- **`Esc` / `C-g`**：取消输入框。
- **鼠标**：点击候选弹窗中的条目直接选中/打开；悬停高亮；滚轮可滚动弹窗列表/候选（编辑器中）。
- **文件路径补全**：支持 `~` 展开、相对路径（基于当前文件目录或 `~/org`）、绝对路径；目录优先排序；前缀匹配失败时自动回退到忽略大小写匹配；隐藏文件需以 `.` 开头才会列出。
- **其他补全**：
  - 优先级：`A`、`B`、`C`
  - 日期：`today`、`tomorrow`、`yesterday`、`+1d`、`+2d`、`+3d`、`+7d`、`+1w`、`+1m`、`mon`–`sun`
  - 标签：从当前文档所有标题的标签中补全，按 `:` 分段补全最后一段并保留已输入的前缀标签（如 `work:ur` → `work:urgent`）
  - `M-x` 命令面板：`Tab` 先补全匹配命令的最长公共前缀，唯一匹配时补全完整命令名，多个匹配时补全到当前高亮项；`Enter` 执行
  - `C-x C-d` 文件选择器：`Tab` 把当前高亮文件名填入过滤框，`Enter` 打开

### 表格编辑与公式

支持标准 org 表格语法：以 `|` 开头的连续行，`|---+---|` 分隔行。

- `Tab` / `S-Tab` 在单元格间移动，在行末 `Tab` 自动追加新行；`Enter` 在表格内新增一行。
- 每次移动/对齐会自动整理竖线和列宽（基于 Unicode 显示宽度，中文对齐正常；纯数字右对齐）。
- 命令面板（`M-x`）中提供：`org-table-insert-row`、`org-table-delete-row`、`org-table-insert-column`、`org-table-delete-column`、`org-table-align`、`org-table-recalculate`。
- 表格下方写 `#+TBLFM:`，在表格内按 `C-c C-c` 计算并重算对齐：
  - 列公式：`$4=$2*$3`（有分隔行时只作用于分隔行之后的数据行，表头不计入）
  - 字段公式：`@2$5=...`（`@1` 为第一个非分隔行，通常即表头）
  - 引用：`$n`、`@r$c`、范围 `$2..$4`、`@2$3..@4$3`
  - 函数：`vsum`、`vmean`、`vmin`、`vmax`、`vcount`
  - 支持 `+ - * /`、括号、一元正负号；多个公式用 `::` 分隔，按从左到右顺序计算
  - 示例：`#+TBLFM: $4=$2*$3::@2$4=$2*$3+10`

### 时钟（Clocking）

- 在标题上（或正文任意位置，作用于最近的上方标题）按 `C-c C-x C-i`：在 planning 行之后插入 `CLOCK: [YYYY-MM-DD Day HH:MM]` 并开始计时。
- 状态栏与标题栏实时显示 `⏱ HH:MM:SS`。
- `C-c C-x C-o` 结束并写成 `CLOCK: [start]--[end] => H:MM`。
- `C-c C-x C-r` 或议程内按 `c` 打开计时报表；议程顶部显示总计时与今日合计。
- 保存文件时 CLOCK 行一并写入；退出时有运行中的计时会自动结算并提示保存。

### 代码块

```org
#+begin_src python3 :results output
print("hello jojo")
#+end_src
```

- 源码块指令**不区分大小写**（`#+begin_src`、`#+BEGIN_SRC`、`#+BeGiN_SrC` 均可），支持前导缩进和 `:results output` 等 header 参数；`#+end_src` 同样不区分大小写。
- 光标放在 `#+begin_src ... #+end_src` 块内（包括 begin/end 行）按 `C-c C-c`：
  - 支持语言：`sh`、`bash`、`zsh`、`python`/`python3`、`node`/`js`/`javascript`、`ruby`、`perl`。
  - 异步执行（界面不卡住，回显区显示旋转提示），超时 30 秒，输出最多 256KB。
  - 输出以 `#+RESULTS:` + `: ...` 形式写入代码块下方；已有 `#+results:`（含小写）或 `#+begin_example` 结果块会被识别并替换，已有结果指令的大小写会保留；同时弹出可滚动结果弹窗，`Esc/Enter/q` 关闭。
  - 失败时显示退出码与 stderr，同样写入 `#+RESULTS:`。
- 注意：`C-c C-c` 会直接在本机执行代码，**请只运行你信任的代码**。

### 鼠标

- 开启终端 SGR 鼠标上报（`1000/1003/1006`），退出时恢复。
- 支持：单击、中键（关闭标签栏里的标签）、悬停高亮（顶部标签、标题 TODO 关键词、复选框、折叠箭头、按钮、列表条目）、滚轮滚动（正文、议程、弹窗）。
- 点击正文任意位置放置光标（按显示列宽换算，支持中文）；点击顶部标签切换文件、中键关闭该标签；点击折叠箭头折叠/展开；点击 TODO 循环状态；点击复选框切换。
- 不提供拖拽与右键菜单（按需求）；弹窗/输入框打开期间标签栏不可点击。

---

## 数据与文件

- 默认目录 `~/org`（`JOJO_DIR` 可覆盖）；文件读写为 UTF-8，保留原有 CRLF 归一化为 LF，保存时末尾带换行。
- 最近文件列表保存在 `~/.config/jojo/state.json`（最多 12 条，显示前 5 条；不存在的文件自动过滤）。
- 议程会扫描 `~/org` 下最多 4 层目录、最多 200 个 `.org` 文件（忽略隐藏目录和 `node_modules`）。
- 打开的文件会保留在缓冲区列表中，并在编辑器顶部的标签栏里逐个列出：左键点击切换、中键点击关闭；`C-x o` / `C-x Left` / `C-x Right` / `M-1`…`M-9` 循环或直达；`C-x k` 关闭当前缓冲区（有修改时确认保存），关闭最后一个缓冲区返回欢迎页。
- 新建文件/新建笔记在第一次保存前不会写入磁盘；`C-x k` 与 `C-x C-c` 会对有修改的缓冲区弹出确认框。

---

## 图形技术说明

- **渲染器**：React 19 + [Ink 8](https://github.com/vadimdemedes/ink)（与 DSH-TUI 同源的 React-reconciler 终端渲染方式），启用 alternate screen 全屏渲染。
- **像素画**：金太阳鹦鹉为 28×26 的像素网格，用 24 位真彩色 `▀`/`▄` 半块字符逐格渲染（每字符表达上下两个像素）。这是 DSH-TUI 在无 Kitty/Sixel 图形协议时同样采用的通用回退技术，因此 JOJO 在任意现代终端（包括 tmux/SSH）都能显示完整彩色像素画；Ink/chalk 会在非真彩色终端自动降级到 256/16 色。
- **动画**：`src/ui/logo.ts` 基于 tick 生成帧：整体轻微弹跳、眼皮闭合眨眼、尾羽左右摆动、周围星光闪烁；欢迎页每 150ms 更新一帧。
- **输入层**：自定义 stdin 桥接 `src/input/mouse.ts` 负责：
  - 解析并剥离 SGR 鼠标序列（单击/移动/滚轮），转成应用内事件做区域命中；
  - 将连续到达的键盘字节拆成单键事件，避免 Ink 把 `C-x C-f` 这类快速组合误判为粘贴；
  - 保留括弧粘贴序列、CSI/SS3 功能键和 Meta 序列；
  - 把终端无法区分的 `Ctrl+H`（0x08）与 `Ctrl+/`（0x1f）改写为 Kitty CSI-u 序列，使 `C-h` 打开帮助、`C-/` 撤销在普通终端也可用；
  - 对孤立 Escape 做短延时 flush（35ms），保证 `Esc` 正常关闭弹窗/取消搜索。
- **剪贴板**：内部剪贴板 + 尽力同步系统剪贴板（Wayland `wl-copy`/`wl-paste`、X11 `xclip`/`xsel`、macOS `pbcopy`/`pbpaste`，250ms 超时，不阻塞主流程）。

---

## 开发与测试

```bash
npm test          # 54 个单元/交互测试（org 解析、表格、时钟、代码块/大小写、标题与 #+ 高亮、输入、补全、logo、状态机/鼠标、标签栏）
npm run typecheck # tsc --noEmit
npm run build     # esbuild 打包到 dist/jojo.js
npm run smoke     # 需要 tmux；在独立 tmux socket 里做端到端冒烟测试（欢迎页、TODO、鼠标折叠、标签栏渲染/点击/中键关闭、保存、表格公式、命令行补全、退出；默认测试 dist/jojo 原生二进制，JOJO_SMOKE_JS=1 测试 dist/jojo.js）
npm run dev       # 直接 tsx 运行源码
```

目录结构：

```
src/
  index.tsx           CLI 入口 (--help/--version/--logo)、Ink render
  store.ts            应用状态机：编辑、选区/CUA、折叠、TODO、规划、表格、时钟、议程、搜索、弹窗、命令面板
  org.ts              org 解析/格式化：标题、TODO 配置、标签、规划日期、折叠、复选框、代码块、结果块
  complete.ts         路径/标签/日期/优先级补全与公共前缀计算
  table.ts            表格解析、对齐、增删行列、单元格定位、#+TBLFM 表达式求值
  clock.ts            CLOCK 行解析/生成、计时报表、今日合计
  agenda.ts           议程收集与分组
  code.ts             代码块本地执行器（spawn + 超时/输出上限）
  storage.ts          路径解析、最近文件状态、org 文件扫描
  clipboard.ts        系统剪贴板桥接
  text.ts             宽字符/光标/词移动工具
  input/
    mouse.ts          鼠标序列解析 + stdin 桥接 + 键盘分片
    keys.ts           Ink 按键归一化为 Emacs token
  ui/
    App.tsx           Ink 根组件：订阅状态、useInput/usePaste、鼠标监听、动画 tick
    view.ts           欢迎页/编辑器/议程/弹窗的纯函数视图模型与点击区域
    lineStyle.ts      语法高亮（标题、TODO、标签、规划、表格、代码块、链接、复选框等）
    spans.ts          样式片段、截断/对齐/换行工具
    logo.ts           金太阳鹦鹉像素网格与动画帧
    theme.ts          配色
    help.ts           帮助与欢迎页快捷键文本
tests/                node:test 测试
scripts/build.mjs     esbuild 打包
scripts/smoke.mjs     tmux 端到端冒烟
```

---

## 已知限制与设计取舍

- 不做拖拽与右键菜单；鼠标支持左键单击、中键单击（关闭标签）与悬停、滚轮，不支持拖拽。
- 标签切换快捷键里带 `C-x` 前缀的（`C-x o` / `C-x Left` / `C-x Right`）在没有选区时才是 Emacs 前缀；有选区时 `C-x` 按 CUA 剪切选区，此时可用 `M-1`…`M-9` 或鼠标点击标签。
- 不实现完整 org-mode 导出（HTML/PDF/LaTeX）、Babel 多语言参数头、org-attach、引用链接跳转、表格电子表格全部特性；链接仅做高亮，不内置浏览器跳转。
- 表格公式为轻量实现（四则运算、`vsum/vmean/vmin/vmax/vcount`、列/字段/范围引用，按公式顺序单次计算）；不支持 Emacs Lisp 公式与远程引用。
- 代码块在本地直接执行，无沙箱；请只运行可信内容。
- 长行不自动折行，使用水平滚动跟随光标（显示宽度按 CJK 宽字符计算）；`Tab` 字符按 4 个空格显示。
- 标准 terminal 无法区分 `Ctrl+I` 与 `Tab`、`Ctrl+M` 与 `Enter`、`Ctrl+[` 与 `Esc`，因此 `C-c C-x C-i` 在普通终端实际以 `C-c C-x TAB` 触发；`Ctrl+,` 可用时支持 `C-c C-,`，否则用 `C-c p` 或 `M-x org-priority`。
- 受 `CUA` 的 `Shift+方向键` 选区占用影响，Org 模式里原本的 `S-Left/S-Right` 循环 TODO 改为用 `C-c C-t` 或鼠标点击 TODO 关键词完成。
- Logo 采用通用真彩色半块像素画而非 Kitty/Sixel 图片上传，以保证在 tmux/SSH/任意终端一致显示。
