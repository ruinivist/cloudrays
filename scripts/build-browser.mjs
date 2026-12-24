/*
 * Browser sources -> hosted study and offline preview assets.
 * Keep draft navigation out of the deployed bundle and all fonts local.
 */
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { build } from "vite";

const pages = process.argv[2] === "--preview-only" ? ["preview"] : ["index", "preview"];
for (const page of pages) {
  const view = page === "index" ? "study" : "preview";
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
