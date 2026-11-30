# M3 — Browser motion and native DualSense

Status: implementation candidate; build and consumer acceptance unverified.
The dedicated owner services on bounded polling (250 us to 2 ms) and advertised
deadlines. Descriptor integration remains blocked: the pinned library exposes
only a raw descriptor and the former Tokio registration API is deprecated as
unsound. No unsafe code or lint exemption is introduced. Live cadence and
motion scale/orientation require host validation. The gyro zero action uses one fresh stationary sample; no attitude
fusion or touchpad is implemented. Select DualSense before PIN or join-request pairing;
QR auto-pair initially selects the default Xbox layout. Existing latest-state transport can coalesce
short transitions. These are explicit follow-up gates.
Plan of record: [repository handoff](repository-handoff.md). Base: M2.5 PR #9
(stacked on #8 and #7), head 805d763be77af11018c2d387d4d1d8ad0ed8acba.
Upstream pin: 9e00a063586568a059ca5e91976c5e829c20fbae.

## Objective and boundaries

Deliver browser IMU capture, calibrated native DualSense input and an actual
motion-aware consumer test while preserving Xbox 360-style operation. The
phone is a web input source, not a Bluetooth HID peripheral. Keep HTTPS and
authenticated WebSocket as the baseline; no new transport, IUCM, arbitrary
layout composition, or dependency upgrade in this draft. The transport seam
must not depend on browser sensor types or controller HID reports.

## Implementation sequence

1. Audit M2 session ownership and watchdog in src/device.rs, src/sessions.rs,
   src/server.rs; extend session configuration to select an exact supported
   controller family/realization before attachment. Reject unsupported choices;
   no Xbox fallback. Preserve reconnect, capacity, exposure-off and kick
   semantics, including neutralization and independent devices.
2. In web/src, add capability detection, user-gesture permission request where
   required, explicit unavailable/denied status, and motion capture independent
   of the render loop. Track linear acceleration and gravity-inclusive
   acceleration distinctly, angular rate, sample age, orientation and
   monotonic sequence. Recenter/calibrate without confusing gravity with bias.
3. Specify a versioned bounded input contract that preserves existing touch
   semantics; include sensor validity, finite values, declared units (m/s²,
   degrees/s at browser boundary) and freshness. Keep recent motion state
   rather than unbounded samples, preserve discrete edges, reject invalid and
   replayed inputs. Never treat absent sensors as measured zero. Neutralize
   stale motion and controls safely; record family-specific neutral semantics.
4. Implement deterministic device-body to controller-body transforms, orientation
   and sign conventions, conversion to the exact pinned native MotionSample
   units/ranges, saturation and bias correction. Check the pinned API rather
   than infer raw HID scaling; add fixtures for known rotations, tilt, gravity,
   missing channels and orientation changes.
5. Create via virtualgamepad create_dualsense with explicit
   RealizationId::LINUX_UHID_USB; use typed native button, axis, trigger and
   motion APIs, optional touchpad only if separately tested. No HID encoding
   here. Keep required protocol servicing independent of the network; respect
   readiness, wants_write and next_service_in after creation, edits, commits
   and service, including idle; bound optional observer work. Close on session
   end and fail closed on owner error.
6. Expose motion capability and status in the player UI, with operator-visible
   family, realization and health without leaking credentials. Preserve Xbox
   regression coverage and M2.5 isolation.

## Validation and exit

- Ordinary CI: fake owner, finite/range/sequence property tests, transforms,
  calibration, stale samples, permission denial, reconnect, failure and
  simultaneous Xbox/DualSense sessions. Test idle servicing and scheduler
  fairness without kernel devices.
- Run all AGENTS.md Rust, frontend, supply-chain and hook gates. Do not change
  policy or the upstream pin to make tests pass.
- Opt-in Linux host: least-privilege /dev/uhid; record exact kernel, upstream
  pin, browser/OS and consumer versions. Verify enumeration separately from
  meaningful gyro/accelerometer input in a motion-aware SDL/game consumer.
  Check axis signs and known orientations, recenter, idle, disconnect and
  device removal.
- Measure actual sensor event rate, intervals/jitter, sample age where clocks
  permit, send/receive and commit intervals, queue drops and RTT separately.
  Target approximately 60 Hz only as a configurable starting point; RTT is
  not end-to-end latency. Record browser permission/throttling limitations.

Exit requires actual consumer motion evidence. Unavailable sensors or UHID
failure must be documented, not silently substituted. Publish evidence with
implemented / host-enumerated / consumer-validated statuses independently.

## Host test (implementation candidate)

Build web assets using the normal locked npm workflow, then start the daemon
on a Linux host with non-root access to both uinput and UHID and a trusted
HTTPS reverse proxy. Select DualSense in the player form before entering a
PIN or requesting approval. Enable motion with the user-gesture button; hold
still when zeroing the gyro. Confirm the actual application receives changing
accelerometer and gyro values; compare orientations 0/90/180/270. Verify the
Xbox controller remains isolated, reconnect preserves the exact family, and
ending or kicking the session removes the device. Missing motion is carried
as unavailable in the web contract; the pinned native API has only raw
numeric channels, so it receives neutral counts for missing/stale channels.
Do not interpret those counts as measured zero.
