import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeUpdate } from "../frontend/api/debugger";
import { compare } from "../frontend/recordings/compare";
import { readTrace } from "../frontend/recordings/files";

const initial = {
  version: 1,
  id: "session",
  offset: 0,
  model: { width: 4, layers: 1 },
  memory: { rss: 0 },
  settings: { mode: "Debug" },
  output: "a",
  input: [{ id: 1, piece: "prompt" }],
  events: [{ id: 1, kind: "prefill", pos: 0, at: 0 }],
};
const delta = {
  id: initial.id,
  offset: 1,
  events: [{ id: 2, kind: "evaluated", pos: 0, at: 1 }],
};

test("incremental updates preserve input and model without mutating previous events", () => {
  const merged = mergeUpdate(initial, delta);
  assert.deepEqual(merged.events, [...initial.events, ...delta.events]);
  assert.equal(merged.input, initial.input);
  assert.equal(merged.model, initial.model);
  assert.equal(
    mergeUpdate(initial, { ...delta, lostModel: initial.model }).model,
    undefined,
  );
});

test("a gap or session change requires a full snapshot", () => {
  assert.equal(mergeUpdate(initial, { ...delta, offset: 3 }), null);
  assert.equal(mergeUpdate(initial, { ...delta, id: "another" }), null);
  assert.deepEqual(mergeUpdate(initial, { ...initial, events: [] }).events, []);
});

test("trace import rejects a sampled token before evaluation", async () => {
  const token = {
    id: 3,
    kind: "token",
    pos: 0,
    at: 2,
    token: { id: 2, piece: "a" },
    top: [],
  };
  const trace = (events) => ({
    size: 100,
    text: async () => JSON.stringify({ ...initial, events }),
  });
  const valid = [...initial.events, ...delta.events, token];
  assert.deepEqual((await readTrace(trace(valid))).events, valid);
  await assert.rejects(
    readTrace(trace([...initial.events, { ...token, id: 2 }])),
  );
});

test("attention imports require one normalized row across input positions", async () => {
  const trace = (weights) => ({
    size: 1024,
    text: async () =>
      JSON.stringify({
        ...initial,
        model: { ...initial.model, heads: 2 },
        events: [
          ...initial.events,
          {
            id: 2,
            kind: "layer",
            pos: 0,
            at: 1,
            tensor: {
              shape: [4],
              bytes: 16,
              values: [0],
              scale: 0,
              attention: { head: 1, weights },
            },
          },
        ],
      }),
  });
  await readTrace(trace([1]));
  for (const row of [[0.5, 0.5], [0.3], ["1"], null])
    await assert.rejects(readTrace(trace(row)), /attention/);
});

test("comparison excludes activations after token divergence and nonfinite samples", () => {
  const layer = (step, values) => ({
    kind: "layer",
    step,
    pos: step,
    layer: 0,
    tensor: { values },
  });
  const run = (id) => ({
    ...initial,
    events: [
      layer(0, [1, 0]),
      { kind: "token", token: { id, piece: "a", prob: 1 } },
      layer(1, [0, 1]),
    ],
  });
  const result = compare(run(1), run(2));
  assert.equal(result.first, 1);
  assert.equal(result.cosine.count, 1);
  assert.equal(result.cosine.mean, 1);
  const other = run(1);
  other.events[0] = layer(0, [null, 0]);
  assert.equal(compare(run(1), other).cosine.count, 1);
});
