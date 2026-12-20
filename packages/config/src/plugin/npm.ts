import type { SpawnOpts } from "@zaly/shared/process"
import type { PluginManagerOpts } from "./manager.ts"
import type { PluginRef } from "./uri.ts"

import { spawnCmd, which } from "@zaly/shared/process"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { dirname, join } from "pathe"
import { Plugin, PluginStore } from "./manager.ts"

export type NpmOpts = SpawnOpts & {
  cwd?: string
  throw?: boolean
}

type NpmArgs = (string | undefined)[] | [...(string | undefined)[], NpmOpts]
export type PackageManager = "npm" | "yarn" | "pnpm" | "bun"
const pms = new Set(["npm", "yarn", "pnpm", "bun"])

async function versionOrder() {
  if (process.versions.bun) return Bun.semver.order
  const semver = await import("semver")
  return semver.compare
}

export async function compareVersions(a: string, b: string): Promise<number> {
  return (await versionOrder())(a, b)
}

export class Npm {
  constructor(
    public dir: string,
    public cmd = ["npm"],
    public opts: NpmOpts = {}
  ) {}

  get pm(): PackageManager {
    const cmd = this.cmd.map((c) => c.toLowerCase().replace(/\.(cmd|exe)$/, ""))
    for (const c of cmd) {
      if (pms.has(c)) return c as PackageManager
    }
    throw new Error(`Unknown package manager in command: ${this.cmd.join(" ")}`)
  }

  async run(...cmd: NpmArgs): Promise<string | undefined> {
    if (process.platform === "win32" && !process.versions.bun && this.cmd[0] === "npm") {
      const launcher = which("npm.cmd")
      if (launcher && !which("npm.exe")) {
        // Node cannot spawn a batch file directly. Run npm's JS entry point
        // without routing package specs or local paths through cmd.exe.
        const cli = join(dirname(launcher), "node_modules/npm/bin/npm-cli.js")
        if (existsSync(cli)) {
          return spawnCmd(
            process.execPath,
            cli,
            ...this.cmd.slice(1),
            { cwd: this.dir, ...this.opts },
            ...cmd
          )
        }
      }
    }
    return spawnCmd(...this.cmd, { cwd: this.dir, ...this.opts }, ...cmd)
  }

  async install(pkg: string | string[]) {
    const pkgs = Array.isArray(pkg) ? pkg : [pkg]
    await this.run(
      "install",
      "--ignore-scripts",
      this.pm === "bun" ? "--cwd" : "--prefix",
      this.dir,
      ...pkgs,
      { cwd: undefined }
    )
  }

  async version(name: string): Promise<string | undefined> {
    try {
      const pkg = JSON.parse(
        await readFile(join(this.dir, "node_modules", name, "package.json"), "utf8")
      )
      return pkg.version
    } catch {
      return undefined
    }
  }

  async latest(spec: string): Promise<string | undefined> {
    try {
      const v = await this.run(
        this.pm === "bun" ? "pm" : undefined,
        "view",
        spec,
        "version",
        "--json",
        { throw: false }
      )
      if (!v) return undefined
      const json = JSON.parse(v)
      const versions = (Array.isArray(json) ? json : [json]).filter((x) => typeof x === "string")
      if (versions.length === 0) return undefined
      if (versions.length === 1) return versions[0]
      const cmp = await versionOrder()
      versions.sort(cmp)
      return versions.at(-1)
    } catch {
      return undefined
    }
  }
}

export class NpmPlugin extends Plugin<"npm"> {
  #npm: Npm

  constructor(source: PluginRef<"npm">, opts: PluginManagerOpts) {
    super(source, opts)
    this.#npm = new Npm(source.store, opts.npm, { signal: opts.signal })
  }

  get spec(): string {
    return `${this.source.name}@${this.source.version ?? "latest"}`
  }

  async #latest(): Promise<string | undefined> {
    return await this.#npm.latest(this.spec)
  }

  async #version(): Promise<string | undefined> {
    return await this.#npm.version(this.source.name)
  }

  async install() {
    await this.#npm.install(this.spec)
  }

  async installed(): Promise<boolean> {
    const v = await this.#version()
    return v !== undefined
  }

  async hasUpdate(): Promise<boolean> {
    const v = await this.#version()
    if (!v) return true
    const latest = await this.#latest()
    if (!latest) throw new Error(`Could not check the latest version of ${this.spec}`)
    return latest !== v
  }

  async update(): Promise<boolean> {
    await this.install()
    return true
  }

  override async info() {
    return {
      ...(await super.info()),
      latest: await this.#latest(),
      version: await this.#version(),
    }
  }
}

export class NpmStore extends PluginStore<"npm"> {
  #npm: Npm

  constructor(store: string, opts: PluginManagerOpts) {
    super(store, opts)
    this.#npm = new Npm(store, opts.npm)
  }

  override async install(packs: Plugin<"npm">[]): Promise<void> {
    await this.#npm.install(packs.map((p) => (p as NpmPlugin).spec))
  }

  override async update(packs: Plugin<"npm">[]): Promise<void> {
    await this.install(packs)
  }
}
