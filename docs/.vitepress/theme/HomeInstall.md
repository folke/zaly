<script setup>
import { useData } from "vitepress"
const { theme } = useData()
</script>

::: code-group

```sh [bun]
bun add -g @zaly/cli
```

```sh [npm]
npm install -g @zaly/cli
```

```sh [pnpm]
pnpm add -g @zaly/cli
```

:::

Then run `zaly` in your project. [Node.js {{ theme.runtime.node }}+ or Bun {{ theme.runtime.bun }}+ · Linux, macOS & Windows](/guide/)
