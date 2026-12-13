Source packages/cli/demo/settings.tape

Env CAST "docs/public/demos/quickstart.cast"
Env ZALY_DEMO_MAIN "packages/cli/demo/quickstart.ts"

Source packages/cli/demo/asciinema.tape

Sleep 600ms
Show

Type "zaly"
Sleep 300ms
Enter
Wait+Screen /openai\/gpt-9000/
Sleep 1s

Type@30ms "Fix the total calculation in @.demo/quickstart/price.ts and run the tests."
Sleep 600ms
Enter
Wait+Screen /return price \* quantity/
Sleep 250ms
Wait+Screen /Both tests pass/
Sleep 4s

Hide
Ctrl+\
Sleep 250ms
Type "/quit"
Enter
Sleep 1s
Ctrl+d
Sleep 500ms
