# Scope internals

## Execution path

1. The Rust executable in `src/main.rs` owns a Tao window, Wry WebView2 view, native file picker and loopback HTTP server. It can also run headless with `--server`. Test mode uses port 8771 and separate data.
2. `frontend/main.tsx` mounts React views into the HTML shell. The debugger hooks in `frontend/hooks` manage live and recorded sessions, commands and trace navigation. `frontend/api/debugger.ts` handles requests and merges incremental snapshots. `frontend/components` contains the debugger panels and controls. Each analysis and prediction workspace has its own component in `frontend/workspaces`. `sessionForm.ts` reads and restores the native session inputs. `frontend/recordings` validates trace files and compares runs. The UI build bundles these modules into a local `workspace.js`. No Node server runs during inference.
3. Commands go to `/command` with the current run ID. `/events` streams server-sent updates with event offsets. `/state` provides a complete snapshot for initial load and recovery. Keep the UI and controller from the same build.
4. `src/session.rs` merges worker messages into the current recording. The host supervises a separate C++20 process using newline-delimited JSON over pipes. An unexpected exit fails the run and preserves received events. A replacement worker starts without the previous model or KV cache.
5. `worker/main.cpp` and the worker headers own llama.cpp b8157, GGUF metadata, tokenization, inference, sampling and graph callbacks. The process boundary isolates native faults. It provides no sandbox for untrusted models.

## Architecture adapters

`worker/adapter.hpp` maps GGUF architecture names to operation candidates and projection rules. The generic adapter uses graph discovery without a projection assumption. A separate three-token context checks ordered, contiguous F32 block outputs of the expected width. An operation must appear exactly once per block. The probe runs before the measured session, so loading warms the backend. Recurrent and hybrid models take the token path. A load command with `tokenOnly: true` bypasses the probe entirely.

`model.capabilities` records the selected adapter, tier, available operations, feature flags and any limitation. The frontend uses the flags to configure controls. The worker validates requests independently. Legacy recordings without these fields remain readable. For numbered split GGUFs, Scope indexes all parts and hashes their concatenated bytes in shard order. Independent projection currently requires a single file.

To add an adapter, register its GGUF identifier in `familyFor`. Start with the generic projection policy, define candidate operations in graph order, then verify the model's final normalization, projection, bias and logit transforms before enabling a lens. Test the exact fixture on both backends in `tests/test_architectures.py`. A registered rule alone does not establish support for every model in the family.

### Experimental captures

In Debug, set `opLayer` and optionally `head` or `scale`. Both indices are zero-based. These options apply only to the batch producing output token one. Head capture disables flash attention, reads the selected head's last query after softmax, strips padding and checks that probabilities sum to one within 0.005. It requires an exposed dense attention layout. Attention weights do not establish causal influence.

Scale multiplies the final prompt position's entire residual row by a factor from −2 to 2 in the graph callback. Downstream layers see the modified activation. The tensor sample and lens use the edited row. Other positions, stored weights and future runs are untouched. Keep the attention setting fixed between control and edited runs. Replay and branching retain experiment settings.

## Reading a trace

Version 1 recordings contain model identity, settings, events, timing and text. Layer indices and internal steps start at zero. Displayed output positions start at one. The first prediction follows prefill. Long prompts use multiple batches of up to 512 tokens. Match the batch ending immediately before the predicted position when analyzing a layer.

Debug callbacks observe block outputs. Operation stops in the selected block cover `attn_norm`, `ffn_inp`, `ffn_norm` and `ffn_out` when emitted by the graph. A layer interval includes work since the preceding boundary and can include synchronization. Profile skips these callbacks. Neither mode exposes per-kernel GPU counters.

The lens projects the last input position of each block for one requested prediction. A separate ggml graph applies RMSNorm or LayerNorm with model epsilon, learned scale and optional bias, followed by the output projection or tied embeddings and optional output bias. CPU batches rows and Vulkan projects individually. Scope suppresses results if the final logit vector's relative L2 error exceeds 1% and stores the reason in `lensError`. The projection matrix must be under 1 GiB and projected logits under 256 MiB. Intermediate projections are estimates. Projection time contributes to the latency of that prediction.

Raw scores come from the model distribution before filtering. Sampling previews use cached logits in the active Debug worker, capped at 96 MiB. JSON and SQLite persist compact results. A saved trace cannot regenerate every possible preview by itself. Branches reconstruct context by evaluation. Replay checks vocabulary identity and prompt token IDs. Model hashes distinguish weight files. Matching token IDs across devices can still have different probabilities.

## Storage and development

| Directory | Responsibility |
| --- | --- |
| `src/` | Rust host, desktop window, session state and history |
| `worker/` | C++ inference, instrumentation and sampling |
| `frontend/` | HTML, styles, JavaScript and React workspaces |
| `assets/` | Desktop resources, logo and README screenshot |
| `tools/` | Verified downloads, Windows builds and portable packaging |
| `sdk/python/` | Installable trace reader, benchmark runner and CLI |
| `tests/` | Native integration tests, SDK tests, Edge workflow and release checks |

The desktop runtime has no Python dependency. Run `python tools/build.py --release --demo --package` from the source root to build all components. To fetch just the verified demo weights, use `python tools/download.py`.

`src/history.rs` stores gzip-compressed snapshots in SQLite. Recording an existing ID updates its snapshot. Opening history does not restore a native inference context. Local HTTP is a desktop transport with no account authentication. Keep the listener on loopback.

`sdk/python/scope_trace.py` reads exported snapshots using only the standard library. Its benchmark runner drives the worker directly. Decode tokens per second uses the mean post-prefill evaluation duration. Compare runs only after checking settings, output lengths, IDs and backend. Memory readings describe worker working set and device-wide usage. KV estimates depend on model layout.

For a llama.cpp upgrade, update the pinned header and binary hashes together. Verify callback names, layer counts, greedy IDs, final projection agreement, pause and abort behavior, replay and device selection on both backends. Run the crash recovery and UI suites, then exercise the extracted archive.
