# M5 — Native family layouts and mapping

Status: offline interactive layout and normalized input model implemented;
native controller integration remains blocked by the respective M4 gates. Plan of record: [repository handoff](repository-handoff.md).
Base: M2.5 PR #9; consume common M3 motion/session seams when available.
Each lane's runtime work follows its own successful M4 gate, not the other
family's gate. Split subsequent implementation/review by lane to avoid a
blocked family holding up a successful one.

## Shared contract

Use the authenticated HTTPS/WebSocket session and controller-owner lifecycle.
Select an explicit family and realization before device creation, with no
implicit fallback. Keep family-specific typed mapping behind a shared input
contract; no controller HID report encoding here. Use bounded latest-state
motion and touch snapshots plus ordered discrete transitions; preserve
multi-contact identity, release semantics, freshness, declared units and
capability flags. Missing sensor/pressure values are not measurements of zero.
Keep native service readiness and deadlines independent of UI/network work;
neutralize stale/disconnected inputs and destroy on session end or kick.

Known controller layouts directly map to virtualgamepad; arbitrary
game-specific input-shape generation using IUCM and Steam Input template
parsing are separately scoped future work. No new phone transport in M5.
Preserve Xbox/DualSense behavior and M2.5 operator security.

## M5-W01 — Wii Remote + MotionPlus (requires M4-W01 success)

- Portrait touchscreen: D-pad, A/B, +/-/Home, 1/2 as appropriate, calibrated
  tilt/shake and angular rate, recenter, optional Nunchuk controls and explicit
  attachment state; reuse validated Wii supporting package and realization.
- Transform gravity-inclusive acceleration and angular velocity into pinned
  native Wii semantics, preserving calibration/extension initialization
  requirements demonstrated by M4-W. Do not invent calibration resources.
- Decide pointing mode explicitly: browser touch absolute pointing, gyro
  integrated relative cursor, or unavailable; gyro integration drifts and
  is not equivalent to optical IR tracking. Map only a validated strategy
  into native IR points.
- Test deterministic mappings, rotation, contact cancellation, topology,
  missing sensors, reconnect and teardown. Validate shake/tilt, actual
  MotionPlus and supported pointing/Nunchuk in Wii-specific game cases via
  the consumer accepted in M4-W. No physical Bluetooth pairing claim.

## M5-S01 — Steam Controller 2026 Ibex (requires M4-S01 success)

- Landscape touchscreen: two independently tracked trackpads (position,
  touch, deliberate click and release), face buttons, grips, triggers,
  optional analog stick, D-pad/other buttons where native API supports,
  and phone IMU. Use explicit click affordances, not invented force data.
- Track contacts independently with deterministic coordinate normalization,
  cancellation/release and concurrency with buttons. Record browser pressure
  availability separately; do not claim pressure/haptic parity. Decide host
  feedback and phone vibration separately.
- Map through the exact callable upstream native wired 28de:1302 family
  accepted in M4-S, with no fallback or HID reimplementation.
- Test both pads independently and concurrently, button chords, grips,
  trigger/stick range, calibrated motion, stale contacts and session cleanup.
  Validate actual hid-steam/SDL input and run the separate Steam client
  acceptance procedure. Keep unsupported features explicitly marked.

## Exit and scheduling

For each family independently: unit/property and fake-owner lifecycle
coverage; full AGENTS.md and frontend gates; opt-in host and real consumer
test with exact versions and pin; sampling/jitter and cleanup observations;
documented supported/unsupported capabilities. Record status as implemented,
host-enumerated or consumer-validated, never hardware parity by implication.
Do not start blocked family implementation merely because the other passes.

## Interactive layout preview

The player server exposes `/advanced-preview` after the normal frontend build.
This page is deliberately non-pairing: it has no WebSocket, credential or
device-creation path. It lets an operator inspect normalized controls with
multiple fingers before either native gate is cleared. Wii has an optional
Nunchuk and an explicit touch-pointing surface, not optical IR. Ibex has
independent pad contacts and deliberate click controls, grips, triggers and
a stick. The input model separates click from touch and reports unavailable
pressure as null. Both layouts release controls on pointer cancellation,
focus loss, visibility change and family selection. Motion preview reports
physical browser units, not native counts or calibrated controller data.

Native integration is not enabled: the inherited pin lacks Ibex, Wii uses
the separate supporting package, and neither M4 gate has been executed on
the target host. The newer upstream root API and lockfile migration are a
separate dependency change. The preview does not change the daemon's supported
controller selector or imply that any game receives these inputs.

The version-3 preview snapshot has a family tag, sequence, monotonic timestamp,
motion validity, and family-specific normalized fields. `src/advanced_input.rs`
validates that contract and provides candidate signed-position/trigger scaling
without creating a device. Ibex has two analog sticks, matching the newer
native API. Native Steam motion additionally requires a valid acceleration and
quaternion sample (see the candidate revision's `SteamMotionSample` docs);
browser angular rate alone is insufficient. Do not fabricate a stationary
quaternion or a Wii factory calibration to claim native motion support.
