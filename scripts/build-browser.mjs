/*
 * Browser sources -> separate static directories for Workers and preview.
 * Keep draft navigation out of the deployed bundle and all fonts local.
 */
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { build } from "vite";

for (const [view, page] of [["study", "index"], ["preview", "preview"]]) {
  await build({
    root: "browser",
    plugins: [svelte()],
    logLevel: "warn",
    build: {
      outDir: `../dist/${view}`,
      emptyOutDir: true,
      assetsInlineLimit: 0,
      rolldownOptions: { input: `browser/${page}.html` },
    },
  });
}
