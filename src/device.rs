//! Single-owner adapter to exact upstream controller realizations.
//! Network handlers may only publish full-state snapshots; they never own HID handles.
use std::{
    os::fd::{AsRawFd, RawFd},
    thread,
    time::{Duration, Instant},
};

use tokio::{
    io::{Interest, unix::AsyncFd},
    sync::{oneshot, watch},
};
use virtualgamepad::{
    CreationOptions, DigitalControlUpdate, DpadDirection, DualSenseAxis, DualSenseControl,
    DualSenseController, DualSenseTrigger, MotionSample, ReadinessDescriptor, RealizationId,
    ServiceReadiness, Xbox360Axis, Xbox360Control, Xbox360Controller, Xbox360Trigger,
    create_dualsense, create_xbox360,
};

use crate::input::{InputFrame, MotionFrame};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ControllerFamily {
    #[default]
    Xbox360,
    Dualsense,
}

impl ControllerFamily {
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Xbox360 => "xbox360",
            Self::Dualsense => "dualsense",
        }
    }
}

const SONY_BUTTONS: [DualSenseControl; 11] = [
    DualSenseControl::Cross,
    DualSenseControl::Circle,
    DualSenseControl::Square,
    DualSenseControl::Triangle,
    DualSenseControl::L1,
    DualSenseControl::R1,
    DualSenseControl::Create,
    DualSenseControl::Options,
    DualSenseControl::PlayStation,
    DualSenseControl::LeftStickPress,
    DualSenseControl::RightStickPress,
];

const BUTTONS: [Xbox360Control; 11] = [
    Xbox360Control::A,
    Xbox360Control::B,
    Xbox360Control::X,
    Xbox360Control::Y,
    Xbox360Control::LeftShoulder,
    Xbox360Control::RightShoulder,
    Xbox360Control::Back,
    Xbox360Control::Start,
    Xbox360Control::Guide,
    Xbox360Control::LeftStickPress,
    Xbox360Control::RightStickPress,
];
const DPAD: [DpadDirection; 4] = [
    DpadDirection::Up,
    DpadDirection::Down,
    DpadDirection::Left,
    DpadDirection::Right,
];

/// Input silence beyond this duration must not leave any pressed button held.
const INPUT_TIMEOUT: Duration = Duration::from_millis(300);
/// Maximum delay before checking snapshots and watchdog again.
const MAX_SERVICE_WAIT: Duration = Duration::from_millis(2);

#[must_use]
#[expect(
    clippy::cast_possible_truncation,
    reason = "clamped and rounded to the native axis range"
)]
pub fn stick_axis(value: f32) -> Xbox360Axis {
    Xbox360Axis::new((value.clamp(-1.0, 1.0) * 32767.0).round() as i16)
}

#[must_use]
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "clamped and rounded to the unsigned trigger range"
)]
pub fn trigger_axis(value: f32) -> Xbox360Trigger {
    Xbox360Trigger::new((value.clamp(0.0, 1.0) * 255.0).round() as u8)
}

fn evdev_stick(x: f32, y: f32) -> (Xbox360Axis, Xbox360Axis) {
    // The web protocol uses positive-up Y; Linux joystick axes use positive-down Y.
    (stick_axis(x), stick_axis(-y))
}

fn apply_xbox(device: &mut Xbox360Controller, frame: &InputFrame) -> Result<(), String> {
    for (index, control) in BUTTONS.iter().copied().enumerate() {
        device
            .set_native(control, frame.buttons[index])
            .map_err(|error| error.to_string())?;
    }
    for (index, direction) in DPAD.iter().copied().enumerate() {
        device
            .set_digital(DigitalControlUpdate::Dpad {
                direction,
                pressed: frame.buttons[BUTTONS.len() + index],
            })
            .map_err(|error| error.to_string())?;
    }
    let [lx, ly, rx, ry] = frame.sticks;
    let (lx, ly) = evdev_stick(lx, ly);
    let (rx, ry) = evdev_stick(rx, ry);
    device
        .set_left_stick(lx, ly)
        .map_err(|error| error.to_string())?;
    device
        .set_right_stick(rx, ry)
        .map_err(|error| error.to_string())?;
    device
        .set_triggers(
            trigger_axis(frame.triggers[0]),
            trigger_axis(frame.triggers[1]),
        )
        .map_err(|error| error.to_string())?;
    device.commit().map_err(|error| error.to_string())
}

#[expect(clippy::float_cmp, reason = "only identical snapshots are redundant")]
fn same_controls(lhs: &InputFrame, rhs: &InputFrame) -> bool {
    lhs.buttons == rhs.buttons
        && lhs.sticks == rhs.sticks
        && lhs.triggers == rhs.triggers
        && lhs.motion == rhs.motion
        && (lhs.motion.is_none() || lhs.client_ms == rhs.client_ms)
}

#[derive(Clone, Default)]
pub struct DeviceInput {
    pub connection: u64,
    pub frame: Option<InputFrame>,
}

fn neutralize_xbox(device: &mut Xbox360Controller) -> Result<(), String> {
    device.neutralize().map_err(|error| error.to_string())?;
    device.commit().map_err(|error| error.to_string())
}

/// Execute on a dedicated blocking thread; only descriptor waits use the Tokio reactor.
///
/// Sends one startup result before any input is applied. Always closes the
/// device on exit, including errors and closure of the snapshot channel.
///
/// # Errors
/// Returns an error if creation, input application, servicing or neutralization fails.
pub fn run_xbox_owner(
    input: watch::Receiver<DeviceInput>,
    startup: oneshot::Sender<Result<(), String>>,
) -> Result<(), String> {
    run_owner(ControllerFamily::Xbox360, input, startup)
}

/// Create and run one exact controller personality on its own blocking owner.
/// # Errors
/// Returns native creation, servicing, input or cleanup failures.
pub fn run_owner(
    family: ControllerFamily,
    mut input: watch::Receiver<DeviceInput>,
    startup: oneshot::Sender<Result<(), String>>,
) -> Result<(), String> {
    let mut device = match OwnedDevice::create(family) {
        Ok(device) => device,
        Err(error) => {
            let message = error.to_string();
            let _ = startup.send(Err(message.clone()));
            return Err(message);
        }
    };
    let _ = startup.send(Ok(()));
    let outcome = service_owner(&mut device, &mut input);
    let cleanup = device.neutralize();
    device.close();
    outcome.and(cleanup)
}

fn service_owner(
    device: &mut OwnedDevice,
    input: &mut watch::Receiver<DeviceInput>,
) -> Result<(), String> {
    let mut last_controls: Option<InputFrame> = None;
    let mut last_seen = Instant::now();
    let mut stale = false;
    let mut service_due = true;
    let mut deadline = None;
    let mut connection = 0;
    while let Ok(changed) = input.has_changed() {
        if changed {
            let next = input.borrow_and_update().clone();
            if (next.connection != connection || next.frame.is_none()) && !stale {
                device.neutralize()?;
                service_due = true;
                stale = true;
                last_controls = None;
            }
            connection = next.connection;
            if let Some(frame) = next.frame {
                last_seen = Instant::now();
                stale = false;
                if last_controls
                    .as_ref()
                    .is_none_or(|old| !same_controls(old, &frame))
                {
                    device.apply(&frame)?;
                    service_due = true;
                }
                last_controls = Some(frame);
            }
        }

        if !stale && last_seen.elapsed() > INPUT_TIMEOUT {
            device.neutralize()?;
            service_due = true;
            stale = true;
            last_controls = None;
        }

        if service_due {
            device.service()?;
            deadline = device.next_service_in().map(|delay| Instant::now() + delay);
        }
        service_due = wait_for_service(device, deadline)?;
    }
    Ok(())
}

// The upstream descriptor is borrowed, never closed or retained by the owner.
// Tokio's registration exists only during this bounded wait.
struct BorrowedReadiness<'a>(ReadinessDescriptor<'a>);

impl AsRawFd for BorrowedReadiness<'_> {
    fn as_raw_fd(&self) -> RawFd {
        self.0.raw_fd()
    }
}

fn wait_for_service(device: &OwnedDevice, deadline: Option<Instant>) -> Result<bool, String> {
    let now = Instant::now();
    let remaining = deadline.map(|end| end.saturating_duration_since(now));
    if remaining == Some(Duration::ZERO) {
        return Ok(true);
    }
    let delay = remaining.unwrap_or(MAX_SERVICE_WAIT).min(MAX_SERVICE_WAIT);
    match device.readiness() {
        Some(ServiceReadiness::Descriptor(descriptor)) => {
            let interest = if device.wants_write() {
                Interest::READABLE | Interest::WRITABLE
            } else {
                Interest::READABLE
            };
            let runtime = tokio::runtime::Handle::try_current().map_err(|e| e.to_string())?;
            let ready = runtime
                .block_on(async {
                    let fd = AsyncFd::with_interest(BorrowedReadiness(descriptor), interest)?;
                    match tokio::time::timeout(delay, fd.ready(interest)).await {
                        Ok(Ok(_)) => Ok::<bool, std::io::Error>(true),
                        Ok(Err(error)) => Err(error),
                        Err(_) => Ok(false),
                    }
                })
                .map_err(|error| error.to_string())?;
            Ok(ready || deadline.is_some_and(|end| Instant::now() >= end))
        }
        Some(ServiceReadiness::Poll) => {
            thread::sleep(delay);
            Ok(deadline.is_none_or(|end| Instant::now() >= end))
        }
        _ => Err("controller readiness unavailable".into()),
    }
}

// The pinned upstream calibration advertises 8192 counts/g and 16 counts/(deg/s).
// Its encoder handles the native gyro wire permutation; do not repeat it here.
// Screen orientation is a provisional controller-body convention, subject to host tests.
fn rotate([x, y, z]: [f32; 3], angle: u16) -> [f32; 3] {
    match angle {
        90 => [y, -x, z],
        180 => [-x, -y, z],
        270 => [-y, x, z],
        _ => [x, y, z],
    }
}

#[expect(
    clippy::cast_possible_truncation,
    reason = "rounded and saturated native counts"
)]
fn counts(value: f32, scale: f32) -> i16 {
    (value * scale).round().clamp(-32767.0, 32767.0) as i16
}

fn motion_sample(motion: Option<&MotionFrame>, now: f64) -> MotionSample {
    let fresh = motion.filter(|sample| now - sample.sample_ms <= 250.0);
    let acceleration = fresh.and_then(|sample| {
        sample
            .gravity
            .map(|values| rotate(values, sample.orientation))
    });
    let gyro =
        fresh.and_then(|sample| sample.gyro.map(|values| rotate(values, sample.orientation)));
    MotionSample {
        accelerometer: acceleration
            .unwrap_or([0.0; 3])
            .map(|v| counts(v, 8192.0 / 9.80665)),
        gyroscope: gyro.unwrap_or([0.0; 3]).map(|v| counts(v, 16.0)),
    }
}

#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "bounded native byte"
)]
fn sony_axis(value: f32) -> DualSenseAxis {
    DualSenseAxis::new(((value.clamp(-1.0, 1.0) + 1.0) * 127.5).round() as u8)
}

fn apply_sony(device: &mut DualSenseController, frame: &InputFrame) -> Result<(), String> {
    for (index, control) in SONY_BUTTONS.iter().copied().enumerate() {
        device
            .set_native(control, frame.buttons[index])
            .map_err(|error| error.to_string())?;
    }
    for (index, direction) in DPAD.iter().copied().enumerate() {
        device
            .set_digital(DigitalControlUpdate::Dpad {
                direction,
                pressed: frame.buttons[SONY_BUTTONS.len() + index],
            })
            .map_err(|error| error.to_string())?;
    }
    let [lx, ly, rx, ry] = frame.sticks;
    device
        .set_left_stick(sony_axis(lx), sony_axis(-ly))
        .map_err(|error| error.to_string())?;
    device
        .set_right_stick(sony_axis(rx), sony_axis(-ry))
        .map_err(|error| error.to_string())?;
    device
        .set_triggers(
            DualSenseTrigger::new(trigger_axis(frame.triggers[0]).raw()),
            DualSenseTrigger::new(trigger_axis(frame.triggers[1]).raw()),
        )
        .map_err(|error| error.to_string())?;
    device
        .set_motion(motion_sample(frame.motion.as_ref(), frame.client_ms))
        .map_err(|error| error.to_string())?;
    device.commit().map_err(|error| error.to_string())
}

enum OwnedDevice {
    Xbox(Box<Xbox360Controller>),
    Sony(Box<DualSenseController>),
}

impl OwnedDevice {
    fn create(family: ControllerFamily) -> Result<Self, String> {
        match family {
            ControllerFamily::Xbox360 => {
                create_xbox360(CreationOptions::new(RealizationId::LINUX_UINPUT))
                    .map(|device| Self::Xbox(Box::new(device)))
                    .map_err(|error| error.to_string())
            }
            ControllerFamily::Dualsense => {
                create_dualsense(CreationOptions::new(RealizationId::LINUX_UHID_USB))
                    .map(|device| Self::Sony(Box::new(device)))
                    .map_err(|error| error.to_string())
            }
        }
    }

    fn apply(&mut self, frame: &InputFrame) -> Result<(), String> {
        match self {
            Self::Xbox(device) => apply_xbox(device, frame),
            Self::Sony(device) => apply_sony(device, frame),
        }
    }

    fn neutralize(&mut self) -> Result<(), String> {
        match self {
            Self::Xbox(device) => neutralize_xbox(device),
            Self::Sony(device) => {
                device.neutralize().map_err(|error| error.to_string())?;
                device.commit().map_err(|error| error.to_string())
            }
        }
    }

    fn service(&mut self) -> Result<(), String> {
        match self {
            Self::Xbox(device) => device
                .service(&mut |_| {})
                .map_err(|error| error.to_string()),
            Self::Sony(device) => device
                .service(&mut |_| {})
                .map_err(|error| error.to_string()),
        }
    }

    fn next_service_in(&self) -> Option<Duration> {
        match self {
            Self::Xbox(device) => device.next_service_in(),
            Self::Sony(device) => device.next_service_in(),
        }
    }

    fn readiness(&self) -> Option<ServiceReadiness<'_>> {
        match self {
            Self::Xbox(device) => device.readiness(),
            Self::Sony(device) => device.readiness(),
        }
    }

    fn wants_write(&self) -> bool {
        match self {
            Self::Xbox(device) => device.wants_write(),
            Self::Sony(device) => device.wants_write(),
        }
    }

    fn close(&mut self) {
        match self {
            Self::Xbox(device) => device.close(),
            Self::Sony(device) => device.close(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{evdev_stick, same_controls, stick_axis, trigger_axis};
    use crate::input::InputFrame;

    #[test]
    fn motion_counts_and_freshness() {
        let sample = crate::input::MotionFrame {
            sample_ms: 10.0,
            acceleration: None,
            gravity: Some([0.0, 0.0, 9.80665]),
            gyro: Some([10.0, 0.0, 0.0]),
            orientation: 90,
        };
        let native = super::motion_sample(Some(&sample), 11.0);
        assert_eq!(native.accelerometer, [0, 0, 8192]);
        assert_eq!(native.gyroscope, [0, -160, 0]);
        assert_eq!(super::motion_sample(Some(&sample), 300.0).gyroscope, [0; 3]);
    }

    #[test]
    fn maps_axis_extremes_and_neutral() {
        assert_eq!(stick_axis(-1.0).raw(), -32767);
        assert_eq!(stick_axis(0.0).raw(), 0);
        assert_eq!(stick_axis(1.0).raw(), 32767);
        assert_eq!(trigger_axis(0.0).raw(), 0);
        assert_eq!(trigger_axis(1.0).raw(), 255);
    }

    #[test]
    fn maps_browser_stick_directions_to_evdev() {
        for ((x, y), expected) in [
            ((-1.0, 0.0), (-32767, 0)),
            ((1.0, 0.0), (32767, 0)),
            ((0.0, 1.0), (0, -32767)),
            ((0.0, -1.0), (0, 32767)),
            ((0.0, 0.0), (0, 0)),
        ] {
            let (x, y) = evdev_stick(x, y);
            assert_eq!((x.raw(), y.raw()), expected);
        }
    }

    #[test]
    fn changed_sequence_alone_does_not_change_controls() {
        let left = InputFrame::default();
        let right = InputFrame {
            seq: 1,
            ..left.clone()
        };
        assert!(same_controls(&left, &right));
    }
}
