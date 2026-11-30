#!/usr/bin/env python3
"""Run an explicit, isolated upstream controller feasibility probe on Linux.

Outputs are local evidence, never controller-support claims. The daemon's
dependency is unchanged; the candidate checkout is not a deployment pin.
"""
import argparse
import json
import platform
import subprocess
from pathlib import Path

PIN = "9e00a063586568a059ca5e91976c5e829c20fbae"
CANDIDATE = "03f8ffec18e82e1b9447475bdc4ccc69bc633936"
TARGETS = {
    "wii": ("virtualgamepad.wii-remote", "linux.uhid.bluetooth"),
    "ibex": ("virtualgamepad.steam-controller-2026", "linux.uhid.usb"),
}


def commands(lane, revision, cycles, result_path):
    """Return argv lists; never shell-expand caller input."""
    if revision == PIN:
        if lane != "wii":
            raise ValueError("Ibex is absent at the daemon pin; select candidate explicitly")
        return [
            ["cargo", "test", "--locked", "-p", "gr-curated-controllers", "--lib",
             "bluetooth_host_binding_extensions_outputs_and_battery_probe", "--",
             "--ignored", "--nocapture"],
        ]
    if revision != CANDIDATE:
        raise ValueError("unsupported upstream revision")
    family, target = TARGETS[lane]
    return [
        ["cargo", "run", "--locked", "-p", "xtask", "--", "acceptance",
         "--controller", family, "--realization", target,
         "--cycles", str(cycles), "--concurrency", "1", "--sdl",
         "--out", str(result_path)],
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("lane", choices=TARGETS)
    parser.add_argument("--checkout", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--revision", choices=("daemon", "candidate"), default="daemon")
    parser.add_argument("--cycles", type=int, choices=range(1, 11), default=1)
    args = parser.parse_args()
    if platform.system() != "Linux":
        parser.error("live native probes require Linux")
    checkout = args.checkout.resolve()
    out = args.output_dir.resolve()
    root = Path(__file__).resolve().parent.parent
    if out.is_relative_to(root) or out.is_relative_to(checkout):
        parser.error("keep host evidence outside both repositories")
    expected = PIN if args.revision == "daemon" else CANDIDATE
    actual = subprocess.check_output(
        ["git", "-C", str(checkout), "rev-parse", "HEAD"], text=True
    ).strip()
    if actual != expected:
        parser.error(f"checkout must be exactly {expected}")
    dirty = subprocess.check_output(
        ["git", "-C", str(checkout), "status", "--porcelain"], text=True
    )
    if dirty.strip():
        parser.error("upstream checkout must be clean")
    try:
        plan = commands(args.lane, actual, args.cycles, out / "native.json")
    except ValueError as error:
        parser.error(str(error))
    out.mkdir(parents=True, exist_ok=False)
    # These logs can contain transient device paths; keep them local.
    evidence = {
        "lane": args.lane,
        "upstream_revision": actual,
        "daemon_pin": actual == PIN,
        "kernel": platform.release(),
        "machine": platform.machine(),
        "target": TARGETS[args.lane][1],
        "command_exit_codes": [],
        "consumer_validated": False,
        "decision": "manual-review-required",
    }
    try:
        with (out / "probe.log").open("w", encoding="utf-8") as log:
            for command in plan:
                result = subprocess.run(
                    command, cwd=checkout, stdout=log, stderr=subprocess.STDOUT, check=False
                )
                evidence["command_exit_codes"].append(result.returncode)
                if result.returncode:
                    break
    finally:
        (out / "evidence.json").write_text(
            json.dumps(evidence, indent=2) + "\n", encoding="utf-8"
        )
    return int(any(evidence["command_exit_codes"]))


if __name__ == "__main__":
    raise SystemExit(main())
