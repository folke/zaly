# Using Plugins

Plugins extend zaly with features such as new tools, commands, and interface
customizations. They run locally with zaly’s privileges, so only enable plugins
from sources you trust. To write your own, see [Building Plugins](./building-plugins.md).

## Install and manage packs

Install a pack to add plugins, skills, commands, or themes. Use `/packs` to browse,
install, remove, or update packs, or use `/install <source>` and `/update` as
shortcuts. `/install --project` and `/install --user` choose the scope. Pack
references are recorded under `packs` in config. In `/packs`, press **Tab** to toggle
a pack and **Enter** to choose its resources. The circle-marked **Project** and
**User** rows toggle all packs in that scope, without changing project trust.
**Alt+I** installs into the focused Project or User scope, including an empty
**No packs** row. **Alt+R** and **Alt+U** remove or update the focused pack.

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

Use the same [resource layout](../config/resources.md) as project and user
resources. Installing a pack and enabling its resources are separate. Use
`/resources` to choose which resources to load. Selections are saved in your user
config; resources from project packs start disabled.

Start with a project-local resource directory. Package and distribute it only
once its behavior and scope are clear.
