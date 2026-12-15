# Scope · Local LLM debugger

Scope is a Windows x64 debugger for dense Qwen2 and Qwen2.5 GGUF models. It runs inference locally with llama.cpp on CPU or Vulkan. It opens a desktop-sized Edge app window backed by a loopback server. There is no installer, account, hosted inference, remote font, or build service.

![Recorded Qwen2.5 inference with a selected CPU block output](scope.png)

## Launch

From a terminal in the repository, use 64-bit CPython 3.11+ with pip and Tk. Tested with CPython 3.14.0. Install the Microsoft Visual C++ x64 runtime if your machine lacks the DLLs required by the llama.cpp build. Vulkan needs a working GPU driver.

```console
python install.py --demo
python app.py
```

The Python installer downloads the pinned Windows [llama.cpp b8157 release](https://github.com/ggml-org/llama.cpp/releases/tag/b8157), NumPy 2.4.2 and psutil 7.2.2 into the ignored `runtime` directory. The optional `--demo` switch downloads the [Qwen2.5 0.5B Instruct Q4_K_M GGUF](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) to `models/qwen.gguf` (491,400,032 bytes). Setup checks SHA-256 for the archive and demo weights. Weights are excluded from Git. Omit `--demo` to supply your own trusted model. No network is needed after setup.

The standard build supports both backends. CPU is the initial selection. For CPU only, run `python install.py --cpu-only --demo`. If dependencies are damaged, run `python install.py --repair` and restart the server. Setup tests imports, array conversion, linear algebra, sampling and telemetry in a separate process before switching `runtime/active.txt`. Existing servers keep their original files. Older runtime folders are retained to avoid modifying loaded DLLs.

Use `python app.py --server` to open [the local UI](http://127.0.0.1:8765) yourself. Closing the window leaves the server and any session alive. Press Ctrl+C in the launching terminal to shut down and free the model. Use one local client at a time. Other clients on the machine can access the same session. Keep the server on loopback and use trusted GGUF files and traces.

## First session

1. Click **Load model**. Choose the suggested demo path or browse, select CPU or Vulkan, then load. Click the model name again for GGUF metadata, device, thread count and unload. The demo's upstream metadata reports 630,167,424 parameters and llama.cpp describes the model as “qwen2 1B Q4_K - Medium” despite its 0.5B product name.
2. Choose **Profile**, keep Raw, temperature 0 and “The capital of France is”, then **Run**. Click any generated chip to see the selected token, ID, logit and eight leading raw probabilities. Spaces are marked with · and newlines with ↵. Hover input chips for IDs. Chat template uses the embedded template through llama.cpp with one user message and an assistant generation prefix.
3. Export the run if you want to retain it. Select **Debug**, enable **Pause at first layer**, then **Run**. **Restart** repeats the previous run with its original settings. Use Run to apply edits.
4. Step layer (F11) to the next observed block, then Step token (F10) to the next sample. Continue (F5) runs until another breakpoint, pause, stop, EOG or the token limit. F5 starts a run when idle. The final sample completes the session even when stepping. Stop releases a paused worker immediately and waits for the current native evaluation to finish before disposing of the context.
5. Set breakpoints before running. Layer numbers start at zero and repeat in each evaluation. Output token numbers start at one. Debug also breaks on non-finite values in the observed sample. Explicit stepping goes to its requested kind of boundary, ignoring intervening breakpoints. Profile supports token breaks and token stepping only.
6. Select earlier events to inspect recorded snapshots. **Follow** returns to the execution position. Selecting a timeline segment jumps to its phase or sample. Export stores a complete version 1 JSON snapshot including prompt, local file path, settings, output and captured values. Treat it as private. Open trace reads it locally in a read-only view. Compare accepts a second export and aligns by generated ordinal, highlighting differences in IDs or pieces and warning when inputs differ. It shows chosen-token probabilities, active timing and process memory. Cross-tokenizer alignment is approximate.

## Tests

With the demo installed, run the following from the project root. Node and Edge are only required for the UI test.

```console
python -m unittest -v
npm install --prefix runtime --no-audit --no-fund playwright-core@1.56.1
node test_ui.cjs
```

The UI test starts a private test instance on port 8766, uses headless Edge at 1440×900 and writes `runtime/scope.png`. The native tests skip Vulkan if Vulkan0 is unavailable. The test prompt and assertions target the demo GGUF.

### Recorded results

- Windows x64, CPU and AMD Radeon RX 9070 XT via Vulkan0. CPU and Vulkan both returned IDs `12095 13 1084 374 279 7772 3283 304` in Profile and Debug for the first eight greedy samples (“ Paris. It is the largest city in”). Both produced 24 distinct block boundaries per evaluation. Numerical activation values differed slightly across devices.
- Tests exercised real model load, missing-path errors, raw and chat tokenization, two prefill batches, a seeded nonzero-temperature restart, layer and token steps, pause accounting, layer and token breakpoints, capture limits, cancellation, fresh session IDs and unload. A separate clean CPU-only setup passed CPU and missing-file tests with the same weights.
- Edge passed the load, debug, inspect, token, continue, export, self-comparison, offline reopen, restart, cancel, profile pause, disabled layer control and unload flow. Regression checks include invalid import, draft preservation, failed model replacement and recovery after an intentional HTTP 503. Native file-dialog interaction, a second quantization, other GPUs including the RX 7800 XT, and other Windows releases were not verified.

## Limits

- Dense `qwen2` only. The demo is the validated model. Other architectures are rejected after native loading. Template support depends on the pinned llama.cpp implementation. Individual byte fragments may show replacement characters in chips. The output stream decodes UTF-8 incrementally.
- One active session, up to 4096 context tokens and 128 generated samples including EOG. The prompt and output allowance must fit. The request body must fit 64 KiB. A new run replaces in-memory history. Export before switching. Loading a replacement keeps the old model resident until successful. Unload first if memory is tight. There is no rewind, activation editing, logit lens, full attention capture, arbitrary operation stepping or training.
- Profile removes graph callbacks. Sampling, CPU-side probability calculations, memory queries and UI transport still cost time. Debug forces synchronization and readback. Avoid comparing its speed directly to Profile. VRAM is a device-wide estimate for Vulkan0 when available. It can include unrelated programs.
- The native worker runs in a thread in the server process. Malformed models or fatal native errors can terminate the app. A model load cannot be interrupted. Stop is cooperative and may wait for a prefill batch. There is no automatic retry on CPU after a Vulkan allocation failure. Select CPU explicitly.
- Use the pinned binary. The ctypes layouts are ABI-specific. See [architecture and trace semantics](ARCHITECTURE.md) before changing versions.
