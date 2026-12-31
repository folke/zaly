# Changelog

## [0.19.0](https://github.com/folke/zaly/compare/v0.18.0...v0.19.0) (2026-12-31)


### 🚀 Enhancements

* **cli:** proper syntax highligting for fetch() from raw.githubusercontent.comm ([6daed4e](https://github.com/folke/zaly/commit/6daed4ef100cd8be521f9e66f85c3262ea68d88a))
* **tui:** render Mermaid diagrams with lazy-loaded Pele ([ee7f290](https://github.com/folke/zaly/commit/ee7f2902ac32eedb22431248e8808d332bc5f626))

## [0.18.0](https://github.com/folke/zaly/compare/v0.17.0...v0.18.0) (2026-12-28)


### ⚠ BREAKING CHANGES

* **tui:** Inspection APIs are no longer exported from @zaly/tui. Import inspection helpers and types from @zaly/tui/style instead.
* **tui:** Import terminalHealth from @zaly/tui/health instead of @zaly/tui.
* **tui:** Import Shiki APIs from @zaly/tui/shiki instead of @zaly/tui. Pass a Theme or bundled Shiki theme name directly to codeToAnsi; shikiTheme and generated-palette inputs are no longer public APIs.
* **tui:** Editing, renderer, and query APIs now use dedicated TUI entry points, and completion modules use the new completion subpaths. Consumers must update imports.

### 🚀 Enhancements

* **tui:** add structured input documents ([e6460e3](https://github.com/folke/zaly/commit/e6460e33993f28820849354ad0f4d0eff4471eba))


### 🩹 Fixes

* **ai:** update OpenRouter app attribution ([a7c2b8c](https://github.com/folke/zaly/commit/a7c2b8cb81be163de9e82a5f4bd1e7a9f78c0fa1))
* **dev:** update packed smoke tests for TUI entry points ([c3f5ee7](https://github.com/folke/zaly/commit/c3f5ee7774ce8918b60a9078ac851cca5a5c3789))
* **models:** update models.dev catalog ([#131](https://github.com/folke/zaly/issues/131)) ([d5d2d58](https://github.com/folke/zaly/commit/d5d2d589d45696a388def13c550c07c1599fe5f2))
* **tui:** preserve append order for sticky stream entries ([2bf0b16](https://github.com/folke/zaly/commit/2bf0b16133e014f185462e78b3fb434df131ca10))


### 💅 Refactors

* **cli:** move startup diagnostics into debug utilities ([b352bbf](https://github.com/folke/zaly/commit/b352bbf356da543c20944fcb670abe04932375ce))
* **tui:** move terminal health to a dedicated entry point ([e4e9fe0](https://github.com/folke/zaly/commit/e4e9fe0a6e22ab21623ff9614737ff54c095070d))
* **tui:** reduce eager initialization dependencies ([3bf33c0](https://github.com/folke/zaly/commit/3bf33c0068c3f83cf66226a1a01adf2ceaeb47fb))
* **tui:** split editing and completion modules ([6d4b225](https://github.com/folke/zaly/commit/6d4b2256147587109f9a9d0dd1f384dfa841f655))
* **tui:** unify Shiki theme identity and caching ([68049eb](https://github.com/folke/zaly/commit/68049eb4a919d75449abdd6187ca0d4fc4938473))


### 📖 Documentation

* align guides and API reports with package entry points ([400940c](https://github.com/folke/zaly/commit/400940c05c88f60f685c3e973b06219094855167))

## [0.17.0](https://github.com/folke/zaly/compare/v0.16.2...v0.17.0) (2026-12-25)


### ⚠ BREAKING CHANGES

* **tui:** Input.state.value and Input.state.cursor are removed. Read input.text or input.buffer.text, use input.buffer.cursor, and edit through input or buffer methods. Initial value and cursor constructor options remain supported.

### 🚀 Enhancements

* **plugin:** add ui.execAction ([0cf7088](https://github.com/folke/zaly/commit/0cf70887a14eaaaaef35aae8a154550d6ca50432))
* **plugin:** expose Vim options through api.vim.opt ([d976d58](https://github.com/folke/zaly/commit/d976d58fc52b34ec0c2a20cf5e2ad36b366237d6))
* **tui:** add Alt-J/K line-moving extras ([8fbd344](https://github.com/folke/zaly/commit/8fbd34486b62d5b9de3848a867b541388e0ab514))
* **tui:** add app-wide Vim editing ([d12b041](https://github.com/folke/zaly/commit/d12b0414be2fba29d4071edcdd045d05103705fd))
* **tui:** add explicit Vim undo breakpoints ([062c96d](https://github.com/folke/zaly/commit/062c96d012b8976a4a126755dc7b56f1b3f84566))
* **tui:** add Neovim Normal editing shortcuts ([37adc21](https://github.com/folke/zaly/commit/37adc2133dfed58e378926f39c2ddfa35331b683))
* **tui:** add Neovim word-end and logical-line motions ([6bcbbff](https://github.com/folke/zaly/commit/6bcbbff110ca60d02faf4e8ba97e876ad7e99e67))
* **tui:** add view-local range highlights and yank flashes ([76fb68e](https://github.com/folke/zaly/commit/76fb68e836a3d641327548f3048982ade9d26632))
* **tui:** add Vim indentation, joins, and case operators ([71d759a](https://github.com/folke/zaly/commit/71d759a36f1b9899a6b10448d0fc704d762fd4b9))
* **tui:** expand pasted text with Vim fold bindings ([6b93a6e](https://github.com/folke/zaly/commit/6b93a6e0b5e96becbd1c8a7ac7c88c5ecb8d3881))
* **tui:** implement Neovim character replacement ([6a397e8](https://github.com/folke/zaly/commit/6a397e8cda72230eca7400afff9711e2e63796b0))
* **tui:** implement Neovim character-find motions ([0811890](https://github.com/folke/zaly/commit/0811890fc9e66a9cf11277471024ff6d7fcf9856))
* **tui:** implement Neovim paragraph motions and objects ([b25e51c](https://github.com/folke/zaly/commit/b25e51cfcab3541a0c867397bef65c1bdaaaed4f))
* **tui:** implement Neovim percent matching and line jumps ([901e1ff](https://github.com/folke/zaly/commit/901e1ffe38b38a35324fd0c0fac8880c22842fef))
* **tui:** implement Neovim sentence motions and text objects ([10f6335](https://github.com/folke/zaly/commit/10f63350411baa53a57eed089c92b80d248a74b7))
* **tui:** implement semantic Vim dot-repeat ([3bd9617](https://github.com/folke/zaly/commit/3bd961763a6fdea605ab337289430f46e0d24ebb))
* **tui:** refine Vim QOL extras ([1e44b59](https://github.com/folke/zaly/commit/1e44b5943e30afe250a71fb6b46f83b705de607a))
* **tui:** restore Vim Visual selections and swap endpoints ([9ecee90](https://github.com/folke/zaly/commit/9ecee90cfdb5a623bc4dd92b8d3897c7ba7729b5))
* **tui:** separate Vim builtins and QOL extras ([a5fe7ad](https://github.com/folke/zaly/commit/a5fe7ade6d5bd980d45e1aeae0a513fe067d0878))
* **tui:** support mode-aware action bindings ([3cd8e46](https://github.com/folke/zaly/commit/3cd8e468c7f69f25300c0d223767c0b6f8d30429))
* **tui:** unify live view and Vim editing policy ([20cf1f3](https://github.com/folke/zaly/commit/20cf1f3a99091f612bd9feda32eee2f14e9fa144))
* **vim:** add angle and combined text objects ([c4ca844](https://github.com/folke/zaly/commit/c4ca844d86ad564487f1e0ed846bb98b25247e0f))
* **vim:** keep the caret in place when yanking with extras ([5c30576](https://github.com/folke/zaly/commit/5c3057696001b9d6b395ffd3156c6298b41d9c34))
* **vim:** unify action mappings and native editing ([2d82e49](https://github.com/folke/zaly/commit/2d82e49bb739259fd8dd0b58471a5ea47303bef7))
* **vim:** unify options, config, and mapping lifetimes ([d53d691](https://github.com/folke/zaly/commit/d53d691598dadcf420687bd517f2400c7f42260d))


### 🩹 Fixes

* **cli:** centralize process error logging ([ae42322](https://github.com/folke/zaly/commit/ae423223a70b8b0a6f16546fd32af5230bbe0ece))
* **cli:** footer mode now uses correct style for operator pending mode ([07da6c5](https://github.com/folke/zaly/commit/07da6c5f34859206984fd571eec12faf13985e42))
* **dev:** generate pnpm workspace only while packing releases ([23bdc92](https://github.com/folke/zaly/commit/23bdc922a1baf8a473f3b1be4d0c915047057b7e))
* **tui:** always clear input on completing an action ([482754a](https://github.com/folke/zaly/commit/482754a425ae69d358c208626880dc183a49f919))
* **tui:** implement Neovim Visual delete and put behavior ([079a23f](https://github.com/folke/zaly/commit/079a23f98b2f9a4b84d8a2324381ffebcf596b9f))
* **tui:** keep aligned blank paste rows empty ([d68afd4](https://github.com/folke/zaly/commit/d68afd488e1d1e51b856a0075110240e22257aca))
* **tui:** match Neovim text-object selection semantics ([e445f63](https://github.com/folke/zaly/commit/e445f6366b2aa6a1a35f37697d013b658c3fe4b5))
* **tui:** match Neovim word and linewise boundaries ([00913ce](https://github.com/folke/zaly/commit/00913ce65ff50ba2103756096f156c3145790bf2))
* **tui:** preserve clipboard attachments in Vim puts ([94aa2eb](https://github.com/folke/zaly/commit/94aa2ebc26c6e3563a62d9e99053719de49fe731))
* **tui:** restore complete input drafts after pickers ([813fb77](https://github.com/folke/zaly/commit/813fb7764bb17d0821930c8385bfc378ed382957))
* **tui:** retain input history navigation in Vim mode ([3f98868](https://github.com/folke/zaly/commit/3f9886831eecc74940b8d22a90ca31b6075a9527))
* **tui:** route bound target actions before input controllers ([a2ecd51](https://github.com/folke/zaly/commit/a2ecd51cfba20ae5cdfc36d77b63e22d6558d65f))


### 💅 Refactors

* **tui:** implement Vim commands through shared API primitives ([a841431](https://github.com/folke/zaly/commit/a841431d577b9e9c0034754f579de81a4d323b57))
* **tui:** organize Vim as a top-level subsystem ([52068c0](https://github.com/folke/zaly/commit/52068c000cfec43bc9d23bf374d4e9e7b1bd08cc))
* **tui:** share target-aware clipboard and paste APIs ([1623a05](https://github.com/folke/zaly/commit/1623a05ba2faca8999f380b5c83fa324e1030e99))
* **vim:** separate clean and application defaults ([e115c5b](https://github.com/folke/zaly/commit/e115c5bf5c7400a94d1b22a7f151fa641129d3b0))
* **vim:** use lowercase option names consistently ([52cd332](https://github.com/folke/zaly/commit/52cd332c53ecf6766dbf11ad4b49497a67601ee2))


### ✅ Tests

* **tui:** add clean Neovim compatibility fixtures ([6f4444e](https://github.com/folke/zaly/commit/6f4444eeb1a6f84792f277adc7d2723cffa5a81a))

## [0.16.2](https://github.com/folke/zaly/compare/v0.16.1...v0.16.2) (2026-12-22)


### ✅ Tests

* fix tests ([8bb0453](https://github.com/folke/zaly/commit/8bb04535b105147fecf8ed94989ada2fc4d61668))

## [0.16.1](https://github.com/folke/zaly/compare/v0.16.0...v0.16.1) (2026-12-22)


### 🩹 Fixes

* **config:** improve validation diagnostics and isolate test settings ([dd404bc](https://github.com/folke/zaly/commit/dd404bc59bdba3d488db1d0858b864fbda9253d2))

## [0.16.0](https://github.com/folke/zaly/compare/v0.15.0...v0.16.0) (2026-12-21)


### ⚠ BREAKING CHANGES

* **tui:** Context-aware TextContent callbacks must return a string rather than a reactive accessor. Pass an existing accessor directly, or read reactive values inside the callback instead of returning a memo.
* **cli:** Use ui.views and ui.viewCycle to configure stream presentation instead of ui.mode, ui.reasoning and ui.collapsedTools. Plugin AppState.mode is replaced by AppState.view, and the app.widget-mode action is replaced by app.view.
* **tui:** better handling of multi notifications + replace functionality of existing notifications

### 🚀 Enhancements

* **cli:** add configurable stream views ([26d7bec](https://github.com/folke/zaly/commit/26d7beccbaebce7cd1f78fa178897222ef4d3bff))
* **cli:** allow configuring the default widget mode (compact, preview, full) ([4e7ec34](https://github.com/folke/zaly/commit/4e7ec34d0d1571cc030199e130e589cfd236337c))
* **plugin:** expose runtime stream views ([0f0e20f](https://github.com/folke/zaly/commit/0f0e20f4e6b1af0bfd272b5eb96c16814bcb29de))
* **tui:** add reactive stream groups ([12eff40](https://github.com/folke/zaly/commit/12eff4088ea41c5b7737ac83ff4c6fa720259dbb))
* **tui:** better handling of multi notifications + replace functionality of existing notifications ([cfff894](https://github.com/folke/zaly/commit/cfff894c436711d8c8d488dbcafdd4391af5d77a))


### 🩹 Fixes

* **agent:** treat `jsonPath:""` as not set for the `fetch` tool. Fixes [#140](https://github.com/folke/zaly/issues/140) ([d7b8e78](https://github.com/folke/zaly/commit/d7b8e78550bd7bf33a86758d7ca813aca91794be))
* **tui:** anchor IME candidates to the focused input cursor ([6393b28](https://github.com/folke/zaly/commit/6393b2804cd0a782c981165c9d2afc93b11a38f7)), refs [#138](https://github.com/folke/zaly/issues/138)


### 💅 Refactors

* **config:** ui.mode -&gt; ui.renderer, --mode -&gt; --renderer (backward compatible) ([21863aa](https://github.com/folke/zaly/commit/21863aa100c1d2685fe9a7ead52d8063c62bc460))
* **tui:** simplify context-aware text content ([0eb7407](https://github.com/folke/zaly/commit/0eb74076e7f367acaac12bc38a2c2b8e1c17c95b))

## [0.15.0](https://github.com/folke/zaly/compare/v0.14.0...v0.15.0) (2026-12-20)


### ⚠ BREAKING CHANGES

* **agent:** The strict preset is removed. Saved strict configurations migrate to readonly with a warning, allowing reads except protected credentials and explicit denies while writes still require approval. The CLI no longer accepts --permission strict, and ShellPolicy no longer exposes allowRead or readAll.
* **agent:** Linux Bash write-deny rules only protect paths that exist when the sandbox is prepared. Missing denied paths can be created and modified during that invocation when their parent is writable; later invocations protect them once they exist.

### 🚀 Enhancements

* **agent:** allow shared temporary files in permissive mode ([f28c305](https://github.com/folke/zaly/commit/f28c305cbb471ef67e97771429393b4b339d60ea))
* **agent:** simplify read permissions and remove strict preset ([6e7cdcd](https://github.com/folke/zaly/commit/6e7cdcd3073b35ebdbfd22f2cd26e80387912fbe))


### 🩹 Fixes

* **agent:** avoid sandbox stubs for missing write-denied paths ([95ad8c9](https://github.com/folke/zaly/commit/95ad8c9f421203b0fb358fda84e18220066f43b7))
* **cli:** preserve defaults for partial tool widget overrides ([e448eba](https://github.com/folke/zaly/commit/e448eba4a424c98e95939a2b1a9205f884b6d550))


### ✅ Tests

* **agent:** avoid system ripgrep dependency in sandbox profiles ([e6d045b](https://github.com/folke/zaly/commit/e6d045b4e7a9b6f36f8cb36f5120be0431b508a6))

## [0.14.0](https://github.com/folke/zaly/compare/v0.13.0...v0.14.0) (2026-12-20)


### 🚀 Enhancements

* **agent:** limit and sort task listings ([debaa73](https://github.com/folke/zaly/commit/debaa734419fd076041b4c35a052d7d62aa1a953))
* **cli:** cache automatic Zaly and pack update checks ([1cb35d8](https://github.com/folke/zaly/commit/1cb35d813981fac6493d0d155550099780e43a5d))
* **cli:** suspend to the shell with Ctrl-Z ([e8fd73f](https://github.com/folke/zaly/commit/e8fd73f96b82e622414f47ed74b4a7a7282cf950))
* **tui:** add input undo and redo ([c29267d](https://github.com/folke/zaly/commit/c29267d0de1020356ee2746bc2210e088b0df1af))


### 🩹 Fixes

* **agent:** allow approved project configuration writes ([5882b88](https://github.com/folke/zaly/commit/5882b880473b7e6638171d6472567c68d8f38cbe))
* **agent:** allow tool caches in permissive sandboxes ([4fc1f80](https://github.com/folke/zaly/commit/4fc1f80994d7a025d9c80bd06d10ce8ad7312490))
* **agent:** allow Unix sockets in sandboxed commands ([702df70](https://github.com/folke/zaly/commit/702df7087ff86df9df2da7de6b641c129baf24a9))
* **agent:** group sandbox violations by operation and directory ([db4e2a0](https://github.com/folke/zaly/commit/db4e2a0529d3155c6a5f05022764f38b2685497e))
* **agent:** notify swarm parents when children stop ([756b29d](https://github.com/folke/zaly/commit/756b29d01695cacd0220ab043fbdef44cb9a3a73))


### 🤖 CI

* added issue/pr templates ([49a7001](https://github.com/folke/zaly/commit/49a70013f1a2a4834587e5396d728db2db95e014))

## [0.13.0](https://github.com/folke/zaly/compare/v0.12.0...v0.13.0) (2026-12-20)


### 🚀 Enhancements

* **ai:** send native mid-conversation system messages to Anthropic ([06da1c7](https://github.com/folke/zaly/commit/06da1c7a5dbc122bb61a1a11630c4cb529745dac))


### 🩹 Fixes

* **agent:** authorize background calls with current permission policy ([eba0cb8](https://github.com/folke/zaly/commit/eba0cb8d9313d308659864ba1aef224a26155d23))
* **ai:** drop Anthropic thinking blocks bound to a changed prefix ([f6e9a40](https://github.com/folke/zaly/commit/f6e9a404a10afafc371cefb9fa3dcb2e4ebd3fdb))
* **ai:** preserve attachments in system and background messages ([d0854ab](https://github.com/folke/zaly/commit/d0854abc56f49c2a2fb938e0624046bbfe1a384f))


### 🎨 Styles

* bun z fmt ([53a4b08](https://github.com/folke/zaly/commit/53a4b08b0f35c2945491a40d0aa95343ca4dbd37))

## [0.12.0](https://github.com/folke/zaly/compare/v0.11.0...v0.12.0) (2026-12-19)


### 🚀 Enhancements

* **cli:** render full tool output without preview limits ([490f372](https://github.com/folke/zaly/commit/490f37227696c7c342404ed2d86f868cf01f9045))


### 🩹 Fixes

* **cli:** register MCP tools for parsing and task execution ([fefc4b5](https://github.com/folke/zaly/commit/fefc4b546266cdf88ad496a60aacf067ba4895d5))
* **cli:** separate collapsed tool content from global join spacing ([ab96582](https://github.com/folke/zaly/commit/ab9658253ab26db94d8c64f741c410e89668c9e2))


### 📖 Documentation

* better settings docs ([55677a4](https://github.com/folke/zaly/commit/55677a4f78fe8c424ac9fe5e63bb82f5a5b96065))
* quickstart mp4 ([6f332d0](https://github.com/folke/zaly/commit/6f332d036e81aaef4540088e4fc68cb95c671f49))

## [0.11.0](https://github.com/folke/zaly/compare/v0.10.0...v0.11.0) (2026-12-19)


### ⚠ BREAKING CHANGES

* **config:** ResourceFilter now uses separate ordered rule arrays for plugins, skills, commands, and themes, plus nested mcp.servers and mcp.tools selections. MCP tool rules match callable namespace.functionName actions. ResourceMatcher now matches category-relative names rather than full resource paths. Migration is best-effort and handles only category-prefixed filesystem rules and bare category names; broad or cross-category patterns require manual adjustment. MCP configuration is unreleased and has no migration.
* **auth:** Stored API keys are now literal credentials rather than env/bash expressions. Remove AuthManager.getSecret and replace loadSearch auth options with secret resolver options; configure search credentials in config or environment variables.

### 🚀 Enhancements

* **agent:** enforce MCP action permissions ([fcf87ad](https://github.com/folke/zaly/commit/fcf87ad4fe0de0c0e5b14f68d2cbf17b28bb808e))
* **ai:** add MCP connections and tool catalogs ([121f1e7](https://github.com/folke/zaly/commit/121f1e74bcc0d9eea8fcc880d0c8e1df4934f56e))
* apply project trust across settings and resources ([b3fd207](https://github.com/folke/zaly/commit/b3fd2070da1bdc70d43612f0749538c79d999217))
* **cli:** add bulk MCP tool hint toggles ([d1631fd](https://github.com/folke/zaly/commit/d1631fd2102691f9fe39050acc0b5e8cb8c6fa3f))
* **cli:** expose MCP code mode and server picker ([86a1f56](https://github.com/folke/zaly/commit/86a1f568ab04cdfbce7b51c5d518375d66fb96c4))
* **cli:** rename the pack manager to /packs ([c417cc8](https://github.com/folke/zaly/commit/c417cc88f6a88583cb9d39b2ee4705178051c886))
* **cli:** unify pack and MCP resource management ([a159675](https://github.com/folke/zaly/commit/a159675240bfb09c830614a844b460e700a864a7))
* **config:** separate project trust from resource selection ([3362acb](https://github.com/folke/zaly/commit/3362acb33e336d4807f2941f6cb3146c4140a031))
* **config:** support MCP server definitions ([57dabb3](https://github.com/folke/zaly/commit/57dabb38ee95f31ba05c1e321dc046ab16b359b3))
* **mcp:** enable servers by default ([66099d4](https://github.com/folke/zaly/commit/66099d446ee0f5cba53c30e12e006c38aed2f5bd))
* **mcp:** render tool output in dedicated widgets ([842c0ec](https://github.com/folke/zaly/commit/842c0ec51ef56ab143cd296cc698110055bcb9dd))
* **mcp:** simplify tool results and inspection output ([fccf7a8](https://github.com/folke/zaly/commit/fccf7a858e4506f9ddca5d7c9c9bd4916b1a4b6a))
* **mcp:** support browser OAuth sign-in ([586db25](https://github.com/folke/zaly/commit/586db256980d109b154e2c28597beb9e69ff4c1e))
* **mcp:** support OAuth client metadata documents ([f75dead](https://github.com/folke/zaly/commit/f75deaddf46077369fc3c44fccc992fe9468db62))
* **mcp:** support plugin server registrations ([1b1b0ad](https://github.com/folke/zaly/commit/1b1b0ad8d28a3133ba98532281841441f6389881))
* **shared:** add QuickJS bindings and BM25 scoring ([22f3cd9](https://github.com/folke/zaly/commit/22f3cd9686f84157376e7a35cc90ffbe3d157384))
* **shared:** capture typed QuickJS console output ([18b7fa6](https://github.com/folke/zaly/commit/18b7fa6cf1a3b65c5eb5b127d099998f1561a925))
* **tui:** support cancellation in confirmation dialogs ([471b573](https://github.com/folke/zaly/commit/471b573cfbf5b0098ce2ba5d6e3fe4e5babe96fc))


### 🩹 Fixes

* **cli:** preserve whitespace in slash command highlighting ([d512912](https://github.com/folke/zaly/commit/d5129129a23629948f912ba756cd76eb62f7095d))
* **config:** match parent folders in resource rules ([0f4b0ab](https://github.com/folke/zaly/commit/0f4b0ab4c26e9decc617f4a88912b364f5e2cc79))
* **config:** refresh project config when trust changes ([b7eefb7](https://github.com/folke/zaly/commit/b7eefb7253129e5b54e873c40261fc13bbc1a2fa))
* **mcp:** match the Bash default timeout ([56d5759](https://github.com/folke/zaly/commit/56d575991a8cffa6bb2815737619e31e2cc0c7d2))
* **mcp:** preserve console output when scripts fail ([f0643ad](https://github.com/folke/zaly/commit/f0643adb19c95d2896639d2c5717ecea15ad026a))
* **mcp:** support larger media replies in code mode ([e914801](https://github.com/folke/zaly/commit/e9148012865c8b1c91200c9d360860ea1245e4d6))
* **mcp:** warm connections without blocking interactive prompts ([6609aa2](https://github.com/folke/zaly/commit/6609aa28f8a4acddb3c40aaa52d8514606906aaa))
* **models:** update models.dev catalog ([#119](https://github.com/folke/zaly/issues/119)) ([ae9ca19](https://github.com/folke/zaly/commit/ae9ca1988797869c3c9f487a07e3feb731ec6dea))
* **shared:** sort JSON keys with schema first ([61fe503](https://github.com/folke/zaly/commit/61fe5039ee1297931120b3f665717621b88c61c8))
* **tui:** slow down terminal progress interval ([e4494e2](https://github.com/folke/zaly/commit/e4494e23c02d6b4b80d9a6720af0237dabff19cc))


### 🔥 Performance

* **mcp:** defer client and OAuth imports until needed ([8c7c4e0](https://github.com/folke/zaly/commit/8c7c4e01262c9e05553ad3e916a57be1a60d1197))


### 💅 Refactors

* **agent:** shorten agent and environment prompts ([1dc131a](https://github.com/folke/zaly/commit/1dc131a172614c4f169ec498f4941b121426339b))
* **agent:** shorten Bash description guidance ([05b2140](https://github.com/folke/zaly/commit/05b214080896f4fadfeb3edecfec29b0baeb9bb6))
* **auth:** separate secret storage and resolution ([00b9dad](https://github.com/folke/zaly/commit/00b9dadc29c0c92f886f54742674a79ccc383875))
* **config:** split resource filters into ordered category rules ([4c0b561](https://github.com/folke/zaly/commit/4c0b561329305f764266e4d067e5d42dad858c59))


### 📖 Documentation

* highlight MCP Code Mode and native terminal UI ([e201d99](https://github.com/folke/zaly/commit/e201d99ad41574e91dabb9b836f46ca65350469c))
* sync plugin API and code widget references ([0873795](https://github.com/folke/zaly/commit/08737956bacc987ed04e77082908d08b8424a59d))


### ✅ Tests

* **ai:** avoid volatile model ID in session header checks ([b71519d](https://github.com/folke/zaly/commit/b71519db3fdd17442b8497c21a1f5d0b0b62c9ce))
* **cli:** allow CI headroom for MCP runtime integration ([4959128](https://github.com/folke/zaly/commit/49591283335ddafd060826c3195e346a7cb0b0cf))

## [0.10.0](https://github.com/folke/zaly/compare/v0.9.0...v0.10.0) (2026-12-16)


### ⚠ BREAKING CHANGES

* **tui:** unify stream entries and lazy session replay
* **agent:** make session node lookup synchronous
* **tui:** Use @zaly/tui/widgets/image instead of the removed @zaly/tui/image subpath.

### 🚀 Enhancements

* **ai:** added support for gpt-6.3-astra ([24c7d6d](https://github.com/folke/zaly/commit/24c7d6d8adaf8fa8f4f037ce1716bc4b4f1de2d1))
* **cli:** add clipboard and runtime health checks ([8d22666](https://github.com/folke/zaly/commit/8d226669b2bca7f6d9c7361f1358cc5c56549ede))
* **cli:** add config info system prompt ([bd00782](https://github.com/folke/zaly/commit/bd00782be028d44d8a451105db7083a0048015bc))
* **cli:** add Doctor command and plugin health checks ([6cfd437](https://github.com/folke/zaly/commit/6cfd4374cc92c8d07845ffd9c10df7cb26c055ab))
* **cli:** add session header with setup hints and tips ([47f04a5](https://github.com/folke/zaly/commit/47f04a548bb556baa3efca0364328d14d58b9a0e))
* **cli:** bash health check ([499c835](https://github.com/folke/zaly/commit/499c835fdc498aa9dd03d68f85d2fe52b8519113))
* **cli:** bash tool renderer improvements ([4f1623f](https://github.com/folke/zaly/commit/4f1623f98f0c6a0b1665fd06085436412cd365af))
* **cli:** bash widget now streams the incoming bash command live ([16e29f1](https://github.com/folke/zaly/commit/16e29f1cfc5dc13a9984ed7441d79ac8925adc9a))
* **cli:** diagnose terminal capabilities in Doctor ([2f7bbc2](https://github.com/folke/zaly/commit/2f7bbc2fd3dbb3a8819e4f6d05cc76206201abdd))
* **cli:** edit|write tool now show incremental incoming bytes when still streaming ([5514e7a](https://github.com/folke/zaly/commit/5514e7af0a4ee7d0920863477d12ae451153e4fe))
* **cli:** revive live transcript widgets with compact spacing ([575cf23](https://github.com/folke/zaly/commit/575cf23eba2962ffbe1aa42b5fc3aca0ac437ca1))
* **cli:** sandbox health checks ([f15702f](https://github.com/folke/zaly/commit/f15702faec662094841692570a4c68acca0cedb6))
* **cli:** support configurable session headers ([9a3c9ee](https://github.com/folke/zaly/commit/9a3c9ee602d92fb22b4a289d4670ded2ca3626ef))
* **cli:** toggle compact and preview widget modes ([2bde455](https://github.com/folke/zaly/commit/2bde455878ac13ce2421dc037702e48dacccefaf))
* **plugin:** expose live app state and startup milestones ([388074a](https://github.com/folke/zaly/commit/388074a0bc8193bf19a18813a17cf7f5d63563e4))
* **tui:** add row separators in tables when any row has multiple lines ([371f351](https://github.com/folke/zaly/commit/371f351a6c8b62f60aed46f97ee6796fc611989d))
* **tui:** add which-key widget and custom alert titles ([327f36c](https://github.com/folke/zaly/commit/327f36c835f2cf117f4d133c85d8db74d5e9420a))
* **tui:** lazily render fullscreen session history ([eaad934](https://github.com/folke/zaly/commit/eaad93463d1078408cc33fdce8d315bfad77df3c))
* **tui:** revive fullscreen history widgets in the viewport ([d084828](https://github.com/folke/zaly/commit/d084828d6ca34710729663ade5fb5df9e3302618))
* **tui:** support styled notification content ([cb55a29](https://github.com/folke/zaly/commit/cb55a29ab506dc95ef15cb9492f23cb29484d415))


### 🩹 Fixes

* **agent:** top searching .agents, .zaly at git boundary or cwd ([3fac388](https://github.com/folke/zaly/commit/3fac3883ca7e76e0ef5d309b9369afcd3a4abe43))
* **cli:** adapt welcome shortcuts to terminal width ([99e3743](https://github.com/folke/zaly/commit/99e37434e14d13a9ed4d4de2710fa7ea0c4ea642))
* **cli:** compact calls for bash ([77996c3](https://github.com/folke/zaly/commit/77996c3b9a0d48cf726d323407c681d7b3b7d611))
* **dev:** allow pnpm release packing in Bun workspace ([bbb0d20](https://github.com/folke/zaly/commit/bbb0d2045781cde9797de29fcb80a82af936143b))
* **docs:** start below-the-fold demos when visible ([04f2250](https://github.com/folke/zaly/commit/04f22505ad96523a6265dc94f44a0c41c29831f5))
* **tui:** accept shifted punctuation in key bindings ([df3f1a6](https://github.com/folke/zaly/commit/df3f1a646f84658e88d395431be975a80fd99bbe))
* **tui:** avoid redundant paints during half-page scrolling ([817c3a5](https://github.com/folke/zaly/commit/817c3a5285320526b5edceac8c70fbdc1f378a42))
* **tui:** clip non-inline Kitty images and honor terminal quirks ([a51a567](https://github.com/folke/zaly/commit/a51a5679d08368eda569941e82a6dde17351b08e))
* **tui:** constrain fit row layout to available width ([0316e07](https://github.com/folke/zaly/commit/0316e075523df0c79a89966f9968208654f7f739))
* **tui:** isolate throwing stream widget factories ([aaceff6](https://github.com/folke/zaly/commit/aaceff6424fd0d9def343dc25869a55b2d5de0c1))
* **tui:** move inside the stream area when issueing a terminal scroll (fixes zellij issue) ([2268e85](https://github.com/folke/zaly/commit/2268e85325e06c0085ca1f83a9b7d5f8cba2ad55))
* **tui:** preserve viewport anchor at entry start ([555e7ea](https://github.com/folke/zaly/commit/555e7ea2f88285ffd9bf2bdd158ed107fa905c0c))
* **tui:** release fullscreen entries past unloaded history ([893a032](https://github.com/folke/zaly/commit/893a032786080f16a851d654ba130bbd9706c060))
* **tui:** request extended keys in tmux ([a26f0da](https://github.com/folke/zaly/commit/a26f0da8cda9d9fb32d0f1140ef548f965514add))


### 🔥 Performance

* **agent:** make session node lookup synchronous ([eefca9c](https://github.com/folke/zaly/commit/eefca9c88796ca04c14678fd4b8f798df583099b))
* **cli:** prioritize replay tail paint during startup ([1009e41](https://github.com/folke/zaly/commit/1009e41bdf7f983425299106e16bf052f44a09cd))
* **config:** don't import barrels from other modules ([4de2713](https://github.com/folke/zaly/commit/4de2713b26e441b45a26676547673364ec8b94c4))


### 💅 Refactors

* **agent:** clarify lazy sandbox health call ([e367512](https://github.com/folke/zaly/commit/e36751293c3413bb0458a5f0242f5861faff3cdd))
* **tui:** remove unused renderer node traversal ([27179a3](https://github.com/folke/zaly/commit/27179a30ff652957fae0074f5849a0e943275d29))
* **tui:** retain indexed stream entries by node ID ([9a040a7](https://github.com/folke/zaly/commit/9a040a786cc8cbe0df3a351fa908903b3fcf2d1e))
* **tui:** track non-inline images in retained stream entries ([3df189b](https://github.com/folke/zaly/commit/3df189bba838aaa6eddbbf9bc29039a7ea5ec6f8))
* **tui:** unify stream entries and lazy session replay ([6506546](https://github.com/folke/zaly/commit/65065463bd034ed6b0baf3297e2c7c189c877020))


### 🎨 Styles

* **tui:** log levels for tui terminal health checks ([1f1f5c4](https://github.com/folke/zaly/commit/1f1f5c47e219fdc3e01d8a0ad6dbb65402bdaf60))


### 📖 Documentation

* api exports ([866f85d](https://github.com/folke/zaly/commit/866f85dd988bbfcd57291400fd042bf5894e6ef9))
* refresh quickstart recording ([d18c4a9](https://github.com/folke/zaly/commit/d18c4a9f1ec27125925908e936fea36793a16eb9))
* **tui:** refresh export reports ([2ec714f](https://github.com/folke/zaly/commit/2ec714f261a51ccea579c664d85507b1dea8f9c6))
* **tui:** refresh public API reports ([efd365f](https://github.com/folke/zaly/commit/efd365fa745aa7b77023d7eea1872649dbe133b8))
* update terminals on homepage ([6e3893f](https://github.com/folke/zaly/commit/6e3893f8398e33e2d6ee8a661f0d05d582a1afe4))
* windows is supported ([2ba9a7b](https://github.com/folke/zaly/commit/2ba9a7b9b8c3e07a55f93a2f26f4eb4c5fcc14db))


### ✅ Tests

* **dev:** expect pnpm package manager override ([a3fb8d4](https://github.com/folke/zaly/commit/a3fb8d47dc40ee6f4a52af8648d3d30301cfcf0a))

## [0.9.0](https://github.com/folke/zaly/compare/v0.8.0...v0.9.0) (2026-12-13)


### 🚀 Enhancements

* **agent:** scope Bash approvals through permission manager ([f9d757f](https://github.com/folke/zaly/commit/f9d757f3460de5a9c25c87a55643c578efe60673))
* **cli:** show used config files in --print-config ([5395d6a](https://github.com/folke/zaly/commit/5395d6a747c5dff1b51399d7a6138f5b96608ad4))
* **tui:** also map alt+v to paste for terminals that swallow ctrl+v ([cbbc44d](https://github.com/folke/zaly/commit/cbbc44d805e3c37a0d69a2c3743641b36e86d7a7))


### 🩹 Fixes

* **cli:** preserve OAuth URLs when opening Windows browsers ([6933a78](https://github.com/folke/zaly/commit/6933a786cefdec1d14553c729c632490887f080e))
* improve Windows runtime and test compatibility ([5169c73](https://github.com/folke/zaly/commit/5169c73a7f195fbf38841a65b8689bbe47eb4b0f))
* **tui:** allow builds without a Tokyo Night checkout ([019e344](https://github.com/folke/zaly/commit/019e344f16ad9b18c99c9033ea85320e6fd69190))
* **tui:** normalize pasted newlines and support Ctrl+J ([d4d742a](https://github.com/folke/zaly/commit/d4d742ac35d3aea4be986bd2fa528f5363314ca8))
* **tui:** read Windows clipboard images as PNG ([86d41cc](https://github.com/folke/zaly/commit/86d41ccf3c0dc31395b395a4b0f214bb0a67e708))


### 🔥 Performance

* **cli:** --print-config uses inspect() instead of shiki ([86548f8](https://github.com/folke/zaly/commit/86548f8bbee4ad844fa76d5884f2cf3d23a342a6))


### 🎨 Styles

* format ([a10156d](https://github.com/folke/zaly/commit/a10156d68e02c258687659f66bbf80e5efa50965))


### 📖 Documentation

* added animated svg to readme ([fe47813](https://github.com/folke/zaly/commit/fe478130c07b013aec69b1c269720910068f5fb9))
* better readme ([b5f8cb3](https://github.com/folke/zaly/commit/b5f8cb348e8ce76396e5aafa17ac7d350c45ce70))
* readme again ([1cce6dd](https://github.com/folke/zaly/commit/1cce6ddd8a577bdc22ec2071909b576d294d406b))
* regen ([6045929](https://github.com/folke/zaly/commit/6045929d21bcb845d9f325ac62c35cc6cf258f05))
* streamline onboarding and config navigation ([56a98a3](https://github.com/folke/zaly/commit/56a98a31819098bb3eb1c06df0c2bfc3e296e36f))
* update ([408515a](https://github.com/folke/zaly/commit/408515ab551fa3f0c68aa73c64162795c9633799))
* update supported terminal section ([0fae053](https://github.com/folke/zaly/commit/0fae053f35961809e00e6ef0aff9cf0190d305e5))
* updated main readme ([d2f5b96](https://github.com/folke/zaly/commit/d2f5b96a533883d7bf062da3381eab4e8b9cba15))
* updated readme ([b7f1299](https://github.com/folke/zaly/commit/b7f12997e84d8832c89405e55f0ed65c95c21519))


### ✅ Tests

* bump timeout for schema gen tests ([83bbbcd](https://github.com/folke/zaly/commit/83bbbcd9b79b385791154c24355239c86cd82257))
* fix inspect tests ([6efb23c](https://github.com/folke/zaly/commit/6efb23caf75d2abc7ee3eec9f1c0cb730d8aa437))

## [0.8.0](https://github.com/folke/zaly/compare/v0.7.0...v0.8.0) (2026-12-13)


### 🚀 Enhancements

* **agent:** bundle version-matched documentation ([f3fc398](https://github.com/folke/zaly/commit/f3fc398207df7a9b5cdcfc5fbb059c2f5454aa19))
* **cli:** allow passing an extra plugin to load with --plugin ([26f4b24](https://github.com/folke/zaly/commit/26f4b24baac9ae9626f2119e0a964128c57f2735))
* **config:** publish JSON schemas and add file metadata ([c04003e](https://github.com/folke/zaly/commit/c04003e1edacef545218b4beff070143b5f1bf94))
* **tui:** added responsive() widget, reactive on render layout ([ac64b4c](https://github.com/folke/zaly/commit/ac64b4c0bfac15126c59a502d754188c175899bc))
* **tui:** reactive Node.renderHeight ([62e2b97](https://github.com/folke/zaly/commit/62e2b971314bac9ad19dca0da0170ee00865f6b6))


### 🩹 Fixes

* **agent:** respect model changes before proactive compaction ([5f9421c](https://github.com/folke/zaly/commit/5f9421c7e9c570c786b76f0ba8ffe02e3f08953b))
* **agent:** trim trailing newlines of command templates ([8bd72b2](https://github.com/folke/zaly/commit/8bd72b2a3420a37b0dd9a9250849cd22c3eb6514))
* **tui:** account for footer in maxHeight for select() ([09aa0d8](https://github.com/folke/zaly/commit/09aa0d8075df777bdd389fa0e49605617b6320c7))
* **tui:** picker now honors maxHeight ([5a1fb5b](https://github.com/folke/zaly/commit/5a1fb5bb9f7e55ece470582e50f7b043ff1081c9))


### 📖 Documentation

* added bun test --parallel as a fast option to AGENTS.md ([17ad958](https://github.com/folke/zaly/commit/17ad9586d6f53d4f1dd3534e469011eafc0a62ae))
* fonts ([949d0c2](https://github.com/folke/zaly/commit/949d0c269d041769f1eb407dfb308a919a0510f3))
* gen docs ([40c4399](https://github.com/folke/zaly/commit/40c4399f5314ea7c8af5adb1e2e5a9f84edf6f1b))
* refresh homepage and terminal demos ([2913e8d](https://github.com/folke/zaly/commit/2913e8d3bf94cf417a5380a71eb33b7681fcda25))
* reorganize plugin guides and generate widget references ([12faf06](https://github.com/folke/zaly/commit/12faf06d74aec996a8961219ecc3a71f57cbabc2))
* **vhs:** updated vhs and asccinema casts ([9945188](https://github.com/folke/zaly/commit/9945188e9cfcecfb1d922734fb529a9674c8fbfd))


### ✅ Tests

* fix prompt tests ([19fbf9b](https://github.com/folke/zaly/commit/19fbf9b1436bbcdd99fb8c742e9adf3d5224f54e))
* **tui:** verify the select counter fits its row budget ([10fedcd](https://github.com/folke/zaly/commit/10fedcd2e1c71476cdec5b90452ec84a61846fa7))


### 📦 Build

* bump bun to 1.4.5 ([bd35a07](https://github.com/folke/zaly/commit/bd35a07e44fd89cd0db7995399d5f953d26e328d))
* bun z test --bun, now runs bun test with --parallel ([4efe35a](https://github.com/folke/zaly/commit/4efe35a32583cd4bfc9c1ed59a38eb0d1b70171c))

## [0.7.0](https://github.com/folke/zaly/compare/v0.6.0...v0.7.0) (2026-12-11)


### 🚀 Enhancements

* **agent:** agent_list tool for listing agents in the swarm ([405635d](https://github.com/folke/zaly/commit/405635d2d8c97b39a5bf4247f906869a789596bf))
* **agent:** expose a cancellable compaction preparation hook ([d02fad7](https://github.com/folke/zaly/commit/d02fad7241797d8ec505a9bd45a73f91ce089e6b))
* **agent:** fork session branches into a new store ([6736abb](https://github.com/folke/zaly/commit/6736abbe60f8c40ea5512508320572f61ed6091a))
* **agent:** unify session lifecycle events ([f1f20ad](https://github.com/folke/zaly/commit/f1f20ad8c03567ff9950fc0334a755bd4fe03f65))
* **ai:** allow structured tool result to be a JsonObject or a JsonArray ([8c34ee6](https://github.com/folke/zaly/commit/8c34ee625fe2607625fdce82c34420bd57fda013))
* **cli:** default tool renderer now renders structured results as json ([a82238c](https://github.com/folke/zaly/commit/a82238c8ed0f09e5a5fb42504615b339aac1a95c))
* **plugin:** add composer panel widget slots ([b22968d](https://github.com/folke/zaly/commit/b22968d48e8f7ebc2e79917dc0a1a1dfe5fc8b9f))
* **plugin:** added api.ui.append(widget) to add a widget directly to the stream ([c1b5b8b](https://github.com/folke/zaly/commit/c1b5b8b5f27dafdefa1f147ceb7c6dd63f494e2a))
* **plugin:** api.ui.registerAction now properly infers args without needing defineAction() ([37303d8](https://github.com/folke/zaly/commit/37303d8d6e8265931f31ee334f9f1d9e98e2a5cd))
* **plugin:** expose terminal titles and notifications ([9358842](https://github.com/folke/zaly/commit/93588421b84680388390c4399bd999a01464ba10))
* **plugin:** notify plugins when an agent attaches ([99561e1](https://github.com/folke/zaly/commit/99561e172d5f62b5d76a630fcd57014f402eae36))
* **plugin:** replace api.agent.loaded by api.session.ready ([86e42c3](https://github.com/folke/zaly/commit/86e42c3ea35df7550bb311b78d961b582425c8f6))
* **plugin:** support custom dialog overlays ([6780da8](https://github.com/folke/zaly/commit/6780da8136d76b9d47621a81c10dfc196a327519))
* **plugin:** support custom tool renderers and widget matching ([fc562d0](https://github.com/folke/zaly/commit/fc562d0066f1c70fd980d94f03b1c9d8398dbd65))
* **plugin:** terminal api for setting title, checking focus and desktop notifications ([8e429b9](https://github.com/folke/zaly/commit/8e429b986d2623ce5b185707e45547df0597de7b))
* **plugin:** unify session readiness notifications ([a335c9b](https://github.com/folke/zaly/commit/a335c9bb26fdc460b2a3c9e1e514875388e25ff3))


### 🩹 Fixes

* **ai:** session types ([505ca2c](https://github.com/folke/zaly/commit/505ca2c32d797eea14f2065c4792fadf92ec42ed))
* **cli:** centralize cleanup on command exit ([5629c5d](https://github.com/folke/zaly/commit/5629c5d14ebdd61a150adc10dbb96319015c7e45))
* **cli:** drain agent before closing the session ([59d0cd0](https://github.com/folke/zaly/commit/59d0cd04d17821c20f57cdfe39ca1e9dc9a9cdd3))
* **cli:** exclude checkpoint-only state from session replay ([681d8f3](https://github.com/folke/zaly/commit/681d8f3710873f5d2c50eb0e3f16f2d0c3544e40))
* **cli:** let startup replay stop on exit ([0f6df42](https://github.com/folke/zaly/commit/0f6df4243b88d0d0119646ecb12e90e888d20ab2))
* **cli:** only show a hyperlink for actual paths in permissions ([d962ca2](https://github.com/folke/zaly/commit/d962ca2c4144d1f545c4befd251286200eaede05))
* **cli:** permissions now show a clickable hyperlink to requested files ([6c41770](https://github.com/folke/zaly/commit/6c417705d451a2c13e42e6f355f3d5d183f81f0a))
* **cli:** persist user-only Bash output in the transcript ([9ab0d86](https://github.com/folke/zaly/commit/9ab0d862f257493314186d2dbb8eb26e7b666292))
* **cli:** themes now notify when they don't exist after loading plugins ([2a84be7](https://github.com/folke/zaly/commit/2a84be7729a502859d776e0414a4cc7a88c24011))
* **models:** update models.dev catalog ([#113](https://github.com/folke/zaly/issues/113)) ([d556a73](https://github.com/folke/zaly/commit/d556a73547aa474091f898417a7fb27f3c205e6b))
* **plugin:** limit hot reload to TypeScript entries ([a3d312d](https://github.com/folke/zaly/commit/a3d312d068c8cb074d42cb2dba5f41511b84b705))
* **plugin:** support activation before agent creation ([dfbdad6](https://github.com/folke/zaly/commit/dfbdad6c32bc07b0751a2363008aee1d72d44d13))
* **test:** stabilize docs generation and Shiki worker tests ([f0afebd](https://github.com/folke/zaly/commit/f0afebdae55265a719c48e4858d92faee0844081))


### 🔥 Performance

* **ai:** defer TypeBox and tool schema construction ([51b794c](https://github.com/folke/zaly/commit/51b794ca90446a31e0e656a7f875669132e978b9))


### 💅 Refactors

* **agent:** cleanup estimateConten() ([2d877a6](https://github.com/folke/zaly/commit/2d877a6dde553b4b497832b20d90ad0b1705459c))
* **config:** tools are just strings. skip AnyTool ([6031635](https://github.com/folke/zaly/commit/60316354ecf53c94a52f118cdffe7616f7f8efac))
* **plugin:** move host internals to a dedicated export ([ed3cdea](https://github.com/folke/zaly/commit/ed3cdeaf132059ca12e3b3354beb614de65f4625))
* **tui:** remove typebox dependency on tui for shiki schemas ([6a4a588](https://github.com/folke/zaly/commit/6a4a588dd00a47dc1acfe9bf1e9530908a905e0e))


### 🎨 Styles

* **cli:** bump replay to 200 ([4ed0f43](https://github.com/folke/zaly/commit/4ed0f43df05659a971b8ce04a3110b5096565691))
* **plugin:** make all plugin contructors [@internal](https://github.com/internal) ([d059907](https://github.com/folke/zaly/commit/d059907260416245460e5d8fbdd3b3c521ec5ab9))
* **plugin:** more generics for getState & registerWidget ([b9c6728](https://github.com/folke/zaly/commit/b9c672803ea3eea40b382ed17ff21492adcebc66))


### 📖 Documentation

* documented plugin api ([dd9ad2d](https://github.com/folke/zaly/commit/dd9ad2d27af26d863b15ef9d962c6e70c31803c4))
* update ([65968f3](https://github.com/folke/zaly/commit/65968f33edd9e184c79b828136ad7e9b1e7aaf4b))


### ✅ Tests

* **cli:** fix replay tests ([cef614a](https://github.com/folke/zaly/commit/cef614a8d6a1cedba63639501e852beaf12b4434))
* **release:** expect session node version 3 in packed smoke tests ([5485d84](https://github.com/folke/zaly/commit/5485d846d4b56f8849e5efd8ec30fd8af514c223))
* update packed widget lookup fixtures ([2c06ef4](https://github.com/folke/zaly/commit/2c06ef4c4ae0bbd35e73938fe867c65013ab4e47))


### 📦 Build

* **cli:** use unplugin-replace instead of rolldown/plugins' replacePlugin ([e7a8c2b](https://github.com/folke/zaly/commit/e7a8c2b1ca42b71f113c585e8bf3ada1e838c80b))
* generate public API reports ([3d365eb](https://github.com/folke/zaly/commit/3d365ebf6f38a76c985cbc2c2a57ee851d8f8714))
* migrate to the next TypeScript schema generator ([e39130a](https://github.com/folke/zaly/commit/e39130a35ca7af50ffaf5207529f77a87733c940))
* regen shiki schemas ([a5ab15a](https://github.com/folke/zaly/commit/a5ab15a32a0897be566084eab656ed302cd491ae))

## [0.6.0](https://github.com/folke/zaly/compare/v0.5.0...v0.6.0) (2026-12-08)


### 🚀 Enhancements

* **agent:** add batched session scans and branch-aware queries ([3466d9e](https://github.com/folke/zaly/commit/3466d9e2e569c9050c373b6cf66d8bd38fb52da6))
* **agent:** add model-facing poll producers for tool results ([2a41133](https://github.com/folke/zaly/commit/2a41133d707b4f5678f6de5b5733f016233c6aa9))
* **agent:** add mutable message lifecycle hooks ([0e4ceb7](https://github.com/folke/zaly/commit/0e4ceb783b5aaa99fced478e1f86cfcf34ec133b))
* **agent:** added session close events ([9513901](https://github.com/folke/zaly/commit/9513901a264978457d24d625434b92f571b27dbf))
* **agent:** Agent.queued messages ([3464569](https://github.com/folke/zaly/commit/3464569a6a7aa9a191462538bf6968642bd2ada8))
* **agent:** checkpoint branch state during compaction ([c5badfa](https://github.com/folke/zaly/commit/c5badfa8fcf51e52987eb1fee48ce512688af2c9))
* **agent:** clarify lifecycle events and await integration boundaries ([1f3e712](https://github.com/folke/zaly/commit/1f3e712ef2fd81a09524d747eb38bd20472c8aa1))
* **agent:** replace streamable tools with push task updates ([27bf405](https://github.com/folke/zaly/commit/27bf405d5915f168262f25970b2e4ff51397b7f5))
* **ai:** add message provenance and explicit UI visibility ([e4da62a](https://github.com/folke/zaly/commit/e4da62ad8f3752c46bc6e304e2ec8d8135106d3d))
* **cli:** add grouped startup timing spans ([e41a61d](https://github.com/folke/zaly/commit/e41a61df44c05e4f8279c28c65eff1a47ecbd5f1))
* **cli:** add live footer configuration editor ([fee145b](https://github.com/folke/zaly/commit/fee145b0dd2e0091f9319f000d41bde0d05774f6))
* **cli:** added config to AppState ([ae403d5](https://github.com/folke/zaly/commit/ae403d5810ff023d91699623690a4ec4e2cf7d65))
* **cli:** better looking permissions widget ([5192e3d](https://github.com/folke/zaly/commit/5192e3d070706a47fe175dcfd7a581646a1f4087))
* **cli:** dynamic footer (statusline) ([544df0e](https://github.com/folke/zaly/commit/544df0edaa66f6e5798425ef3fd865c302a783ed))
* **cli:** wire custom widgets into the transcript ([0bd4afa](https://github.com/folke/zaly/commit/0bd4afa4861480207c044614929b91a705cabea2))
* **composer:** !!cmd, now executes commands, but doesnt add to context ([1bd3028](https://github.com/folke/zaly/commit/1bd3028958ba57ab6d3ef5c17324277748c98bc4))
* **config:** better tools config with include/exclulde ([9afaa20](https://github.com/folke/zaly/commit/9afaa20a568e0caa706e4be5110c452ee1df0682))
* **dev:** import graphs for any module ([b79fb8e](https://github.com/folke/zaly/commit/b79fb8e247cd2c7e9d4261ff4564140c133c9945))
* **plugin:** add mutable and abortable tool-call hooks ([dd4f09f](https://github.com/folke/zaly/commit/dd4f09fe01433a83a9c6fa05d704d557c0d622b6))
* **plugin:** add mutable tool-result hooks before rendering and persistence ([fa9be64](https://github.com/folke/zaly/commit/fa9be64a63a43554dc0c04e5ef3f86bca6f66be2))
* **plugin:** add shared custom event bus ([8cccd4b](https://github.com/folke/zaly/commit/8cccd4bc3538bd63dcd9e7a350836dfef2f919c9))
* **plugin:** added themes api ([a465a11](https://github.com/folke/zaly/commit/a465a1156af42e23212646753a461edb129c7caa))
* **plugin:** added ui.themes() ([7f8dda8](https://github.com/folke/zaly/commit/7f8dda828407266b86a589431e962f9bf0ad5e1c))
* **plugin:** api.agent.signal ([8f7dd27](https://github.com/folke/zaly/commit/8f7dd271812021e3fe601ad9103ac53d1aac0bbb))
* **plugin:** api.ui.input("Give me some input:") ([4811c9d](https://github.com/folke/zaly/commit/4811c9d73841dbb4d9d268b22a4ad795abe1aaa6))
* **plugin:** expose config snapshots and scoped persistent state ([4a740eb](https://github.com/folke/zaly/commit/4a740eb0de92fce898b8b9efab52934a4b0a396b))
* **plugin:** expose host-controlled session APIs ([35e8ac2](https://github.com/folke/zaly/commit/35e8ac280bd40e9fcdcc545af3f9a873153096b2))
* **plugin:** expose task lifecycle events and task controls ([31bc639](https://github.com/folke/zaly/commit/31bc639e1422c06e6b9a1efc572c0dcfb83b2a47))
* **plugin:** follow session events and scope subscriptions ([b58e351](https://github.com/folke/zaly/commit/b58e351938d9390249f3dd76f1131f63989e38f9))
* **plugin:** register custom widgets and compose plugin footers ([cc568c7](https://github.com/folke/zaly/commit/cc568c795964a6a19d31383894f0757c95159f85))
* **plugins:** added agent.reasoning ([e7db348](https://github.com/folke/zaly/commit/e7db3485fad809749090bd50adf535c35f3c3c29))
* **plugin:** support kind-tagged custom messages ([8a2a74d](https://github.com/folke/zaly/commit/8a2a74d2bdb7db4f6d2f745a6d5f5070dd17587b))
* **plugin:** use native loaders under bun and node, when possible during startup ([72c540b](https://github.com/folke/zaly/commit/72c540b8360bd6a8bddfad30e7e9751f254335d2))
* **tui:** add standalone input and confirmation dialogs ([1d6affd](https://github.com/folke/zaly/commit/1d6affd417f5e7d63c65b947a4559c58512bb015))
* **tui:** added each() ([51ce5a3](https://github.com/folke/zaly/commit/51ce5a391ec97817f527371553931520d598c7c2))
* **tui:** added equals option for createStore ([3f7d47d](https://github.com/folke/zaly/commit/3f7d47da0c29e222627f2b55ccfef26d823e8884))
* **tui:** box separator is now at most one node in the tree ([e9ea4da](https://github.com/folke/zaly/commit/e9ea4da144caedeaefd172dac6ccb9382a950e52))
* **tui:** simple widget factory ([84f4c2e](https://github.com/folke/zaly/commit/84f4c2e36af0986a7e36bc0a7d103ddf8a534f3b))
* **tui:** simplify conditional rendering DSL ([c006707](https://github.com/folke/zaly/commit/c006707a5122821eaf38ae236d128f427c7bfe4a))


### 🩹 Fixes

* **agent:** masker runs before plugins & pass correct tools, prompts ([7b93a27](https://github.com/folke/zaly/commit/7b93a27b6a15716ba21ab59ef978a0798cc440d9))
* **agent:** retain bash log metadata across task snapshots ([4b48ae2](https://github.com/folke/zaly/commit/4b48ae2177b61aaf88e42161035e0e61f92ffaee))
* **ai:** share catalog builds and skip unrelated providers for built-in models ([d90b579](https://github.com/folke/zaly/commit/d90b5791ea43fac3fce4797eae18b7c6b4f9798b))
* **cli:** added footer modules (fixed gitignore) ([0e7462a](https://github.com/folke/zaly/commit/0e7462a98a1e32b503f9a0ba3030cf31679024b3))
* **cli:** clear background styling when live tasks finish ([5790122](https://github.com/folke/zaly/commit/57901222f3fb36e86e17a4d318369166626efe87))
* **cli:** ignore some node warnings from bad behaving plugins ([4a3302d](https://github.com/folke/zaly/commit/4a3302d914b05dced8ac286273940e362ab20d19))
* **cli:** improve tail previews and background error styling ([4b12625](https://github.com/folke/zaly/commit/4b126257323fb40742289194a81fbb4199ddecfa))
* **cli:** match actions auto complete also on action description ([f823b5d](https://github.com/folke/zaly/commit/f823b5d766a6edfa9287cc4ad18a70f6c68456fb))
* **cli:** refresh resources after installing missing plugins ([f7b81fb](https://github.com/folke/zaly/commit/f7b81fb7a208236ec9146921d6d4acbbef94cd3d))
* **config:** allow plugins with mjs|mts extensions ([0d7d38d](https://github.com/folke/zaly/commit/0d7d38d290c64ba12f86a4383371ba8e9d8ded03))
* **models:** update models.dev catalog ([#110](https://github.com/folke/zaly/issues/110)) ([6fd1ed4](https://github.com/folke/zaly/commit/6fd1ed48ba76bdf71cb3346a9646ba057a0df95c))
* **models:** update models.dev catalog ([#98](https://github.com/folke/zaly/issues/98)) ([63fa7c2](https://github.com/folke/zaly/commit/63fa7c2f726c18c0ae74bd57a4eb961fc52c147a))
* **plugin:** make action registration and key bindings headless-safe ([a826b75](https://github.com/folke/zaly/commit/a826b75e83094e70fe25f0a387907b4d32005198))
* **plugin:** preserve native host resolution across Node and Bun versions ([2fd8e93](https://github.com/folke/zaly/commit/2fd8e93722b20e639e0dd4807326bb6f5a3bd760))
* **plugins:** debug plugin ([38c5d11](https://github.com/folke/zaly/commit/38c5d1143ec61e78eb1d24715f618e4d2ad19952))
* **shared:** run generic listeners after typed listeners ([f06594e](https://github.com/folke/zaly/commit/f06594e4c94a5e1acaf93ffb5eae9246ed85eedd))
* **tui:** box flex wrap & separator factory ([be4cce9](https://github.com/folke/zaly/commit/be4cce92e0b4ab3af1fa91e3b762ab70ebb69053))
* **tui:** preserve widget cleanup props and separator identity ([5587892](https://github.com/folke/zaly/commit/55878920f504233d0986d8854e92b860ee26296a))


### 🔥 Performance

* **tui:** cache custom layout calculations ([f952813](https://github.com/folke/zaly/commit/f952813ba68b621f4da81c1a4f1075c1b7d79b76))


### 💅 Refactors

* **agent:** proper handling of missing collection entries (themes, tools, prompts) ([1014d2f](https://github.com/folke/zaly/commit/1014d2fb7e20d6552da618590f71de82e78502bc))
* **agent:** version session nodes independently ([bd2daa4](https://github.com/folke/zaly/commit/bd2daa4e024ed37934babf03007cb8c073aa0b54))
* **ai:** infer tool results and remove output schemas ([b69509c](https://github.com/folke/zaly/commit/b69509c978cc00f21a9e5fb3d37604e31f3593a0))
* **ai:** return tool metadata instead of mutating context ([d7d97f6](https://github.com/folke/zaly/commit/d7d97f6f0c582c8f901bfced54636f233e7f3c33))
* **cli:** centralize shared state in CLI context ([7e36bc0](https://github.com/folke/zaly/commit/7e36bc0b332215747a942dea57a6752142c3cd5a))
* **cli:** context.Context -&gt; ctx.CliContext ([1cd04d0](https://github.com/folke/zaly/commit/1cd04d0229d82d9d82415d171bef3c6d6d0a4fac))
* **cli:** easier to configure bubble widget ([ae9f7ce](https://github.com/folke/zaly/commit/ae9f7ce22a2893ba10187a120f42e53be479a2da))
* **cli:** move agent, session, and plugin lifecycle into core ([307c11b](https://github.com/folke/zaly/commit/307c11bae9fffb58a1c2f66df5f1960b40dc3594))
* **cli:** move getting input or --prompt to headless ([83e2d96](https://github.com/folke/zaly/commit/83e2d966a7acd49d3a06fdc3d9a74da5eda14109))
* **cli:** refactor ALL THE THINGS ([e93e400](https://github.com/folke/zaly/commit/e93e4006c0e4940d53509a404c8581b28694c50a))
* **cli:** statusline -&gt; footer ([565ef82](https://github.com/folke/zaly/commit/565ef8222afc3de1989ec478c0ad41b40e9c0448))
* **cli:** unify custom transcript widget rendering ([dbcfef7](https://github.com/folke/zaly/commit/dbcfef76d926b2155114e94a25efc315cad3d88b))
* **config:** on reload, refresh config instead of creating a new instance ([1bfe168](https://github.com/folke/zaly/commit/1bfe168f74c8119073e59981602e81aadcd3f278))
* **plugin:** standardize naming ([fbc4b47](https://github.com/folke/zaly/commit/fbc4b4772b28884fa9e8d5183ad741a58a4acef3))
* **shared:** centralize line and newline counting ([0a0a4b8](https://github.com/folke/zaly/commit/0a0a4b86adba5988b67804b6b3f9e64971be903d))
* **tui:** get rid of WidgetFactory text short-hand ([dca59b2](https://github.com/folke/zaly/commit/dca59b2892741e125ee8e0759009fe858c20ce8d))
* **tui:** refactor theme collection ([7543137](https://github.com/folke/zaly/commit/75431376d28731576b0275cce48a05944648ed23))
* **tui:** TextContent now uses a TextCtx instead of a full RenderCtx ([119c10a](https://github.com/folke/zaly/commit/119c10af15b0bc1815011c0e87dc6bb18b4ee612))


### 📖 Documentation

* **plugin:** document explicit ESM entry points ([8b06d3a](https://github.com/folke/zaly/commit/8b06d3a29913c87d55e32ef382ad67817dc40008))
* zaly logo in png ([3784116](https://github.com/folke/zaly/commit/378411678d8bd7e0dbdea27a3583fd50746b3489))


### ✅ Tests

* **ai:** avoid accessor spies for older Bun versions ([9d7138c](https://github.com/folke/zaly/commit/9d7138c4bc345344f66832a17bb78eca6324fa84))
* **cli:** fix custom message rendering tests ([41c116c](https://github.com/folke/zaly/commit/41c116c1b99efa0328b53c05b201f00d6929f6ee))
* fix tests for CI bun runner ([4e76d2e](https://github.com/folke/zaly/commit/4e76d2e511ee0e37b563c17561d219cbbf1e8949))
* **plugin:** remove obsolete test ([60dafee](https://github.com/folke/zaly/commit/60dafeece1c7a34be5d0f5101867a983eaa219e8))
* **tui:** fix system theme tests ([9f452c9](https://github.com/folke/zaly/commit/9f452c9eac42eb4b4a3c2d6ed01ada2a981bb4b0))


### 📦 Build

* fixed gen ([27581f9](https://github.com/folke/zaly/commit/27581f9d09651742ff93252e82da61dcbce543cd))
* regen ([bf69c30](https://github.com/folke/zaly/commit/bf69c3002db59a081e5b37a6a6130fee8feb5dcb))

## [0.5.0](https://github.com/folke/zaly/compare/v0.4.0...v0.5.0) (2026-12-03)


### 🚀 Enhancements

* **agent:** add configurable web search backends ([7822d21](https://github.com/folke/zaly/commit/7822d2177b3a9e1b0386a5125cecdb3b628e2a7a))
* **agent:** add Exa search and backend selection ([045696f](https://github.com/folke/zaly/commit/045696f375ed4c70e40d0ebeb6908456ca23ce83))
* **agent:** add Firecrawl search backend ([580ea55](https://github.com/folke/zaly/commit/580ea55ef9f76f98a9b183b1371d27365a3e5e93))
* **agent:** add permission requests and saved project grants ([9fe7a26](https://github.com/folke/zaly/commit/9fe7a266376b651cf7a34eadfd925a6d84a5cbfd))
* **agent:** add Tavily search backend ([205d857](https://github.com/folke/zaly/commit/205d857cfaa75fc9292da04d5920fff3e9274d88))
* **agent:** broaden default read permissions ([b73cc46](https://github.com/folke/zaly/commit/b73cc4624e5390c5c10772e8d1a820ca8f67d90c))
* **agent:** filter session search by date ([660bd56](https://github.com/folke/zaly/commit/660bd56ea1a549c3c18c3f7b331839a0cfceeebf))
* **agent:** improve the search tool output ([518c358](https://github.com/folke/zaly/commit/518c3586eb6f67aa9edc378c5ece4677fa270947))
* **agent:** recover masked messages and paginate session search ([ac5d1d9](https://github.com/folke/zaly/commit/ac5d1d96f3a6ac2923cf5510679246c95c3d2594))
* **agent:** share network permissions across fetch and Bash ([5cc796c](https://github.com/folke/zaly/commit/5cc796c625d436856ecdba74b39746b68de6e812))
* **agent:** store compact edit patches with legacy snapshot support ([3bf2508](https://github.com/folke/zaly/commit/3bf25081fe1acb1d019022191d4c7b0b13865098))
* **agent:** support explicit network permission requests ([f53fafe](https://github.com/folke/zaly/commit/f53fafefca2ebc966a59ea277411150ae844c45a))
* **agent:** support regex and multi-match edits ([55afc3c](https://github.com/folke/zaly/commit/55afc3c137003886b54d04e1afefeda24001d3ac))
* **cli:** add headless prompts and formatted output ([82a3338](https://github.com/folke/zaly/commit/82a33389478200529a5dd97418c05d05645a8f06))
* **cli:** added branch name to statusline ([518a954](https://github.com/folke/zaly/commit/518a954501a8ce070f33ec3be2caac46fc53c2b5))
* **cli:** configure the Bash environment ([38d61f2](https://github.com/folke/zaly/commit/38d61f21e3609e3116f8f2f025759a7c3bb7538e))
* **cli:** edit composer drafts in an external editor ([ca7ce0e](https://github.com/folke/zaly/commit/ca7ce0e8b549590741464f52174b87bdb34dc81f))
* **cli:** render images in read and fetch results ([d89d9a1](https://github.com/folke/zaly/commit/d89d9a110813503c715f4fb34da7c4b65d9ee0b8))
* **cli:** show query text in tool call previews ([30c469a](https://github.com/folke/zaly/commit/30c469acfd06b8aa51d82c2e56c89449ce5f3707))
* **cli:** show session tree key hints ([8b9112b](https://github.com/folke/zaly/commit/8b9112bace45a513e12cd2d50ef893e9ec514846))
* **cli:** show task runtime and queue age in task listings ([e62eac0](https://github.com/folke/zaly/commit/e62eac05c905bafff1a100c8580d380bc351b374))
* **config:** opt in to project resources from user settings ([eee5f24](https://github.com/folke/zaly/commit/eee5f24ec7405e78c3adef177e285edbddb20c48))
* **config:** require approval for project settings ([6abdfdb](https://github.com/folke/zaly/commit/6abdfdb992079efb8e9b3944a4e2fb3fbfaa2e4c))
* **dev:** trace cold Node import graphs ([dfeee35](https://github.com/folke/zaly/commit/dfeee3585003b47e6716c254e165183a7298731e))
* **plugin:** allow registering search backends ([18665d0](https://github.com/folke/zaly/commit/18665d0f141717c851a012be3dbf78f4e1bb4ba8))
* **plugin:** define lifecycle and cancellable event contracts ([29d0250](https://github.com/folke/zaly/commit/29d02507dfa0acedcfff1f8553d9b34fb7245c6d))
* **search:** budget excerpts per source and improve previews ([8a5da59](https://github.com/folke/zaly/commit/8a5da599276fdd3c4bdff4525f204734b9c6b351))
* **search:** resolve provider credentials through auth manager ([e894c06](https://github.com/folke/zaly/commit/e894c06cef40d0d9118db7bcb18ae7ace6f819f2))
* **shared:** expose collection unregister ([3a51020](https://github.com/folke/zaly/commit/3a51020ad630b969b88c68061aed11ebce7e7b9e))
* **shared:** send logs to stderr in headless mode ([f5be7aa](https://github.com/folke/zaly/commit/f5be7aaf790d6ba988c50ed9c5219909ddecec72))
* **tui:** add styled icons and Markdown shortcodes ([d71e1f0](https://github.com/folke/zaly/commit/d71e1f0838d41037f145cefe138f32566c294d37))
* **tui:** expand collapsed text with a second paste ([2d7a857](https://github.com/folke/zaly/commit/2d7a857d30a888f370c501c2b6ff42baa64ff8d4))
* **tui:** highlight inline and block HTML in Markdown ([15c85dd](https://github.com/folke/zaly/commit/15c85ddea9d91a76b7fdad9c307f84dd9d6e3e95))
* **tui:** scroll long composer drafts ([f1c0850](https://github.com/folke/zaly/commit/f1c0850716ef661e4037b13545500ea67cacc12b))
* **tui:** support Kitty keyboard disambiguation ([41af88d](https://github.com/folke/zaly/commit/41af88d0652b688345c42d417883db5feeb3ea95))


### 🩹 Fixes

* **agent:** better errors for loading invalid commands ([3dad9bc](https://github.com/folke/zaly/commit/3dad9bc104068c49f51688e6c6c29b52c4f501c7))
* **agent:** bound context overflow recovery ([3aa3b9e](https://github.com/folke/zaly/commit/3aa3b9e448de553d00942326245d4a0d0f2c9c02))
* **agent:** build compaction usage tables from unmasked history ([324fd5d](https://github.com/folke/zaly/commit/324fd5d9737a75d4392380c661d240f1224933d7))
* **agent:** dont include `task_list` in task list output ([682dd58](https://github.com/folke/zaly/commit/682dd58a83a59bf8bece5ddf5c4a184a5c519c43))
* **agent:** guard JSONL appends against missing final newline ([33b4cbe](https://github.com/folke/zaly/commit/33b4cbe63bf2d18ae4de88f3fac347c2508a30c6))
* **agent:** prefer Exa for automatic web search ([17fe154](https://github.com/folke/zaly/commit/17fe15467fe7bb430fed2250245c6753779604f1))
* **agent:** preserve serial task result ownership ([165ea5f](https://github.com/folke/zaly/commit/165ea5ffd51c37fac7bab60c784a90bb14bf4238))
* **agent:** recover session tails and isolate task lifecycle ([ec50f51](https://github.com/folke/zaly/commit/ec50f51a7f15b96f80ddcfd107d9bcca7d115a25))
* **agent:** require network approval in restricted presets ([d7ec4f0](https://github.com/folke/zaly/commit/d7ec4f08d1f13cc041007fdd24a4ed0e42f97912))
* **agent:** share project write protections with sandboxed Bash ([4c4a141](https://github.com/folke/zaly/commit/4c4a141cd921c044528b7a90f7d2bdd511885641))
* **agent:** show a warning when a stop-policy triggers ([28a2215](https://github.com/folke/zaly/commit/28a2215f90f5b1ff03fd2d21b30f0daf97fde72c))
* **ai:** accept blank tool argument buffers ([c3b42a6](https://github.com/folke/zaly/commit/c3b42a6b7390194c77be55aa9e9a129f6ea16b9d))
* **ai:** normalize strings in content transforms ([c2e499c](https://github.com/folke/zaly/commit/c2e499c4c40178824131a9c6e87c73fb583e5097))
* **ai:** preserve auth validation and provider reasoning semantics ([323cdbd](https://github.com/folke/zaly/commit/323cdbd9078a29f4eecd535527e04ba2b2fdeac4))
* **ai:** preserve OpenAI finish reason in usage trailer ([df8a40b](https://github.com/folke/zaly/commit/df8a40b500c71f5fe702446c459a422ac5d3e6f9))
* **auth:** keep persisted credentials private ([b7ab328](https://github.com/folke/zaly/commit/b7ab328fadd78e14ef0c73d86a5d4044318ab300))
* **auth:** lock OAuth token refresh across processes ([ad75424](https://github.com/folke/zaly/commit/ad75424961be963820735fc07889115f5575001f))
* **cli:** better handling of json format ([a6e2351](https://github.com/folke/zaly/commit/a6e235138de7becf625aa153d63697716863c854))
* **cli:** clean up processes and agents on shutdown ([4e91a71](https://github.com/folke/zaly/commit/4e91a71ecc5dbc750a0fd78746b476acff5df72c))
* **cli:** disable Bun automatic dotenv loading ([31293a9](https://github.com/folke/zaly/commit/31293a907e75273ed6a396db40ffca5472dc12c4))
* **cli:** dont show empty tools params object ([a13e228](https://github.com/folke/zaly/commit/a13e2280f78c7224e50549759b7f1f0c3a78a226))
* **cli:** enable background task heartbeats ([26c3651](https://github.com/folke/zaly/commit/26c36518c7c0bd450cb3708967a32d2f71e4f066))
* **cli:** loading of custom theme names now works ([b8ab50a](https://github.com/folke/zaly/commit/b8ab50ad5e4d44c5dcab9e73df9f1116e7e1b7fd))
* **cli:** preserve input history when saving the last model ([f6c5195](https://github.com/folke/zaly/commit/f6c51954e992ab14dbc0eec7bbc8c291aa594c93))
* **cli:** propagate permission changes on reload ([16620ca](https://github.com/folke/zaly/commit/16620ca0d48cdfa305d27ac0d156ea6d679e72c8))
* **cli:** read piped prompts through EOF ([2bf456e](https://github.com/folke/zaly/commit/2bf456ef2ab7fa4031aec129025c0b08c36a5205))
* **cli:** render tool metadata in safe XML fences ([a87c4e4](https://github.com/folke/zaly/commit/a87c4e47cb1f7bc956fbf1b7b491b5554a6dbcb8))
* **cli:** run user shell commands outside the agent sandbox ([0389ef1](https://github.com/folke/zaly/commit/0389ef10b74fac11e1e92ca4d7a7155d5f9e51b6))
* **cli:** stop loading .env in the cwd ([28a84b2](https://github.com/folke/zaly/commit/28a84b2b60ef30712cfcfb5d3fb643ddf14612ad))
* **cli:** surface Bash sandbox violations ([47bb40f](https://github.com/folke/zaly/commit/47bb40f8b17a5b274853b83d0fa84e371468de7e))
* **config:** preserve permission layers and their path anchors ([dd36e2f](https://github.com/folke/zaly/commit/dd36e2fa84f0a4a847d8550b8ca1de1f3fc18525))
* **config:** share the project anchor for relative permission rules ([a7efbe0](https://github.com/folke/zaly/commit/a7efbe08d5d3e44fdcd2e0aef409fe0be33b6fc2))
* **config:** skip scripts when installing plugin packs ([ea2eca9](https://github.com/folke/zaly/commit/ea2eca912c473e07d05b4d0ad7da2e817e5a4c47))
* **dev:** forward Bun test filters and refresh release docs ([deba903](https://github.com/folke/zaly/commit/deba903d7ea228e65666d9c571eef4adb97bce6a))
* **logger:** prevent a spurious space for style:text ([f154807](https://github.com/folke/zaly/commit/f154807dcd51d7b7b5457df30392538300f0f32e))
* **plugin:** finish disposal when cleanup handlers fail ([4d4872e](https://github.com/folke/zaly/commit/4d4872ec4b324910fa8730b8c643a2c389e86b4f))
* **plugin:** share native host modules across plugin reloads ([2a2591b](https://github.com/folke/zaly/commit/2a2591b116d073f21da691e060a56b4cf760e8cd))
* preserve live registration overrides during unload ([7be8b56](https://github.com/folke/zaly/commit/7be8b56cdbc6370a310235c10bbd3455db8c9e45))
* **shared:** format subsecond durations in milliseconds ([3c0873d](https://github.com/folke/zaly/commit/3c0873dfffafdbd2fa66f17e3329d8ae3f4d6949))
* **shared:** refresh revived JSON after updates ([e66ba62](https://github.com/folke/zaly/commit/e66ba62323e66300c5d9f5d90c835f82a81c3f5c))
* **tui:** align stream logs with a consistent icon gutter ([2686c7a](https://github.com/folke/zaly/commit/2686c7a353fe4dc7c2df7f7f94323013d1eceb26))
* **tui:** clean up renderer listeners on stop ([b235d84](https://github.com/folke/zaly/commit/b235d84574adf5cf0737895cff895c35d67879e8))
* **tui:** handle additional modified key sequences ([422194c](https://github.com/folke/zaly/commit/422194cb00aad58b41e10cc77bc1291adbf626f8))
* **tui:** ignore Hyper chords and remove the default help shortcut ([f38543a](https://github.com/folke/zaly/commit/f38543aecdd9efd0306ed0829474eb6f2a6218ec))
* **tui:** inspect of an empty object now returns `{}` instead of `{ }` ([2f9a4ba](https://github.com/folke/zaly/commit/2f9a4ba81a91c78636301ddb233f9e5252080ae6))
* **tui:** make input editing grapheme-safe ([ceb9b93](https://github.com/folke/zaly/commit/ceb9b935987d39a497e14b5217e51d5603913d49))
* **tui:** preserve image data during terminal handoff ([b3f3268](https://github.com/folke/zaly/commit/b3f326851fb897a240699bc4b353aa1bdcf18cbe))
* **tui:** preserve streamed rows across resize ([059269b](https://github.com/folke/zaly/commit/059269bfa72199d88c5221fa8621d2fb0b050771))
* **tui:** recover from incomplete bracketed pastes ([f07ea0e](https://github.com/folke/zaly/commit/f07ea0e9d41554dc92af719815ca13981c47ec05))
* **tui:** reuse row measurement and paint renders ([b158803](https://github.com/folke/zaly/commit/b158803f4aa33e94c573addd24b0df04fddb8306))
* **tui:** smarter detection of non markdow logs ([13ebc7f](https://github.com/folke/zaly/commit/13ebc7fd661bf335e1982d4c8f4ba369aa8d1cf6))


### 🔥 Performance

* **agent:** resolve tools and prompts lazily ([e3d100f](https://github.com/folke/zaly/commit/e3d100f2b73236ee307a831b118d319fc56507af))
* **cli:** don't do a top-level import of agent in autocomplete ([d686fe5](https://github.com/folke/zaly/commit/d686fe513874cdb9875f338887fad7db0f3ae5b8))


### 💅 Refactors

* **agent:** unify file permissions and sandbox Bash ([9e8dfea](https://github.com/folke/zaly/commit/9e8dfea9856549eb5be030c5077f9ddf1c50a979))
* **agent:** use typed file permission checks ([2ffdd90](https://github.com/folke/zaly/commit/2ffdd9049aa1e1398b9c98d8c37ef64fd5b8bd54))
* **cli:** get rid of --api-key ([ae27350](https://github.com/folke/zaly/commit/ae273500a3aa0e05bd81427b9ac4049497e551f6))
* **cli:** share agent loading with headless mode ([d2658cc](https://github.com/folke/zaly/commit/d2658ccb410b16b57d84765a2a137bb8e3bca5e5))
* **cli:** tool result widgets can now return a list of nodes ([ddf3068](https://github.com/folke/zaly/commit/ddf3068b2db537e473bf999cd9421069e61e9e35))
* **cli:** use the current directory when resuming sessions ([c90dff3](https://github.com/folke/zaly/commit/c90dff3369a1a54732b3a99d5b37e45af7e7dd34))


### 🎨 Styles

* **ai:** justText accepts any content ([4ff8031](https://github.com/folke/zaly/commit/4ff8031c81c4f5a5a8002ef3f8e46a1de2064e7a))
* **tui:** use bullet icons for info/warn logs ([d814cbd](https://github.com/folke/zaly/commit/d814cbde06d6ba2e0d99ff78f10078c12fcc779b))


### 📖 Documentation

* clarify the Bash environment ([32b1f7b](https://github.com/folke/zaly/commit/32b1f7b4f792da4b901111617bab9c39089a02ad))
* consolidate Codex sign-in instructions ([1458754](https://github.com/folke/zaly/commit/1458754dfe314da4299e89c91eb2c078810e1c43))
* document `bun install --trust` to ensure bun is used as the runtime ([669bcdd](https://github.com/folke/zaly/commit/669bcddda7b768cb33002f3b2f96e86e1b38a80a))
* update docs ([c47e93a](https://github.com/folke/zaly/commit/c47e93ab5c1549600150cbe5755a2dd467a1ea14))


### ✅ Tests

* **agent:** make permission deny test independent of cwd ([4280d05](https://github.com/folke/zaly/commit/4280d0502b5cea26167104b6d02a65cd886cf953))
* **agent:** skip ripgrep-dependent tests when unavailable ([5393657](https://github.com/folke/zaly/commit/5393657abe53a0042da340e93632853b173a4efd))
* **tui:** update info and warn icon expectations ([a26126b](https://github.com/folke/zaly/commit/a26126b99f8caf1210236527e7914a5f0573a731))

## [0.4.0](https://github.com/folke/zaly/compare/v0.3.3...v0.4.0) (2026-11-27)


### 🚀 Enhancements

* **agent:** add branch-aware session search ([5ce690c](https://github.com/folke/zaly/commit/5ce690c32237352ac28a186f0f016a9428e77bd1))
* **agent:** allow grep context up to 20 ([135d7da](https://github.com/folke/zaly/commit/135d7da35cbdb0ac6019320ca8a29fb3c80293eb))
* **agent:** expose current session path in the prompt ([b7fcdc8](https://github.com/folke/zaly/commit/b7fcdc8504371360e24177f9bb8e277653460d94))
* **ai:** added gpt-6.2-astra and gpt-6.2-sol codex models ([156bcf8](https://github.com/folke/zaly/commit/156bcf83cf0e1d5de1118544913b2278a78d03ae))
* **cli:** added cwd to the statusline ([afe2389](https://github.com/folke/zaly/commit/afe2389c40c7be62db457b501765fc8e12009308))
* **cli:** show active task count in the statusline ([55e091e](https://github.com/folke/zaly/commit/55e091eddf7941e9b96951def0944dcd949c2928))


### 🩹 Fixes

* **agent:** ask for sensitive files instead of denying access ([5a71be7](https://github.com/folke/zaly/commit/5a71be74539a1423fa8863bb313d337e5c37256e))


### 🤖 CI

* fix api-extractor ([f9acd91](https://github.com/folke/zaly/commit/f9acd91ab214105a317dfad6be1d39dc8e99325f))

## [0.3.3](https://github.com/folke/zaly/compare/v0.3.2...v0.3.3) (2026-11-18)


### 🩹 Fixes

* **models:** update models.dev catalog ([#81](https://github.com/folke/zaly/issues/81)) ([7dad075](https://github.com/folke/zaly/commit/7dad0751d06d9aedfadef6056b983061c00a4864))


### 🎨 Styles

* format ([9ab364a](https://github.com/folke/zaly/commit/9ab364aeb49bc5d9631a0d3275a577482200a100))


### 📦 Build

* **deps:** bump the all-actions group with 10 updates ([#96](https://github.com/folke/zaly/issues/96)) ([3d22c8c](https://github.com/folke/zaly/commit/3d22c8ca3ac3008bdb79e0e3803ba5e6409e4e27))


### 🤖 CI

* added github actions to dependabot ([5f0d2fb](https://github.com/folke/zaly/commit/5f0d2fbe07c4551249de6c142a1636ba913e7683))
* dependabot config ([f2041a1](https://github.com/folke/zaly/commit/f2041a14c4706fdccc3cb7bf8666562830d693dd))
* group dependabot github action updates ([c4a70b4](https://github.com/folke/zaly/commit/c4a70b46c8d2ccae6c0dbf7efd06d0382fd23e54))

## [0.3.2](https://github.com/folke/zaly/compare/v0.3.1...v0.3.2) (2026-11-11)


### 🩹 Fixes

* **ai:** preserve reasoning summary boundaries ([b46fc12](https://github.com/folke/zaly/commit/b46fc12444a494fa5a74a5ee0f5410bba7dc276c))

## [0.3.1](https://github.com/folke/zaly/compare/v0.3.0...v0.3.1) (2026-11-10)


### 🩹 Fixes

* **ai:** preserve Gemini tool-call thought signatures ([ddbb9eb](https://github.com/folke/zaly/commit/ddbb9eb4929aae4fd6a2c942b7c2e6933b8d9ceb))
* **models:** update models.dev catalog ([#76](https://github.com/folke/zaly/issues/76)) ([40df6a7](https://github.com/folke/zaly/commit/40df6a7dcf766b7f49f36bd5a4dafe230c79bae7))

## [0.3.0](https://github.com/folke/zaly/compare/v0.2.0...v0.3.0) (2026-11-07)


### 🚀 Enhancements

* **ai:** normalize reasoning from model capabilities ([27ace9b](https://github.com/folke/zaly/commit/27ace9b6d7ab086554a32e8222d737d8ccc34d00))
* **cli:** preview streaming tool calls with reactive tool views ([b72e833](https://github.com/folke/zaly/commit/b72e8335c6107e553cbb3fd3aded60cb97d9ab7a))


### 🩹 Fixes

* **agent:** only run a tool batch in parallel, when each call can be parallel ([09736e1](https://github.com/folke/zaly/commit/09736e1d81711ce810d5aeae9fccc49f03cf0096))
* **models:** update models.dev catalog ([#61](https://github.com/folke/zaly/issues/61)) ([118e327](https://github.com/folke/zaly/commit/118e32797033016a218eec0762cab133505418db))
* **models:** update models.dev catalog ([#64](https://github.com/folke/zaly/issues/64)) ([c91b9c0](https://github.com/folke/zaly/commit/c91b9c0fe2776897ba1f172edb816806e26548b3))
* **tui:** keep Shiki work alive under Node ([#67](https://github.com/folke/zaly/issues/67)) ([6964d44](https://github.com/folke/zaly/commit/6964d4429e3e48de01f66d4dfb7caa49be895143))
* **tui:** resolve file hyperlinks against their source directory ([40ee939](https://github.com/folke/zaly/commit/40ee93923901743e94cc1b73c4156a0673dda2ff))


### 💅 Refactors

* **ai:** moved codex-models fetching to ai + added github source ([81a0b44](https://github.com/folke/zaly/commit/81a0b441f477397853d595e4b9a4d1faf9b07a99))
* **ai:** re-use toImagePart in compose ([23f1081](https://github.com/folke/zaly/commit/23f1081166bc186733b04c75ca7a2bb7f99f6da6))


### 🤖 CI

* group dependabot PRs ([e7e0f7f](https://github.com/folke/zaly/commit/e7e0f7f351fb3980731c4bf154098b39c99d3818))

## [0.2.0](https://github.com/folke/zaly/compare/v0.1.1...v0.2.0) (2026-10-26)


### 🚀 Enhancements

* **agent:** added new openai/codex models ([571e22d](https://github.com/folke/zaly/commit/571e22dd1d03a58d9ce3816f73d713f2433f49b3))
* **agent:** anchor compaction summaries to explicit session boundaries ([acfcd82](https://github.com/folke/zaly/commit/acfcd8269fba7cdb9b319d4777e212f84988db9f))
* **agent:** compact context in the background ([eef8aea](https://github.com/folke/zaly/commit/eef8aea6b34ee2fa73f49dd1b07c831b43b1333a))


### 🩹 Fixes

* **tui:** expand diff tabs before display layout ([b27e9a3](https://github.com/folke/zaly/commit/b27e9a346e79ef0a91b9cf0f352be12e0d1536df))
* **tui:** preserve CJK text when wrapping long lines ([17faf80](https://github.com/folke/zaly/commit/17faf80a45d62ac36b15cc81e298b80fb53e4752)), closes [#60](https://github.com/folke/zaly/issues/60)

## [0.1.1](https://github.com/folke/zaly/compare/v0.1.0...v0.1.1) (2026-10-25)


### 🩹 Fixes

* **agent:** backward compat for the fetch tool widget ([92620df](https://github.com/folke/zaly/commit/92620dfff6fe4ae5deb2635542e6c0740757ca63))
* **agent:** read tool unchanged now only checks other reads ([efee7a3](https://github.com/folke/zaly/commit/efee7a370316886e6387de56e5119133c3095e4b))
* **agent:** simplify compaction checkpoints and expose debug summaries ([4527e00](https://github.com/folke/zaly/commit/4527e0025a14436a7474bd59f92dfacfc7a967f6))
* **models:** update models.dev catalog ([#55](https://github.com/folke/zaly/issues/55)) ([502080b](https://github.com/folke/zaly/commit/502080b5b26e151a692702cc70a7ca9005f98a64))


### 📦 Build

* fix lint ([c70b60c](https://github.com/folke/zaly/commit/c70b60c93d59295847f507aa0d06bc12e6596208))
* use ts 7.1.0-beta ([d48efd4](https://github.com/folke/zaly/commit/d48efd42345cfd2ace0401baacf14ef08a04a8f2))

## [0.1.0](https://github.com/folke/zaly/compare/v0.0.12...v0.1.0) (2026-10-21)


### 🚀 Enhancements

* **agent:** fetch web pages as readable Markdown ([ae4be56](https://github.com/folke/zaly/commit/ae4be56316cfbf7a47a19085496e760a0d536d5e))
* **cli:** add custom fetch result previews ([068fdd9](https://github.com/folke/zaly/commit/068fdd94dbeb9a1e1e183f376f7a1dda629b8eaf))
* **tui:** auto generate shiki theme based on zaly theme when needed ([bd867f3](https://github.com/folke/zaly/commit/bd867f3476c428a7bb9ef6ba5e1e5a75c9f465cb))
* **tui:** builtin themes should never use ANSI color names ([d54af83](https://github.com/folke/zaly/commit/d54af838be04bee7ec6ff0bafdf560c3236b2a41))
* **tui:** dark/light aware theming and better diff colors ([08775d6](https://github.com/folke/zaly/commit/08775d6f9fdb9f5a62c3c61583d7c60bafea15a6))
* **tui:** experimental zaly theme generator based on iterm2 themes ([8655cc2](https://github.com/folke/zaly/commit/8655cc20ee1287df643fb6acdae601f40a025e63))
* **tui:** markdown now renders latex math expressions when KGP is available ([7e5cd99](https://github.com/folke/zaly/commit/7e5cd9942bdf71d0a1dc4a934bb41f6a70dea52c))
* **tui:** more zaly themes ([c8100e8](https://github.com/folke/zaly/commit/c8100e84eabb66332bef4ce1eac0f1d175699738))
* **tui:** system theme based on terminal palette ([653a91f](https://github.com/folke/zaly/commit/653a91f6d7e82a2382593be0fffc25ebf3b2e188))


### 🩹 Fixes

* **agent:** better search result formatting ([75c5bf7](https://github.com/folke/zaly/commit/75c5bf710fde7a4a8aa13b782a9a506c0bce5c40))
* **agent:** preserve partial results in case of find errors ([21c15e9](https://github.com/folke/zaly/commit/21c15e9fa145344c85685853c3a8c28dfda4c634))
* **agent:** preserve partial results in case of grep errors ([6e83988](https://github.com/folke/zaly/commit/6e839886cb08de885599250851af643aad0be4e7))
* **agent:** use limit for bash output and allow small previews ([d404271](https://github.com/folke/zaly/commit/d4042717218638396c0ca813f190ac69c206c8b9))
* **models:** update models.dev catalog ([#51](https://github.com/folke/zaly/issues/51)) ([5aa3e65](https://github.com/folke/zaly/commit/5aa3e65b8d040a5ded43860dc3087185d801b953))
* **models:** update models.dev catalog ([#53](https://github.com/folke/zaly/issues/53)) ([45aa2c1](https://github.com/folke/zaly/commit/45aa2c1a1fc92180e2f8704e391f9bbc4d8c77f5))
* **schemas:** generate schemas from their actual root types ([78979f5](https://github.com/folke/zaly/commit/78979f57dd744d827b0ef30dbea3312a2fee2643))
* **shared:** distinguish XML documents from SVG images ([6a42be4](https://github.com/folke/zaly/commit/6a42be49c2b450630b798f755f12f778f398b88a))
* **tui:** don't use enum in shiki API, so that tests don't need transform ([1ee7791](https://github.com/folke/zaly/commit/1ee77911dba116c44e6814eef0967a1396fd087b))
* **tui:** preserve EOF newline semantics in diff rendering ([7046fea](https://github.com/folke/zaly/commit/7046fead1c91dd61dd569728e5e031849e925abc))


### 💅 Refactors

* generate JSON schemas based on TS Types ([49f849b](https://github.com/folke/zaly/commit/49f849b019c42f56aa3f641f894547ee3c159925))
* get rid of typia in favor of typebox + ajv ([3b95b68](https://github.com/folke/zaly/commit/3b95b6816c4f917f87989d0dc6fc2fecc46e599f))
* **tui:** Theme.mode -&gt; Theme.appearance ([14164a9](https://github.com/folke/zaly/commit/14164a919fa26668365b6d6ef68960b832e1ac92))


### 📖 Documentation

* **etc:** re-generate API extracts and exports ([6542d34](https://github.com/folke/zaly/commit/6542d34194a383740e80b266e00fe90c872ca15a))


### 📦 Build

* **tsdown:** use auto generator for dts, which will default to TS7 ([3568d79](https://github.com/folke/zaly/commit/3568d7994f58525b6971fc37699bfac773137740))


### 🤖 CI

* remove ttsc plugin cache ([9f24ce1](https://github.com/folke/zaly/commit/9f24ce1f430e580282cdf4a78ebee78ce827def9))
* start bumping minor when needed ([8badfa5](https://github.com/folke/zaly/commit/8badfa52f92a6486d6738abdcc8dbe2b8c4d8947))

## [0.0.12](https://github.com/folke/zaly/compare/v0.0.11...v0.0.12) (2026-10-18)


### 🚀 Enhancements

* **cli:** show resolved file paths and read ranges in tool previews ([d0e21bb](https://github.com/folke/zaly/commit/d0e21bbb39fe664a6dff1da80c651e854e6ce34c))
* **config:** add `ui.transparent` config option ([bdb92bf](https://github.com/folke/zaly/commit/bdb92bf5bbc877e762fad6f864a129ce9f84df45))
* **docs:** add custom homepage, branding, and Geist typography ([05dcebb](https://github.com/folke/zaly/commit/05dcebb9ab7943502da7de6d2eefbef01b01b92a))
* **docs:** add high-resolution quickstart demo to homepage hero ([a61d5ad](https://github.com/folke/zaly/commit/a61d5ada811d933bcbd6518fc1496d15cf89f876))
* **docs:** sync generated reference regions through a rolling PR ([5e3d4d7](https://github.com/folke/zaly/commit/5e3d4d74d579b429d1e80e2a6b67bc603b3acf58))
* **docs:** use asciinema for the homepage demo ([8eacf11](https://github.com/folke/zaly/commit/8eacf1129ca615ae4e2e57ab91abf234074835a4))
* **tui:** added default fg/bg rendering ([a084167](https://github.com/folke/zaly/commit/a08416798ea266507157decda6ea7eed9accf665))
* **tui:** better builtin themes ([c5b1a6a](https://github.com/folke/zaly/commit/c5b1a6a89536d9394f60f7c0b41ab4c250616848))


### 🩹 Fixes

* **agent:** match file paths when checking read freshness ([6c443ef](https://github.com/folke/zaly/commit/6c443ef631d5c57d4e5873fd05416e4ef5bd9305))
* **agent:** process append submissions after pending injections ([d8f61e7](https://github.com/folke/zaly/commit/d8f61e76452b32296cc23e7495359d6b21c6f4ec))
* **ai:** send provider-specific session headers ([77366a5](https://github.com/folke/zaly/commit/77366a5e8dfeb363fdbd12c36cb890cc3fc9d5d6))
* **cli:** pass ctx.style to tool preview inspect so that the correct theme is used ([d585343](https://github.com/folke/zaly/commit/d58534332bf8cbe7f96fa50a8dc8a8513dd5ab2f))
* **cli:** preserve tool results across replay boundaries ([0eb8010](https://github.com/folke/zaly/commit/0eb80100bff7b264aa933291cd1c9d4436090fa9))
* **models:** update models.dev catalog ([#44](https://github.com/folke/zaly/issues/44)) ([2a1c51c](https://github.com/folke/zaly/commit/2a1c51ca6942b3c67631e9c7a84b0039154e4625))
* **shared:** support mixed filename and path globs in find ([d75719a](https://github.com/folke/zaly/commit/d75719a57ce1434cd8a7aeef305e99ed81b981f3))
* **tui:** align input cursor with Unicode display widths ([#21](https://github.com/folke/zaly/issues/21)) ([12ff24e](https://github.com/folke/zaly/commit/12ff24ebd5ea333032fe3e8fe56caf47c337362b))
* **tui:** better theme colors ([63bd902](https://github.com/folke/zaly/commit/63bd902780154b468a66100dcad0b543a1210a8d))
* **tui:** prevent ansi color names from leaking into widget styles/colors ([44d14c9](https://github.com/folke/zaly/commit/44d14c9b34c8c4f4cb55766d644e48a666acd4e5))


### 📖 Documentation

* add initial VitePress site and Pages deployment ([eab6532](https://github.com/folke/zaly/commit/eab65325b57c51493fa2b080e4a719bb31053706))
* fix install code bottom margin ([46a9f38](https://github.com/folke/zaly/commit/46a9f3867b6d13dae3630a250cb0fc4a54b2ec65))
* regen demo ([11d0541](https://github.com/folke/zaly/commit/11d05415fb8583d7c594acccb81aee93021eaef3))


### 🤖 CI

* **dev:** use pnpm pack -r for packaging ([d558388](https://github.com/folke/zaly/commit/d5583888382773361cdc64b00288f47575e4fc32))
* use GitHub App tokens for automated pull requests ([320be06](https://github.com/folke/zaly/commit/320be06a2a4303d0754d16f427003b47784a727a))

## [0.0.11](https://github.com/folke/zaly/compare/v0.0.10...v0.0.11) (2026-10-14)


### 🩹 Fixes

* **cli:** fix bun shebang in postinstall script ([49c4fe6](https://github.com/folke/zaly/commit/49c4fe656868e143dd97fd8270e28e644c416c9d))


### 📖 Documentation

* cleanup ([6445e67](https://github.com/folke/zaly/commit/6445e677517050cf75a23423d98f99c10e4f9e9d))

## [0.0.10](https://github.com/folke/zaly/compare/v0.0.9...v0.0.10) (2026-10-14)

### 📖 Documentation

- added all changes before v0.0.10 ([4bc9843](https://github.com/folke/zaly/commit/4bc9843b4ee60a1304ba2267a90a47f8b7986e17))
- archive package changelogs ([3c7e330](https://github.com/folke/zaly/commit/3c7e33075c873df0986c747ee8ffa1e52e9d63d3))
- remove superpowers docs ([6c8fe9b](https://github.com/folke/zaly/commit/6c8fe9b91adee7d9aa13695eff40a53bca20c3f4))

### 🤖 CI

- **ai:** model updates now use `fix` commit ([51878fc](https://github.com/folke/zaly/commit/51878fcb51d84e371f01b52e76e92000d22b33e7))
- **ai:** update models every hour ([8c83676](https://github.com/folke/zaly/commit/8c83676aea633afafb7d979e673c2fd549f0fc09))
- consolidate releases into one root changelog ([1439aa2](https://github.com/folke/zaly/commit/1439aa2777793f022b220770b873220d3224d2e0))

## [<0.0.10](https://github.com/folke/zaly/compare/874f7aeec8741bc2af9e331ca0fe9108c6a49d0b...v0.0.10) (all changes before v0.0.10)

### 🚀 Enhancements

- Initial version of the tui components ([f6adab73](https://github.com/folke/zaly/commit/f6adab73))
- **tui:** Chainable style builder, theme overhaul, ctx.style ([532d686b](https://github.com/folke/zaly/commit/532d686b))
- **tui:** Markdown renderer with Bun-parity callback API ([8c9a3d9d](https://github.com/folke/zaly/commit/8c9a3d9d))
- **tui:** Text() accepts function content; splitAnsi for safe multi-line ANSI ([99cdc908](https://github.com/folke/zaly/commit/99cdc908))
- **tui:** Theme slots support Style values; add resolveStyleSlot ([1574d430](https://github.com/folke/zaly/commit/1574d430))
- **tui:** Themed borders with align, title, and per-part styles ([69d2f884](https://github.com/folke/zaly/commit/69d2f884))
- **theme:** Themes are now json files and have schemas/validation ([fe9a5658](https://github.com/folke/zaly/commit/fe9a5658))
- **markdown:** Markdown component ([74aa9f4a](https://github.com/folke/zaly/commit/74aa9f4a))
- **markdown:** Added code highlighting with shiki ([c6030965](https://github.com/folke/zaly/commit/c6030965))
- **image:** Added image support ([f3e95eeb](https://github.com/folke/zaly/commit/f3e95eeb))
- **image:** Better image capability detection ([3133a6f2](https://github.com/folke/zaly/commit/3133a6f2))
- **tui:** Added streaming / ui renderer ([ab06693a](https://github.com/folke/zaly/commit/ab06693a))
- **tui:** Added spinner ([10702d9e](https://github.com/folke/zaly/commit/10702d9e))
- **tui:** Added progress bar ([287bd7fd](https://github.com/folke/zaly/commit/287bd7fd))
- **tui:** Added demos ([b98cd9ea](https://github.com/folke/zaly/commit/b98cd9ea))
- **renderer:** Cleaner impl of diffing existing vs new lines ([d0ce618a](https://github.com/folke/zaly/commit/d0ce618a))
- **markdown:** Added markdown image support ([9ec6e416](https://github.com/folke/zaly/commit/9ec6e416))
- **input:** Added input / keymaps decoder / router ([475d012d](https://github.com/folke/zaly/commit/475d012d))
- **node:** Node.splice as the only mutation point for Node.children ([068c42fc](https://github.com/folke/zaly/commit/068c42fc))
- **demo:** Demo updates ([fa9d73c0](https://github.com/folke/zaly/commit/fa9d73c0))
- **renderer:** Consolodate ui/stream rendering in one sync render phase ([43560b9d](https://github.com/folke/zaly/commit/43560b9d))
- **overlay:** Added overlay renderer and components ([ca4f963f](https://github.com/folke/zaly/commit/ca4f963f))
- **node:** Added support for node visibility ([197e486b](https://github.com/folke/zaly/commit/197e486b))
- **render:** Mount/unmount start/stop ([c9abb68b](https://github.com/folke/zaly/commit/c9abb68b))
- **widgets:** Menu/autocomplete widget ([5acdba17](https://github.com/folke/zaly/commit/5acdba17))
- **ctx:** Added MountCtx ([903a8194](https://github.com/folke/zaly/commit/903a8194))
- **themes:** Generate a bunch of themes based on shiki themes and tokyonight.nvim ([5ab914ed](https://github.com/folke/zaly/commit/5ab914ed))
- **theme:** Wire-up Theme.shiki to shiki highlighter ([dd6854a0](https://github.com/folke/zaly/commit/dd6854a0))
- **reactive:** Added reactive signals / effects / memos ([d4c9b612](https://github.com/folke/zaly/commit/d4c9b612))
- **node:** Make visibility reactive ([4edf8cb2](https://github.com/folke/zaly/commit/4edf8cb2))
- **reactive:** Tag accessors/setters with a custom symbol ([ab47d178](https://github.com/folke/zaly/commit/ab47d178))
- **image:** Make sharp an optional dependency ([2805e629](https://github.com/folke/zaly/commit/2805e629))
- **input:** Added proper clipboard support for images and files ([53b057b5](https://github.com/folke/zaly/commit/53b057b5))
- **spinner:** Allow frames to be a SpinnerStyle ([21d11982](https://github.com/folke/zaly/commit/21d11982))
- Added logger and log() widgets ([2c1cd83d](https://github.com/folke/zaly/commit/2c1cd83d))
- **autocomplete:** Better autocomplete with files/actions/github completion sources ([9b6c0347](https://github.com/folke/zaly/commit/9b6c0347))
- **themes:** Pre-build themes and export them under @zaly/tui/themes ([bff6e865](https://github.com/folke/zaly/commit/bff6e865))
- **ai:** First version of ai provider generalisation ([d25e5811](https://github.com/folke/zaly/commit/d25e5811))
- **models:** Models filter ([5a2dcfe0](https://github.com/folke/zaly/commit/5a2dcfe0))
- **auth:** Added auth provider ([1216831d](https://github.com/folke/zaly/commit/1216831d))
- **providers:** Allow registering custom providers ([a47e2238](https://github.com/folke/zaly/commit/a47e2238))
- **auth:** Use auth in models filter ([9efe0ecd](https://github.com/folke/zaly/commit/9efe0ecd))
- **ai:** Get rid of tokenCount in favor of overflow detection ([062473c4](https://github.com/folke/zaly/commit/062473c4))
- **ai/json:** Lenient json parsing with jsonrepair ([c391c2c1](https://github.com/folke/zaly/commit/c391c2c1))
- **ai/json:** Json schema coersion ([57693e6c](https://github.com/folke/zaly/commit/57693e6c))
- **ai/json:** Json schema validator ([26196024](https://github.com/folke/zaly/commit/26196024))
- **ai/json:** Stringify json with validation errors as comments ([29ec1933](https://github.com/folke/zaly/commit/29ec1933))
- **agent:** Added agent tools and tool calling ([86de9a9b](https://github.com/folke/zaly/commit/86de9a9b))
- **ai/utils:** Added loop detection ([f0d9ae56](https://github.com/folke/zaly/commit/f0d9ae56))
- **ai/agent:** Wire loop detector and maxErrors/maxBudget in agent loop ([ce4e2fb8](https://github.com/folke/zaly/commit/ce4e2fb8))
- **tools:** Throw on output validation errros instead of returning the error to the LLM ([d8e9e47e](https://github.com/folke/zaly/commit/d8e9e47e))
- **ai:** Added prompt ([8113ddb4](https://github.com/folke/zaly/commit/8113ddb4))
- **agent:** V0 of agent ([25a80a5b](https://github.com/folke/zaly/commit/25a80a5b))
- **ai:** Generic Message ([93abbe59](https://github.com/folke/zaly/commit/93abbe59))
- **events:** Make Emitter generic so it can be re-used by sessions ([bdb1214d](https://github.com/folke/zaly/commit/bdb1214d))
- **agent/utils:** Added uuidv7 ([fea0db22](https://github.com/folke/zaly/commit/fea0db22))
- **ai/session:** Move agent session management to its own file ([fa47a98f](https://github.com/folke/zaly/commit/fa47a98f))
- **agent:** Add message cost to usage ([8441fc58](https://github.com/folke/zaly/commit/8441fc58))
- **agent/session:** Added session loading from jsonl files ([68550c5a](https://github.com/folke/zaly/commit/68550c5a))
- **ai:** Added anthropic ([2d3eced5](https://github.com/folke/zaly/commit/2d3eced5))
- **shared:** Move image handling to shared ([82e7303f](https://github.com/folke/zaly/commit/82e7303f))
- **agent:** Added permissions policies ([3b93bc26](https://github.com/folke/zaly/commit/3b93bc26))
- **ai:** Wire up image/video/pdf/audio support ([d111913a](https://github.com/folke/zaly/commit/d111913a))
- **ai:** Allow tool results to have TextParts with a format (like json, markdown, ...). Use as a rendering hint in tui ([706d430d](https://github.com/folke/zaly/commit/706d430d))
- **agent:** PermissionPolicy.resolve() ([c2f60692](https://github.com/folke/zaly/commit/c2f60692))
- Use pathe instead of node:path in all the places ([2644f0aa](https://github.com/folke/zaly/commit/2644f0aa))
- Added glob utility ([bbc6aa33](https://github.com/folke/zaly/commit/bbc6aa33))
- **shared:** Added shared process utility ([f058c383](https://github.com/folke/zaly/commit/f058c383))
- **agent:** Added fetch tool ([ec39fd5c](https://github.com/folke/zaly/commit/ec39fd5c))
- **agent:** Added edit tool ([aaad7ed7](https://github.com/folke/zaly/commit/aaad7ed7))
- **agent:** Added read tool ([e418237f](https://github.com/folke/zaly/commit/e418237f))
- **agent:** Added write tool ([b0804e1f](https://github.com/folke/zaly/commit/b0804e1f))
- **shared/process:** Capture combined process output chunks ([2f27c987](https://github.com/folke/zaly/commit/2f27c987))
- **ai:** Added support for MetaPart used by tools to return meta information ([8270fdbd](https://github.com/folke/zaly/commit/8270fdbd))
- **ai:** Tools can now return meta data that can later be used (file freshness etc) ([7af532d6](https://github.com/folke/zaly/commit/7af532d6))
- **agent/tools:** Structured output including MetaParts for tools ([a78f458b](https://github.com/folke/zaly/commit/a78f458b))
- **agent/tasks:** Generic way of dealing with running background tasks/tools ([922a1c33](https://github.com/folke/zaly/commit/922a1c33))
- **agent:** Make read/fetch parallel by default ([69626470](https://github.com/folke/zaly/commit/69626470))
- **agent:** Added bash tool with automatic backgrounding ([0bcc5264](https://github.com/folke/zaly/commit/0bcc5264))
- **agent:** Agent tools to manage tasks ([6125a46d](https://github.com/folke/zaly/commit/6125a46d))
- **agent:** Agent wakeup tool ([b6be3738](https://github.com/folke/zaly/commit/b6be3738))
- **agent/read:** Allow negative file offsets to read end of the file ([ba832720](https://github.com/folke/zaly/commit/ba832720))
- **ai/format:** Allow nesting MetaParts ([0fd7407a](https://github.com/folke/zaly/commit/0fd7407a))
- **agent/session:** Added claude session converter ([2fde8511](https://github.com/folke/zaly/commit/2fde8511))
- **agent:** Added awaitIdle ([97c27406](https://github.com/folke/zaly/commit/97c27406))
- **agent:** Added search tool ([86094539](https://github.com/folke/zaly/commit/86094539))
- **agent/tools:** Added sub agents ([875a0c48](https://github.com/folke/zaly/commit/875a0c48))
- **agent:** Wire up the permission system in tools ([0e1f312d](https://github.com/folke/zaly/commit/0e1f312d))
- **agent:** Added skills support ([1cdac024](https://github.com/folke/zaly/commit/1cdac024))
- **agent:** Agent swarms ([0eac1ec3](https://github.com/folke/zaly/commit/0eac1ec3))
- **cli:** Initial version of cli ([371364bd](https://github.com/folke/zaly/commit/371364bd))
- **shared:** Added generic registry ([b34e6596](https://github.com/folke/zaly/commit/b34e6596))
- **agent:** Added tool registry ([11cc7ee1](https://github.com/folke/zaly/commit/11cc7ee1))
- **shared:** WithError helper ([0e227dd7](https://github.com/folke/zaly/commit/0e227dd7))
- **shared:** Move agent's Emitter to shared ([950c3ef0](https://github.com/folke/zaly/commit/950c3ef0))
- **tui:** Use Emitter class from @zaly/shared ([1845c3b0](https://github.com/folke/zaly/commit/1845c3b0))
- **shared/emitter:** Added AsyncEmitter ([34fa5219](https://github.com/folke/zaly/commit/34fa5219))
- **tui/ansi:** Added stripAnsi helper ([a9d5563b](https://github.com/folke/zaly/commit/a9d5563b))
- **shared/image:** Image detect now supports urls and file uris ([5c788572](https://github.com/folke/zaly/commit/5c788572))
- **cli:** Added support for pasting pdf/image data and regular file names ([bf60b16a](https://github.com/folke/zaly/commit/bf60b16a))
- **reactive:** Signals now also have a get/set on the array object ([b3f10343](https://github.com/folke/zaly/commit/b3f10343))
- **shared:** Generalize file type/format detection with impl for image/pdf/text ([89531836](https://github.com/folke/zaly/commit/89531836))
- **cli:** Better tool result formatting ([fe4f8e46](https://github.com/folke/zaly/commit/fe4f8e46))
- **ai/types:** FilePart file source ([e1236b8f](https://github.com/folke/zaly/commit/e1236b8f))
- **agent/read:** Make the read tool use the new fileDetect for image/pdf support ([f4a566f9](https://github.com/folke/zaly/commit/f4a566f9))
- **ai:** Added composable content part transform pipeline ([999ed403](https://github.com/folke/zaly/commit/999ed403))
- **ai/openai:** Use transform pipeline ([ad683cc0](https://github.com/folke/zaly/commit/ad683cc0))
- **ai/model:** Pre-apply model capability transforms before sending messages to providers ([8a18b77a](https://github.com/folke/zaly/commit/8a18b77a))
- **agent/fetch:** Add image attachment support from image urls to fetch ([94c28f60](https://github.com/folke/zaly/commit/94c28f60))
- **agent/tools:** Adjust tool schema descriptions based on model capabilities for fetch/read ([1f3c180a](https://github.com/folke/zaly/commit/1f3c180a))
- **ai/image:** Added image compression to the content transform pipeline ([fe1aa566](https://github.com/folke/zaly/commit/fe1aa566))
- **agent:** Added model caching ([276fb022](https://github.com/folke/zaly/commit/276fb022))
- **cli:** Replay session history when loading an existing session ([bed8bd3a](https://github.com/folke/zaly/commit/bed8bd3a))
- **cli:** Added reasoning widget ([8ff5d080](https://github.com/folke/zaly/commit/8ff5d080))
- **reactive:** Added untrack() to run async functions outside of reactive tracking ([db2a673b](https://github.com/folke/zaly/commit/db2a673b))
- **ai/model:** Wire maxTokens to model/provider ([35cd053f](https://github.com/folke/zaly/commit/35cd053f))
- **agent:** Added notify() functionality ([9ed61735](https://github.com/folke/zaly/commit/9ed61735))
- **agent:** Added notifier that sends time awareness, model changed, session start/resume, context pressure notifications ([e516b3be](https://github.com/folke/zaly/commit/e516b3be))
- **session:** Session.root() and Session.modelId() ([503f8812](https://github.com/folke/zaly/commit/503f8812))
- **ai/anthropic:** Rename system messages to system-reminder, since that seems what anthropic models are trained on ([b8a8493f](https://github.com/folke/zaly/commit/b8a8493f))
- **agent:** Added prompt generators for agent/env/model ([704af418](https://github.com/folke/zaly/commit/704af418))
- **agent/tools:** Track full reads/writes on tool message meta ([572c39d2](https://github.com/folke/zaly/commit/572c39d2))
- **ai:** Expose session message ids as Message.id & Message.ts ([6a73e5b1](https://github.com/folke/zaly/commit/6a73e5b1))
- **agent/session:** Improved the claude code session importer ([dbdcdce8](https://github.com/folke/zaly/commit/dbdcdce8))
- **tools:** Expose types of read/write/edit tools ([e5a11adb](https://github.com/folke/zaly/commit/e5a11adb))
- **agent:** Added Agent.pressure() to get context pressure level and info ([274e0d07](https://github.com/folke/zaly/commit/274e0d07))
- **agent:** Added masker that triggers at discrete context pressure intervals (starting at 75%) ([0b52fbe3](https://github.com/folke/zaly/commit/0b52fbe3))
- **agent:** Added .agents/ resource handling ([a6716ce4](https://github.com/folke/zaly/commit/a6716ce4))
- **agent/skills:** Use findResource to locate skills ([b8b1e866](https://github.com/folke/zaly/commit/b8b1e866))
- **agent/prompt:** Added support for AGENTS.md / MEMORY.md ([4d084a7d](https://github.com/folke/zaly/commit/4d084a7d))
- **ai:** Added safeParseToolParams helper that returns a Partial of a Tool's (unvalidated) params ([07493e4d](https://github.com/folke/zaly/commit/07493e4d))
- **ai:** Added extractToolCalls helper ([d8706135](https://github.com/folke/zaly/commit/d8706135))
- **ai/tools:** ExtractToolCalls now also returns the message ([b0d1dd7b](https://github.com/folke/zaly/commit/b0d1dd7b))
- **session:** Write SessionMeta deltas instead of the full thing for every message ([3b9dccd1](https://github.com/folke/zaly/commit/3b9dccd1))
- **ai:** ExtractToolCalls now alos yields message idx ([0d32a860](https://github.com/folke/zaly/commit/0d32a860))
- **shared:** RandomHash ([1a17e4fb](https://github.com/folke/zaly/commit/1a17e4fb))
- **shared/process:** Use new process stream utilities in bash tool ([835c0a9d](https://github.com/folke/zaly/commit/835c0a9d))
- **shared/text:** Added helpers to clean text: binary, ansi, adversarial, unicode, newlines, ... ([b7a2d73a](https://github.com/folke/zaly/commit/b7a2d73a))
- **ai:** Clean all text parts with the sanitizeText content transform ([8901a30f](https://github.com/folke/zaly/commit/8901a30f))
- **shared/files:** Encode/decode paths to be used in a file name ([648d15f4](https://github.com/folke/zaly/commit/648d15f4))
- **agent:** ZalyPaths ([c013439c](https://github.com/folke/zaly/commit/c013439c))
- **agent:** Session manager ([69481d16](https://github.com/folke/zaly/commit/69481d16))
- **ai/format:** Allow toXml to skip indent ([58823daa](https://github.com/folke/zaly/commit/58823daa))
- **ai/transform:** Added support for all parts to ContentTransform ([949d6771](https://github.com/folke/zaly/commit/949d6771))
- **agent/claude:** Convert claude code usage blocks to zaly format ([b29b7704](https://github.com/folke/zaly/commit/b29b7704))
- **agent/session:** Implement actual compaction on a session ([37365a01](https://github.com/folke/zaly/commit/37365a01))
- **agent:** Added compaction with file/command frecency usage ([b9f52f8a](https://github.com/folke/zaly/commit/b9f52f8a))
- **agent:** Wire up compaction in the agent ([a325b33b](https://github.com/folke/zaly/commit/a325b33b))
- **agent/session:** Autostart session on first node creation ([1d0dcff6](https://github.com/folke/zaly/commit/1d0dcff6))
- **agent/session:** Simplified message chain resolving in case of compaction ([d65335b2](https://github.com/folke/zaly/commit/d65335b2))
- **agent/session:** Session memory store ([4de21a9f](https://github.com/folke/zaly/commit/4de21a9f))
- **agent/session:** Chunk based jsonl session store (only reads what it needs) ([acc1784e](https://github.com/folke/zaly/commit/acc1784e))
- **agent/notify:** Use Session events in notify and added cwd/model/session-resum/start events for the agent ([1590d4dc](https://github.com/folke/zaly/commit/1590d4dc))
- **cli:** Compaction action ([09b333b3](https://github.com/folke/zaly/commit/09b333b3))
- **ai:** Added openai responses provider ([3cdffb2a](https://github.com/folke/zaly/commit/3cdffb2a))
- **agent:** Added codex oauth flow ([5c0dbd33](https://github.com/folke/zaly/commit/5c0dbd33))
- **ai:** Fully working oauth openai codex models ([680d0315](https://github.com/folke/zaly/commit/680d0315))
- **tui/widget:** Widget() is now a real component that resolves the node once at build time, instead of on each render ([a45aac88](https://github.com/folke/zaly/commit/a45aac88))
- **tui/widgets:** A bunch of widgets now accept Reactive<T> values instead of T ([75c628bf](https://github.com/folke/zaly/commit/75c628bf))
- **tui/reactive:** Added createContext/useContext ([7f730c7f](https://github.com/folke/zaly/commit/7f730c7f))
- **tui/node:** Add a default RenderContext available to widgets ([fb58d0d4](https://github.com/folke/zaly/commit/fb58d0d4))
- **tui/box:** Width:"fit" ([67a58f58](https://github.com/folke/zaly/commit/67a58f58))
- **tui/widget:** Lazy-create of child widget so that they always run in a valid render context ([98ae79a2](https://github.com/folke/zaly/commit/98ae79a2))
- **tui/builder:** Expose theme on style builder ([ed7d409e](https://github.com/folke/zaly/commit/ed7d409e))
- **tui/node:** Cleanup node state type ([3630cbf5](https://github.com/folke/zaly/commit/3630cbf5))
- **tui/node:** Use AsyncTrackerContext to allow createAsync to work ([e23336c7](https://github.com/folke/zaly/commit/e23336c7))
- **tui/text:** Simplified text formatting ([b2f31f1f](https://github.com/folke/zaly/commit/b2f31f1f))
- **tui/markdown:** Simplify markdown() widget by using formatText directly ([dd6430f6](https://github.com/folke/zaly/commit/dd6430f6))
- **tui/style:** Allow passing a style ref/Style to Style.style to override ([914ecee5](https://github.com/folke/zaly/commit/914ecee5))
- **tui/flex:** Consolodate all flex layout functionality ([eeb9df71](https://github.com/folke/zaly/commit/eeb9df71))
- **tui/widgets:** Added show() widget ([37f75ed5](https://github.com/folke/zaly/commit/37f75ed5))
- **tui/ansi:** TruncateAnsi ([446feea7](https://github.com/folke/zaly/commit/446feea7))
- **tui:** Better padding for markdown code blocks ([d499dd7c](https://github.com/folke/zaly/commit/d499dd7c))
- **ai/model:** Allow overriding model spec in loadModel ([4a21d083](https://github.com/folke/zaly/commit/4a21d083))
- **cli:** Tons of widget updates for the cli tui ([12a0b0c9](https://github.com/folke/zaly/commit/12a0b0c9))
- **tui/reactive:** Fixed createAsync() ([f31604a3](https://github.com/folke/zaly/commit/f31604a3))
- **tui/reactive:** Added createRenderEffect() ([64a63e22](https://github.com/folke/zaly/commit/64a63e22))
- **tui/widget:** Allow widgets to define/consume props.children ?: Node[] ([172291da](https://github.com/folke/zaly/commit/172291da))
- **tui/node:** Introduce the concept of layoutChildren() used by box layouts ([2d253c8d](https://github.com/folke/zaly/commit/2d253c8d))
- **ai/model:** Fetch with retry by default ([8316faf6](https://github.com/folke/zaly/commit/8316faf6))
- **ai/format:** Added justText to stringify just the type:text parts ([603bbb8b](https://github.com/folke/zaly/commit/603bbb8b))
- **agent/tools:** Track read offsets ([2c2ca552](https://github.com/folke/zaly/commit/2c2ca552))
- **shared/utils:** Clamp() ([7cedea87](https://github.com/folke/zaly/commit/7cedea87))
- **tui/reactive:** Added toAccessor to create an untracked accessor ([5d98f105](https://github.com/folke/zaly/commit/5d98f105))
- **tui/text:** Added formatLines to format line numbers etc ([6754c6bc](https://github.com/folke/zaly/commit/6754c6bc))
- **tui/code:** Added optional line numbering to code() ([42ab6fd6](https://github.com/folke/zaly/commit/42ab6fd6))
- **cli/tools:** Better tool call result rendering ([d47c4861](https://github.com/folke/zaly/commit/d47c4861))
- **cli:** Limit preview output for read/write ([9a5720ea](https://github.com/folke/zaly/commit/9a5720ea))
- **tui/ansi:** Allow custom truncation string for truncateAnsi ([129d6173](https://github.com/folke/zaly/commit/129d6173))
- **tui/text:** Allow text fn to return a Reactive<string> ([eef976b8](https://github.com/folke/zaly/commit/eef976b8))
- **tui/text:** FormatLines can now also truncate long lines ([8916df28](https://github.com/folke/zaly/commit/8916df28))
- **agent/write:** Store original file in case of overwriting ([9134ba28](https://github.com/folke/zaly/commit/9134ba28))
- **tui/diff:** Add proper diff support and widget ([ce301e9b](https://github.com/folke/zaly/commit/ce301e9b))
- **cli:** Drop title from edit/write diff widget ([e76e3aba](https://github.com/folke/zaly/commit/e76e3aba))
- **tui/layout:** Allow nodes to expose their intrinsic size that is used by flex layout calculation ([5d2657ea](https://github.com/folke/zaly/commit/5d2657ea))
- **tui/themes:** Added more shiki generated themes ([7b26bed7](https://github.com/folke/zaly/commit/7b26bed7))
- **shared:** Added compare ([9e5d671b](https://github.com/folke/zaly/commit/9e5d671b))
- **ai/models:** Added filtering by id/fn and sort by alpha asc, num desc ([39aa7157](https://github.com/folke/zaly/commit/39aa7157))
- **tui/themes:** Load theme by name or path ([b27f4127](https://github.com/folke/zaly/commit/b27f4127))
- **shared/registry:** Return sorted keys ([01ecefc9](https://github.com/folke/zaly/commit/01ecefc9))
- **shared:** Added env module ([c192c6ae](https://github.com/folke/zaly/commit/c192c6ae))
- **tui:** Custom handling in ansiColor / markdown() / code() when !hasColors ([ff135f56](https://github.com/folke/zaly/commit/ff135f56))
- **tui/log:** Apply custom log styles with !hasColors ([06d1769c](https://github.com/folke/zaly/commit/06d1769c))
- **cli:** Added citty for arg handling ([25e19c5e](https://github.com/folke/zaly/commit/25e19c5e))
- **dev:** Added api extractor to z ([b9a3f346](https://github.com/folke/zaly/commit/b9a3f346))
- **dev:** Added build:\* to z build ([ec412866](https://github.com/folke/zaly/commit/ec412866))
- **dev:** Added import benching ([a66f32ea](https://github.com/folke/zaly/commit/a66f32ea))
- **dev:** Added peerDependencies to bench ([da25d781](https://github.com/folke/zaly/commit/da25d781))
- **dev:** Select runtime for imports bench ([48fccec3](https://github.com/folke/zaly/commit/48fccec3))
- **shared/env:** Added isBun ([16298978](https://github.com/folke/zaly/commit/16298978))
- **tui/overlay:** Simplify overlay management ([9356f772](https://github.com/folke/zaly/commit/9356f772))
- **tui/reactive:** Phase 1 of detaching reactive owner from Node ([8c92a2f0](https://github.com/folke/zaly/commit/8c92a2f0))
- **tui/renderer:** Render surfaces now accept ()->Node, which runs the fn inside a new root context ([8cdab82f](https://github.com/folke/zaly/commit/8cdab82f))
- **tui/reactive:** CreateContext overloads ([529ae169](https://github.com/folke/zaly/commit/529ae169))
- **tui/renderer:** Setup the renderer rootOwner and use that for all widgets' parent owner ([14b39d17](https://github.com/folke/zaly/commit/14b39d17))
- **tui/reactive:** Properly working createAsync ([c55821d9](https://github.com/folke/zaly/commit/c55821d9))
- **tui/reactive:** Added createRef and Node.ref() ([dca7ab99](https://github.com/folke/zaly/commit/dca7ab99))
- **agent:** Expose zalyPaths.state ([b70cf0e1](https://github.com/folke/zaly/commit/b70cf0e1))
- **tui/box:** Implemented height + verticalAlign ([62e31c7b](https://github.com/folke/zaly/commit/62e31c7b))
- **tui/reactive:** Added createStore ([2525a9a4](https://github.com/folke/zaly/commit/2525a9a4))
- **cli/app:** Faster messages replay ([d34dd644](https://github.com/folke/zaly/commit/d34dd644))
- **cli:** Load model from --model, state or session ([246f8369](https://github.com/folke/zaly/commit/246f8369))
- **tui/markdown:** Async rendering for markdown ([048266bb](https://github.com/folke/zaly/commit/048266bb))
- **tui/core:** Added createRender to resolve all asyncs before rendering ([2c9cbf3d](https://github.com/folke/zaly/commit/2c9cbf3d))
- **tui/shiki:** Shiki refactor + progressive markdown code block highlighting ([d5be2843](https://github.com/folke/zaly/commit/d5be2843))
- **tui/stream:** Re-use createRender for sync rendering in stream ([f4df8850](https://github.com/folke/zaly/commit/f4df8850))
- **tui/shiki:** Added shiki.createLoader ([33f7df61](https://github.com/folke/zaly/commit/33f7df61))
- **tui/node:** Node.state now uses a createStore for reactivity ([bc6b6373](https://github.com/folke/zaly/commit/bc6b6373))
- **tui/bubble:** Blue bubble icon for pending tool calls ([e6682a71](https://github.com/folke/zaly/commit/e6682a71))
- **agent:** Emit tool-calls ([e44a9bcd](https://github.com/folke/zaly/commit/e44a9bcd))
- **cli/bubble:** Tool pending bubble now has a spinner ([b4b03467](https://github.com/folke/zaly/commit/b4b03467))
- **tui/spinner:** Make spinner color reactive ([d1e58dc4](https://github.com/folke/zaly/commit/d1e58dc4))
- **cli/stream:** Better rendering for pending tool calls ([5bac0cfd](https://github.com/folke/zaly/commit/5bac0cfd))
- **tui/autocomplete:** Let autocomplete grow/shrink when needed ([3420a79b](https://github.com/folke/zaly/commit/3420a79b))
- **dev/bench:** Added devDependencies to bench --imports ([6c3d40ee](https://github.com/folke/zaly/commit/6c3d40ee))
- **tui/stream:** Simplify stream rendering ([f30defeb](https://github.com/folke/zaly/commit/f30defeb))
- **cli:** Order footer ui like Neovim ([9af56bc2](https://github.com/folke/zaly/commit/9af56bc2))
- **dev:** Added z exports ([d8491a91](https://github.com/folke/zaly/commit/d8491a91))
- **dev/build:** Added --no-scripts ([d1a6d024](https://github.com/folke/zaly/commit/d1a6d024))
- **dev:** Added update commmand ([b4252bfc](https://github.com/folke/zaly/commit/b4252bfc))
- **ai/models:** Added registerModel ([73830da7](https://github.com/folke/zaly/commit/73830da7))
- **agent:** Export prompt registry ([b02a4906](https://github.com/folke/zaly/commit/b02a4906))
- **cli:** Set process title to zaly ([518b4b1a](https://github.com/folke/zaly/commit/518b4b1a))
- **shared/registry:** Replace old entry on dispose ([6a34ae3e](https://github.com/folke/zaly/commit/6a34ae3e))
- **shared/emitter:** Add abort support ([52834bb7](https://github.com/folke/zaly/commit/52834bb7))
- **agent:** Simplifiy Agent.notify ([b6680344](https://github.com/folke/zaly/commit/b6680344))
- **agent:** Add optional timeout to waitIdle ([efd89674](https://github.com/folke/zaly/commit/efd89674))
- **agent:** Add optional abort reason ([8f2a0672](https://github.com/folke/zaly/commit/8f2a0672))
- **agent:** Expose active abort signal ([f0c61345](https://github.com/folke/zaly/commit/f0c61345))
- **shared/emitter:** Added Emitter.clear() ([907f63c6](https://github.com/folke/zaly/commit/907f63c6))
- **shared/paths:** Move zalyPaths to shared and use XDG ([54145f07](https://github.com/folke/zaly/commit/54145f07))
- **shared/emitter:** Allow passing an abort signal to automatically unsubscribe listeners ([fff8b85a](https://github.com/folke/zaly/commit/fff8b85a))
- **shared/glob:** Optimized and improved glob ([846bf744](https://github.com/folke/zaly/commit/846bf744))
- **dev:** Added typia schema gen to build ([b1f5dfca](https://github.com/folke/zaly/commit/b1f5dfca))
- **shared/utils:** Better findUp ([937de001](https://github.com/folke/zaly/commit/937de001))
- **shared/utils:** FindUp can now check multiple names at once ([2f2339e2](https://github.com/folke/zaly/commit/2f2339e2))
- **shared/utils:** WrapError() ([db442196](https://github.com/folke/zaly/commit/db442196))
- **shared/utils:** WithLock ([df63b101](https://github.com/folke/zaly/commit/df63b101))
- **shared/utils:** Added atomicWriteFile() ([295345c7](https://github.com/folke/zaly/commit/295345c7))
- **shared/json:** Atomic/locked json file updates ([106e1c9b](https://github.com/folke/zaly/commit/106e1c9b))
- **shared/paths:** ProjectPaths ([18afef75](https://github.com/folke/zaly/commit/18afef75))
- Added @zaly/config ([e136e4c4](https://github.com/folke/zaly/commit/e136e4c4))
- **config/state:** State for transient settings ([e0c7d730](https://github.com/folke/zaly/commit/e0c7d730))
- **shared/json:** Return updated data for writeJson ([6c6ebabe](https://github.com/folke/zaly/commit/6c6ebabe))
- **agent/session:** Simplified session settings ([e8116e5c](https://github.com/folke/zaly/commit/e8116e5c))
- **shared/emitter:** Emit() is now fully async. Also added emitSerial() ([8d8d8d4d](https://github.com/folke/zaly/commit/8d8d8d4d))
- **agent/context:** Make Session required on AgentContext ([3ec67a3c](https://github.com/folke/zaly/commit/3ec67a3c))
- **agent/sessions:** Better session management ([bdc70961](https://github.com/folke/zaly/commit/bdc70961))
- **cli:** Wire up cli flags with config ([52a9b5d4](https://github.com/folke/zaly/commit/52a9b5d4))
- **config:** Env var json reviver and show missing env vars with --print-config ([66d44470](https://github.com/folke/zaly/commit/66d44470))
- **shared:** Added lazy cache impl ([ff9b885e](https://github.com/folke/zaly/commit/ff9b885e))
- **plugins:** Plugin API. WIP ([2c11d646](https://github.com/folke/zaly/commit/2c11d646))
- **tui/spinner:** Optional idle char (instead of space) ([6ad5aa69](https://github.com/folke/zaly/commit/6ad5aa69))
- **tui:** Added divider() ([be1364aa](https://github.com/folke/zaly/commit/be1364aa))
- **config:** Added permissions to settings ([2ff04cd3](https://github.com/folke/zaly/commit/2ff04cd3))
- **agent/context:** Added AgentContext.useSession to properly swap sessions ([4e4881fe](https://github.com/folke/zaly/commit/4e4881fe))
- **cli:** Move autocomplete in an overlay ([38b20447](https://github.com/folke/zaly/commit/38b20447))
- **tui/logger:** Allow wrapping logger nodes before adding to the stream ([1ba4a0c8](https://github.com/folke/zaly/commit/1ba4a0c8))
- **shared/path:** Better path pretty print ([bc3c8408](https://github.com/folke/zaly/commit/bc3c8408))
- **tui/renderer:** Propagate Node emitter listener errors to the stream ([a16c39bf](https://github.com/folke/zaly/commit/a16c39bf))
- **tui:** Added log notify style that shows a notification ([e581fb22](https://github.com/folke/zaly/commit/e581fb22))
- **cli/actions:** Ctrl+c now cancels current input or exits on second press ([f488610b](https://github.com/folke/zaly/commit/f488610b))
- **cli/statusline:** Show percentage of used context ([7f62665a](https://github.com/folke/zaly/commit/7f62665a))
- **ai/content:** Added a saftey truncate of 60Kb ([ef45d923](https://github.com/folke/zaly/commit/ef45d923))
- **agent/tools:** Added proper truncate and used it for the bash tool ([f7a720b8](https://github.com/folke/zaly/commit/f7a720b8))
- **agent/prompt:** Add fd/fdfind/rg availability to the env prompt ([ea2e82d4](https://github.com/folke/zaly/commit/ea2e82d4))
- **cli:** Map esc to abort agent run ([3254eb83](https://github.com/folke/zaly/commit/3254eb83))
- **agent:** Grep/find tool ([7df18b62](https://github.com/folke/zaly/commit/7df18b62))
- **cli:** Let other tools detect zaly as an AI agent ([5f0d68f5](https://github.com/folke/zaly/commit/5f0d68f5))
- **tui:** Get rid of the live nodes concept. No longer needed. Nodes are live as long as they are not in scrollback. then they get dropped ([6ef75fd3](https://github.com/folke/zaly/commit/6ef75fd3))
- **logger:** Wire up the logger in all the places ([72cc4e03](https://github.com/folke/zaly/commit/72cc4e03))
- **cli:** Better zaly models ([cafcc1f7](https://github.com/folke/zaly/commit/cafcc1f7))
- **tui:** Refactored key bindings / actions (simplified) ([de289021](https://github.com/folke/zaly/commit/de289021))
- **tui:** Picker ([32f2cf68](https://github.com/folke/zaly/commit/32f2cf68))
- **cli:** Extract CommandDef type for args ([16488aa8](https://github.com/folke/zaly/commit/16488aa8))
- **cli:** Debug sub command ([0579ffa2](https://github.com/folke/zaly/commit/0579ffa2))
- **agent:** Frecency based masking ([80867f85](https://github.com/folke/zaly/commit/80867f85))
- **agent/tools:** Optimized grep/find output ([87b61a60](https://github.com/folke/zaly/commit/87b61a60))
- **cli:** Added support for user keymaps ([1dacc2af](https://github.com/folke/zaly/commit/1dacc2af))
- **tui:** Improved and simplified paste and attachments ([96df15a7](https://github.com/folke/zaly/commit/96df15a7))
- **tui/input:** Atomic delete for attachment markers and custom formatters ([4dc02755](https://github.com/folke/zaly/commit/4dc02755))
- **tui/overlay:** Added relative positioning to screen/ui/stream ([58257f31](https://github.com/folke/zaly/commit/58257f31))
- **tui:** Picker ([77ab49c5](https://github.com/folke/zaly/commit/77ab49c5))
- **cli:** Big actions refactor + added model/reasoning pickder ([612ba758](https://github.com/folke/zaly/commit/612ba758))
- **cli:** Added /theme ([49c2bafc](https://github.com/folke/zaly/commit/49c2bafc))
- **cli:** Added permission ask workflow ([be1afa24](https://github.com/folke/zaly/commit/be1afa24))
- **tui:** Hide input cursor when losing terminal focus ([9543f7e0](https://github.com/folke/zaly/commit/9543f7e0))
- **cli:** Automatically inject file references ([9c4f5da6](https://github.com/folke/zaly/commit/9c4f5da6))
- **cli:** Load .env files ([b1236890](https://github.com/folke/zaly/commit/b1236890))
- **ai/provider:** Added tool-call-delta streaming events ([f23dcd53](https://github.com/folke/zaly/commit/f23dcd53))
- **agent:** More events and TokenUsage ([65b88070](https://github.com/folke/zaly/commit/65b88070))
- **tui:** Picker/notifier service ([0661686d](https://github.com/folke/zaly/commit/0661686d))
- **cli:** Plugin support!! ([df858094](https://github.com/folke/zaly/commit/df858094))
- **cli:** Added !bash commands to composer ([31c53786](https://github.com/folke/zaly/commit/31c53786))
- **cli:** Refactored injected toolUse ([5d389db1](https://github.com/folke/zaly/commit/5d389db1))
- **shared:** Proper leanient yaml parsing and frontmatter for skills ([14d80735](https://github.com/folke/zaly/commit/14d80735))
- **agent:** Better Agent.send Api ([0ffcdfa1](https://github.com/folke/zaly/commit/0ffcdfa1))
- **tui/stream:** Added sticky option for nodes to remain at the bottom of the stream ([b9d1133c](https://github.com/folke/zaly/commit/b9d1133c))
- **agent/skills:** Prevent double activation of skills ([4d2effb0](https://github.com/folke/zaly/commit/4d2effb0))
- **cli:** Added support for pending messages (sticky with spinner) ([e98d1c82](https://github.com/folke/zaly/commit/e98d1c82))
- **tui/input:** Optional validate before submit ([3da85103](https://github.com/folke/zaly/commit/3da85103))
- **shared:** Args parsing and shell split ([ef738402](https://github.com/folke/zaly/commit/ef738402))
- **app:** Add skills to slash commands ([6352cb29](https://github.com/folke/zaly/commit/6352cb29))
- **cli:** Composer plugins refactor ([d7becd78](https://github.com/folke/zaly/commit/d7becd78))
- **tui/input:** Added input history ([57c8029c](https://github.com/folke/zaly/commit/57c8029c))
- **tui/stream:** Separate viewport from scrollback queue. Realtime rendering now ([49a6a44b](https://github.com/folke/zaly/commit/49a6a44b))
- **tui:** Shiki worker threads ([75d106c6](https://github.com/folke/zaly/commit/75d106c6))
- **agent:** Markdown prompt template commands ([16bbb67b](https://github.com/folke/zaly/commit/16bbb67b))
- **cli:** Added --help for slash commands + skills + template commands ([e6c0f375](https://github.com/folke/zaly/commit/e6c0f375))
- **cli:** Assistant messages now show as pending/sticky while streaming ([d641370a](https://github.com/folke/zaly/commit/d641370a))
- **ai/anthropic:** Align thinking options with newer APIs ([93ade975](https://github.com/folke/zaly/commit/93ade975))
- **ai:** Added claude-4-8 support ([50b08a0b](https://github.com/folke/zaly/commit/50b08a0b))
- **cli/app:** Split agent loading from model loading to give plugins a chance to register models before loading ([a796f147](https://github.com/folke/zaly/commit/a796f147))
- **plugins:** Added ollama and lm-studio plugins to work with local models ([5b230e8d](https://github.com/folke/zaly/commit/5b230e8d))
- **agent:** ToolCallPart.params is now the cleaned params, not fully coerced defaulted params ([54c27124](https://github.com/folke/zaly/commit/54c27124))
- **agent:** Better stringify errors ([b8f76550](https://github.com/folke/zaly/commit/b8f76550))
- **cli/tools:** Better tool renderer ([7c7aedb7](https://github.com/folke/zaly/commit/7c7aedb7))
- **tui/renderer:** Rendering stats ([483ab040](https://github.com/folke/zaly/commit/483ab040))
- **tui/notifier:** Stacked notifications ([2072fc0a](https://github.com/folke/zaly/commit/2072fc0a))
- **agent:** Seed context usage from session messages ([0217d57a](https://github.com/folke/zaly/commit/0217d57a))
- **cli:** Show permission ask details ([a623c3b5](https://github.com/folke/zaly/commit/a623c3b5))
- **cli:** Added --permission to select a preset ([b0b6e8e5](https://github.com/folke/zaly/commit/b0b6e8e5))
- **shared:** Collection ([27432d7e](https://github.com/folke/zaly/commit/27432d7e))
- **ai:** Added secrets AuthProvider ([145a243c](https://github.com/folke/zaly/commit/145a243c))
- **ai:** Simplify model loading API ([a063088e](https://github.com/folke/zaly/commit/a063088e))
- **tui/markdown:** Added support for progressive streaming updates to markdown code blocks (shiki) ([e6d2a527](https://github.com/folke/zaly/commit/e6d2a527))
- **shared:** Added Registry.fork() ([70728289](https://github.com/folke/zaly/commit/70728289))
- **agent:** Tool collection + cli refactor ([df97d228](https://github.com/folke/zaly/commit/df97d228))
- **agent/tokens:** Optimize token estimation ([abf1b5b3](https://github.com/folke/zaly/commit/abf1b5b3))
- **plugins:** Simple context debug plugin ([c6df0601](https://github.com/folke/zaly/commit/c6df0601))
- **cli:** Better zaly models cli sub-command ([5614502a](https://github.com/folke/zaly/commit/5614502a))
- **shared/format:** Better relative time ([6dbf159d](https://github.com/folke/zaly/commit/6dbf159d))
- **agent/session:** Add session fs stats ([a0b26b1c](https://github.com/folke/zaly/commit/a0b26b1c))
- **tui/stream:** Added Stream.reset() to clear the streaming area ([1cb95b3c](https://github.com/folke/zaly/commit/1cb95b3c))
- **cli:** Added session /new /resume ([41025d51](https://github.com/folke/zaly/commit/41025d51))
- **tui/menu:** Page up/down for menu ([9ffc8c27](https://github.com/folke/zaly/commit/9ffc8c27))
- **agent/session:** Session.checkout() to checkout a different head ([2ac2fd9c](https://github.com/folke/zaly/commit/2ac2fd9c))
- **tui:** Added tree() ([4d5dece5](https://github.com/folke/zaly/commit/4d5dece5))
- **cli:** Added session /tree command ([d9c860b4](https://github.com/folke/zaly/commit/d9c860b4))
- **cli/picker:** Add picker.close to app.cancel ([cbaa4262](https://github.com/folke/zaly/commit/cbaa4262))
- **tui/builder:** Added support for a StyleBuilder with all styling disabled ([7158ab6f](https://github.com/folke/zaly/commit/7158ab6f))
- **tui/themes:** Added syntax theme slots ([eba08453](https://github.com/folke/zaly/commit/eba08453))
- **tui/inspect:** Inspect() using zaly themes ([11f84e91](https://github.com/folke/zaly/commit/11f84e91))
- **tui/stream:** Virtual stream scrolling ([9190f1ec](https://github.com/folke/zaly/commit/9190f1ec))
- **cli/session:** Better session tree rendering ([fcbaa372](https://github.com/folke/zaly/commit/fcbaa372))
- **agent:** Expose full TokenUsage ([f23afa4e](https://github.com/folke/zaly/commit/f23afa4e))
- **cli:** Scrolling indicator in statusline ([71066a35](https://github.com/folke/zaly/commit/71066a35))
- **tui/tree:** Select active tree node ([9a83c3ef](https://github.com/folke/zaly/commit/9a83c3ef))
- **cli:** Added scroll to top/bottom ([fc7ef24e](https://github.com/folke/zaly/commit/fc7ef24e))
- **cli:** Added input history picker ([351bc905](https://github.com/folke/zaly/commit/351bc905))
- **tui/stream:** Make scrolling return a promise that resolves when the scroll anim is done ([40bcb6e8](https://github.com/folke/zaly/commit/40bcb6e8))
- **tui/stream:** Scrolling now uses CSI scroll sequences ([38488738](https://github.com/folke/zaly/commit/38488738))
- **tui/renderer:** Debug mode ([cea4dbe9](https://github.com/folke/zaly/commit/cea4dbe9))
- **tui/renderer:** Optional mouse and altScreen support ([6c623d41](https://github.com/folke/zaly/commit/6c623d41))
- **tui/node:** Emit show/hide events ([ce12a99f](https://github.com/folke/zaly/commit/ce12a99f))
- **tui/node:** Extend events/actions of a Node instance ([186fb3f1](https://github.com/folke/zaly/commit/186fb3f1))
- **tui/node:** Execute node actions directly ([8e98bf8a](https://github.com/folke/zaly/commit/8e98bf8a))
- **tui/search:** Fzf like search/matcher/scores ([b224c874](https://github.com/folke/zaly/commit/b224c874))
- **tui/search:** Better sort field spec ([ae231501](https://github.com/folke/zaly/commit/ae231501))
- **tui/select:** Reverse select ([f68b5627](https://github.com/folke/zaly/commit/f68b5627))
- **tui/picker:** Go to matching line when not filtering ([ce138036](https://github.com/folke/zaly/commit/ce138036))
- **tui/reactive:** Added lazy() ([57180c7a](https://github.com/folke/zaly/commit/57180c7a))
- **shared/find:** Extract find() functionality to shared ([cfb7b970](https://github.com/folke/zaly/commit/cfb7b970))
- **shared:** Added minheap and topk ([a10d6180](https://github.com/folke/zaly/commit/a10d6180))
- **tui/reactive:** CreateProgressive/createIterable ([4b41e1ff](https://github.com/folke/zaly/commit/4b41e1ff))
- **tui:** Progressive item search for huge items lists ([855a5746](https://github.com/folke/zaly/commit/855a5746))
- **cli:** Frecency for file picker ([b91d67a4](https://github.com/folke/zaly/commit/b91d67a4))
- **tui/reactive:** CreateProgressive now returns an overloaded Progressive<T> object ([d181293c](https://github.com/folke/zaly/commit/d181293c))
- **tui/show): better show(:** Branches/gates/fallbacks and lazy node creation ([ea6760a4](https://github.com/folke/zaly/commit/ea6760a4))
- **tui/terminal:** Terminal progress support (ghossty and others) ([a0680f13](https://github.com/folke/zaly/commit/a0680f13))
- **dev:** Initial publishing ([30b54fab](https://github.com/folke/zaly/commit/30b54fab))
- **dev:** Refactor shared code in dev/utils and use pkg-types ([328d8639](https://github.com/folke/zaly/commit/328d8639))
- **agent/tokens:** Better token estimation ([86a273d7](https://github.com/folke/zaly/commit/86a273d7))
- **agent:** Context tokens estimation ([09927962](https://github.com/folke/zaly/commit/09927962))
- **agent/session:** Version migration ([70371217](https://github.com/folke/zaly/commit/70371217))
- **ai/types:** AnyPart and SafeParamsOf ([d29dd47a](https://github.com/folke/zaly/commit/d29dd47a))
- **agent/masker:** Masker rewrite ([bce991da](https://github.com/folke/zaly/commit/bce991da))
- **shared/paths:** Env paths for projects ([ed1cd718](https://github.com/folke/zaly/commit/ed1cd718))
- **shared/process:** SpawnCmd ([648783fc](https://github.com/folke/zaly/commit/648783fc))
- **tui/notifier:** Added opts.keep, to keep a notif open ([1d029e5f](https://github.com/folke/zaly/commit/1d029e5f))
- **cli/app:** Logs during startup are now sticky, so they don't get hidden by replay ([c4540f80](https://github.com/folke/zaly/commit/c4540f80))
- **config:** Packages support (npm & git) ([2fbe3007](https://github.com/folke/zaly/commit/2fbe3007))
- **cli/tree:** Tree filter settings ([862ff1d3](https://github.com/folke/zaly/commit/862ff1d3))
- **cli/ui:** Allow disabling reasoning in the ui ([7ccf9510](https://github.com/folke/zaly/commit/7ccf9510))
- **config:** Ui.listHeight and ui.treeHeight ([673b2651](https://github.com/folke/zaly/commit/673b2651))
- **shared/utils:** MaybeGetter and toValue ([b991ec3a](https://github.com/folke/zaly/commit/b991ec3a))
- **cli:** Live propagate listHeight to autocomplete/picker ([34c38fa7](https://github.com/folke/zaly/commit/34c38fa7))
- **config:** Propagate compaction settings ([9c78f0a6](https://github.com/folke/zaly/commit/9c78f0a6))
- **agent/tasks:** Emit task-results as soon as they finish ([62644530](https://github.com/folke/zaly/commit/62644530))
- **cli/stream:** Configure which tools to show as collapsed ([524e33a8](https://github.com/folke/zaly/commit/524e33a8))
- **tui/images:** Allow disabling image rendering ([3fb7282e](https://github.com/folke/zaly/commit/3fb7282e))
- **config:** Make bash/git/npm paths configurable ([bd552f33](https://github.com/folke/zaly/commit/bd552f33))
- **config:** Allow configuring a skill/command action prefix ([e9502dbe](https://github.com/folke/zaly/commit/e9502dbe))
- **config:** Updated default tools ([744a6c24](https://github.com/folke/zaly/commit/744a6c24))
- **tui/text:** Capitalize() ([a51c8215](https://github.com/folke/zaly/commit/a51c8215))
- **tui/table:** Markdown tables now use proper layout ([0fe6145d](https://github.com/folke/zaly/commit/0fe6145d))
- **cli/help:** Help for actions / keys ([fa1f6537](https://github.com/folke/zaly/commit/fa1f6537))
- **shared/args:** Added support for required options ([a84c7a35](https://github.com/folke/zaly/commit/a84c7a35))
- **cli/user:** User message meta markdown?:boolean ([01307734](https://github.com/folke/zaly/commit/01307734))
- **agent/commands:** Finished commands implementation ([6ce9bbfa](https://github.com/folke/zaly/commit/6ce9bbfa))
- **tui/select:** Select changed event ([592841a4](https://github.com/folke/zaly/commit/592841a4))
- **tui/picker:** Add onOpen to allow attaching events to Select ([feeeffec](https://github.com/folke/zaly/commit/feeeffec))
- **tui/themes:** Added id/name to Theme ([88d46a74](https://github.com/folke/zaly/commit/88d46a74))
- **shared/types:** Moved DeepPartial/Simplify to shared/types ([7e9317cd](https://github.com/folke/zaly/commit/7e9317cd))
- **cli/theme:** Live theme preview and use custom theme resources ([8291f968](https://github.com/folke/zaly/commit/8291f968))
- **shared/process:** Proper support for executing bash commands with bash path resolving ([1e6c002f](https://github.com/folke/zaly/commit/1e6c002f))
- **tui/picker:** Opts.clearInput ([055bdc67](https://github.com/folke/zaly/commit/055bdc67))
- **shared:** Added template.ts for template interpolation with js expressions ([5765feed](https://github.com/folke/zaly/commit/5765feed))
- **agent/commands:** Better command templates with bash execution ([af871016](https://github.com/folke/zaly/commit/af871016))
- **config:** Added Config.update() ([ed050ba2](https://github.com/folke/zaly/commit/ed050ba2))
- **shared/template:** Custom formatters, compiled expressions, white space control, env(), $(), json() ([c47ac621](https://github.com/folke/zaly/commit/c47ac621))
- **config/resources:** Propagate scope to resource paths/packs ([ca69ec7d](https://github.com/folke/zaly/commit/ca69ec7d))
- **config/resource:** Get resources for a given scope ([03696260](https://github.com/folke/zaly/commit/03696260))
- **shared/glob:** Added globber runtime ([ab4a3bf3](https://github.com/folke/zaly/commit/ab4a3bf3))
- **config:** Added resource filters ([4bb1f036](https://github.com/folke/zaly/commit/4bb1f036))
- **config:** Pass resource excludes from flags ([696fdb31](https://github.com/folke/zaly/commit/696fdb31))
- **config/resource:** Allow getting unfiltered resources ([55534b5e](https://github.com/folke/zaly/commit/55534b5e))
- **tui/actions:** Added action priority ([0adb147d](https://github.com/folke/zaly/commit/0adb147d))
- **tui/picker:** Add custom picker actions ([793399e6](https://github.com/folke/zaly/commit/793399e6))
- **config:** Resource management ([6b5b5612](https://github.com/folke/zaly/commit/6b5b5612))
- **cli:** Manage resources (enabled/disable) ([8e1f09f6](https://github.com/folke/zaly/commit/8e1f09f6))
- **tui/reactive:** CreateRef now has an optional onSet ([ae92b413](https://github.com/folke/zaly/commit/ae92b413))
- **cli/resources:** Added /resources --project ([--user](https://github.com/folke/zaly/commit/--user))
- **shared/prop:** Added propSet/propGet to set/get object values based on a key path ([4bc09b4a](https://github.com/folke/zaly/commit/4bc09b4a))
- **tui/picker:** Keep a stack of active pickers ([7a8e3b66](https://github.com/folke/zaly/commit/7a8e3b66))
- **cli:** Added /config ([47076e25](https://github.com/folke/zaly/commit/47076e25))
- **shared/json:** Added JsonFile to easily manage json files (config/state/etc) ([00649a8e](https://github.com/folke/zaly/commit/00649a8e))
- **config:** Add state:JsonFile to ConfigManager ([190e7896](https://github.com/folke/zaly/commit/190e7896))
- **cli:** Keep track of lastModel in state.json ([fa4a300a](https://github.com/folke/zaly/commit/fa4a300a))
- **cli/skills:** Added skill renderer ([d9698ba9](https://github.com/folke/zaly/commit/d9698ba9))
- **config:** MOAR config options ([0ba19115](https://github.com/folke/zaly/commit/0ba19115))
- **tui/picker:** Added multi-select and which-key support ([0f554196](https://github.com/folke/zaly/commit/0f554196))
- **config:** Made session tree sections configurable ([e17e40e5](https://github.com/folke/zaly/commit/e17e40e5))
- **cli/model:** Add env vars to model desc ([ad4c8452](https://github.com/folke/zaly/commit/ad4c8452))
- **tui/search:** Show more indicator when more results are availble than filtered ([7de5286e](https://github.com/folke/zaly/commit/7de5286e))
- **cli/model:** Toggle all/authenticated models ([c29e28f5](https://github.com/folke/zaly/commit/c29e28f5))
- **ai:** Build ModelCatalog on load, not on build ([1670a0dd](https://github.com/folke/zaly/commit/1670a0dd))
- **ai:** Big rework of oauth/authentication/model catalog ([a4b8cbc3](https://github.com/folke/zaly/commit/a4b8cbc3))
- **ai:** Allow overrides override all ModelProvider fields ([ea84cdb8](https://github.com/folke/zaly/commit/ea84cdb8))
- **tui/logger:** If all msg parts are strings, combine in one, so that we don't need inspect() ([1a75b656](https://github.com/folke/zaly/commit/1a75b656))
- **ai/auth:** Cleanup ApiKey resolving ([244b4d22](https://github.com/folke/zaly/commit/244b4d22))
- **tui/input:** Added proper focus stack ([18ee5d14](https://github.com/folke/zaly/commit/18ee5d14))
- **tui/overlay:** HorizontalAnchor and fractional positioning relative to the reference (screen/ui/stream) ([3da35980](https://github.com/folke/zaly/commit/3da35980))
- **tui/overlay:** Added overlay.close action ([73364c3a](https://github.com/folke/zaly/commit/73364c3a))
- **tui/overlay:** Overlay close event ([8cbf2ea4](https://github.com/folke/zaly/commit/8cbf2ea4))
- **ai/auth:** Oauth rework ([153dfcc0](https://github.com/folke/zaly/commit/153dfcc0))
- **tui/picker:** Picker suspend/resume ([167f0ae4](https://github.com/folke/zaly/commit/167f0ae4))
- **tui/input:** Input placeholder is now reactive ([0b7ee369](https://github.com/folke/zaly/commit/0b7ee369))
- **cli:** AppState.loading + App.do() ([9b4733bb](https://github.com/folke/zaly/commit/9b4733bb))
- **tui/prompt:** Generic prompt service that integrates with the composer ([189e1253](https://github.com/folke/zaly/commit/189e1253))
- **cli/login:** Manage and login to providers ([8cfe784c](https://github.com/folke/zaly/commit/8cfe784c))
- **cli/login:** Custom render for provider picker ([d9d3474e](https://github.com/folke/zaly/commit/d9d3474e))
- **tui/picker:** Compacter which-key style rendering ([4586bf3b](https://github.com/folke/zaly/commit/4586bf3b))
- **config/plugin:** Add scope to PluginRef ([6868e735](https://github.com/folke/zaly/commit/6868e735))
- **cli/resources:** Pass plugin to resource manager ([cdb35e3e](https://github.com/folke/zaly/commit/cdb35e3e))
- **tui/actions:** Propagate correct Node type in node actions ([f8a50e2b](https://github.com/folke/zaly/commit/f8a50e2b))
- **shared/args:** Added support for positional args ([f7000652](https://github.com/folke/zaly/commit/f7000652))
- **cli/plugins:** Proper plugin management: /plugins /install /update ([f5f79fd0](https://github.com/folke/zaly/commit/f5f79fd0))
- **tui/process:** Allow disabling stdout/stderr (fix for wl-copy) ([0109f2bd](https://github.com/folke/zaly/commit/0109f2bd))
- **cli/login:** Copy url to clipboard if url could not be opened in the browser ([74b2fea3](https://github.com/folke/zaly/commit/74b2fea3))
- **cli:** More lenient error handling in config files ([47cea3c2](https://github.com/folke/zaly/commit/47cea3c2))
- **cli:** --version ([4609787a](https://github.com/folke/zaly/commit/4609787a))
- **ai/models:** Model/provider overrides rework + hook up with config ([9ea2ae40](https://github.com/folke/zaly/commit/9ea2ae40))
- **cli:** Added --debug which sets Logger level to debug instead of info ([cbb574a1](https://github.com/folke/zaly/commit/cbb574a1))
- **tui/tree:** Made tree items reactive ([1034da2e](https://github.com/folke/zaly/commit/1034da2e))
- **tui/markdown:** Added support for Github flavored markdown alerts/admonitions ([faf22280](https://github.com/folke/zaly/commit/faf22280))
- **cli/context:** Added /context action to show a detailed breakdown of token usage ([c08706b5](https://github.com/folke/zaly/commit/c08706b5))
- **cli:** Enabled stack traces in debug mode --debug ([29ea8ad3](https://github.com/folke/zaly/commit/29ea8ad3))
- **plugins:** Debug plugins now prints tool schemas and prompts ([ca4398b7](https://github.com/folke/zaly/commit/ca4398b7))
- **cli:** Added /session with session info ([81898097](https://github.com/folke/zaly/commit/81898097))
- **cli/session:** Session token usage breakdown in table ([895541f2](https://github.com/folke/zaly/commit/895541f2))
- **ai/masking:** Made masking configurable ([bd9d51d9](https://github.com/folke/zaly/commit/bd9d51d9))
- **agent/masking:** Add mask checkpoints to session so that session resume start with roughly the same masking state ([fa4a6c24](https://github.com/folke/zaly/commit/fa4a6c24))
- **cli/config:** Configure terminal mode: "scrollback" (["fullscreen"](https://github.com/folke/zaly/commit/ "fullscreen"))
- **tui/themes:** Polish themes ([968ff9f9](https://github.com/folke/zaly/commit/968ff9f9))
- **tui/themes:** Added more themes ([b3a8a95f](https://github.com/folke/zaly/commit/b3a8a95f))
- **tui/themes:** Enabled ansi again ([a492b80e](https://github.com/folke/zaly/commit/a492b80e))
- **agent/tokens:** Allow prompt to be a string[] for token estimation ([e6d40597](https://github.com/folke/zaly/commit/e6d40597))
- **agent/grep:** Allow grep context up to 10. ([5422fa77](https://github.com/folke/zaly/commit/5422fa77))
- **tui/ansi:** Util method to strip ansi bg colors ([34f1cc3f](https://github.com/folke/zaly/commit/34f1cc3f))
- **tui/selection:** Selection mouse handling and rendering ([82ab4179](https://github.com/folke/zaly/commit/82ab4179))
- **tui/surface:** Keep track of render/node state screen/surface location ([d2d705d1](https://github.com/folke/zaly/commit/d2d705d1))
- **tui/selection:** Selection anchoring to "screen" (["stream"](https://github.com/folke/zaly/commit/ "stream"))
- **tui/selection:** Added selection+text event ([6d3b9431](https://github.com/folke/zaly/commit/6d3b9431))
- **tui/selection:** Added word/line selection on double/triple click ([189ef211](https://github.com/folke/zaly/commit/189ef211))
- **cli:** Added copy on select ([86f09424](https://github.com/folke/zaly/commit/86f09424))
- **config:** Added ui.copyOnSelect config option ([f886a114](https://github.com/folke/zaly/commit/f886a114))
- **cli:** Added ctrl-y as default keymap to copy/yank selection or input ([abe36bca](https://github.com/folke/zaly/commit/abe36bca))
- **cli/composer:** Action trigger is now : instead of / ([a045e760](https://github.com/folke/zaly/commit/a045e760))
- **shared/template:** Added opts.helpers ([91eb0190](https://github.com/folke/zaly/commit/91eb0190))
- **cli:** Added --mode to configure terminal mode ([7b73647d](https://github.com/folke/zaly/commit/7b73647d))
- **config:** Bump keepTurns for masker from 20 -> 40 ([a71ddba6](https://github.com/folke/zaly/commit/a71ddba6))
- **tui/image:** Added unicode support for KGP and better detecion with probing for unknown terminals ([6652a00b](https://github.com/folke/zaly/commit/6652a00b))
- **config:** Change default terminal mode to "fullscreen" ([f58c8787](https://github.com/folke/zaly/commit/f58c8787))
- **agent/edit:** Added top-level old ([new text](<https://github.com/folke/zaly/commit/new> text))
- **ai/models:** Added new GPT 5.6 Codex Models ([6cb3b504](https://github.com/folke/zaly/commit/6cb3b504))
- **ai:** Add gpt-6-x models ([57e75212](https://github.com/folke/zaly/commit/57e75212))
- **ai:** Generate report when updating models.json ([1244a6b4](https://github.com/folke/zaly/commit/1244a6b4))
- **agent:** Don't prefix file reads with line numbers ([560fbc35](https://github.com/folke/zaly/commit/560fbc35))
- **agent:** Get rid of freshness checks for edit/write tools ([abff49c4](https://github.com/folke/zaly/commit/abff49c4))
- **agent:** Simplify the grep tool ([4fe0ab87](https://github.com/folke/zaly/commit/4fe0ab87))
- **agent:** Simplify the find tool ([650e46e1](https://github.com/folke/zaly/commit/650e46e1))

### 🔥 Performance

- **shiki:** Lazy load shiki when needed ([55108aee](https://github.com/folke/zaly/commit/55108aee))
- Added bench ([f0010727](https://github.com/folke/zaly/commit/f0010727))
- **builder:** No need to wrap with ansi for an empty string ([fc9f1b3d](https://github.com/folke/zaly/commit/fc9f1b3d))
- **ctx:** Get rid of ctxHash in favor of a montonic version ([3d7cb34d](https://github.com/folke/zaly/commit/3d7cb34d))
- **builder:** Optimized style builder ([a2d0521d](https://github.com/folke/zaly/commit/a2d0521d))
- Added render benc ([f5d7cff8](https://github.com/folke/zaly/commit/f5d7cff8))
- **theme:** Made typia generated theme validator 100x smaller ([01af6a3b](https://github.com/folke/zaly/commit/01af6a3b))
- **agent/session/claude:** Use JsonlReader for importing claude code session. Way faster ([c5948910](https://github.com/folke/zaly/commit/c5948910))
- **cli:** Lazy-load claudeSession ([2c539b38](https://github.com/folke/zaly/commit/2c539b38))
- **shared:** Lazy load image-data ([8102e021](https://github.com/folke/zaly/commit/8102e021))
- **shared:** Image/detect exports ([caa81dbe](https://github.com/folke/zaly/commit/caa81dbe))
- **cli:** Lazy load agent ([540c73b9](https://github.com/folke/zaly/commit/540c73b9))
- **shared:** Use shared/registry directly ([7e92c6f0](https://github.com/folke/zaly/commit/7e92c6f0))
- **tui:** Export tui/themes ([705ea459](https://github.com/folke/zaly/commit/705ea459))
- **ai:** Remove provider from ai build ([a97c53be](https://github.com/folke/zaly/commit/a97c53be))
- **tui:** Make exported createCtx async ([333e9c52](https://github.com/folke/zaly/commit/333e9c52))
- **tui:** Restructured markdown imports ([1b893e0a](https://github.com/folke/zaly/commit/1b893e0a))
- **agent:** Don't export PermissionManager class ([c2e43519](https://github.com/folke/zaly/commit/c2e43519))
- **tui/themes:** Fast path for default theme ([08b4c161](https://github.com/folke/zaly/commit/08b4c161))
- **tui/stream:** Never await async rendering in the stream render ([415f2b8d](https://github.com/folke/zaly/commit/415f2b8d))
- **shiki:** Don't lock up the main loop when a bunch of shiki workers resolve ([60aaea1f](https://github.com/folke/zaly/commit/60aaea1f))
- **cli:** Even better & faster replay ([ecc9b09c](https://github.com/folke/zaly/commit/ecc9b09c))
- **tui/code:** No need to spllit code lines with splitAnsi ([beb6ee60](https://github.com/folke/zaly/commit/beb6ee60))
- **tui/spinner:** Global spinner and manage from reactive context, not render ([ac4b1702](https://github.com/folke/zaly/commit/ac4b1702))
- **tui/stream:** Throttle scroll events ([11790d03](https://github.com/folke/zaly/commit/11790d03))
- **tui/stream:** Don't rebuild history to get proper history slices ([5cd8d740](https://github.com/folke/zaly/commit/5cd8d740))
- **tui/stream:** Only clear kitty placements when needed ([7ae0e24d](https://github.com/folke/zaly/commit/7ae0e24d))
- **tui/input:** Input formatters will now progressively render (shiki loading etc) ([4d7a6c16](https://github.com/folke/zaly/commit/4d7a6c16))
- **shared/system:** Cache which() by default ([ad28c773](https://github.com/folke/zaly/commit/ad28c773))
- **shared/glob:** Optimized glob and find ([c9f623d5](https://github.com/folke/zaly/commit/c9f623d5))
- **tui/frame:** TrimEnd for writing terminal lines ([06f4fce9](https://github.com/folke/zaly/commit/06f4fce9))
- **shared/ansi:** Much faster splitAnsi ([ba483562](https://github.com/folke/zaly/commit/ba483562))
- **tui:** Optimized progressive shiki highlighting ([0a33da67](https://github.com/folke/zaly/commit/0a33da67))
- **ai:** Don't let tsgo/tsdown see/bundle models.json ([fd1e6348](https://github.com/folke/zaly/commit/fd1e6348))
- **ai:** Improve type-checking/linting/lsp performance ([0e07b457](https://github.com/folke/zaly/commit/0e07b457))
- **tui/themes:** Load json themes directly. don't bundle ([3149c881](https://github.com/folke/zaly/commit/3149c881))
- **ai:** More type inference optims ([e106de57](https://github.com/folke/zaly/commit/e106de57))
- **tui/stream:** No need to commit rows to scrollback in alt screen mode ([6cf2b38b](https://github.com/folke/zaly/commit/6cf2b38b))

### 🩹 Fixes

- **ctx:** Clamp to terminal width ([da0298a9](https://github.com/folke/zaly/commit/da0298a9))
- **apc:** APC handling for stringWidth ([8670aae4](https://github.com/folke/zaly/commit/8670aae4))
- **theme:** Use platform agnostic helper to get the library path ([52050fcb](https://github.com/folke/zaly/commit/52050fcb))
- **kitty:** Clear all images when stopping the tui ([eaea045a](https://github.com/folke/zaly/commit/eaea045a))
- **ansi:** Properly deal with APC sequences for the ansi functions ([ee0d008b](https://github.com/folke/zaly/commit/ee0d008b))
- **stream:** Fix streaming renderer and added proper ghostty tests ([2df7226f](https://github.com/folke/zaly/commit/2df7226f))
- **render:** Proper resize handling ([7f75ea20](https://github.com/folke/zaly/commit/7f75ea20))
- **autocomplete:** Auto bind keymaps, onComplete -> on("complete"), and consolidate StyleState ([aaa7f717](https://github.com/folke/zaly/commit/aaa7f717))
- **node:** Race condition on node cache when not visible -> visible ([b6dcea80](https://github.com/folke/zaly/commit/b6dcea80))
- **agent:** Properly format wakeup messages ([f9b77bd7](https://github.com/folke/zaly/commit/f9b77bd7))
- **ai/tools:** Formatting of tool errors ([300757e7](https://github.com/folke/zaly/commit/300757e7))
- **bash:** Better errorrs ([178930b2](https://github.com/folke/zaly/commit/178930b2))
- **tasks:** Better format ([2ae59389](https://github.com/folke/zaly/commit/2ae59389))
- **shared/utils:** FindUp should match a file/directory ([0fda2aa8](https://github.com/folke/zaly/commit/0fda2aa8))
- **agent/permissions:** Make sure permission rules match tool names exactly ([94d40e87](https://github.com/folke/zaly/commit/94d40e87))
- **agent/tools:** Set typebox default values ([83a5cd0e](https://github.com/folke/zaly/commit/83a5cd0e))
- **shared/emitter:** Proper fix for emitter madness ([ed674f1f](https://github.com/folke/zaly/commit/ed674f1f))
- **tui/image:** Flush image kitty image data through a separate transmit queue ([91220373](https://github.com/folke/zaly/commit/91220373))
- **agent/permissions:** Check ignore rules before workspace checks ([273409f5](https://github.com/folke/zaly/commit/273409f5))
- **shared/image:** Convert can use a DetectedImage as input ([53e06c36](https://github.com/folke/zaly/commit/53e06c36))
- **tui/spinner:** Run spinner interval with untrack() ([0434a932](https://github.com/folke/zaly/commit/0434a932))
- **tui/node:** Track invalidation during render, skip when from the same ALS, always propagate when outside ALS ([cb61ca72](https://github.com/folke/zaly/commit/cb61ca72))
- **agent:** ContexSize() now includes cached read/write ([083c40d6](https://github.com/folke/zaly/commit/083c40d6))
- **ai/anthropic:** Fix cache token counts ([41c01484](https://github.com/folke/zaly/commit/41c01484))
- **agent/claude:** Dedup call ids ([599fce88](https://github.com/folke/zaly/commit/599fce88))
- **agent/session:** Fix timestamps for imported claude code sessions ([afd6e974](https://github.com/folke/zaly/commit/afd6e974))
- **shared/utils:** GitRoot now returns the dirname that contains .git ([c47f857d](https://github.com/folke/zaly/commit/c47f857d))
- **agent/bash:** Fixed issue with bash parser and 2>&1 style redirects ([6c59fce6](https://github.com/folke/zaly/commit/6c59fce6))
- **agent/tools:** Use normPath with ctx.cwd to normalize file paths in read/write/edit ([a5c6e2b9](https://github.com/folke/zaly/commit/a5c6e2b9))
- **shared:** Use normPath in all relevant places ([703da679](https://github.com/folke/zaly/commit/703da679))
- **shared/utils:** Hash is 16 chars by default ([82c1c9b2](https://github.com/folke/zaly/commit/82c1c9b2))
- **agent:** Filter empty prompt sections ([e5b335b4](https://github.com/folke/zaly/commit/e5b335b4))
- **ai/model:** Guard against unsupported maxTokens/reasoning on models ([bf30f680](https://github.com/folke/zaly/commit/bf30f680))
- **agent/read:** Skip truncated meta and added "showing X-Y of N" as <slice> meta data ([19308601](https://github.com/folke/zaly/commit/19308601))
- **prompt/env:** Add cwd ([353a1e02](https://github.com/folke/zaly/commit/353a1e02))
- **agent:** Inject() should trigger run() as needed ([794038b1](https://github.com/folke/zaly/commit/794038b1))
- **agent/session:** All session loading should use Session.load ([0cabebb8](https://github.com/folke/zaly/commit/0cabebb8))
- **agent/claude:** Sort claude imported messages by ts ([faa95c97](https://github.com/folke/zaly/commit/faa95c97))
- **shared/emitter:** Fixed untion types for Emitter type ([22ef0470](https://github.com/folke/zaly/commit/22ef0470))
- **ai/responses:** Cleanup ([bbd75f0b](https://github.com/folke/zaly/commit/bbd75f0b))
- **tui:** Make most input/menu action hidden ([5b189c59](https://github.com/folke/zaly/commit/5b189c59))
- **cli:** Set initial usage to usage of last message ([b6e00597](https://github.com/folke/zaly/commit/b6e00597))
- **ai/openai-responses:** Don't include empty reasoning content ([c1346299](https://github.com/folke/zaly/commit/c1346299))
- **tui/show:** When can now be a truthy value instead of just boolean ([90b54197](https://github.com/folke/zaly/commit/90b54197))
- **tui/reactive:** Execute fn() immediately when creating a render effect ([09e2269f](https://github.com/folke/zaly/commit/09e2269f))
- **tui/markdown:** Off-by-one on code block width in markdown ([6b9e8e57](https://github.com/folke/zaly/commit/6b9e8e57))
- **ai/model:** Remove tool calls without results before sending to provider ([a0464403](https://github.com/folke/zaly/commit/a0464403))
- **ai/openai-responses:** Show proper error messages from SSE events ([03f49766](https://github.com/folke/zaly/commit/03f49766))
- **tui/markdown:** Fixed nested list rendering (loose) ([da56034a](https://github.com/folke/zaly/commit/da56034a))
- **tui/markdown:** Collapse triple newlines to double newlines ([76dbedff](https://github.com/folke/zaly/commit/76dbedff))
- **tui/markdown:** Fix markdown code block padding ([87503a80](https://github.com/folke/zaly/commit/87503a80))
- **agent/claude:** Better claude code session import for edit/write ([924194b0](https://github.com/folke/zaly/commit/924194b0))
- **cli/user:** Render user message as text instead of markdown ([0ad0a47d](https://github.com/folke/zaly/commit/0ad0a47d))
- **tui/node:** Add render width to node cache key ([afb8f88c](https://github.com/folke/zaly/commit/afb8f88c))
- **tui/color:** Strip alpha from hex colors in parseHex ([e6d4f019](https://github.com/folke/zaly/commit/e6d4f019))
- **tui/diff:** Fixed diff rendering ([bd6b5986](https://github.com/folke/zaly/commit/bd6b5986))
- **tui/image:** Add Image.layout() ([d9d1ac21](https://github.com/folke/zaly/commit/d9d1ac21))
- **cli/user:** Refactor how we deal with attachments ([91244b2a](https://github.com/folke/zaly/commit/91244b2a))
- **tui/oklch:** ToHex needs mult by 255 ([7ca1dd9f](https://github.com/folke/zaly/commit/7ca1dd9f))
- **dev:** Also benc optional dependencies ([dc101e0b](https://github.com/folke/zaly/commit/dc101e0b))
- **shared/registry:** Return keys() in insertion order ([8541128e](https://github.com/folke/zaly/commit/8541128e))
- **tui/terminal:** Add exception/rejection handler ([3bbfd08a](https://github.com/folke/zaly/commit/3bbfd08a))
- **tui/renderer:** Stop render loop on error and propagate error to main loop ([89bf91d6](https://github.com/folke/zaly/commit/89bf91d6))
- **tui/reactive:** Use set(() -> fn()) in effect to properly update the signal ([cd392165](https://github.com/folke/zaly/commit/cd392165))
- **tui/box:** ResolveWidth with width:fit ([f6727e78](https://github.com/folke/zaly/commit/f6727e78))
- **cli:** Show agent errors in stream ([77c1fb1e](https://github.com/folke/zaly/commit/77c1fb1e))
- **tui/stream:** Drain async at least once if there were any active asyncs at the render cycle start ([52284004](https://github.com/folke/zaly/commit/52284004))
- **tui/terminal:** Write crashes directly to stdout ([fc785a2c](https://github.com/folke/zaly/commit/fc785a2c))
- **tui/logger:** Await markdown renderer for log entries ([7f292bbd](https://github.com/folke/zaly/commit/7f292bbd))
- **cli/replay:** Bump repllay overlay to last 8 messages ([974c01df](https://github.com/folke/zaly/commit/974c01df))
- **tui/renderer:** Wire dirt events accross surfaces ([bd804ac2](https://github.com/folke/zaly/commit/bd804ac2))
- **tui/shiki:** Return undefined on Shiki.createLoader without any langs ([9a81c0b0](https://github.com/folke/zaly/commit/9a81c0b0))
- **tui/input:** Word-wrap ([0a89d518](https://github.com/folke/zaly/commit/0a89d518))
- **cli/bubble:** Make bubble type reactive ([fc3555dc](https://github.com/folke/zaly/commit/fc3555dc))
- **cli/tools:** Show tool errors ([e86cdb00](https://github.com/folke/zaly/commit/e86cdb00))
- **markdown:** Prevent flickering when streaming markdown ([343a43d7](https://github.com/folke/zaly/commit/343a43d7))
- **tui/markdown:** NormalizeEol for markdown ([ec998aa5](https://github.com/folke/zaly/commit/ec998aa5))
- **tui/box:** Skip visible:false nodes from layout calculations ([17b34120](https://github.com/folke/zaly/commit/17b34120))
- **tui/markdown:** Move shrink work-around for markdown, since stream handles that now for all Nodes ([7f19d461](https://github.com/folke/zaly/commit/7f19d461))
- **dev/bench:** Dont bench imports for @types packages ([fbc89cc3](https://github.com/folke/zaly/commit/fbc89cc3))
- **agent:** Load swarm after loading tools ([893f6bf6](https://github.com/folke/zaly/commit/893f6bf6))
- **dev/exports:** Better exports report + added --node ([775d526f](https://github.com/folke/zaly/commit/775d526f))
- **tui/stream:** Don't drain render live nodes ([030aaba4](https://github.com/folke/zaly/commit/030aaba4))
- **shared/registry:** Export Registry type ([09c15378](https://github.com/folke/zaly/commit/09c15378))
- **agent/prompt:** Use new project paths for markdown prompts ([afe7297a](https://github.com/folke/zaly/commit/afe7297a))
- **dev:** Typia mkdir join with root ([61991c45](https://github.com/folke/zaly/commit/61991c45))
- **shared/utils:** Dropped safeAsyncFn in favor of safeFn that now also handles promises ([ccfc70cc](https://github.com/folke/zaly/commit/ccfc70cc))
- **shared/utils:** Allow passing spaces to safeStringify ([069ad5af](https://github.com/folke/zaly/commit/069ad5af))
- **config/skills:** Order resources from highest to lowest precedence ([98681273](https://github.com/folke/zaly/commit/98681273))
- **agent/compaction:** Extract tool results instead of calls for file usage ([51eb49f6](https://github.com/folke/zaly/commit/51eb49f6))
- **config/state:** Double file name ([ff28bd36](https://github.com/folke/zaly/commit/ff28bd36))
- **agent/swarm:** Load swarm async and only when needed ([6f70096f](https://github.com/folke/zaly/commit/6f70096f))
- **agent/session:** Use defaults.sessionId ([0f6d05f9](https://github.com/folke/zaly/commit/0f6d05f9))
- **cli:** Use new session manager ([26c53bf5](https://github.com/folke/zaly/commit/26c53bf5))
- **cli:** Flush console in citty cleanup ([31b1783e](https://github.com/folke/zaly/commit/31b1783e))
- **tui/themes:** Allow overriding default theme ([193974df](https://github.com/folke/zaly/commit/193974df))
- **cli:** Don't do process.exit ([2de98951](https://github.com/folke/zaly/commit/2de98951))
- **cli:** Session settings resolution ([75897dbc](https://github.com/folke/zaly/commit/75897dbc))
- **tui/divider:** Use divider for divider style ([0e2e167b](https://github.com/folke/zaly/commit/0e2e167b))
- **cli:** Wait till app exited in runMain, so citty cleanup can run at the correct time ([a76c5afe](https://github.com/folke/zaly/commit/a76c5afe))
- **cli/actions:** Proper output for oauth login fllows ([0bff1369](https://github.com/folke/zaly/commit/0bff1369))
- **tui/themes:** Make md headings for shiki themes always bold ([7dccdce2](https://github.com/folke/zaly/commit/7dccdce2))
- **agent/permissions:** Allow command subtitution for commands that are allowed ([58b06625](https://github.com/folke/zaly/commit/58b06625))
- **tui:** Prevent render re-entry ([f6ad59fe](https://github.com/folke/zaly/commit/f6ad59fe))
- **agent:** Clear abortController when starting a new run() ([1c3a29da](https://github.com/folke/zaly/commit/1c3a29da))
- **ai/models:** Codex has a hard context limit of 272k ([1e52ddee](https://github.com/folke/zaly/commit/1e52ddee))
- **cli/session:** Session filter for cwd ([172d4ccf](https://github.com/folke/zaly/commit/172d4ccf))
- **agent/perms:** Permission rules setup flaked on undefined ([934bae5a](https://github.com/folke/zaly/commit/934bae5a))
- **cli/app:** Allow submit when agent is busy. Always inject instead of send ([380b2aef](https://github.com/folke/zaly/commit/380b2aef))
- **tui/input:** Soft-wrapping ([a3f14619](https://github.com/folke/zaly/commit/a3f14619))
- **reactive:** Allow setting reactive store values to undefined ([e1270050](https://github.com/folke/zaly/commit/e1270050))
- **agent/compaction:** Auto run at 95% ([8e298ccb](https://github.com/folke/zaly/commit/8e298ccb))
- **tui:** Trim break-space on wrapped lines (not the first) in formatText ([67f14d7b](https://github.com/folke/zaly/commit/67f14d7b))
- **tui/input:** Use quiet style for placeholder ([fca92d16](https://github.com/folke/zaly/commit/fca92d16))
- **agent/read:** Read tool should check freshness taking masked results into account ([2215b385](https://github.com/folke/zaly/commit/2215b385))
- **tui/log:** Content can now be reactive ([e534b22d](https://github.com/folke/zaly/commit/e534b22d))
- **agent/truncate:** Make agent truncate ansi aware ([2d64270b](https://github.com/folke/zaly/commit/2d64270b))
- **agent/tools:** Cwd for grep/find ([3443e24d](https://github.com/folke/zaly/commit/3443e24d))
- **tui/actions:** Action dispatch should check node is visible including parents ([7aee24a8](https://github.com/folke/zaly/commit/7aee24a8))
- **cli:** Fixed footer height is 5 rows, not 3 ([6b6011d2](https://github.com/folke/zaly/commit/6b6011d2))
- **agent/masker:** Make the masker a little less agressive ([919c1f9a](https://github.com/folke/zaly/commit/919c1f9a))
- **agent/compaction:** Use masked messages for compaction ([70bfd5b0](https://github.com/folke/zaly/commit/70bfd5b0))
- **tui/markdown:** Wrap with indent and wrapped lines bg ([10aeaa41](https://github.com/folke/zaly/commit/10aeaa41))
- **tui:** Get rid of uiMaxHeight ([6ba28268](https://github.com/folke/zaly/commit/6ba28268))
- **ai/typebox:** Value.Default before Value.Convert ([fd27c68b](https://github.com/folke/zaly/commit/fd27c68b))
- **tui/input:** Fixed virtual cursor rendering and vertical movement ([66c17ad2](https://github.com/folke/zaly/commit/66c17ad2))
- **tui/logger:** Dont render as markdown when log text contains ansi ([a40ecd57](https://github.com/folke/zaly/commit/a40ecd57))
- **tui/picker:** Close previous picker and diable automcplete when picking ([a194fcb6](https://github.com/folke/zaly/commit/a194fcb6))
- **ai/gemini:** Added support for gemini extra_content in tool calls ([ac00ff10](https://github.com/folke/zaly/commit/ac00ff10))
- **cli/bubble:** Width:fill ([90596d5b](https://github.com/folke/zaly/commit/90596d5b))
- **ai/provider:** Wire data for openai provider ([a6d7552c](https://github.com/folke/zaly/commit/a6d7552c))
- **tui/shiki:** Unref shiki worker ([d85d22a1](https://github.com/folke/zaly/commit/d85d22a1))
- **cli/tool:** Don't show tool result when error ([9feaca08](https://github.com/folke/zaly/commit/9feaca08))
- **tui/diff:** Allow setting FlexState ([20b3632a](https://github.com/folke/zaly/commit/20b3632a))
- **tui/diff:** Default width:fit for diffs ([cd988470](https://github.com/folke/zaly/commit/cd988470))
- **tui/autocomplete:** Menu select vs complete ([c70ad2f1](https://github.com/folke/zaly/commit/c70ad2f1))
- **tui/stream:** Track commit count per render state instead of globally ([0dc2749b](https://github.com/folke/zaly/commit/0dc2749b))
- **agent/prompt:** Never include empty system prompt blocks ([70f0bf34](https://github.com/folke/zaly/commit/70f0bf34))
- **agent/session:** Preserve modelId when hydrating session messages ([57d497ba](https://github.com/folke/zaly/commit/57d497ba))
- **agent/tools:** Make all tool args with defaults optional ([8ef6b993](https://github.com/folke/zaly/commit/8ef6b993))
- **agent/find:** Improve the find tool ([04d39ee3](https://github.com/folke/zaly/commit/04d39ee3))
- **ai/openai:** Explicitely set strict:false for openai responses since they do weird schema coercion when not set ([e3b830ab](https://github.com/folke/zaly/commit/e3b830ab))
- **plugins:** Proper error notif when a plugin fails loading ([9e0f8c38](https://github.com/folke/zaly/commit/9e0f8c38))
- **plugins:** Better notif for ollama & lm-studio when not running ([0371c4be](https://github.com/folke/zaly/commit/0371c4be))
- **tui/log:** Flex shrink log prefix ([66bb4cd5](https://github.com/folke/zaly/commit/66bb4cd5))
- **ai:** Only set maxTokens when explicitely set ([2bd4a3cb](https://github.com/folke/zaly/commit/2bd4a3cb))
- **agent:** Log context overflow ([98dc32f5](https://github.com/folke/zaly/commit/98dc32f5))
- **plugins:** Track emitter errors for plugins ([9cc30ac3](https://github.com/folke/zaly/commit/9cc30ac3))
- **plugin/agent:** RegisterTool just takes Tool def ([e733ec45](https://github.com/folke/zaly/commit/e733ec45))
- **config:** Default tools ([3d4df466](https://github.com/folke/zaly/commit/3d4df466))
- **ai/secrets:** Trim file secrets ([1012189e](https://github.com/folke/zaly/commit/1012189e))
- **tui/markdown:** Trim leading blank lines ([0f79c98a](https://github.com/folke/zaly/commit/0f79c98a))
- **plugin/ui:** Allow registering multiple actions at the same time ([d25b1429](https://github.com/folke/zaly/commit/d25b1429))
- **tui/stream:** Dont optimize clearing stale rows when commitCount > 0 ([8cc186a2](https://github.com/folke/zaly/commit/8cc186a2))
- **tui/menu:** Trim label whitespace for default menu item renderer ([af74d020](https://github.com/folke/zaly/commit/af74d020))
- **agent/jsonl:** Lock jsonl files when appending so that it's safe for concurrency ([5fd8485c](https://github.com/folke/zaly/commit/5fd8485c))
- **tui/node:** Node.ref can now reference sub-classes ([135cd79b](https://github.com/folke/zaly/commit/135cd79b))
- **tui/select:** Rename Theme.menu*to Theme.option* ([39667f58](https://github.com/folke/zaly/commit/39667f58))
- **agent/skills:** Honor precedence of skills with the same name ([121043b8](https://github.com/folke/zaly/commit/121043b8))
- **agent/usage:** Add usages from all messages when seeding TokenUsage ([5391d619](https://github.com/folke/zaly/commit/5391d619))
- **tui/statusline:** Only show status when status !== "ready" ([d3e5fb71](https://github.com/folke/zaly/commit/d3e5fb71))
- **cli:** Set reasoning to trigger statusline updated ([f06fe9c9](https://github.com/folke/zaly/commit/f06fe9c9))
- **cli/session:** Collapse single child branches ([30c82da8](https://github.com/folke/zaly/commit/30c82da8))
- **tui/overlay:** Always render overlays when an overlay is open ([102cb525](https://github.com/folke/zaly/commit/102cb525))
- **tui/completion:** Only show actions with a cmd ([31773ccd](https://github.com/folke/zaly/commit/31773ccd))
- **tui/search:** Child matchers should check parent tick ([f79238f9](https://github.com/folke/zaly/commit/f79238f9))
- **tui/renderer:** Untrack render scheduling to prevent reactive dep leakage ([55d3cc36](https://github.com/folke/zaly/commit/55d3cc36))
- **tui/autocomplete:** Hide select explicitely ([01edb60b](https://github.com/folke/zaly/commit/01edb60b))
- **tui/completion:** Refresh files picker every 10s on re-open ([61d7fc94](https://github.com/folke/zaly/commit/61d7fc94))
- **tui/text:** ExpandTabs() ([7048ef54](https://github.com/folke/zaly/commit/7048ef54))
- **tui/spinner:** Cleanup timer ([22beab8c](https://github.com/folke/zaly/commit/22beab8c))
- **tui/kitty:** Bump/delete kitty image placements for virtual rows (scroll) ([48d1a19f](https://github.com/folke/zaly/commit/48d1a19f))
- **tui/diff:** Forward shiki theme ([f91cd66b](https://github.com/folke/zaly/commit/f91cd66b))
- **tui/worker:** Fixed compat for bun/web/node workers ([9326e365](https://github.com/folke/zaly/commit/9326e365))
- **shared/glob:** Skip empty patterns (same as \**/*) ([c19fb2d5](https://github.com/folke/zaly/commit/c19fb2d5))
- **tui/terminal:** Fixed weird handling or ghostty's progress error state ([0c51cdf1](https://github.com/folke/zaly/commit/0c51cdf1))
- **agent/notify:** Fix time based agent notifs ([e2d7bd49](https://github.com/folke/zaly/commit/e2d7bd49))
- **agent/session:** Always set modelId when not set ([b4152919](https://github.com/folke/zaly/commit/b4152919))
- **tui/log:** Don't render empty log content ([c6e0d7f2](https://github.com/folke/zaly/commit/c6e0d7f2))
- **tui/logger:** Process errors before converting to log ([bc70cab3](https://github.com/folke/zaly/commit/bc70cab3))
- **cli/app:** Reset config on reload ([bd35aecc](https://github.com/folke/zaly/commit/bd35aecc))
- **tui/actions:** Fixed hidden filter ([30a4362e](https://github.com/folke/zaly/commit/30a4362e))
- **tui/autocomplete:** Make sure auto completions are properly added to input history ([bfc64a15](https://github.com/folke/zaly/commit/bfc64a15))
- **cli/composer:** Always update/refresh input history ([cfcf6302](https://github.com/folke/zaly/commit/cfcf6302))
- **tui/renderer:** Invalidate all surfaces when theme changes ([81a1f52a](https://github.com/folke/zaly/commit/81a1f52a))
- **config/git:** Only do npm install when plugins dir exists ([9de64d7c](https://github.com/folke/zaly/commit/9de64d7c))
- **tui/themes:** Fix theme validation ([cf11644f](https://github.com/folke/zaly/commit/cf11644f))
- **shared/images:** Sharp types ([68387b0a](https://github.com/folke/zaly/commit/68387b0a))
- **tui/router:** Try actions before key events ([a52bd0b9](https://github.com/folke/zaly/commit/a52bd0b9))
- **tui/tree:** Tree rendering was broken ([f613ebf4](https://github.com/folke/zaly/commit/f613ebf4))
- **tui/router:** Try global actions last ([6e76aff2](https://github.com/folke/zaly/commit/6e76aff2))
- **tui/tree:** Don't render root tree icons when opts.root != true ([4bfde3f6](https://github.com/folke/zaly/commit/4bfde3f6))
- **tui/tokyonight:** Remove bold from selection style ([dc7d4ce7](https://github.com/folke/zaly/commit/dc7d4ce7))
- **cli/ui:** Propagate listHeight to autocomplete ([4a9e1c15](https://github.com/folke/zaly/commit/4a9e1c15))
- **agent/bash:** Tag dynamic paths containing shell expansion or globs ([3776e7b8](https://github.com/folke/zaly/commit/3776e7b8))
- **app:** Logger entries need left-padding:1 ([18276b65](https://github.com/folke/zaly/commit/18276b65))
- **cli/tools:** Implemented ToolRenderer.call ([df4eef2f](https://github.com/folke/zaly/commit/df4eef2f))
- **tui/select:** Replace newlines in rendered rows ([8cc9fb54](https://github.com/folke/zaly/commit/8cc9fb54))
- **tui/tree:** Wrap in widget() ([5b70fbe9](https://github.com/folke/zaly/commit/5b70fbe9))
- **tui/inspect:** String keys for objects ([10d67abf](https://github.com/folke/zaly/commit/10d67abf))
- **tui/notifier:** Check notif queue after render ([308aed0a](https://github.com/folke/zaly/commit/308aed0a))
- **ai/auth:** 5 step resolution for api key ([2adbf1c0](https://github.com/folke/zaly/commit/2adbf1c0))
- **tui/picker:** ClearInput/restoreInput, both default to true ([995e9fc7](https://github.com/folke/zaly/commit/995e9fc7))
- **agent/ctx:** Use model registry and correct auth manager for loading session models ([48df4d8f](https://github.com/folke/zaly/commit/48df4d8f))
- **tui/text:** Correct minContent for text() with wrap:none ([2c3ec5b8](https://github.com/folke/zaly/commit/2c3ec5b8))
- **ai/model:** Pass correct model context to loadModel ([ef7f55c0](https://github.com/folke/zaly/commit/ef7f55c0))
- **agent/ctx:** Don't update session settings when it's not started yet ([76e0793a](https://github.com/folke/zaly/commit/76e0793a))
- **ai/models:** Fixed model downloads ([4db576c3](https://github.com/folke/zaly/commit/4db576c3))
- **plugins:** Add local to id/name for Ollama/LMStudio ([085d3b45](https://github.com/folke/zaly/commit/085d3b45))
- **tui/picker:** Propagate correct ctx.width to child renderers ([15fea429](https://github.com/folke/zaly/commit/15fea429))
- **plugins:** Don't add LMStudio env vars ([2fbeaa08](https://github.com/folke/zaly/commit/2fbeaa08))
- **tui/renderer:** Better handling of unhandled rejections and render errors ([47fc9be8](https://github.com/folke/zaly/commit/47fc9be8))
- **tui/overlay:** Remove from overlay when Overlay is unmounted ([491d63fa](https://github.com/folke/zaly/commit/491d63fa))
- **tui/markdown:** Pre-wrap markdown code blocks ([26afff3c](https://github.com/folke/zaly/commit/26afff3c))
- **cli/login:** Max width 80% ([72d70eef](https://github.com/folke/zaly/commit/72d70eef))
- **tui/reactive:** CreateProgressive now allows the first update ([a57cb521](https://github.com/folke/zaly/commit/a57cb521))
- **cli/themes:** Only apply theme when set ([03974cea](https://github.com/folke/zaly/commit/03974cea))
- **tui/picker:** When filtering in the picker, always go to best result ([83aa9682](https://github.com/folke/zaly/commit/83aa9682))
- **shared/types:** Dont expand strings in Simplify ([ece712fd](https://github.com/folke/zaly/commit/ece712fd))
- **ai/anthropic:** Fixed anthropic model version detection ([3cda232d](https://github.com/folke/zaly/commit/3cda232d))
- **cli/tools:** Move params to separate widget to prevent cycle ([eda53fbe](https://github.com/folke/zaly/commit/eda53fbe))
- **shared/utils:** Fixed clamp() with optional max ([06b2d79e](https://github.com/folke/zaly/commit/06b2d79e))
- **agent/masking:** Include prompt/tools in token estimation for masker ([a498fef6](https://github.com/folke/zaly/commit/a498fef6))
- **agent/masking:** Measure in assistant turns ([a0031f04](https://github.com/folke/zaly/commit/a0031f04))
- **agent/compaction:** Use agent turns instead of user turns for frecency ([51374d55](https://github.com/folke/zaly/commit/51374d55))
- **ai/error:** Some error props are not enumerable, so spreading fails. pick them manually ([0995823e](https://github.com/folke/zaly/commit/0995823e))
- **tui/stream:** Rellocate kitty images when virtual scrolling or with alt-screen ([2574af83](https://github.com/folke/zaly/commit/2574af83))
- **tui/select:** Trigger changed event when active remains the same, but item changed ([1bb9c42e](https://github.com/folke/zaly/commit/1bb9c42e))
- **tui/composer:** Allow whitespace aftr :, but not before ([70c6a09a](https://github.com/folke/zaly/commit/70c6a09a))
- **shared/ansi:** Handle KGP diacritic clusters for Bun in sliceAnsi and stringWidth + replace by space in stripAnsi ([74bf8a3d](https://github.com/folke/zaly/commit/74bf8a3d))
- **agent/masker:** Always reset threshold, since expired messsages could free up more space ([3b90603c](https://github.com/folke/zaly/commit/3b90603c))
- **tui/selection:** Only trigger finalized selection once ([bea049e2](https://github.com/folke/zaly/commit/bea049e2))
- **agent/signal:** Always clear abort controller at the end of a #loop() ([900efbc0](https://github.com/folke/zaly/commit/900efbc0))
- **cli:** Action trigger is now / again instead of : ([dad224fd](https://github.com/folke/zaly/commit/dad224fd))
- **cli:** Strip weird GPT 5.6 empty reasoning markers ([fcf6f0ed](https://github.com/folke/zaly/commit/fcf6f0ed))
- **cli:** Make code compat with node 22 ([a0543819](https://github.com/folke/zaly/commit/a0543819))
- **ai/catalog:** Check overrides for npmToApi on initial load ([98f88b7f](https://github.com/folke/zaly/commit/98f88b7f))
- **ai/auth:** Don't verify oauth tokens when listing providers/models ([8d11124f](https://github.com/folke/zaly/commit/8d11124f))
- **tui:** Make shiki worker requests reliable ([69276965](https://github.com/folke/zaly/commit/69276965))
- **ai/overrides:** Added GPT-6-astra to openai-codex ([9f48e179](https://github.com/folke/zaly/commit/9f48e179))
- **shared:** Fix race cond in spawn ([9bb2127d](https://github.com/folke/zaly/commit/9bb2127d))
- **cli:** Using @ for files in composer should include hidden files ([3050194e](https://github.com/folke/zaly/commit/3050194e))
- **agent:** --yolo should never show a permission dialog ([b7403a4f](https://github.com/folke/zaly/commit/b7403a4f))
- **ai:** Added support for images and PDF to OpenAI Reponses ([9a8f18d0](https://github.com/folke/zaly/commit/9a8f18d0))
- **ai:** Preserve responses cache affinity ([79d6bedd](https://github.com/folke/zaly/commit/79d6bedd))
- **ai:** Pretty-print models.dev json ([74613905](https://github.com/folke/zaly/commit/74613905))
- **agent:** Remove top-level oldText/newText for the edit tool ([842d3947](https://github.com/folke/zaly/commit/842d3947))
- **shared:** Include ignore files in glob search results ([a7ddc0be](https://github.com/folke/zaly/commit/a7ddc0be))
