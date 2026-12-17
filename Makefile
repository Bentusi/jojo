SHELL := /bin/sh
NODE  ?= node
NPM   ?= npm
FILE  ?=

.PHONY: help install deps build binary all check typecheck test smoke run run-binary link clean distclean version

help:
	@printf '%s\n' \
	  'JOJO — Makefile 目标:' \
	  '  make install       安装依赖（含 devDependencies）' \
	  '  make build         构建 dist/jojo.js（依赖 node_modules）' \
	  '  make binary        构建原生可执行文件 dist/jojo、单文件 JS 与 release 压缩包' \
	  '  make all           等价于 make build binary' \
	  '  make typecheck     TypeScript 类型检查' \
	  '  make test          运行单元/交互测试' \
	  '  make check         typecheck + test' \
	  '  make smoke         tmux 端到端冒烟测试（原生二进制）' \
	  '  make run           运行 dist/jojo.js（可用 FILE=xxx.org）' \
	  '  make run-binary    构建并运行原生可执行文件' \
	  '  make link          npm link，安装全局 jojo 命令' \
	  '  make clean         清理构建产物 dist/ release/ 与临时文件' \
	  '  make distclean     清理构建产物并删除 node_modules' \
	  '  make version       打印当前版本'

install:
	$(NPM) install --include=dev

deps: install

build:
	$(NPM) run build

binary:
	$(NPM) run build:binary

all: build binary

typecheck:
	$(NPM) run typecheck

test:
	$(NPM) test

check: typecheck test

smoke: all
	$(NPM) run smoke

run: build
	$(NODE) dist/jojo.js $(FILE)

run-binary: binary
	./dist/jojo $(FILE)

link:
	$(NPM) link

version:
	@$(NODE) -e "console.log(JSON.parse(require('node:fs').readFileSync('package.json','utf8')).version)"

clean:
	rm -rf dist release tmp-org tmp-config tmp-long.org coverage .nyc_output

distclean: clean
	rm -rf node_modules
