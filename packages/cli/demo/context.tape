Source packages/cli/demo/settings.tape

Env CAST "docs/public/demos/context.cast"
Env ZALY_ARGS "--session /home/folke/.local/share/zaly/sessions/+home+folke+projects+zaly/019e45c3-d436-7f1f-9649-f6bffe0e4054/session.jsonl --model openai-codex/gpt-6.2-sol"

Source packages/cli/demo/asciinema.tape

Sleep 600ms
Show

Type "zaly"
Sleep 300ms
Enter
Sleep 1s

Type "/context"
Sleep 300ms
Enter
Down 8
Sleep 2000ms

Hide
Ctrl+\
Sleep 250ms
Escape
Type "/quit"
Enter
Sleep 1s
Ctrl+d
Sleep 500ms
