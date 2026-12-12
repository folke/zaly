Source packages/cli/demo/settings.tape
Require zaly

Env CAST "docs/public/demos/print.cast"
Env ZALY_DEMO_USE_INSTALLED "1"
Env ZALY_DEMO_IDLE_TIME_LIMIT "1.5"

Source packages/cli/demo/asciinema.tape
Sleep 600ms
Show

Type@30ms `zaly -p "Write an iterative fibonacci function" --format rust`
Sleep 400ms
Enter
Wait+Screen /fn /
Wait+Screen /(?m)^❯ *$/
Sleep 2s

Hide
Ctrl+\
Sleep 250ms
Ctrl+d
Sleep 500ms
