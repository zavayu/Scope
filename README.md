# Scope · Local LLM debugger

Scope runs a GGUF locally and lets you step through generation, inspect intermediate predictions, change a sampling decision and compare the resulting runs.

![Scope showing intermediate predictions for a real generation](scope.png)

## Launch on Windows x64

Extract the complete portable ZIP and open `Scope/scope.exe`. Keep the worker, DLLs and web assets together. The desktop runtime uses Microsoft Edge WebView2 and the x64 Visual C++ runtime. Choose CPU first. Vulkan needs a working Vulkan driver and the Vulkan build. Python and Node are optional for users of the packaged app.

Bring a trusted dense Qwen2 or Qwen2.5 GGUF with architecture `qwen2`. Weights are excluded from the archive. The tested model is [Qwen2.5-0.5B-Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/blob/main/qwen2.5-0.5b-instruct-q4_k_m.gguf).

## First investigation

1. Choose **Load model**, browse to the GGUF and select CPU. The initial load reads the file to fingerprint it.
2. Select **Debug**, **Raw**, temperature 0 and the prompt `The capital of France is`. Enable **Logit lens at token** 1. Run with F5.
3. At the first pause, use F11 to advance a layer and F10 to finish a token. Select a layer to inspect the activation summary. Set a watch or break on a norm, nonfinite value, entropy or token probability. For operation stepping, select a block before starting.
4. Inspect probability, rank and entropy across blocks. On the demo, the first greedy piece is ` Paris`. Click an earlier point to inspect the corresponding step. Intermediate predictions are estimates. The final projection is a useful consistency check.
5. Finish the run. In the sampling explorer, adjust the filters to preview alternatives, then branch from a candidate. The branch re-evaluates the prompt and forces the prefix through your choice. Later tokens are generated anew.
6. Record a run in history or **Export** JSON. Open a saved trace without a loaded model, compare two runs or reload compatible weights to replay. For quantization comparisons, force the same tokens and compare their raw scores.

Ctrl+Shift+P opens commands. Alt+1 through Alt+7 switch workspaces. Drag panel dividers to adjust the layout.

## Measure performance

Use **Profile** for timing. Debug capture synchronizes device work and the lens adds a projection pass. Compare the same prompt, context and output length with temperature 0. Check emitted IDs alongside median results. Device memory includes other applications. Evaluation throughput excludes sampling and display time.

## Optional Python tools

With Python 3.11+ run these from the project or extracted Scope directory. For benchmarks edit `examples/bench.json` to point to your weights relative to that file and remove Vulkan on CPU-only systems.

```text
python scope_trace.py inspect trace.json
python scope_trace.py bench examples/bench.json
```

```python
from scope_trace import Trace

run = Trace.open("trace.json")
print(run.summary())
print(run.layers(1))  # Final prefill batch for the first prediction
```

## Build and test from source

Use x64 Windows, Python 3.11+, curl.exe, Node with npm, stable Rust for MSVC and Visual Studio 2022 C++ build tools with the Windows SDK. Run from the repository root. First build needs network access.

```text
python build.py --release --demo --package
dist\scope.exe
```

The build downloads verified llama.cpp binaries and headers. The optional demo goes to `models/qwen.gguf`. Outputs land in `dist` and `release`. For a CPU-only deployment build with `--cpu-only` in a clean checkout. For iteration use `python build.py --only ui`, `--only worker` or `--only host --release`. Close the app before replacing binaries.

```text
python -m unittest -v test_worker test_host
node test_ui.cjs
cargo clippy --locked --release --no-deps
```

Tests target the demo model. The UI suite uses Edge. Leave port 8771 free. The optional legacy Python reference can be installed with `python install.py --demo` and checked with `python -m unittest -v test_engine`. The compatibility launcher `python app.py` starts the desktop build.

## Data and limits

- Recordings in `%LOCALAPPDATA%\Scope\history.sqlite` and exports can contain prompts, paths, generated text and activation samples. Review before sharing. Branching can save the parent. Storage is local and unencrypted.
- The desktop host listens on loopback port 8770. Use on a trusted machine. Local clients can access the service. Use trusted weights and recordings only.
- Context is 128–4096 tokens with 1–128 generated positions, including any end token. Leave space for the output. Operation stepping covers selected graph boundaries. Exports contain summaries and samples. Full logits for interactive previews are held temporarily in memory.
- If inference crashes, reload the model after the worker restarts. Try CPU if Vulkan fails. For browser diagnostics launch `dist\scope.exe --server` and visit `http://127.0.0.1:8770`.

See [architecture and measurement details](ARCHITECTURE.md) and the packaged third-party notices. This is an unsigned portable development build.
