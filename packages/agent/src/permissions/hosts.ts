const hostPort = /^(\[[^\]]+\]|[^:]+)(?::([0-9]+))?$/

export function fetchDestination(url: URL): string {
  const port = url.port || (url.protocol === "https:" ? "443" : "80")
  return `${url.hostname.replace(/\.$/, "")}:${port}`
}

export function validHostRule(pattern: string, deny: boolean): boolean {
  const match = hostPort.exec(pattern)
  if (!match || /\s/.test(pattern)) return false
  const host = match[1]!
  const port = match[2]
  if (port && (!/^[1-9]\d*$/.test(port) || Number(port) > 65_535)) return false
  if (host === "*") return !port || deny
  if (host.startsWith("[")) return URL.canParse(`http://${host}`) && !host.includes("%")
  const name = host.replace(/^\*\./, "")
  return (
    /^(?:[a-z\d-]+\.)*[a-z\d-]+$/i.test(name) &&
    ((name === "localhost" && host === name) || name.includes("."))
  )
}

export function validNetworkDestination(destination: string): boolean {
  return (
    !destination.includes("*") &&
    !!hostPort.exec(destination)?.[2] &&
    validHostRule(destination, false)
  )
}

export function matchesHost(destination: string, rule: string): boolean {
  const target = hostPort.exec(destination)
  const entry = hostPort.exec(rule.toLowerCase())
  if (!target || !entry || (entry[2] && target[2] !== entry[2])) return false
  const host = target[1]!.toLowerCase().replace(/\.$/, "")
  const pattern = entry[1]!
  if (pattern === "*") return true
  if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1))
  // Normalize IPv6 spelling in configured rules as URL does for destinations.
  return host === (pattern.startsWith("[") ? new URL(`http://${pattern}`).hostname : pattern)
}
