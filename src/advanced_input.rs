//! Validated M5 preview snapshots. This module has no kernel-device creation.
//! Native dispatch is intentionally gated on the independent M4 results.
use serde::Deserialize;

const MAX_BYTES: usize = 2048;
const WII_BUTTONS: [&str; 13] = [
    "Up", "Down", "Left", "Right", "A", "B", "Plus", "Minus", "Home", "One", "Two", "C", "Z",
];
const IBEX_BUTTONS: [&str; 24] = [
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
];

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Motion {
    pub sample_ms: f64,
    pub gravity: Option<[f32; 3]>,
    pub acceleration: Option<[f32; 3]>,
    pub gyro: Option<[f32; 3]>,
    pub orientation: u16,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Metadata {
    pub v: u8,
    pub seq: u64,
    pub client_ms: f64,
    pub motion: Option<Motion>,
}

impl Metadata {
    fn valid(&self) -> bool {
        self.v == 3
            && self.client_ms.is_finite()
            && self.client_ms >= 0.0
            && self.motion.as_ref().is_none_or(|motion| {
                motion.sample_ms.is_finite()
                    && motion.sample_ms >= 0.0
                    && motion.sample_ms <= self.client_ms
                    && matches!(motion.orientation, 0 | 90 | 180 | 270)
                    && [motion.gravity, motion.acceleration, motion.gyro]
                        .into_iter()
                        .flatten()
                        .flatten()
                        .all(|v| v.is_finite() && v.abs() <= 10_000.0)
            })
    }

    /// A missing or stale sample is unavailable, not a measured zero.
    #[must_use]
    pub fn fresh_motion(&self) -> Option<&Motion> {
        self.motion
            .as_ref()
            .filter(|motion| self.client_ms - motion.sample_ms <= 250.0)
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Contact {
    pub pointer: u32,
    pub position: [f32; 2],
    pub pressure: Option<f32>,
}

impl Contact {
    fn valid(&self) -> bool {
        self.pressure.is_none() && axes_valid(self.position)
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Nunchuk {
    pub stick: [f32; 2],
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct WiiFrame {
    pub meta: Metadata,
    pub buttons: Vec<String>,
    pub point: Option<Contact>,
    pub nunchuk: Option<Nunchuk>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct IbexFrame {
    pub meta: Metadata,
    pub buttons: Vec<String>,
    pub left_pad: Option<Contact>,
    pub right_pad: Option<Contact>,
    pub sticks: [[f32; 2]; 2],
    pub left_trigger: f32,
    pub right_trigger: f32,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(tag = "family", rename_all = "lowercase")]
pub enum AdvancedFrame {
    Wii(WiiFrame),
    Ibex(IbexFrame),
}

fn axes_valid(axes: [f32; 2]) -> bool {
    axes.into_iter()
        .all(|value| value.is_finite() && (-1.0..=1.0).contains(&value))
}

fn buttons_valid(buttons: &[String], allowed: &[&str]) -> bool {
    buttons.len() <= allowed.len()
        && buttons.iter().enumerate().all(|(index, name)| {
            allowed.contains(&name.as_str()) && !buttons[..index].contains(name)
        })
}

impl AdvancedFrame {
    fn valid(&self) -> bool {
        match self {
            Self::Wii(frame) => {
                frame.meta.valid()
                    && buttons_valid(&frame.buttons, &WII_BUTTONS)
                    && frame.point.as_ref().is_none_or(Contact::valid)
                    && frame
                        .nunchuk
                        .as_ref()
                        .is_none_or(|nunchuk| axes_valid(nunchuk.stick))
                    && (frame.nunchuk.is_some()
                        || !frame.buttons.iter().any(|name| name == "C" || name == "Z"))
            }
            Self::Ibex(frame) => {
                frame.meta.valid()
                    && buttons_valid(&frame.buttons, &IBEX_BUTTONS)
                    && frame.left_pad.as_ref().is_none_or(Contact::valid)
                    && frame.right_pad.as_ref().is_none_or(Contact::valid)
                    && !matches!(
                        (&frame.left_pad, &frame.right_pad),
                        (Some(left), Some(right)) if left.pointer == right.pointer
                    )
                    && frame.sticks.into_iter().all(axes_valid)
                    && [frame.left_trigger, frame.right_trigger]
                        .into_iter()
                        .all(|value| (0.0..=1.0).contains(&value))
            }
        }
    }
}

/// Decode a bounded, complete M5 snapshot; not exposed by the live socket.
/// # Errors
/// Rejects unknown fields, unsupported controls, ranges, contacts and versions.
pub fn parse_advanced(bytes: &[u8]) -> Result<AdvancedFrame, &'static str> {
    if bytes.len() > MAX_BYTES {
        return Err("advanced frame too large");
    }
    let frame: AdvancedFrame =
        serde_json::from_slice(bytes).map_err(|_| "invalid advanced frame JSON")?;
    if !frame.valid() {
        return Err("invalid advanced controls");
    }
    Ok(frame)
}

/// Signed native-position candidate; consumer signs remain subject to M4.
#[must_use]
#[expect(
    clippy::cast_possible_truncation,
    reason = "clamped and rounded native position"
)]
pub fn signed_position(value: f32) -> i16 {
    (value.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

/// Convert a validated normalized trigger to the documented Ibex raw range.
#[must_use]
#[expect(
    clippy::cast_possible_truncation,
    reason = "clamped and rounded native trigger"
)]
pub fn ibex_trigger(value: f32) -> i16 {
    (value.clamp(0.0, 1.0) * 32767.0).round() as i16
}

#[cfg(test)]
mod tests {
    use super::{AdvancedFrame, ibex_trigger, parse_advanced, signed_position};
    use proptest::prelude::*;
    use serde_json::json;

    fn wii() -> serde_json::Value {
        json!({
            "family": "wii",
            "meta": {"v": 3, "seq": 1, "client_ms": 10, "motion": null},
            "buttons": ["A"],
            "point": null,
            "nunchuk": null
        })
    }

    #[test]
    fn wii_rejects_unattached_extension_controls_and_unknown_fields() {
        let mut value = wii();
        assert!(matches!(
            parse_advanced(value.to_string().as_bytes()),
            Ok(AdvancedFrame::Wii(_))
        ));
        value["buttons"] = json!(["C"]);
        assert!(parse_advanced(value.to_string().as_bytes()).is_err());
        value["nunchuk"] = json!({"stick": [0, 0]});
        assert!(parse_advanced(value.to_string().as_bytes()).is_ok());
        value["extra"] = json!(true);
        assert!(parse_advanced(value.to_string().as_bytes()).is_err());
    }

    #[test]
    fn ibex_contacts_and_ranges_are_independent() {
        let mut value = json!({
            "family": "ibex",
            "meta": {"v": 3, "seq": 1, "client_ms": 10, "motion": null},
            "buttons": ["Left pad click"],
            "left_pad": null,
            "right_pad": {"pointer": 7, "position": [0, 1], "pressure": null},
            "sticks": [[-1, 0], [1, 0]],
            "left_trigger": 1,
            "right_trigger": 0
        });
        assert!(parse_advanced(value.to_string().as_bytes()).is_ok());
        value["left_pad"] = value["right_pad"].clone();
        assert!(parse_advanced(value.to_string().as_bytes()).is_err());
        value["left_pad"] = json!(null);
        value["right_pad"]["pressure"] = json!(0.5);
        assert!(parse_advanced(value.to_string().as_bytes()).is_err());
    }

    #[test]
    fn raw_position_and_trigger_endpoints() {
        assert_eq!(signed_position(-1.0), -32767);
        assert_eq!(signed_position(0.0), 0);
        assert_eq!(signed_position(1.0), 32767);
        assert_eq!(ibex_trigger(0.0), 0);
        assert_eq!(ibex_trigger(1.0), 32767);
    }

    proptest! {
        #[test]
        fn arbitrary_untrusted_bytes_do_not_panic(bytes in prop::collection::vec(any::<u8>(), 0..4096)) {
            let _ = parse_advanced(&bytes);
        }
    }
}
