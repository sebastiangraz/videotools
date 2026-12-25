import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Connect, Plugin } from "vite";

const at = (file: string) => fileURLToPath(new URL(file, import.meta.url));

// Starts lama.py, which ends once its stdin closes: with this process.
const start = (onEnd: () => void) =>
  new Promise<number>((resolve, reject) => {
    const lama = spawn(
      "uv",
      ["run", "--quiet", "--script", at("lama.py"), at("../../../../../.smoke/removal")],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    lama.stdout.once("data", (port: Buffer) => resolve(Number(port)));
    lama.once("error", (err) => {
      onEnd();
      reject(new Error(`Simulated removal needs uv (${err.message})`));
    });
    lama.once("exit", (code) => {
      onEnd();
      reject(new Error(`lama.py ended (${code}), see the dev server's log`));
    });
  });

// Outlives the dev server's restarts, which run this file anew.
const shared = globalThis as { removalPort?: Promise<number> };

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
      shared.removalPort ??= start(() => (shared.removalPort = undefined));
      const port = await shared.removalPort;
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
