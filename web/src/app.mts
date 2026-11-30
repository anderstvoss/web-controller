import {
  BUTTON_COUNT,
  type MotionFrame,
  newState,
  snapshot,
  setStick,
  clearStick,
  neutralize,
} from "./input-model.mjs";

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing required control ${selector}`);
  return element;
}

const state = newState();
const activePointers = new Map<number, { element: HTMLElement }>();
const status = required<HTMLElement>("#status");
const pairView = required<HTMLElement>("#pair-view");
const controller = required<HTMLElement>("#controller");
const form = required<HTMLFormElement>("#pair-form");
const errorText = required<HTMLElement>("#pair-error");
let socket: WebSocket | null = null;
let intervalId: number | undefined;
let sequence = 0;
let ready = false;
let connecting = false;
let reconnectUntil: number | null = null;
let retryTimer: number | undefined;
const joinButton = required<HTMLElement>("#request-join");
const endButton = required<HTMLElement>("#end-session");
const familySelect = required<HTMLSelectElement>("#family");
const motionPanel = required<HTMLElement>("#motion-panel");
const motionStatus = required<HTMLElement>("#motion-status");
let selectedFamily = "";
let activeFamily = "xbox360";
let motion: MotionFrame | null = null;
let bias: [number, number, number] = [0, 0, 0];
let motionListening = false;
let lastSensorMs: number | null = null;
let eventInterval = 0;

function vector(
  x: number | null,
  y: number | null,
  z: number | null,
): [number, number, number] | null {
  return x !== null &&
    y !== null &&
    z !== null &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(z)
    ? [x, y, z]
    : null;
}

function captureMotion(event: DeviceMotionEvent) {
  if (!ready || activeFamily !== "dualsense" || document.hidden) return;
  const now = performance.now();
  const a = event.acceleration;
  const g = event.accelerationIncludingGravity;
  const r = event.rotationRate;
  // DeviceMotion beta/gamma/alpha are rotations about X/Y/Z respectively.
  const rawGyro = r ? vector(r.beta, r.gamma, r.alpha) : null;
  const gyro = rawGyro
    ? vector(rawGyro[0] - bias[0], rawGyro[1] - bias[1], rawGyro[2] - bias[2])
    : null;
  const angle = (((screen.orientation?.angle ?? 0) % 360) + 360) % 360;
  motion = {
    sample_ms: now,
    acceleration: a ? vector(a.x, a.y, a.z) : null,
    gravity: g ? vector(g.x, g.y, g.z) : null,
    gyro,
    orientation: [0, 90, 180, 270].includes(angle) ? angle : 0,
  };
  if (lastSensorMs !== null) {
    const delta = now - lastSensorMs;
    const previous = eventInterval;
    eventInterval = previous === 0 ? delta : 0.9 * previous + 0.1 * delta;
  }
  lastSensorMs = now;
}

required<HTMLButtonElement>("#enable-motion").addEventListener(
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
      const permission = api.requestPermission
        ? await api.requestPermission()
        : "granted";
      if (permission !== "granted") {
        motionStatus.textContent = "Motion permission denied";
        return;
      }
      if (!motionListening) {
        window.addEventListener("devicemotion", captureMotion);
        motionListening = true;
      }
      motionStatus.textContent = "Waiting for sensor samples";
    } catch {
      motionStatus.textContent = "Motion permission failed";
    }
  },
);

required<HTMLButtonElement>("#calibrate-motion").addEventListener(
  "click",
  () => {
    if (!motion?.gyro || performance.now() - motion.sample_ms > 250) {
      motionStatus.textContent = "No fresh gyro sample to calibrate";
      return;
    }
    bias = [
      bias[0] + motion.gyro[0],
      bias[1] + motion.gyro[1],
      bias[2] + motion.gyro[2],
    ];
    motion = null;
    motionStatus.textContent = "Gyro bias zeroed; gravity unchanged";
  },
);

function setStatus(message: string) {
  status.textContent = message;
}

function sendSnapshot() {
  if (
    !ready ||
    !socket ||
    socket.readyState !== WebSocket.OPEN ||
    socket.bufferedAmount > 1024
  ) {
    return;
  }
  sequence += 1;
  const now = performance.now();
  const currentMotion = motion && now - motion.sample_ms <= 250 ? motion : null;
  if (activeFamily === "dualsense" && motionListening) {
    motionStatus.textContent = currentMotion
      ? `Gyro: ${currentMotion.gyro ? "available" : "missing"} · Gravity: ${currentMotion.gravity ? "available" : "missing"} · ${eventInterval > 0 ? Math.round(1000 / eventInterval) : 0} Hz`
      : "No fresh sensor sample";
  }
  socket.send(
    JSON.stringify(
      snapshot(
        state,
        sequence,
        now,
        activeFamily === "dualsense" ? currentMotion : undefined,
      ),
    ),
  );
}

function resetControls() {
  activePointers.clear();
  motion = null;
  lastSensorMs = null;
  eventInterval = 0;
  neutralize(state);
  document
    .querySelectorAll(".pressed")
    .forEach((node) => node.classList.remove("pressed"));
  document.querySelectorAll<HTMLElement>(".stick-knob").forEach((node) => {
    node.style.transform = "";
  });
  sendSnapshot();
}

function updateButton(element: HTMLElement, pressed: boolean) {
  if (element.dataset.button !== undefined) {
    const index = Number(element.dataset.button);
    if (Number.isInteger(index) && index >= 0 && index < BUTTON_COUNT) {
      state.buttons.fill(pressed, index, index + 1);
    }
  } else if (element.dataset.trigger !== undefined) {
    const index = Number(element.dataset.trigger);
    if (index === 0) state.triggers[0] = pressed ? 1 : 0;
    if (index === 1) state.triggers[1] = pressed ? 1 : 0;
  }
  element.classList.toggle("pressed", pressed);
  sendSnapshot();
}

function updateStick(element: HTMLElement, event: PointerEvent) {
  const index = Number(element.dataset.stick);
  if (index !== 0 && index !== 1) return;
  const rect = element.getBoundingClientRect();
  const radius = Math.min(rect.width, rect.height) / 2;
  const dx = event.clientX - (rect.left + rect.width / 2);
  const dy = event.clientY - (rect.top + rect.height / 2);
  setStick(state, index, dx, dy, radius);
  const knob = element.querySelector<HTMLElement>(".stick-knob");
  if (!knob) return;
  const travel = radius * 0.45;
  knob.style.transform = `translate(${state.sticks[index * 2] * travel}px, ${-state.sticks[index * 2 + 1] * travel}px)`;
  sendSnapshot();
}

function onPointerDown(event: PointerEvent) {
  if (!ready || !socket || socket.readyState !== WebSocket.OPEN) {
    return;
  }
  const element = event.currentTarget;
  if (!(element instanceof HTMLElement)) return;
  if (element.dataset.stick !== undefined) {
    const index = Number(element.dataset.stick);
    if (index !== 0 && index !== 1) return;
    for (const assigned of activePointers.values()) {
      if (
        assigned.element.dataset.stick !== undefined &&
        Number(assigned.element.dataset.stick) === index
      ) {
        return;
      }
    }
  }
  event.preventDefault();
  element.setPointerCapture(event.pointerId);
  activePointers.set(event.pointerId, { element });
  if (element.dataset.stick !== undefined) {
    updateStick(element, event);
  } else {
    updateButton(element, true);
  }
}

function onPointerMove(event: PointerEvent) {
  const assigned = activePointers.get(event.pointerId);
  if (
    assigned?.element === event.currentTarget &&
    assigned.element.dataset.stick !== undefined
  ) {
    event.preventDefault();
    updateStick(assigned.element, event);
  }
}

function onPointerEnd(event: PointerEvent) {
  const assigned = activePointers.get(event.pointerId);
  if (!assigned || assigned.element !== event.currentTarget) {
    return;
  }
  activePointers.delete(event.pointerId);
  const element = assigned.element;
  if (element.dataset.stick !== undefined) {
    const index = Number(element.dataset.stick);
    if (index !== 0 && index !== 1) return;
    clearStick(state, index);
    const knob = element.querySelector<HTMLElement>(".stick-knob");
    if (knob) knob.style.transform = "";
    sendSnapshot();
  } else {
    // Several fingers may hold the same control; release only after the last.
    const stillPressed = [...activePointers.values()].some(
      (item) => item.element === element,
    );
    updateButton(element, stillPressed);
  }
}

for (const element of document.querySelectorAll<HTMLElement>(
  "[data-button], [data-trigger], [data-stick]",
)) {
  element.addEventListener("pointerdown", onPointerDown);
  element.addEventListener("pointermove", onPointerMove);
  element.addEventListener("pointerup", onPointerEnd);
  element.addEventListener("pointercancel", onPointerEnd);
  element.addEventListener("lostpointercapture", onPointerEnd);
  element.addEventListener("contextmenu", (event) => event.preventDefault());
}

function showPairing(message: string) {
  ready = false;
  pairView.classList.remove("hidden");
  controller.classList.add("hidden");
  setStatus(message);
}

function connect() {
  if (socket) return;
  const uri = new URL("/input", window.location.href);
  uri.protocol = "wss:";
  if (selectedFamily) uri.searchParams.set("family", selectedFamily);
  const connection = new WebSocket(uri);
  socket = connection;
  connection.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (event.data !== "ready" && event.data !== "ready:dualsense") {
      errorText.textContent = "Host failed to create controller";
      return;
    }
    activeFamily = event.data === "ready:dualsense" ? "dualsense" : "xbox360";
    const labels =
      activeFamily === "dualsense"
        ? ["Cross", "Circle", "Square", "Triangle", "L1", "R1"]
        : ["A", "B", "X", "Y", "LB", "RB"];
    for (const [index, label] of labels.entries()) {
      required<HTMLButtonElement>(`[data-button="${index}"]`).textContent =
        label;
    }
    selectedFamily = activeFamily;
    motionPanel.classList.toggle("hidden", activeFamily !== "dualsense");
    ready = true;
    reconnectUntil = null;
    sequence = 0;
    const label = activeFamily === "dualsense" ? "DualSense" : "Xbox 360-style";
    setStatus(`${label} connected`);
    pairView.classList.add("hidden");
    controller.classList.remove("hidden");
    intervalId = window.setInterval(sendSnapshot, 1000 / 60);
    sendSnapshot();
  });
  connection.addEventListener("close", () => {
    socket = null;
    ready = false;
    window.clearInterval(intervalId);
    resetControls();
    if (reconnectUntil === null) reconnectUntil = performance.now() + 15000;
    showPairing("Reconnecting…");
    retryTimer = window.setTimeout(resume, 500);
  });
}

async function post(path: string, body?: { code: string }) {
  return fetch(path, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    ...(body === undefined
      ? {}
      : {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
}

async function resume() {
  if (connecting || socket) return;
  connecting = true;
  try {
    const response = await post("/session");
    if (response.status === 204) {
      if (reconnectUntil === null || performance.now() < reconnectUntil) {
        connect();
        return;
      }
    } else if (response.status === 401) {
      reconnectUntil = null;
      showPairing("Ready to pair");
      return;
    }
  } catch {
    // Retry briefly when Wi-Fi returns.
  } finally {
    connecting = false;
  }
  if (reconnectUntil !== null && performance.now() < reconnectUntil) {
    retryTimer = window.setTimeout(resume, 500);
  } else {
    reconnectUntil = null;
    showPairing("Disconnected");
  }
}

async function pair(code: string) {
  const response = await post("/pair", { code });
  if (response.status !== 204)
    throw new Error(`Pairing rejected (HTTP ${response.status})`);
}

async function pairAction(action: () => Promise<void>) {
  if (connecting || socket) return;
  window.clearTimeout(retryTimer);
  reconnectUntil = null;
  connecting = true;
  errorText.textContent = "";
  selectedFamily = familySelect.value;
  bias = [0, 0, 0];
  try {
    await action();
    connect();
  } catch (error) {
    errorText.textContent =
      error instanceof Error ? error.message : "Pairing failed";
  } finally {
    connecting = false;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const input = required<HTMLInputElement>("#pair-code");
  void pairAction(async () => {
    await pair(input.value);
    input.value = "";
  });
});

joinButton.addEventListener("click", () => {
  void pairAction(async () => {
    const request = await post("/join/request");
    if (request.status !== 202)
      throw new Error("Host cannot accept more join requests");
    setStatus(`Ask the host to approve request ${await request.text()}`);
    const deadline = performance.now() + 120000;
    while (performance.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
      const result = await post("/join/claim");
      if (result.status === 204) return;
      if (result.status === 401) break;
      if (result.status !== 202 && result.status !== 409) break;
    }
    showPairing("Ready to pair");
    throw new Error("Join request expired or was rejected");
  });
});

endButton.addEventListener("click", async () => {
  try {
    const response = await post("/session/end");
    if (response.status !== 204) throw new Error("End failed");
    socket?.close();
  } catch {
    setStatus("Could not end the session");
  }
});

const invite = new URLSearchParams(window.location.hash.slice(1)).get("invite");
if (window.location.hash)
  window.history.replaceState(null, "", window.location.pathname);
if (invite) {
  void pairAction(() => pair(invite));
} else {
  void resume();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) resetControls();
});
window.addEventListener("blur", resetControls);
window.addEventListener("pagehide", resetControls);
