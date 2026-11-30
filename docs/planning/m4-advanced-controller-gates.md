# M4 — Advanced-controller feasibility gates

Status: proposed experiments; no runtime support or acceptance claimed.
Plan of record: [repository handoff](repository-handoff.md).
Base: M2.5 PR #9; use shared owner/session infrastructure; M3 instrumentation
is useful but not a prerequisite to standalone native-consumer probes.

## Independent lanes and common method

Wii (M4-W) and Steam Controller 2026 Ibex (M4-S) must each have separate
evidence, blockers, and decisions. Do not wait for the other family. Run
minimal opt-in native-input probes before implementing full browser layouts.
Use sanitized synthetic inputs, exact upstream revision and exact realization,
unprivileged service where possible, readiness/deadline servicing even idle,
deterministic close, and explicit evidence for kernel binding vs consumer
opening vs delivered controls. Keep hardware tests outside ordinary CI.

The inherited virtualgamepad pin is
9e00a063586568a059ca5e91976c5e829c20fbae. At that revision the root API and
curated-controller module list do not expose an Ibex family; the Wii supporting
module exists outside the root stability snapshot. A newer pin is a separate
reviewed dependency PR with generated lockfile and compatibility replay.

## M4-W01 — Wii Remote + MotionPlus

- Inspect pinned docs/WII_REMOTE.md and gr-curated-controllers::wii_remote.
  Verify supporting package API and dependency integration; exact Original/TR
  identity decision and linux.uhid.bluetooth target, not physical pairing.
- Use native buttons, gravity-sensitive accelerometer, MotionPlus and optional
  extension topology changes. Verify documented calibration import resource
  needs and explicit errors for missing data. No invented factory calibration
  or committed device dumps.
- Record Linux HID driver binding and SDL HIDAPI/Dolphin recognition separately.
  Verify extension initialization/re-probe, MotionPlus activation, individual
  button and known-motion changes, raw range/sign mapping, Nunchuk if planned,
  and cleanup.
- Exit: reproducible consumer acceptance supports M5-W; if calibration,
  initialization or consumer compatibility fails, record an upstream issue or
  architecture decision. No implicit DSU, uinput or physical Bluetooth fallback.

## M4-S01 — Steam Controller 2026 (Ibex)

- Reassess current upstream family readiness against the inherited exact pin.
  The inherited pin lacks the compiled family in its public/curated module
  listings; hold the native probe until an approved callable pin exists.
  Track upstream #159/C6; no HID report implementation in web-controller.
- Target wired 28de:1302 via linux.uhid.usb. On compatible kernel/SDL builds
  separately establish hid-steam binding, evdev shape, SDL recognition,
  feature/report handshake, meaningful individual controls, dual trackpad
  touch/position/click/release, grips/triggers/sticks and IMU.
- Independently test Steam client detection and input handling. Prior neutral
  UHID/SDL opening is not per-control or Steam-client validation.
- If a reduced linux.uinput alternative is proposed, document lost semantics
  and seek explicit architecture approval; do not silently switch.
- Exit: native input and motion consumer-validated with separately recorded
  Steam-client, pressure and haptic limitations; unresolved required inputs
  block M5-S only. No Puck, receiver or wireless parity.

## Evidence template (one record per lane)

Record tested repository/upstream SHA, target/identity, host kernel and
consumer versions, each expected/observed input, calibration disposition,
service timing/cleanup, failures/reproduction, and pass/fail/untested outcome.
Mark implemented, host-enumerated, consumer-validated separately. Record
go/no-go for that lane, linked evidence and any upstream blocker or ADR.
Run repository gates; no claim of live hardware tests from CI.
