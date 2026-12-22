type ErrorObject = {
  instancePath: string
  schemaPath: string
  keyword: string
  params: Record<string, unknown>
  message?: string
}

/** The standalone AJV function contract, without compiler and schema-environment metadata. */
export type ValidateFunction<T> = {
  (input: unknown): input is T
  errors?: ErrorObject[] | null
}

export type ValidationError = ErrorObject & {
  severity: "error" | "warning"
  msg: string
}

export type ValidationResult<T> =
  | {
      result: T
      errors?: never
      warnings?: ValidationError[]
      error?: Error
    }
  | {
      result?: never
      errors: ValidationError[]
      error: Error
    }

export type Validator<T> = ((input: unknown) => T) & {
  is: (input: unknown) => input is T
  assert: (input: unknown) => asserts input is T
  validate: (input: unknown) => ValidationResult<T>
}

export function validator<T>(name: string, validate: ValidateFunction<T>): Validator<T> {
  const v = (input: unknown): ValidationResult<T> => {
    validate(input)
    const errors = toErrors(name, validate.errors ?? [])
    const valid = errors.every((error) => error.severity !== "error")
    return valid
      ? {
          error: errors.length ? toError(name, errors) : undefined,
          result: stripSchema(input) as T,
          warnings: errors.length ? errors : undefined,
        }
      : {
          error: toError(name, errors),
          errors,
        }
  }

  return Object.assign(
    (input: unknown) => {
      const result = v(input)
      if (result.error) throw result.error
      return result.result as T
    },
    {
      assert: (input: unknown): asserts input is T => {
        const result = v(input)
        if (result.error) throw result.error
      },
      is: (input: unknown): input is T => v(input).error === undefined,
      validate: v,
    }
  )
}

function stripSchema(input: unknown): unknown {
  if (input && typeof input === "object" && Object.hasOwn(input, "$schema")) {
    const { $schema: _, ...data } = input as Record<string, unknown>
    return data
  }
  return input
}

function toErrors(name: string, errors: ErrorObject[]): ValidationError[] {
  return errors.map((error) => {
    const path = [name, error.instancePath]
    if (error.keyword === "required") path.push(String(error.params.missingProperty))
    if (error.keyword === "additionalProperties") path.push(String(error.params.additionalProperty))
    const prop = path.join(".").replace(/\//g, ".").replace(/\.+/, ".")
    return {
      ...error,
      msg: `- \`${prop}\`: ${error.message ?? error.keyword}`,
      severity: error.keyword === "additionalProperties" ? "warning" : "error",
    }
  })
}

function toError(name: string, errors: ValidationError[]): Error {
  const warn = errors.every((error) => error.severity !== "error")
  const severity = (warn ? "warning" : "error") + (errors.length > 1 ? "s" : "")
  return new Error(
    `${name} validation ${severity}:\n${errors.map((error) => error.msg).join("\n")}`
  )
}
