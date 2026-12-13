if test -z "$ZALY_DEMO_USE_INSTALLED"
    set -gx ZALY_ROOT ./.demo
    set -gx ZALY_FOOTER_CWD ~/demo
    set -gx ZALY_FOOTER_MODEL openai/gpt-9000
    if test -z "$ZALY_DEMO_MAIN"
        set -gx ZALY_DEMO_MAIN packages/cli/bin/zaly.ts
    end

    function zaly
        bun --no-env-file "$ZALY_DEMO_MAIN" --plugin packages/cli/demo/plugin.ts $argv (string split -n ' ' -- "$ZALY_ARGS")
    end
end

set -g fish_greeting
function fish_prompt
    set_color 7aa2f7
    printf '❯'
    set_color normal
    printf ' '
end

fish_config theme choose catppuccin-mocha
clear
