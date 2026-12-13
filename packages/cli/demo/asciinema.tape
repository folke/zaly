Require asciinema

Hide
Type@1ms `SHELL=/bin/bash asciinema rec --quiet --overwrite --return --output-format asciicast-v2 ${ZALY_DEMO_IDLE_TIME_LIMIT:+--idle-time-limit "$ZALY_DEMO_IDLE_TIME_LIMIT"} --command "fish --no-config --private --interactive --init-command 'source packages/cli/demo/shell.fish'" $CAST`
Enter
