import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));

async function start(t, plan = false, extra = []) {
  const home = await mkdtemp(join(tmpdir(), "codemap-stdio-"));
  const cwd = join(home, "demo");
  await mkdir(cwd);
  await mkdir(join(cwd, ".git"));
  await writeFile(join(cwd, "app.js"), "export const value = 42;");
  const child = spawn(process.execPath, ["--no-warnings", "--liftoff-only", ...(plan ? ["--permission", "--allow-fs-read=*"] : []), entry, ...(plan ? ["--plan", "--plan-root=" + cwd, ...extra] : [])], {
    cwd: plan ? home : cwd,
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
    clientInfo: { name: plan ? "codex" : "stdio-test", version: "1" },
  }, 1);
  await t.waitFor(() => assert.match(stdout, /"serverInfo"/), { timeout: 10000 });
  send("notifications/initialized", {});
  return {
    child, send, cwd, stderr: () => stderr,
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

test("Plan exposes only local reads, without changing the worktree", async t => {
  const server = await start(t, true);
  const reply = async (id, method, params) => {
    server.send(method, params, id);
    const response = () => server.stdout().split("\n").slice(0, -1).map(JSON.parse).find(r => r.id === id);
    await t.waitFor(() => assert.ok(response(), server.stderr()), { timeout: 15000 });
    return response();
  };
  const tools = (await reply(2, "tools/list", {})).result.tools;
  assert.deepEqual(tools.map(x => x.name).sort(), ["explore_task", "find_related_files", "get_file", "get_project", "get_project_map", "search_codebase", "symbol"]);
  assert.ok(tools.every(x => x.annotations?.readOnlyHint && x.annotations.openWorldHint === false));
  for (const [id, name, args] of [[3,"get_project",{}],[4,"get_file",{path:"app.js",include:["content"]}],[5,"search_codebase",{query:"value"}]]) {
    const r = await reply(id, "tools/call", { name, arguments: args });
    assert.ok(r.result && !r.result.isError, JSON.stringify(r));
    assert.match(JSON.stringify(r.result), /app.js|Indexed files: 1/);
  }
  const denied = await reply(6, "tools/call", { name:"refresh_local_index", arguments:{} });
  assert.ok(denied.error || denied.result?.isError);
  await new Promise(resolve => setTimeout(resolve, 1800));
  assert.doesNotMatch(server.stderr(), /Started watching|Auto-inject/);
  assert.deepEqual((await readdir(server.cwd, {recursive:true})).sort(), [".git","app.js"]);
  server.child.stdin.end();
  await server.expectExit(false);
});

test("Plan tool restrictions can only narrow the server", async t => {
  const server = await start(t, true, ["--plan-tools=get_project,refresh_local_index,diff"]);
  server.send("tools/list", {}, 2);
  await t.waitFor(() => assert.match(server.stdout(), /"get_project"/));
  const response = server.stdout().trim().split("\n").map(JSON.parse).find(r => r.id === 2);
  assert.deepEqual(response.result.tools.map(tool => tool.name), ["get_project"]);
  server.child.stdin.end();
  await server.expectExit(false);
});
