# Runtime and trace contract

## Execution

`app.py` serves three local assets and JSON over 127.0.0.1. Edge app mode provides the desktop window. The server checks Host and the origin and content type of control requests. It is intended for one trusted local user. No inference path calls a remote service.

`engine.py` owns one session. A condition variable serializes state transitions. Load, unload and inference each run on a worker thread. Native calls release the Python GIL. A pause waits on the condition and releases the lock so HTTP requests can still inspect history, stop, or resume. Commands are rejected while incompatible work is in progress. There is no pending work queue. A new run allocates a fresh context, sampler RNG and event list. Model weights persist until reload, unload or exit.

`native.py` binds the [b8157 C API](https://github.com/ggml-org/llama.cpp/blob/b8157/include/llama.h) with Windows x64 ctypes layouts. CPU requests zero offloaded layers and disables KQV and host operation offload. Vulkan requests all layers on Vulkan0. Buffer names in the snapshots come from ggml. The model is loaded once per load command. Every prompt uses llama.cpp's vocabulary, optional chat formatting and token-to-piece conversion. The batch token array stays alive through decode. The output logits pointer is consumed before another decode.

### Observation boundary

The pinned [Qwen2 graph](https://github.com/ggml-org/llama.cpp/blob/b8157/src/models/qwen2.cpp) names the block residual output `l_out-N`. In the [backend scheduler](https://github.com/ggml-org/llama.cpp/blob/b8157/ggml/src/ggml-backend.cpp), the query callback selects the endpoint of a graph range. The scheduler computes that range, synchronizes its backend and calls the observer again with ask=false. Only this second call reads the tensor. The worker copies the first 128 or fewer F32 coordinates from the last materialized row with ggml_backend_tensor_get. It pauses before returning to the scheduler. No native tensor pointer is retained. The callback never raises across the C boundary. Failures are propagated after decode. Stop suppresses later captures and discards the unfinished evaluation. It does not abort a graph split midway.

Layer numbers must appear in order and the count must match the model. An unexpected layout fails explicitly. Sample statistics use finite coordinates only, population standard deviation and Euclidean norm. Non-finite entries serialize as null and have a separate count. The heatmap uses signed square-root color intensity relative to the largest absolute sampled value.

Profile sets no evaluation hook. Both modes consume the same final logits. For temperature zero the maximum logit wins. Otherwise sampling restricts to top K (zero means all), applies temperature, keeps the smallest descending prefix reaching top P, renormalizes and draws with NumPy default_rng seeded per run. Candidate probabilities use a stable full-vocabulary softmax before those filters.

## Commands and events

POST JSON to `/command` with a matching Origin. Each command includes `cmd` and the current session `id` from GET `/state`. The server returns an empty object on acceptance or an error field on rejection. Completion is asynchronous.

| Command | Additional fields or behavior |
| --- | --- |
| load | path and backend (CPU or Vulkan) |
| unload | Release the model and discard history |
| run | settings object using the defaults and ranges in engine.py |
| restart | Previous immutable settings, new session |
| pause | Next layer or sample in Debug, next sample in Profile |
| layer, token, continue | Resume from paused with the chosen target |
| stop | Transition through stopping to cancelled |
| browse | Windows file dialog, returns path without loading |

GET `/state?id=<session>&offset=<event count>` returns the state, session UUID, configuration, model metadata, clocks, memory, output and appended events. A different UUID resets offset to zero and includes input. State values are idle, loading, ready, running, paused, stopping, cancelled, completed, unloading and failed. A failed request can carry an error in the next snapshot. The client polls frequently while running and less often while idle. Fast steps can finish between polls. No event is inferred from a timer.

Export replaces the incremental events with the full array and resets offset to zero. Version 1 uses the UUID plus a one-based event ID as the unique key. Backend and model are inherited from the session. UTC is Unix seconds at session start. Wall and active offsets are milliseconds. Positions are zero-based and inclusive.

- Each prompt chunk of at most 512 tokens starts a prefill group at step 0. Each subsequent decode consumes one previously generated token.
- In Debug each group contains ordered layer records with layer index, actual operation, tensor name, shape in ggml order, byte count, dtype, buffer, values and statistics. Layer duration estimates active time from evaluation start or return from the preceding observation to the synchronized callback. It includes scheduling and some overhead. It is not a GPU kernel timer.
- An evaluated record closes the group's model work after logits are available. The UI folds this duration into the parent row. The last prefill and each decode are followed by a token record containing the chosen token, eight raw candidates, EOG flag, memory and sampling duration. The next evaluation cannot start while paused.
- The event count is bounded by the admitted context, output limit and loaded model's block count. The demo has at most 135 evaluations, each with 24 layer snapshots, two phase events and at most one sample. No KV history, full logits vectors or full activation arrays are stored.

## Metrics

Model loading is timed separately. Active session time includes tokenization, context setup, computation, sampling and bookkeeping, minus condition waits. Elapsed includes those waits. TTFT is active time to the first sample record. Last interval is the difference between successive active sample timestamps. Prefill and decode throughput divide evaluated input positions by the sum of active evaluated durations for that phase. The first generated token comes from prefill, so a single sample has no decode rate. Sampling bars use the measured sampling window. Gaps include setup, readback bookkeeping and telemetry.

RAM is the server process working set from psutil. GPU memory is the total minus free bytes reported by ggml_backend_dev_memory for Vulkan0, device-wide even during CPU runs. Unavailable readings show N/A. Memory is sampled at session transitions, pauses and generated-token boundaries, not continuously.
