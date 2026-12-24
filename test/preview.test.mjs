/*
 * Portable build -> isolated notes with and without Git -> loopback preview
 * No Wrangler, browser opener or credentials. Check filtering, reload,
 * validation failure and rejection of unexpected commands and routes.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test(
  "installed flashcards CLI separates working-tree preview from sync",
  { timeout: 20000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "preview-"));
    t.after(() => rmSync(root, { recursive: true }));
    const skill = join(root, "skill");
    execFileSync(process.execPath, ["scripts/build-skill.mjs", skill]);
    const cli = join(skill, "scripts/flashcards.mjs");
    const cwd = join(root, "notes");
    const options = { cwd, env: { BROWSER: "none", PATH: "" } };
    const run = (...args) =>
      spawnSync(process.execPath, [cli, ...args], { ...options, encoding: "utf8" });
    const write = (file, text) => writeFileSync(join(cwd, file), text);
    const mirror = "sr/Math/A #1%.md";
    mkdirSync(join(cwd, "sr/Math"), { recursive: true });
    mkdirSync(join(cwd, "Math"));
    write(mirror.slice(3), "private source");
    write(mirror, "<!-- sr:first -->\n$x$ is ⟦one⟧.");
    write("B.md", "other");
    write("sr/B.md", "<!-- sr:second -->\n⟦excluded⟧");

    assert.match(run("validate").stdout, /Valid deck: 2/);
    assert.match(run("preview", "sr/missing.md").stderr, /Unknown mirror/);
    for (const args of [["--unknown"], ["--apply", "a".repeat(64)]]) {
      const result = run("sync", ...args);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Usage: flashcards sync/);
    }

    // Without a repository, even an installed Git must leave the notes root alone.
    const validate = (dir) =>
      execFileSync(process.execPath, [cli, "validate"], { cwd: dir, encoding: "utf8" });
    assert.match(validate(cwd), /Valid deck: 2/);

    // An unborn branch has a worktree root even before the first commit.
    execFileSync("git", ["init", "-q"], { cwd });
    const nested = join(cwd, "Math");
    assert.match(validate(nested), /Valid deck: 2/);
    const child = spawn(process.execPath, [cli, "preview", mirror], {
      cwd: nested,
      env: { ...process.env, BROWSER: "none" },
    });
    t.after(() => child.kill());
    const [output] = await once(child.stdout, "data");
    const url = String(output).match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
    const deck = () => fetch(url + "cards", { headers: { "X-Preview": "1" } });
    const cards = await (await deck()).json();
    assert.equal(cards.length, 1);
    assert.equal(cards[0].path, mirror);
    assert.equal(cards[0].prompt, "$x$ is [...].");
    assert.equal(cards[0].answer, "$x$ is one.");
    assert.doesNotMatch(JSON.stringify(cards), /private source/);

    const page = await (await fetch(url)).text();
    const script = page.match(/src="(\/assets\/[^"]+\.js)"/)[1];
    const style = page.match(/href="(\/assets\/[^"]+\.css)"/)[1];
    assert.equal(
      (await fetch(new URL(script, url))).headers.get("Content-Type"),
      "text/javascript",
    );
    const css = await (await fetch(new URL(style, url))).text();
    const font = css.match(/\/assets\/KaTeX_Main-Regular-[\w-]+\.woff2/)[0];
    assert.equal((await fetch(new URL(font, url))).headers.get("Content-Type"), "font/woff2");
    for (const file of [
      "B.md",
      "sr/B.md",
      "study.js",
      "assets/missing.js",
      "index.html",
      "cards",
      "scripts/wrangler.json",
    ]) {
      assert.equal((await fetch(url + file)).status, 404);
    }
    assert.equal((await fetch(url + "api/rate", { method: "POST" })).status, 403);
    assert.equal(
      (await fetch(url + "cards", { headers: { Origin: "https://example.org", "X-Preview": "1" } }))
        .status,
      403,
    );

    write(mirror, "<!-- sr:first -->\n⟦edited⟧");
    assert.equal((await (await deck()).json())[0].answer, "edited");
    write("sr/B.md", "invalid");
    const invalid = await deck();
    assert.equal(invalid.status, 422);
    assert.match(await invalid.text(), /sr\/B.md:1/);
  },
);
