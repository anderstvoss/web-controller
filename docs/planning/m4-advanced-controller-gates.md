# M4 — Advanced-controller feasibility gates

Status: executable opt-in gate runner added; live evidence not yet collected.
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

## Executable gate runner

`scripts/run-controller-gate.py` checks an exact, clean local upstream checkout,
runs the locked native probe with no shell interpolation and records return
codes, target and host environment. Output must be outside both repos; a
successful exit is not a consumer-acceptance verdict.

Current upstream candidate: [03f8ffec](https://github.com/anderstvoss/virtualgamepad/commit/03f8ffec18e82e1b9447475bdc4ccc69bc633936).
Both Wii and Ibex have ordinary-root support there; alpha API changed since
the daemon pin. Candidate experiments do not change Cargo.toml/Cargo.lock.

Run each against the corresponding clean checkout (shell variables point to
operator-selected checkout and new output directories):

```sh
python3 scripts/run-controller-gate.py wii --checkout "$VG_PIN" --output-dir "$WII_EVIDENCE"
python3 scripts/run-controller-gate.py wii --revision candidate --checkout "$VG_CANDIDATE" --output-dir "$WII_NEW_EVIDENCE"
python3 scripts/run-controller-gate.py ibex --revision candidate --checkout "$VG_CANDIDATE" --output-dir "$IBEX_EVIDENCE"
python3 -m unittest discover -s scripts/tests -p test_controller_gate.py
```

The first uses the existing upstream ignored Wii host binding/extension
probe. Candidate commands use the upstream xtask active SDL sweeps for each
exact realization. Inspect the native JSON and logs; manually test Dolphin
and the Steam client separately, including cleanup. A successful run with a
candidate checkout does not qualify the daemon's current dependency. Confirm
MotionPlus calibration resources, native sensor scaling and individual
controls before authorizing the corresponding M5 lane.
