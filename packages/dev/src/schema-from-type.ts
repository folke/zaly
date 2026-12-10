import type { Config } from "ts-json-schema-generator"

import { closeDefaultApi, createGenerator } from "ts-json-schema-generator"

const config = JSON.parse(process.argv[2]!) as Config
try {
  const generator = createGenerator(config)
  try {
    process.stdout.write(JSON.stringify(generator.createSchema(config.type)))
  } finally {
    generator[Symbol.dispose]()
  }
} finally {
  closeDefaultApi()
}
