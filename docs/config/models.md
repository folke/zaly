# Authentication and models

zaly separates the model you choose from the way you authenticate to its provider.
Available methods depend on the provider; not every provider supports every flow.

## API key

Run `/login`, choose a provider, and select API-key authentication when offered.
Alternatively, export a supported provider variable before starting zaly:

```sh
export OPENAI_API_KEY='your-api-key'
zaly
```

Common providers also recognize their configured variables, such as
`ANTHROPIC_API_KEY`. Zaly loads `.env` in its user configuration directory
(usually `~/.config/zaly/.env`), not in the working directory. To pass a variable
from that file to Bash and `!` commands, reference it explicitly in `bash.env`:

```json
{
  "bash": { "env": { "SEARCH_API_KEY": "$SEARCH_API_KEY" } }
}
```

Bash starts with the environment inherited when Zaly launched, then applies
user and trusted project `bash.env` settings. Keep secrets out of version control.

`--api-key` overrides credentials for the selected model, but command-line
arguments may be visible in shell history/process listings. Prefer interactive
login or environment-based configuration when that matters.

## Browser and device login

Providers with OAuth support can offer browser authorization, a device-code flow,
or both. `/login` lists the methods actually available. Complete the flow using
the URL/code shown by zaly. Tokens are stored locally and refreshed when supported.

## OpenAI Codex with a ChatGPT subscription

If your ChatGPT subscription includes Codex, choose **OpenAI Codex** to sign in
with your ChatGPT account. You don't need an OpenAI API key. The separate
**OpenAI** provider uses an API key and bills API usage separately from your
ChatGPT subscription.

1. Start zaly and run `/login`.
2. Choose **OpenAI Codex**, then follow the browser or device-code instructions.
   On a remote machine, choose device-code login if offered.
3. Run `/model` and choose a model from the **OpenAI Codex** (`openai-codex`) provider.

If you've already selected a Codex model, `/login --model` takes you directly to
its provider's login options. Signing in to another Codex client doesn't sign
you in to zaly.

Model availability and usage limits depend on your account and plan. If sign-in
succeeds but requests fail, check that you selected an **OpenAI Codex** model and
read the error for quota or model-access restrictions. See
[troubleshooting](../guide/troubleshooting.md) for more help.

## Credential precedence

For a selected model/provider, zaly tries:

1. An explicit model API-key override, such as `--api-key`.
2. A stored API key.
3. Stored OAuth credentials.
4. Provider-configured key resolution.
5. The provider's configured environment variables.

This means changing an environment variable may not replace a credential already
stored for that provider. Credential storage is in the user state directory's
`auth.json`; see [paths](../reference/paths.md). Never share that file.

## Configured secrets

`auth.json` is a managed credential store, not configuration: saved API keys and
OAuth credentials are used literally. Put environment references or secret-manager
commands in the provider's `apiKey` setting in `models.json`, not in `auth.json`.
Configured keys support `$VAR`, `${VAR}`, and an explicit leading `!` command such
as `!pass show services/example`. Search keys in `config.search.apiKey` use the
same resolution, but do not look up entries in the provider credential store.

For example, a provider entry in `models.json` can use a password manager:

```json
{
  "openai": {
    "apiKey": "!pass show services/openai"
  }
}
```

Search credentials belong in `config.json` or the backend's environment variables:

```json
{
  "search": {
    "provider": "auto",
    "apiKey": {
      "exa": "!pass show services/exa",
      "brave": "$BRAVE_SEARCH_KEY"
    }
  }
}
```

Secret-manager commands run locally with Zaly's privileges, outside the agent's
Bash tool permissions. Only configure commands you trust.

Expressions are resolved once when needed. A value returned by an environment
variable or command is literal; it is not expanded or executed again. Provider
listing can inspect a configured command without executing it. Missing variables
and failed commands are reported without printing the secret expression or output.

## Select and switch models

Use `/model` to choose a model, `/model --all` to include unauthenticated entries,
and `/model --refresh` to refresh provider model lists where supported. Switching
affects future requests, not a response already in flight.

At startup, use `zaly --model provider/model`. Bare startup prefers the resumed
session's model, then saved state, then the built-in fallback. `models.json` in
the user config directory is for model/provider overrides; it is not the credential store.

## Reasoning effort

Use `/reasoning` or `--reasoning` to choose reasoning effort. Available/effective
levels come from the provider/model's `reasoning_options` metadata, with explicit
provider quirks taking precedence. Unsupported choices are clamped to an available
level. On always-thinking models, `off` becomes the lowest supported effort;
otherwise it disables thinking. Missing API configuration leaves provider defaults
untouched. Older catalogs and custom models without this metadata remain supported.
Showing reasoning in the UI (the active `ui.views` entry's `reasoning` mode) is separate from selecting effort.

Check [CLI options](../reference/cli.md) for model-list filtering and startup flags.
