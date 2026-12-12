#!/usr/bin/env bash

export PS1='\[\e[38;2;122;162;247m\]❯\[\e[0m\] '
export ZALY_ROOT=./.demo
export ZALY_FOOTER_CWD=~/demo
export ZALY_FOOTER_MODEL=openai/gpt-9000

clear

zaly() {
  bun --no-env-file "${ZALY_DEMO_MAIN:-packages/cli/bin/zaly.ts}" --plugin packages/cli/demo/plugin.ts "$@" $ZALY_ARGS
}
export -f zaly

bash --noprofile --norc -i
