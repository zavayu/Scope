<h1 align="center">Scope</h1>

<p align="center">
  <strong>A local inference debugger for GGUF models</strong><br>
  Step through transformer layers, inspect next-token predictions, and branch from any sampled token.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#follow-a-prediction">Guided example</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="#python-tools">Python tools</a> ·
  <a href="./docs/ARCHITECTURE.md">Architecture</a>
</p>

![Scope’s Lens workspace showing the rank of “Paris” across 24 layers of Qwen2.5, with generation settings and a timing breakdown](./assets/scope.png)

*When does “Paris” become the leading prediction? In this CPU run, it first ranks #1 at layer 21. By the final layer, the projected probability matches the model’s raw probability of 45.40%.*

## What you can investigate

| Question | Where to look |
| --- | --- |
| Which layer changed the prediction? | **Lens** plots probability, rank, and entropy for a selected output position. Select a row to inspect the corresponding block. |
| Where did an activation become unusual? | **Trace** lets you watch layer norms, break on nonfinite values, and step through selected operations. |
| What if the model chose a different token? | **Tokens** previews sampling filters and lets you generate a new continuation from an alternative candidate. |
| Did a different quantization change the scores? | **History** and **Compare** let you replay compatible token sequences and compare raw probabilities. |
| Where did the time go? | **Performance** separates prefill, decode, sampling, and lens overhead. **Bench** runs repeated trials across CPU and Vulkan. |
| What’s in the GGUF? | **Model** lists weight tensors and estimates KV cache memory. |

## Quick start

Scope runs on **Windows x64** with a CPU or Vulkan-capable GPU. Open a trusted, autoregressive text GGUF compatible with the bundled llama.cpp b8157 runtime. For split models, select the first shard and keep all parts together. Model weights are separate from the application.

1. Extract the entire portable ZIP and launch `Scope\scope.exe`. If you cloned the repository, [build from source](#build-from-source) first.
2. Choose **Load model** → **Browse** and select a trusted GGUF. For the example below, use [Qwen2.5-0.5B-Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/blob/main/qwen2.5-0.5b-instruct-q4_k_m.gguf).
3. Select **CPU** and click **Load model**. Scope reads the weights to fingerprint the file, so loading can take a moment.

The portable app requires Microsoft Edge WebView2 and the x64 Visual C++ runtime. Vulkan also requires the Vulkan build and a compatible driver. You can run the desktop app without Python or Node.js. The portable development build is unsigned.

## Model support

The **Session** header shows the architecture and debugging level. **Model** lists the operations actually found on your backend. Scope probes a temporary context on load. To bypass that step, enable **Token debugging only** in the model picker.

| Level | Available tools | Tested on CPU and Vulkan |
| --- | --- | --- |
| **Universal** | Generation, token stepping, probability and entropy breaks, sampling previews, branching, history, weights and benchmarks | Mamba 130M |
| **Standard** | Universal tools plus layer stepping, activation samples, watches, norm breakpoints and detected operations | Gemma 3 270M IT, three-shard Stories 15M |
| **Deep** | Standard tools plus the logit lens. Compatible graphs also expose individual attention heads and residual edits | Qwen2.5 0.5B, Qwen3 0.6B, SmolLM2 135M, GPT-2 and Pythia 70M |

These levels describe the loaded file and backend. Other quantizations or graph layouts may expose different features. Unknown decoder families can qualify for Standard automatically. Scope does not run encoder-only models, encoder-decoder pipelines, vision projectors or diffusion models. Chat formatting depends on a compatible template. Try **Raw** if chat formatting fails.

## Follow a prediction

Reproduce the screenshot with a five-token prompt and a single captured prediction.

1. In **Debug**, select **Raw** and enter `The capital of France is` without a trailing space.
2. Set **Temperature** to `0`, **Context** to `1024`, and **Max tokens** to `16`. Enable **Pause at first layer** and **Logit lens at token** `1`.
3. Press <kbd>F5</kbd> to run. At the first pause, press <kbd>F11</kbd> to advance one layer, then <kbd>F10</kbd> to finish the first token.
4. Open **Lens** → **Rank**. Find the first layer where ` Paris` reaches rank 1. Switch to **Probability** to see how much of the distribution it holds.
5. Resume to finish the run. Choose **View sampling**, preview a different candidate, and branch. Scope replays the prefix through your choice and generates the rest afresh.
6. Save the run in **History** or **Export** a JSON trace. You can reopen a trace without loading weights. Replay requires a compatible vocabulary and matching prompt token IDs.

> [!NOTE]
> The logit lens estimates what each intermediate state would predict if passed through the model’s final normalization and output projection. A change in rank alone cannot establish which operation caused the answer. Scores can vary across backends.

### Inspect attention and change a residual

On a compatible Deep model, open **Debug → Breakpoints** and set **Ops layer** to `1` and **Head** to `1`. Leave **Scale** blank. Run to completion, then select the layer row marked **head 1**. The inspector shows how that head distributes attention from the final prompt token across input positions.

Save the baseline. Set **Scale** to `0` and run again. This zeros the selected block’s entire final prompt row before downstream computation. Compare the first token’s raw scores across runs. Keep **Head** identical in both runs because capturing attention disables flash attention and can change scores. Clear **Scale** to return to the original computation. Model weights are unchanged.

![GPT-2 attention by input position and the zeroed activation row](./assets/attention.png)

### Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Run or resume | <kbd>F5</kbd> |
| Step one token | <kbd>F10</kbd> |
| Step one layer | <kbd>F11</kbd> |
| Switch workspaces | <kbd>Alt</kbd> + <kbd>1</kbd> through <kbd>7</kbd> |
| Open the command palette | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> |

## Build from source

Install Python 3.11+, `curl.exe`, Node.js with npm, stable Rust for MSVC, and Visual Studio 2022 C++ Build Tools with the Windows SDK. Run these commands from the repository root.

```bat
python tools/build.py --release --demo --package
dist\scope.exe
```

The first build needs network access. The build verifies the downloaded llama.cpp binaries and headers. The default build supports CPU and Vulkan.

| Output | Location |
| --- | --- |
| Desktop app and native worker | `dist\` |
| Demo weights downloaded with `--demo` | `models\qwen.gguf` |
| Portable archive created with `--package` | `release\` |

For a CPU-only build, add `--cpu-only` in a clean checkout. Close Scope before replacing binaries.

<details>
<summary><strong>Incremental builds and tests</strong></summary>

Rebuild just the component you changed.

```bat
python tools/build.py --only ui
python tools/build.py --only worker
python tools/build.py --only host --release
```

Run the checks after building with the demo weights. The UI suite uses Edge. Leave port `8771` free for tests. For the optional cross-family matrix, run `python tools/test_models.py` first. It downloads about 1.1 GB into `models` and verifies each file. Missing optional models are skipped. Refer to the source repositories in the script for the respective weight licenses.

```bat
python -m unittest discover -s tests -v
npm test
cargo clippy --locked --release --no-deps
python tests/check_release.py
```

The release check extracts the default Vulkan ZIP into a temporary directory, runs CPU inference, and reads the trace with the packaged Python tools. For a different archive, pass its path to `tests/check_release.py`.

</details>

## Python tools

Use Python 3.11+ from the repository root or extracted `Scope` directory. The scripts run directly with the standard library. To import `scope_trace` in notebooks or use the `scope-trace` command from another directory, install the SDK in your Python environment.

```bat
python -m pip install ./sdk/python
```

### Inspect an exported trace

```bat
python sdk/python/scope_trace.py inspect trace.json
```

```python
from scope_trace import Trace

run = Trace.open("trace.json")
print(run.summary())

for block in run.layers(1):
    print(block["layer"])  # Blocks contributing to the first prediction
```

### Benchmark a model

Edit [examples/bench.json](./examples/bench.json) to point to your GGUF. Model paths are relative to the configuration file. Remove `Vulkan` from the backends list on CPU-only systems.

```bat
python sdk/python/scope_trace.py bench examples/bench.json
```

The script finds the worker in the checkout or extracted archive. With the installed SDK, pass the executable explicitly. For example, from the repository root run `scope-trace bench examples/bench.json --worker dist/scope-worker.exe`. Offline trace inspection needs no worker.

For interactive timing, select **Profile**. Debug capture synchronizes device work, and the lens adds a projection pass. Keep the prompt, context, and output length fixed. Use temperature zero and check token IDs alongside median timings. Decode throughput excludes sampling and display time. GPU memory reflects device-wide usage.

## Local data and limits

> [!IMPORTANT]
> History and exported traces can include prompts, generated text, file paths, and activation samples. Review recordings before sharing them. Branching can save the parent run to local history.

- **Storage** — Scope stores unencrypted recordings in `%LOCALAPPDATA%\Scope\history.sqlite`. Exports contain summaries and samples. Full logits for sampling previews stay in the active worker’s memory.
- **Local access** — The desktop host listens on `127.0.0.1:8770` without authentication. Other local clients can access it. Use trusted models and recordings on a trusted machine.
- **Capture limits** — Context spans 128–4096 tokens. Generation supports 1–128 positions including any end token. Leave room for the output. Operation stepping covers selected graph boundaries.
- **Recovery** — If the inference worker crashes, reload the model after it restarts. Try CPU if Vulkan fails. For browser diagnostics, launch `dist\scope.exe --server` and open [localhost](http://127.0.0.1:8770).

See the [architecture guide](./docs/ARCHITECTURE.md) for the Rust desktop host, C++ inference worker, trace format, and measurement methodology.
