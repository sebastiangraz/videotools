import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Connect, Plugin } from "vite";

const at = (file: string) => fileURLToPath(new URL(file, import.meta.url));

type Lama = { version: number; port: Promise<number>; stop: () => void };

// Outlives the dev server's restarts, which run this file anew.
const shared = globalThis as { removalLama?: Lama };

// lama.py ends once its stdin closes: with this process, or for a newer edit.
function start(version: number): Lama {
  const child = spawn(
    "uv",
    ["run", "--quiet", "--script", at("lama.py"), at("../../../../../.smoke/removal")],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const port = new Promise<number>((resolve, reject) => {
    const end = (message: string) => {
      if (shared.removalLama === lama) shared.removalLama = undefined;
      reject(new Error(message));
    };
    child.stdout.once("data", (data: Buffer) => resolve(Number(data)));
    child.once("error", (err) => end(`Simulated removal needs uv (${err.message})`));
    child.once("exit", (code) => end(`lama.py ended (${code}), see the dev server's log`));
  });
  const lama = { version, port, stop: () => void child.stdin.end() };
  return lama;
}

function lamaPort() {
  const version = statSync(at("lama.py")).mtimeMs;
  if (shared.removalLama?.version !== version) {
    shared.removalLama?.stop();
    shared.removalLama = start(version);
  }
  return shared.removalLama.port;
}

// lama.py takes a frame at a time, and would wait for the rest of an upload the
// page dropped: it is only sent whole ones, in turn, that are still wanted.
let last = Promise.resolve();
const handle: Connect.NextHandleFunction = async (req, res) => {
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of req) chunks.push(chunk);
  } catch {
    return; // Dropped by the page.
  }
  last = last.then(async () => {
    if (res.destroyed) return;
    try {
      const port = await lamaPort();
      const answer = await fetch(`http://127.0.0.1:${port}${req.url}`, {
        method: "POST",
        body: Buffer.concat(chunks),
      });
      const body = Buffer.from(await answer.arrayBuffer());
      res.writeHead(answer.status, { "Content-Type": answer.headers.get("content-type") ?? "" });
      res.end(body);
    } catch (err) {
      res.statusCode = 500;
      res.end(String(err));
    }
  });
};

export const removal: Plugin = {
  name: "removal",
  apply: "serve",
  configureServer: (server) => void server.middlewares.use("/__removal", handle),
};
