// Linked into ffmpeg and gifski with --post-js. Safari's worker.terminate()
// can't end a thread that waits, or runs, in WebAssembly: it keeps the worker,
// and the run's memory, for good. gifski's thread pool waits at every exit,
// and a stopped run's threads wait or run. So before the glue terminates a
// run's threads, each is told to quit (emscripten-quit.patch) and woken: it
// goes back to its event loop, where terminate() takes.
if (!ENVIRONMENT_IS_PTHREAD) {
  const QUIT = 0x71756974;
  const terminateAllThreads = PThread.terminateAllThreads;
  PThread.terminateAllThreads = () => {
    const heap = new Int32Array(wasmMemory.buffer);
    const threads = Object.values(PThread.pthreads).map((worker) => worker.pthread_ptr);
    // struct pthread: cancel at 32, wait_addr at 116. The latter's low bit
    // (NOTIFY_BIT) keeps a thread about to wait from waiting.
    for (const thread of threads) Atomics.store(heap, (thread + 32) >>> 2, QUIT);
    for (const thread of threads) {
      const waiting = Atomics.or(heap, (thread + 116) >>> 2, 1) & ~1;
      if (waiting) Atomics.notify(heap, waiting >>> 2);
    }
    // Module.holdThreads: the threads, back in their event loops, are left
    // for the job's worker to end (exec.ts).
    if (Module.holdThreads) {
      for (const worker of [...Object.values(PThread.pthreads), ...PThread.unusedWorkers])
        worker.terminate = () => {};
    }
    terminateAllThreads();
  };
  // Ends a run that is going, for a stopped job (client/src/engine/exec.ts).
  Module.quit = () => {
    ABORT = true;
    PThread.terminateAllThreads();
  };
}
