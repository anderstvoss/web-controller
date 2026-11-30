"""Gate planner tests; no kernel devices or subprocesses."""
import importlib.util
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location(
    "controller_gate", Path(__file__).resolve().parents[1] / "run-controller-gate.py"
)
GATE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GATE)


class GateTests(unittest.TestCase):
    def test_wii_uses_locked_host_probe(self):
        cmd, = GATE.commands("wii", GATE.PIN, 1, Path("result.json"))
        self.assertIn("--locked", cmd)
        self.assertIn("--ignored", cmd)
        self.assertIn("bluetooth_host_binding_extensions_outputs_and_battery_probe", cmd)

    def test_ibex_daemon_pin_refused(self):
        with self.assertRaises(ValueError):
            GATE.commands("ibex", GATE.PIN, 1, Path("result.json"))

    def test_candidate_targets_are_independent(self):
        for lane, (family, target) in GATE.TARGETS.items():
            cmd, = GATE.commands(lane, GATE.CANDIDATE, 2, Path("result.json"))
            self.assertIn(family, cmd)
            self.assertIn(target, cmd)
            self.assertIn("--sdl", cmd)
            self.assertIn("--locked", cmd)

    def test_unknown_revision_refused(self):
        with self.assertRaises(ValueError):
            GATE.commands("wii", "unknown", 1, Path("result.json"))


if __name__ == "__main__":
    unittest.main()
