import { test } from "vitest";
import assert from "node:assert/strict";
import {
  newLayout,
  position,
  releaseAll,
  releasePointer,
  setButton,
  setContact,
  setNunchuk,
  snapshot,
} from "../src/advanced-model.mjs";

test("two pads retain independent contacts and click does not imply touch", () => {
  const state = newLayout("ibex");
  assert.ok(setContact(state, "left-pad", 1, [-1, 1]));
  assert.ok(setContact(state, "right-pad", 2, [1, -1]));
  assert.equal(setContact(state, "left-pad", 3, [0, 0]), false);
  setButton(state, "Left pad click", 4, true);
  releasePointer(state, 1);
  const result = snapshot(state, 0);
  assert.equal(result.family, "ibex");
  if (result.family !== "ibex") throw new Error("Unexpected family");
  assert.equal(result.left_pad, null);
  assert.deepEqual(result.right_pad?.position, [1, -1]);
  assert.ok(result.buttons.includes("Left pad click"));
  assert.equal(result.right_pad?.pressure, null);
});

test("held button is released only when the last pointer lifts", () => {
  const state = newLayout("wii");
  setButton(state, "A", 1, true);
  setButton(state, "A", 2, true);
  releasePointer(state, 1);
  assert.ok(state.buttons.has("A"));
  releasePointer(state, 2);
  assert.equal(state.buttons.size, 0);
});

test("Nunchuk detach clears its controls and preserves core buttons", () => {
  const state = newLayout("wii");
  assert.equal(setContact(state, "nunchuk", 1, [0, 0]), false);
  setNunchuk(state, true);
  assert.ok(setContact(state, "nunchuk", 1, [0.5, -0.5]));
  setButton(state, "C", 2, true);
  setButton(state, "B", 3, true);
  setNunchuk(state, false);
  assert.equal(state.surfaces.size, 0);
  assert.deepEqual([...state.buttons.keys()], ["B"]);
  releaseAll(state);
  assert.equal(state.buttons.size, 0);
});

test("positions clamp and invert Y, invalid values are rejected", () => {
  assert.deepEqual(position(200, -1, 100, 100), [1, 1]);
  assert.deepEqual(position(50, 50, 100, 100), [0, 0]);
  assert.throws(() => position(1, 1, 0, 1));
  const state = newLayout("ibex");
  assert.equal(setContact(state, "left-pad", 1, [NaN, 0]), false);
});

test("stale motion becomes unavailable", () => {
  const state = newLayout("wii");
  state.motion = {
    sample_ms: 100,
    gyro: [1, 2, 3],
    acceleration: null,
    gravity: null,
    orientation: 0,
  };
  assert.ok(snapshot(state, 200).meta.motion);
  assert.equal(snapshot(state, 351).meta.motion, null);
});

test("Ibex stick positions are independently represented", () => {
  const state = newLayout("ibex");
  assert.ok(setContact(state, "left-stick", 1, [-1, 0]));
  assert.ok(setContact(state, "right-stick", 2, [0, 1]));
  const result = snapshot(state, 5, 9);
  if (result.family !== "ibex") throw new Error("Unexpected family");
  assert.deepEqual(result.sticks, [
    [-1, 0],
    [0, 1],
  ]);
  assert.equal(result.meta.seq, 9);
});
