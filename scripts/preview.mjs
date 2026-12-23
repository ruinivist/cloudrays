/*
 * Working tree -> validated cards -> loopback browser
 * Never map a URL to the checkout. Only same-origin script requests can read
 * the deck. Revalidate on reload so a broken edit cannot show a partial deck.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { localCards, mirrorPath } from "./validate.mjs";

const assets = new Set(["/preview.js", "/preview.css", "/render.js", "/study.css", "/vendor/markdown-it.min.js",
  "/vendor/katex.min.js", "/vendor/katex.min.css"]);
const types = { html: "text/html", js: "text/javascript", css: "text/css", woff2: "font/woff2" };

/** Serve a single allowlisted asset or a fresh set of local prompts and answers. */
function respond(req, res, mirror) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const host = `127.0.0.1:${req.socket.localPort}`;
  if (req.method !== "GET" || req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== `http://${host}`)) {
    return res.writeHead(403).end();
  }

  if (req.url === "/cards" && req.headers["x-preview"] === "1") {
    try {
      const cards = localCards(mirror).map(card => ({ ...card, path: mirrorPath(card) }));
      return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(cards));
    } catch (error) {
      return res.writeHead(422, { "Content-Type": "text/plain; charset=utf-8" }).end(error.message);
    }
  }

  const file = req.url === "/" ? "/preview.html" : req.url;
  if (req.url !== "/" && !assets.has(file) && !/^\/vendor\/fonts\/KaTeX_[\w-]+\.woff2$/.test(file)) {
    return res.writeHead(404).end();
  }
  try {
    const bytes = readFileSync(new URL("../browser" + file, import.meta.url));
    res.writeHead(200, { "Content-Type": types[file.split(".").at(-1)] }).end(bytes);
  } catch {
    res.writeHead(404).end();
  }
}

/** Print a fallback URL for headless sessions or machines without an opener. */
export async function preview(mirror) {
  localCards(mirror);
  const server = createServer((req, res) => respond(req, res, mirror));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/`;
  console.log(`Local preview: ${url}  Reload after edits. Stop with Ctrl+C.`);
  if (process.env.BROWSER === "none") return;

  const opener = { darwin: "open", linux: "xdg-open", win32: "explorer.exe" }[process.platform];
  if (opener) {
    const child = spawn(opener, [url], { stdio: "ignore" });
    child.on("error", () => console.warn("Open the preview URL manually."));
    child.unref();
  }
}
