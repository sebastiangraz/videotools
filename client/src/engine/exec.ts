// Runs ffmpeg and gifski as WebAssembly (built by wasm/Dockerfile), each run a
// fresh instance as each native run is a fresh process: globals, threads and
// heap end with it. The job's files (fs.ts) are lent to the instance's
// filesystem without copying and taken back, with what it wrote, at exit.
import type { Exec } from "@videotools/core/ffmpeg";
import { dirs, files } from "./fs";

// The glue must be same-origin: each of a run's threads loads it as its
// worker script. The .wasm can come from any host that sends CORS headers.
// Browsers keep both for good (vercel.json, index.ts), so the folder is named
// after its files (index.test.ts).
export const GLUE_URL = "/engine/f3911013";
export const WASM_URL: string = import.meta.env.VITE_ENGINE_WASM || GLUE_URL;
export const PROGRAMS = ["ffmpeg", "gifski"] as const;

// Each filter call waits on all of a graph's slice threads, which costs far
// more here than natively: a Mark preview took 18 s on 32 threads, 0.6 s on 1.
// Codec threads (x264, decoders, PNG) still pay off, so they stay automatic.
const FFMPEG_FIRST = ["-filter_threads", "1", "-filter_complex_threads", "1"];

// Codec threads are workers to start, which a run on single images never
// earns back: a Mark preview's runs, seven frames at once, spend most of
// their time contending to start them.
const ONE_CPU = ["-cpucount", "1"];

// A Mark preview's runs peak under 200 MB (a 4K portrait frame at 1280 px
// under a large SVG logo), so their memories declare 512 MB rather than the
// build's 4 GB (wasm/Dockerfile): past a page's first 8 memories, which take
// 4 GB whatever they declare, eight of these fit where one of 4 GB would.
const PREVIEW_PAGES = (512 * 2 ** 20) / 2 ** 16;

// Safari runs WebAssembly interpreted at first and compiles a function once
// it runs hot, for the thread that found it hot; if that thread's worker ends
// before the compile is done, the compile is dropped and the function stays
// interpreted for good, in every instance of that module (WebKit's IPInt
// tier-up is left "Compiling"): a Mark preview's graph then took minutes. A
// run's threads end with it, at times mid-compile, so each run compiles a
// module of its own (tens of ms) that no later run takes up. Keeping a run's
// threads until the module's last run instead keeps its memory too, and
// Safari ends a held job's hundred or so threads, and frees their memory,
// only seconds after its worker: Mark previews ran out of memory.

// The job's own directory; everything it writes is under here.
export const ROOT = "/work";

// ffmpeg's MAXIMUM_MEMORY in wasm/Dockerfile, less the share kept for what a
// run's filters hold.
export const HEAP = 0.85 * 4 * 2 ** 30;

type Node = {
  mode: number;
  contents: Int8Array<ArrayBuffer> | Uint8Array<ArrayBuffer> | null;
  usedBytes: number;
};
type Instance = {
  FS: {
    mkdirTree(dir: string): void;
    writeFile(file: string, data: Uint8Array, options: { canOwn: boolean }): void;
    readdir(dir: string): string[];
    lookupPath(file: string): { node: Node };
    isDir(mode: number): boolean;
    chdir(dir: string): void;
  };
  callMain(args: string[]): void;
  // Ends the run's threads where they are (wasm/quit.js).
  quit(): void;
};
type Factory = (settings: object) => Promise<Instance>;

// Each run's memory takes address space a page has little of: Safari 26 on a
// Mac sets aside 4 GB for each of a page's first 8 memories, then each one's
// declared maximum, from about 60 GB (15 memories of 4 GB, 22 of 2 GB, 64 of
// 512 MB); Chrome allows about 125 of 4 GB. A run that finds none waits for
// one of the job's runs to end, and the job then keeps to as many at once as
// fit. An ended run's memory comes back once its threads are gone, which in
// Safari can take seconds (each first waits out its WebAssembly compiles),
// and it is collected, which a failed start sets off: a run that finds none
// while none of the job's are going tries again, less and less often, for a
// while.
const RETRY_MS = { first: 20, most: 500 };
const PATIENCE_MS = 10_000;
let running = 0;
let room = Infinity;
let ended = Promise.withResolvers<void>();

async function start(factory: Factory, settings: object): Promise<Instance> {
  const since = performance.now();
  for (let retry = RETRY_MS.first; ; retry = Math.min(2 * retry, RETRY_MS.most)) {
    while (running >= room) await ended.promise;
    running++;
    try {
      return await factory(settings);
    } catch (err) {
      running--;
      if (!(err instanceof RangeError) || performance.now() - since > PATIENCE_MS) throw err;
      if (running) room = running;
      else await new Promise((resolve) => setTimeout(resolve, retry));
    }
  }
}

// A job stopped, or failed, while runs are going ends them before its worker
// goes: Safari keeps a terminated worker's threads that are in WebAssembly,
// and their run's memory, for good.
const going = new Set<Instance>();
let stopped = false;

export function stop() {
  stopped = true;
  for (const instance of going) instance.quit();
  going.clear();
}

function lend({ FS }: Instance) {
  for (const dir of dirs) FS.mkdirTree(dir);
  const lent = new Map(files);
  for (const [file, data] of lent) FS.writeFile(file, data, { canOwn: true });
  return lent;
}

// Only what the run wrote or deleted changes the store: runs overlap (a Mark
// preview measures the frame while it prepares the logo), and the job may
// have written files since this run started.
function takeBack(FS: Instance["FS"], lent: Map<string, Uint8Array>, dir = ROOT) {
  for (const name of FS.readdir(dir)) {
    if (name === "." || name === "..") continue;
    const entry = `${dir}/${name}`;
    const { node } = FS.lookupPath(entry);
    if (FS.isDir(node.mode)) {
      dirs.add(entry);
      takeBack(FS, lent, entry);
      continue;
    }
    if (node.contents !== lent.get(entry)) {
      // The glue keeps a file written in one go as signed bytes.
      const { buffer, byteOffset } = node.contents ?? new Uint8Array();
      files.set(entry, new Uint8Array(buffer, byteOffset, node.usedBytes));
    }
    lent.delete(entry);
  }
}

// A stream's text, line by line as it's written: the glue's print and
// printErr hold back lines ending in \r (gifski's progress) to the exit.
function lines(onLine?: (line: string) => void) {
  const decoder = new TextDecoder();
  let bytes: number[] = [];
  let text = "";
  const end = () => {
    if (!bytes.length) return;
    const line = decoder.decode(new Uint8Array(bytes));
    bytes = [];
    text += `${line}\n`;
    onLine?.(line);
  };
  return {
    write: (byte: number) => (byte === 10 || byte === 13 ? end() : void bytes.push(byte)),
    text: () => (end(), text),
  };
}

// `programs`: each program's .wasm, read by the page (index.ts) for the job.
export const exec =
  (programs: Record<string, ArrayBuffer>, preview = false): Exec =>
  async (command, args, { cwd = ROOT, onLine }) => {
    const started = performance.now();
    const { default: factory }: { default: Factory } = await import(
      /* @vite-ignore */ `${GLUE_URL}/${command}.mjs`
    );
    const wasm = await WebAssembly.compile(programs[command]);
    const stdout = lines(onLine);
    const stderr = lines(onLine);
    let aborted = "";
    let memory: WebAssembly.Memory | undefined;
    const { promise: exited, resolve: exit } = Promise.withResolvers<number | null>();
    // The glue waits on `ready` alone: an instance that fails to start fails
    // the run rather than leaving it waiting for good.
    const { promise: unstartable, reject: fail } = Promise.withResolvers<never>();
    const starting = start(factory, {
      instantiateWasm(
        imports: WebAssembly.Imports,
        ready: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
      ) {
        // Import names are minified; the memory is the one Memory among them.
        memory = Object.values(imports)
          .flatMap((module) => Object.values(module))
          .find((value) => value instanceof WebAssembly.Memory);
        WebAssembly.instantiate(wasm, imports).then((instance) => ready(instance, wasm), fail);
        return {};
      },
      // Pages; absent, the build's own maximum.
      maximumPages: preview ? PREVIEW_PAGES : undefined,
      stdout: stdout.write,
      stderr: stderr.write,
      onExit: exit,
      // A trap or out-of-memory: like a crashed process, no exit code.
      onAbort: (reason: unknown) => {
        aborted = `${String(reason)}\n`;
        exit(null);
      },
    });
    const instance = await Promise.race([starting, unstartable]);
    if (stopped) {
      instance.quit();
      throw new Error("Stopped");
    }
    going.add(instance);
    const lent = lend(instance);
    instance.FS.chdir(cwd);
    instance.callMain(
      command === "ffmpeg" ? [...(preview ? ONE_CPU : []), ...FFMPEG_FIRST, ...args] : args,
    );
    const code = await exited;
    going.delete(instance);
    running--;
    ended.resolve();
    ended = Promise.withResolvers();
    takeBack(instance.FS, lent);
    for (const [file, data] of lent) if (files.get(file) === data) files.delete(file);
    const heap = (memory?.buffer.byteLength ?? 0) / 2 ** 20;
    console.log(
      `${command} exit ${code}: ${Math.round(performance.now() - started)} ms, heap ${heap} MB`,
    );
    return { code, stdout: stdout.text(), stderr: stderr.text() + aborted };
  };
