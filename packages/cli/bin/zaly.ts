#!/usr/bin/env -S bun --no-env-file run
import { main } from "../src/main.ts"

await main(process.argv.slice(2))
