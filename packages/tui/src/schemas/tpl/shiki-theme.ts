import { bundledThemesInfo } from "shiki/themes"

export const schema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  enum: bundledThemesInfo.map(({ id }) => id).toSorted(),
  type: "string",
}
