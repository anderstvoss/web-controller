// Normalized family-specific input model. No native report or pressure inference.
export type Family = "wii" | "ibex";
export type Vec2 = [number, number];

export const WII_BUTTONS = [
  "Up",
  "Down",
  "Left",
  "Right",
  "A",
  "B",
  "Plus",
  "Minus",
  "Home",
  "One",
  "Two",
  "C",
  "Z",
] as const;

export const IBEX_BUTTONS = [
  "A",
  "B",
  "X",
  "Y",
  "Up",
  "Down",
  "Left",
  "Right",
  "Menu",
  "View",
  "Steam",
  "QAM",
  "L1",
  "R1",
  "L2",
  "R2",
  "L3",
  "R3",
  "L4",
  "R4",
  "L5",
  "R5",
  "Left pad click",
  "Right pad click",
] as const;

export interface Contact {
  pointer: number;
  position: Vec2;
  pressure: null;
}

export interface PreviewMotion {
  sample_ms: number;
  gravity: [number, number, number] | null;
  acceleration: [number, number, number] | null;
  gyro: [number, number, number] | null;
  orientation: number;
}

export interface LayoutState {
  family: Family;
  buttons: Map<string, Set<number>>;
  surfaces: Map<string, Contact>;
  nunchuk: boolean;
  motion: PreviewMotion | null;
}

export function newLayout(family: Family): LayoutState {
  return {
    family,
    buttons: new Map(),
    surfaces: new Map(),
    nunchuk: false,
    motion: null,
  };
}

// Positive Y is up for both the preview stick and trackpads.
export function position(
  x: number,
  y: number,
  width: number,
  height: number,
): Vec2 {
  if (
    ![x, y, width, height].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error("Invalid surface geometry");
  }
  return [
    Math.max(-1, Math.min(1, (2 * x) / width - 1)),
    Math.max(-1, Math.min(1, 1 - (2 * y) / height)),
  ];
}

function acceptsButton(state: LayoutState, name: string): boolean {
  const buttons: readonly string[] =
    state.family === "wii" ? WII_BUTTONS : IBEX_BUTTONS;
  return (
    buttons.includes(name) &&
    (state.family !== "wii" ||
      state.nunchuk ||
      (name !== "C" && name !== "Z"))
  );
}

function acceptsSurface(state: LayoutState, name: string): boolean {
  if (state.family === "wii") {
    return name === "point" || (state.nunchuk && name === "nunchuk");
  }
  return ["left-pad", "right-pad", "left-stick", "right-stick"].includes(
    name,
  );
}

export function setButton(
  state: LayoutState,
  name: string,
  pointer: number,
  down: boolean,
) {
  if (!acceptsButton(state, name)) return;
  const holders = state.buttons.get(name) ?? new Set<number>();
  if (down) holders.add(pointer);
  else holders.delete(pointer);
  if (holders.size) state.buttons.set(name, holders);
  else state.buttons.delete(name);
}

export function setContact(
  state: LayoutState,
  name: string,
  pointer: number,
  value: Vec2,
): boolean {
  if (!acceptsSurface(state, name)) return false;
  const old = state.surfaces.get(name);
  if (old && old.pointer !== pointer) return false;
  if (!value.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)) {
    return false;
  }
  state.surfaces.set(name, {
    pointer,
    position: [...value],
    pressure: null,
  });
  return true;
}

export function releasePointer(state: LayoutState, pointer: number) {
  for (const [name, holders] of state.buttons) {
    holders.delete(pointer);
    if (!holders.size) state.buttons.delete(name);
  }
  for (const [name, contact] of state.surfaces) {
    if (contact.pointer === pointer) state.surfaces.delete(name);
  }
}

export function setNunchuk(state: LayoutState, attached: boolean) {
  state.nunchuk = state.family === "wii" && attached;
  if (!state.nunchuk) {
    state.buttons.delete("C");
    state.buttons.delete("Z");
    state.surfaces.delete("nunchuk");
  }
}

export function releaseAll(state: LayoutState) {
  state.buttons.clear();
  state.surfaces.clear();
  state.motion = null;
}

export function snapshot(state: LayoutState, now: number, seq = 0) {
  const contact = (name: string) => {
    const value = state.surfaces.get(name);
    return value
      ? { ...value, position: [...value.position] as Vec2 }
      : null;
  };
  const motion =
    state.motion && now - state.motion.sample_ms <= 250 ? state.motion : null;
  const buttons = [...state.buttons.keys()].sort();
  const meta = { v: 3, seq, client_ms: now, motion };
  if (state.family === "wii") {
    return {
      family: "wii" as const,
      meta,
      buttons,
      point: contact("point"),
      nunchuk: state.nunchuk
        ? { stick: contact("nunchuk")?.position ?? [0, 0] }
        : null,
    };
  }
  return {
    family: "ibex" as const,
    meta,
    buttons,
    left_pad: contact("left-pad"),
    right_pad: contact("right-pad"),
    sticks: [
      contact("left-stick")?.position ?? [0, 0],
      contact("right-stick")?.position ?? [0, 0],
    ],
    left_trigger: state.buttons.has("L2") ? 1 : 0,
    right_trigger: state.buttons.has("R2") ? 1 : 0,
  };
}
