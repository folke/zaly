<script setup lang="ts">
import type { Player } from "asciinema-player"

import { onBeforeUnmount, onMounted, ref } from "vue"

const props = withDefaults(
  defineProps<{ src?: string; label?: string; title?: string; lazy?: boolean }>(),
  {
    src: "/demos/quickstart.cast",
    label: "zaly quickstart: fix a calculation bug and run its tests",
  }
)

const container = ref<HTMLElement>()
const failed = ref(false)
let player: Player | undefined
let disposed = false
let observer: IntersectionObserver | undefined

async function load() {
  const reducedMotion = globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches
  try {
    const [{ create }, response] = await Promise.all([
      import("asciinema-player"),
      fetch(props.src),
      import("asciinema-player/dist/bundle/asciinema-player.css"),
      document.fonts.load('400 16px "Fira Code"'),
      document.fonts.load('700 16px "Fira Code"'),
    ])
    if (!response.ok) throw new Error("Could not load the terminal recording")
    const data = await response.text()
    if (disposed || !container.value) return
    const lines = data.trim().split("\n")
    const { width: cols, height: rows } = JSON.parse(lines[0])
    const [end] = JSON.parse(lines.at(-1)!)
    player = create({ data }, container.value, {
      autoplay: !reducedMotion,
      cols,
      controls: false,
      cursorMode: reducedMotion ? "steady" : "blinking",
      fit: "width",
      loop: false,
      poster: reducedMotion ? `npt:${end}` : undefined,
      rows,
      terminalFontFamily: '"Fira Code", monospace',
      terminalLineHeight: 1.2,
      theme: "zaly",
    })
  } catch {
    player?.dispose()
    player = undefined
    if (!disposed) failed.value = true
  }
}

onMounted(() => {
  if (!props.lazy || !container.value || !globalThis.IntersectionObserver) {
    void load()
    return
  }
  observer = new IntersectionObserver((entries) => {
    if (disposed || !observer || !entries.some((entry) => entry.isIntersecting)) return
    observer.disconnect()
    observer = undefined
    void load()
  })
  observer.observe(container.value)
})

onBeforeUnmount(() => {
  disposed = true
  observer?.disconnect()
  player?.dispose()
})
</script>

<template>
  <figure class="home-terminal" :aria-label="props.label">
    <figcaption v-if="props.title" class="home-terminal-title">
      <span v-for="dot in 3" :key="dot" class="home-terminal-dot" aria-hidden="true" />
      <span class="home-terminal-caption" aria-hidden="true">zaly / {{ props.title }}</span>
    </figcaption>
    <div class="home-demo">
      <p v-if="failed" class="home-demo-error" role="status">Terminal demo unavailable.</p>
      <div v-else ref="container" class="home-demo-player" />
    </div>
  </figure>
</template>
