import {
  newLayout,
  position,
  releaseAll,
  releasePointer,
  setButton,
  setContact,
  setNunchuk,
  snapshot,
} from "./advanced-model.mjs";

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing preview control ${selector}`);
  return element;
}

const family = requireElement<HTMLSelectElement>("#family");
const layout = requireElement<HTMLElement>("#layout");
const nunchuk = requireElement<HTMLInputElement>("#nunchuk");
const extension = requireElement<HTMLElement>("#extension");
const output = requireElement<HTMLElement>("#output");
const motionStatus = requireElement<HTMLElement>("#motion-status");
let state = newLayout("wii");
let listening = false;
let sequence = 0;

function renderState() {
  output.textContent = JSON.stringify(
    snapshot(state, performance.now(), ++sequence),
    null,
    2,
  );
  for (const button of layout.querySelectorAll<HTMLButtonElement>(
    "[data-control]",
  )) {
    const name = button.dataset.control;
    button.classList.toggle(
      "pressed",
      name !== undefined && state.buttons.has(name),
    );
  }
  for (const surface of layout.querySelectorAll<HTMLElement>(
    "[data-surface]",
  )) {
    const name = surface.dataset.surface;
    const contact = name === undefined ? undefined : state.surfaces.get(name);
    surface.textContent = contact
      ? `${name}: ${contact.position.map((v) => v.toFixed(2)).join(", ")}`
      : (name ?? "");
  }
}

function control(name: string) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = name;
  button.dataset.control = name;
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    setButton(state, name, event.pointerId, true);
    renderState();
  });
  button.addEventListener("keydown", (event) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    setButton(state, name, -1, true);
    renderState();
  });
  button.addEventListener("keyup", (event) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    setButton(state, name, -1, false);
    renderState();
  });
  bindRelease(button);
  return button;
}

function bindRelease(element: HTMLElement) {
  const release = (event: PointerEvent) => {
    releasePointer(state, event.pointerId);
    renderState();
  };
  element.addEventListener("pointerup", release);
  element.addEventListener("pointercancel", release);
  element.addEventListener("lostpointercapture", release);
}

function surface(name: string) {
  const element = document.createElement("div");
  element.className = "surface";
  element.dataset.surface = name;
  element.textContent = name;
  const move = (event: PointerEvent) => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const value = position(
      event.clientX - rect.left,
      event.clientY - rect.top,
      rect.width,
      rect.height,
    );
    const accepted = setContact(state, name, event.pointerId, value);
    renderState();
    return accepted;
  };
  element.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    if (move(event)) element.setPointerCapture(event.pointerId);
  });
  element.addEventListener("pointermove", (event) => {
    if (element.hasPointerCapture(event.pointerId)) move(event);
  });
  bindRelease(element);
  return element;
}

function group(label: string, names: readonly string[]) {
  const section = document.createElement("section");
  const heading = document.createElement("h2");
  heading.textContent = label;
  section.append(heading);
  if (label === "D-pad" || label === "Face buttons") {
    section.className = "directional";
  }
  for (const name of names) section.append(control(name));
  return section;
}

function buildLayout() {
  releaseAll(state);
  layout.replaceChildren();
  layout.classList.toggle("wii", state.family === "wii");
  extension.hidden = state.family !== "wii";
  if (state.family === "wii") {
    layout.append(
      group("D-pad", ["Up", "Left", "Right", "Down"]),
      group("Wii Remote", ["A", "B", "Minus", "Home", "Plus", "One", "Two"]),
      surface("point"),
    );
    if (state.nunchuk) {
      layout.append(group("Nunchuk", ["C", "Z"]), surface("nunchuk"));
    }
  } else {
    layout.append(
      group("Shoulders and grips", [
        "L2",
        "L1",
        "L4",
        "L5",
        "R4",
        "R5",
        "R1",
        "R2",
      ]),
      group("D-pad", ["Up", "Left", "Right", "Down"]),
      group("Face buttons", ["Y", "X", "B", "A"]),
      surface("left-pad"),
      surface("right-pad"),
      group("Pad clicks", ["Left pad click", "Right pad click"]),
      surface("left-stick"),
      surface("right-stick"),
      group("System and stick clicks", [
        "View",
        "Steam",
        "QAM",
        "Menu",
        "L3",
        "R3",
      ]),
    );
  }
  renderState();
}

family.addEventListener("change", () => {
  state = newLayout(family.value === "ibex" ? "ibex" : "wii");
  nunchuk.checked = false;
  buildLayout();
});
nunchuk.addEventListener("change", () => {
  setNunchuk(state, nunchuk.checked);
  buildLayout();
});

function vector(
  x: number | null,
  y: number | null,
  z: number | null,
): [number, number, number] | null {
  return x !== null &&
    y !== null &&
    z !== null &&
    [x, y, z].every(Number.isFinite)
    ? [x, y, z]
    : null;
}

function captureMotion(event: DeviceMotionEvent) {
  if (document.hidden) return;
  const a = event.acceleration;
  const g = event.accelerationIncludingGravity;
  const r = event.rotationRate;
  state.motion = {
    sample_ms: performance.now(),
    gravity: g ? vector(g.x, g.y, g.z) : null,
    acceleration: a ? vector(a.x, a.y, a.z) : null,
    gyro: r ? vector(r.beta, r.gamma, r.alpha) : null,
    orientation: (((screen.orientation?.angle ?? 0) % 360) + 360) % 360,
  };
  motionStatus.textContent = "Raw browser sensor samples (not calibrated)";
}

requireElement<HTMLButtonElement>("#enable-motion").addEventListener(
  "click",
  async () => {
    if (typeof DeviceMotionEvent === "undefined") {
      motionStatus.textContent = "Motion API unavailable";
      return;
    }
    const api = DeviceMotionEvent as typeof DeviceMotionEvent & {
      requestPermission?: () => Promise<string>;
    };
    try {
      if (
        api.requestPermission &&
        (await api.requestPermission()) !== "granted"
      ) {
        motionStatus.textContent = "Motion permission denied";
        return;
      }
      if (!listening) {
        window.addEventListener("devicemotion", captureMotion);
        listening = true;
      }
      motionStatus.textContent = "Waiting for sensor samples";
    } catch {
      motionStatus.textContent = "Motion permission failed";
    }
  },
);

function clear() {
  releaseAll(state);
  renderState();
}
window.addEventListener("blur", clear);
window.addEventListener("pagehide", clear);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) clear();
});
requireElement<HTMLButtonElement>("#clear").addEventListener("click", clear);
window.setInterval(renderState, 100);
buildLayout();
