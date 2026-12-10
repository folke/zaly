# Using Plugins

Plugins extend zaly with features such as new tools, commands, and interface
customizations. They run locally with zaly’s privileges, so only enable plugins
from sources you trust. To write your own, see [Building Plugins](../reference/plugin-api.md).

## Install and manage plugins

`/install`, `/plugins`, and `/update` manage plugins. `/install --project` and
`/install --user` choose the scope. Plugin references are recorded in configuration;
resources can be enabled or filtered separately with `/resources`.

Supported reference forms include local paths, npm packages, and Git-based
references. zaly disables package lifecycle scripts when installing or updating
packs. If a plugin needs a build step, use a release that includes the built
files. Enabled plugins still run code locally, so review their source before
enabling them. Use `--no-plugins` or `--no-packs` to troubleshoot plugin and
resource-pack loading separately.

## Resource packs

A resource pack groups the standard `commands/`, `skills/`, `themes/`, and/or
`plugins/` directories for reuse. It can distribute prompts and themes without
requiring every user to copy files manually.

Use the same [resource layout](../configuration/resources.md) as project and user
resources. Installing a pack and enabling its resources are separate. Use
`/resources --plugin` to choose which resources to load. Selections are saved in
your user config; resources from project packs start disabled.

Start with a project-local resource directory. Package and distribute it only
once its behavior and scope are clear.
