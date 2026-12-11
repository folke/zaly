import { bundledLanguagesInfo } from "shiki/langs"

const languages: string[] = []
for (const { id, aliases } of bundledLanguagesInfo) {
  languages.push(id)
  if (aliases) languages.push(...aliases)
}

export const schema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  enum: languages.toSorted(),
  type: "string",
}
