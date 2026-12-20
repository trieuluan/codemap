# @codemap-ai/mcp

Standalone CodeMap MCP server for editor and agent integrations such as Claude Code, Cursor, Codex, Gemini, OpenCode, and GitHub Copilot.

## Install

```bash
npm install -g @codemap-ai/mcp
```

This package installs the `codemap-mcp` binary.

## Usage

Add CodeMap to your MCP client config:

```json
{
  "mcpServers": {
    "codemap": {
      "command": "npx",
      "args": ["-y", "@codemap-ai/mcp"]
    }
  }
}
```

Then authenticate with the CodeMap CLI:

```bash
codemap login
```

If you want the full interactive terminal agent plus editor integration helpers, install `@codemap-ai/cli` instead.

## Links

- [codemap.codes](https://codemap.codes)
- [Documentation](https://codemap.codes/docs)

## Read-only planning

Launch the built server with `--plan`. It indexes the current directory in memory, skips rule injection and watchers, and exposes only local inspection tools. Use `--plan-root=/absolute/worktree` to choose the root from a separate launch directory. Use `--plan-tools=get_project,get_file` to narrow the tool list. The server omits Git diff, refresh, and resources in this mode.

Hosts should also enforce filesystem permissions. For example, on Node 24 with an isolated install and a trusted runtime directory, run

```sh
env -i "$(command -v node)" --permission \
  "--allow-fs-read=$RUNTIME" "--allow-fs-read=$WORKTREE" \
  "$RUNTIME/node_modules/@codemap-ai/mcp/dist/index.js" \
  --plan "--plan-root=$WORKTREE"
```

Use absolute, canonical paths. Tool annotations describe the contract. They do not authenticate an MCP server.
