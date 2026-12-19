SHELL := /bin/sh
NODE  ?= node
NPM   ?= npm
FILE  ?=

# 最低 Node 版本：dist/jojo.js 与 dist/jojo-standalone.mjs 需要 20；
# SEA 原生二进制（node --build-sea）需要 25.5。
MIN_NODE     ?= 20
MIN_NODE_SEA ?= 25.5

# 依赖安装戳放在 node_modules 内部：make distclean 或手工删除 node_modules 后
# 戳文件随之消失，下一个构建目标会自动重装。
DEPS_STAMP   := node_modules/.jojo-deps.stamp
LOCKFILE     := $(wildcard package-lock.json)
# dist/jojo.js 用 esbuild 的 packages:"external"，运行时依赖仍需 node_modules。
REQUIRED_PACKAGES := esbuild tsx typescript ink react react-reconciler string-width

# 用户级安装目录：make install 把原生二进制复制到这里，使其可直接在终端执行。
# 覆盖示例：make install BINDIR=/usr/local/bin（该目录通常需 root）。
BINDIR ?= $(HOME)/.local/bin

.PHONY: help install deps deps-check build binary all check typecheck test smoke run run-binary link clean distclean version

help:
	@printf '%s\n' \
	  'JOJO — Makefile 目标:' \
	  '  make install       装依赖 + 构建原生二进制 + 复制到 $(BINDIR)/jojo（终端可直接跑 jojo）' \
	  '  make deps          只安装依赖（含 devDependencies）并校验 esbuild 可用' \
	  '  make deps-check    打印依赖与环境状态（不安装）' \
	  '  make build         构建 dist/jojo.js（依赖缺失时自动先安装）' \
	  '  make binary        构建 dist/jojo 原生可执行文件、单文件 JS 与 release 压缩包' \
	  '  make all           等价于 make build binary' \
	  '  make typecheck     TypeScript 类型检查' \
	  '  make test          运行单元/交互测试' \
	  '  make check         typecheck + test' \
	  '  make smoke         tmux 端到端冒烟测试（原生二进制）' \
	  '  make run           运行 dist/jojo.js（可用 FILE=xxx.org）' \
	  '  make run-binary    构建并运行原生可执行文件' \
	  '  make link          把 dist/jojo.js 软链到 $(BINDIR)/jojo（开发用：改动即时生效，但依赖本仓库与 node_modules）' \
	  '  make clean         清理构建产物 dist/ release/ 与临时文件' \
	  '  make distclean     清理构建产物并删除 node_modules' \
	  '  make version       打印当前版本' \
	  '' \
	  '所有构建目标都会先确保依赖就绪；package.json 或 package-lock.json 变更后也会重装。'

# 工具存在性 + Node 版本前置检查（消息文本不要用半角逗号，会被 $(call) 切分）。
check_node = command -v "$(NODE)" >/dev/null 2>&1 || { echo "ERROR: 找不到 node（NODE=$(NODE)）。请先安装 Node.js >= $(MIN_NODE)，例如 pacman -S --needed nodejs npm"; exit 127; }; \
	"$(NODE)" -e 'const [M,m]=process.versions.node.split(".").map(Number),[N,p]="$(1)".split(".").map(Number);if(M<N||(M===N&&m<p)){console.error("ERROR: 需要 Node.js >= $(1)（当前 "+process.versions.node+"）— $(2)");process.exit(1);}'

require_npm = command -v "$(NPM)" >/dev/null 2>&1 || { echo "ERROR: 找不到 npm（NPM=$(NPM)）。请安装 npm，例如 pacman -S --needed npm"; exit 127; }

# 安装后校验：依赖目录齐全，且 esbuild 的原生二进制真的能跑
# （npm 的 install-scripts 策略会拦截 esbuild 的 postinstall）。
verify_deps = for p in $(REQUIRED_PACKAGES); do [ -d "node_modules/$$p" ] || { echo "ERROR: node_modules 中缺少依赖 $$p（安装不完整？）"; exit 1; }; done; "$(NODE)" -e 'import("esbuild").then(m=>m.transformSync("const x: number = 1",{loader:"ts"})).catch(()=>process.exit(1))' || { echo "ERROR: esbuild 无法执行（原生二进制缺失或被 npm install-scripts 策略拦截）。请执行: $(NPM) rebuild esbuild；必要时 $(NPM) install-scripts approve esbuild"; exit 1; }

deps:
	@$(call require_npm)
	@$(call check_node,$(MIN_NODE),npm 自身也需要 node 才能运行)
	$(NPM) install --include=dev || { echo "ERROR: $(NPM) install 失败（检查网络或 registry 配置）"; exit 1; }
	@$(call verify_deps)
	@touch $(DEPS_STAMP)
	@echo "deps=ok — 依赖安装完成（esbuild 及运行时依赖校验通过）"

# 用户级安装：装依赖 → 构建 SEA 原生二进制 → 复制到 PATH → 验证。
install: deps binary
	@mkdir -p "$(BINDIR)" || { echo "ERROR: 无法创建 $(BINDIR)"; exit 1; }
	@install -m 755 dist/jojo "$(BINDIR)/jojo" || { echo "ERROR: 复制到 $(BINDIR)/jojo 失败（权限不足？换用 BINDIR=... 或 sudo/pkexec）"; exit 1; }
	@ver=$$("$(BINDIR)/jojo" --version 2>&1) || { echo "ERROR: 安装后的 jojo 无法执行：$$ver"; exit 1; }; \
	echo "installed=$(BINDIR)/jojo ($$ver)"
	@case ":$$PATH:" in *":$(BINDIR):"*) \
		echo "path=ok — $(BINDIR) 已在 PATH 中，终端里直接执行 jojo 即可" ;; \
	* ) echo "WARN: $(BINDIR) 不在当前 PATH 中 — 请先加入（bash: export PATH=\"$(BINDIR):\$$PATH\"；fish: fish_add_path $(BINDIR)）" ;; esac

$(DEPS_STAMP): package.json $(LOCKFILE)
	@printf '==> 依赖未就绪（node_modules 缺失或依赖声明已变更）— 自动安装中…\n'
	@$(call require_npm)
	@$(call check_node,$(MIN_NODE),npm 自身也需要 node 才能运行)
	@$(NPM) install --include=dev || { echo "ERROR: $(NPM) install 失败（检查网络或 registry 配置）"; exit 1; }
	@$(call verify_deps)
	@touch $@
	@echo "deps=ok — 依赖安装完成（esbuild 及运行时依赖校验通过）"

deps-check:
	@printf 'node=%s (%s)  npm=%s\n' \
	  "$(shell command -v $(NODE) 2>/dev/null || echo MISSING)" \
	  "$(shell $(NODE) -v 2>/dev/null || echo '-')" \
	  "$(shell command -v $(NPM) 2>/dev/null || echo MISSING)"
	@if [ -f "$(DEPS_STAMP)" ]; then echo "deps=ready — 校验 $(REQUIRED_PACKAGES) 与 esbuild 原生二进制"; $(call verify_deps) && echo "deps=ok"; else echo "deps=missing — 运行 make deps（make install/build/binary/test 也会自动安装）"; fi

build: $(DEPS_STAMP)
	@$(call check_node,$(MIN_NODE),构建 dist/jojo.js 需要 node 运行 esbuild)
	$(NPM) run build

binary: $(DEPS_STAMP)
	@$(call check_node,$(MIN_NODE),构建原生可执行文件需要 node 运行 esbuild)
	@$(call check_node,$(MIN_NODE_SEA),SEA 无法生成 dist/jojo；可改为 make build 后用 node dist/jojo.js 运行，或直接执行 node scripts/build-binary.mjs 取得 dist/jojo-standalone.mjs（该脚本在 SEA 失败前已写出单文件包）)
	$(NPM) run build:binary

all: build binary

typecheck: $(DEPS_STAMP)
	@$(call check_node,$(MIN_NODE),类型检查需要 node 运行 tsc)
	$(NPM) run typecheck

test: $(DEPS_STAMP)
	@$(call check_node,$(MIN_NODE),测试需要 node 运行 tsx)
	$(NPM) test

check: typecheck test

smoke: all
	@command -v tmux >/dev/null 2>&1 || { echo "ERROR: make smoke 需要 tmux（pacman -S --needed tmux）"; exit 127; }
	$(NPM) run smoke

run: build
	$(NODE) dist/jojo.js $(FILE)

run-binary: binary
	./dist/jojo $(FILE)

link: build
	@mkdir -p "$(HOME)/.local/bin"
	@ln -sfn "$(CURDIR)/dist/jojo.js" "$(HOME)/.local/bin/jojo"
	@echo "已链接: $(HOME)/.local/bin/jojo -> $(CURDIR)/dist/jojo.js"
	@echo "确保 $(HOME)/.local/bin 在你的 PATH 中，然后即可直接运行 jojo"

version:
	@$(NODE) -e "console.log(JSON.parse(require('node:fs').readFileSync('package.json','utf8')).version)"

clean:
	rm -rf dist release tmp-org tmp-config tmp-long.org coverage .nyc_output

distclean: clean
	rm -rf node_modules
