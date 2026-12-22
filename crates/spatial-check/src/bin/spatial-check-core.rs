//! Stdin→stdout JSON CLI runner for cross-language parity checks and scripts.
//!
//! Subcommands:
//! - `spatial-check-core audit` — reads `{ snapshots, options? }` on stdin, prints `SpatialReport`
//! - `spatial-check-core diff`  — reads `{ before, after, options? }` on stdin, prints `SpatialReport`
//! - `spatial-check-core replay <dir>` — replays a saved SHA-256 recording, prints `ReplayRecordingResult`

use std::env;
use std::io::{self, Read, Write};
use std::path::Path;
use std::process::ExitCode;

use serde::Deserialize;
use spatial_check::{
    AuditOptions, DiffOptions, SpatialSnapshot, audit, diff, replay_recording,
    validate_forbidden_text,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuditRequest {
    #[serde(default)]
    snapshots: Vec<SpatialSnapshot>,
    #[serde(default)]
    options: AuditOptions,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiffRequest {
    #[serde(default)]
    before: Vec<SpatialSnapshot>,
    #[serde(default)]
    after: Vec<SpatialSnapshot>,
    #[serde(default)]
    options: DiffOptions,
}

fn read_stdin() -> Result<String, String> {
    let mut buf = String::new();
    io::stdin()
        .read_to_string(&mut buf)
        .map_err(|e| format!("failed to read stdin: {e}"))?;
    Ok(buf)
}

fn write_json<T: serde::Serialize>(value: &T) -> Result<(), String> {
    let json =
        serde_json::to_string(value).map_err(|e| format!("failed to serialize output: {e}"))?;
    let mut stdout = io::stdout().lock();
    writeln!(stdout, "{json}").map_err(|e| format!("failed to write stdout: {e}"))?;
    Ok(())
}

fn run() -> Result<(), String> {
    let mut args = env::args().skip(1);
    let Some(cmd) = args.next() else {
        return Err("usage: spatial-check-core <audit|diff|replay <dir>>".to_string());
    };

    match cmd.as_str() {
        "audit" => {
            let input = read_stdin()?;
            let req: AuditRequest = serde_json::from_str(&input)
                .map_err(|e| format!("invalid audit request JSON: {e}"))?;
            validate_forbidden_text(&req.options)?;
            let report = audit(&req.snapshots, &req.options);
            write_json(&report)
        }
        "diff" => {
            let input = read_stdin()?;
            let req: DiffRequest = serde_json::from_str(&input)
                .map_err(|e| format!("invalid diff request JSON: {e}"))?;
            let report = diff(&req.before, &req.after, &req.options);
            write_json(&report)
        }
        "replay" => {
            let Some(dir) = args.next() else {
                return Err("usage: spatial-check-core replay <dir>".to_string());
            };
            let result = replay_recording(Path::new(&dir))
                .map_err(|e| format!("replay failed: {e}"))?;
            write_json(&result)
        }
        other => Err(format!(
            "unknown subcommand `{other}` (expected `audit`, `diff`, or `replay`)"
        )),
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            let _ = writeln!(io::stderr(), "spatial-check-core error: {err}");
            ExitCode::FAILURE
        }
    }
}
