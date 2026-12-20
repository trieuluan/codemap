import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));

async function start(t) {
  const home = await mkdtemp(join(tmpdir(), "codemap-stdio-"));
  const cwd = join(home, "demo");
  await mkdir(cwd);
  await mkdir(join(cwd, ".git"));
  await writeFile(join(cwd, "app.js"), "export const value = 42;");
  const child = spawn(process.execPath, ["--no-warnings", "--liftoff-only", entry], {
    cwd,
    env: { ...process.env, HOME: home, CODEMAP_DEBUG: "1", CODEMAP_DISABLE_VECTOR: "1" },
  });
  const exited = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
    await rm(home, { recursive: true, force: true });
  });

  let stderr = "";
  let stdout = "";
  child.stderr.on("data", chunk => { stderr += chunk; });
  child.stdout.on("data", chunk => { stdout += chunk; });
  function send(method, params, id) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n");
  }
  send("initialize", {
    protocolVersion: "2025-06-18", capabilities: {},
    clientInfo: { name: "stdio-test", version: "1" },
  }, 1);
  await t.waitFor(() => assert.match(stdout, /"serverInfo"/), { timeout: 10000 });
  send("notifications/initialized", {});
  return {
    child, send,
    watching: () => t.waitFor(() => assert.match(stderr, /Started watching/), { timeout: 15000 }),
    async expectExit(watched = true) {
      await t.waitFor(() => assert.notEqual(child.exitCode, null, "MCP still running"), { timeout: 3000 });
      assert.deepEqual(await exited, [0, null]);
      if (watched) assert.match(stderr, /IndexWatcher.*Stopped/);
      for (const line of stdout.trim().split("\n")) assert.equal(JSON.parse(line).jsonrpc, "2.0");
    },
    stdout: () => stdout,
  };
}

test("EOF releases a live watcher after serving MCP requests", async t => {
  const server = await start(t);
  await server.watching();
  server.send("tools/list", {}, 2);
  await t.waitFor(() => assert.match(server.stdout(), /"get_project"/));
  server.child.stdin.end();
  await server.expectExit();
});

test("disconnect before background startup exits cleanly", async t => {
  const server = await start(t);
  server.child.stdin.end();
  await server.expectExit(false);
});

test("a broken output pipe closes the server even with stdin open", async t => {
  const server = await start(t);
  await server.watching();
  server.child.stdout.destroy();
  server.send("tools/list", {}, 3);
  await server.expectExit();
});

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  test(signal + " releases the watcher", { skip: process.platform === "win32" }, async t => {
    const server = await start(t);
    await server.watching();
    server.child.kill(signal);
    await server.expectExit();
  });
}
