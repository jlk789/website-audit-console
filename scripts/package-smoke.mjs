// Installs the packed package (the .tgz from `npm pack`) into an empty folder
// and runs it the way a user would: --help, init, and the MCP server.
// Usage: node scripts/package-smoke.mjs webmastery-console-0.1.0.tgz
import { execSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const tarball = resolve(process.argv[2] ?? '');
if (!process.argv[2] || !existsSync(tarball)) {
  throw new Error('Pass the path of the .tgz made by "npm pack".');
}

const dir = mkdtempSync(join(tmpdir(), 'wmc-package-'));
const home = join(dir, 'home');
const bin = join(dir, 'node_modules', '.bin', 'webmastery-console');
const quote = (s) => `"${s}"`;
const run = (command) => execSync(command, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });

try {
  writeFileSync(join(dir, 'package.json'), '{ "name": "smoke", "private": true }\n');
  run(`npm install --no-audit --no-fund ${quote(tarball)}`);

  const help = run(`${quote(bin)} --help`);
  if (!help.includes('Usage: webmastery-console')) throw new Error(`Unexpected --help:\n${help}`);
  console.log('--help works');

  run(`${quote(bin)} --home ${quote(home)} init --site https://example.com/`);
  if (!existsSync(join(home, 'config.json')) || !existsSync(join(home, 'data.db'))) {
    throw new Error('init did not create config.json and data.db');
  }
  console.log('init works');

  const tools = await listTools();
  if (tools.length !== 6) throw new Error(`Expected 6 MCP tools, got: ${tools.join(', ')}`);
  console.log(`mcp works: ${tools.join(', ')}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

/** Starts the MCP server, asks for its tools over stdin/stdout, then closes it. */
function listTools() {
  return new Promise((done, fail) => {
    // shell: Windows runs the .cmd shim that npm puts in node_modules/.bin.
    const server = spawn(`${quote(bin)} --home ${quote(home)} mcp`, {
      cwd: dir,
      shell: true,
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const timer = setTimeout(() => {
      server.kill();
      fail(new Error('The MCP server did not answer within 30 seconds'));
    }, 30_000);
    const send = (message) =>
      server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

    let buffer = '';
    let tools;
    server.stdout.on('data', (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line) continue;
        const message = JSON.parse(line); // Anything but JSON on stdout breaks MCP.
        if (message.id === 1) {
          send({ method: 'notifications/initialized' });
          send({ id: 2, method: 'tools/list' });
        } else if (message.id === 2) {
          tools = message.result.tools.map((t) => t.name);
          server.stdin.end(); // The server exits when its input closes.
        }
      }
    });
    server.on('exit', (code) => {
      clearTimeout(timer);
      if (tools && code === 0) done(tools);
      else fail(new Error(`The MCP server exited with code ${code} before listing its tools`));
    });
    send({
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'package-smoke', version: '0' },
      },
    });
  });
}
