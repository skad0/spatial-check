//! SHA-256 content-addressed state & multi-step journey recordings with symlink-safe atomic writes.
//!
//! Directory layout:
//! - `blobs/<sha256>` — deduplicated UTF-8 JSON for each [`SpatialSnapshot`]
//! - `journey.json`   — [`RecordedJourneyManifest`] referencing verified blob hashes

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::audit::{audit, validate_forbidden_text};
use crate::diff::{DIFF_KINDS, diff};
use crate::model::{AuditOptions, DiffOptions, Finding, FindingKind, RuleFilter, Severity, SpatialSnapshot};

const MANIFEST_VERSION: u32 = 1;
const MANIFEST_FILE: &str = "journey.json";
const BLOBS_SUBDIR: &str = "blobs";

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Structured error type for recording save and replay operations.
#[derive(Debug)]
pub enum RecordingError {
    InvalidInput(String),
    InvalidBlobHash(String),
    SymlinkRejected(PathBuf),
    IntegrityMismatch { expected: String, actual: String },
    Io { path: PathBuf, source: io::Error },
    Json { context: String, source: serde_json::Error },
}

impl fmt::Display for RecordingError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidInput(msg) => write!(f, "Invalid recording input: {msg}"),
            Self::InvalidBlobHash(hash) => write!(
                f,
                "Invalid SHA-256 blob identifier (possible path traversal): `{hash}`"
            ),
            Self::SymlinkRejected(path) => {
                write!(f, "Refusing to follow symlink at `{}`", path.display())
            }
            Self::IntegrityMismatch { expected, actual } => write!(
                f,
                "Blob integrity mismatch for `{expected}`: actual SHA-256 is `{actual}`"
            ),
            Self::Io { path, source } => {
                write!(f, "I/O error at `{}`: {source}", path.display())
            }
            Self::Json { context, source } => {
                write!(f, "JSON error ({context}): {source}")
            }
        }
    }
}

impl std::error::Error for RecordingError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io { source, .. } => Some(source),
            Self::Json { source, .. } => Some(source),
            _ => None,
        }
    }
}

/// A single captured UI state inside a recorded journey.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedStep {
    pub name: String,
    pub snapshots: Vec<SpatialSnapshot>,
    #[serde(default)]
    pub expected_findings: Vec<Finding>,
}

/// Full in-memory journey bundle passed to [`save_recording`].
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedJourney {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub audit_options: AuditOptions,
    pub steps: Vec<RecordedStep>,
}

/// A failure observed live that snapshots cannot reproduce (semantic assertion, action).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedFailure {
    pub kind: String,
    pub message: String,
}

/// On-disk step entry referencing content-addressed snapshot blobs.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedStepManifest {
    pub name: String,
    #[serde(rename = "snapshotHashes", alias = "snapshotBlobs")]
    pub snapshot_blobs: Vec<String>,
    #[serde(default)]
    pub expected_findings: Vec<Finding>,
    /// Compare with the previous step using [`diff`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub diff_from_prev: bool,
    /// Replaces the manifest's options for this step.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rules: Option<AuditOptions>,
    /// Diff kinds to check; all when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diff_rules: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub failures: Vec<RecordedFailure>,
}

/// On-disk `journey.json` manifest (unified v1 schema shared with JS).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedJourneyManifest {
    #[serde(rename = "schemaVersion", alias = "version")]
    pub version: u32,
    #[serde(rename = "name", alias = "id")]
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, rename = "rules", alias = "auditOptions")]
    pub audit_options: AuditOptions,
    pub steps: Vec<RecordedStepManifest>,
}

/// Summary returned by [`save_recording`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveRecordingResult {
    pub dir: String,
    pub blob_count: usize,
    pub step_count: usize,
}

/// Per-step verification summary returned inside [`ReplayRecordingResult`].
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepReplayResult {
    pub name: String,
    pub passed: bool,
    pub expected_count: usize,
    pub actual_count: usize,
    pub actual_findings: Vec<Finding>,
    pub mismatches: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub diff_findings: Vec<Finding>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub failures: Vec<RecordedFailure>,
}

/// Full offline replay result returned by [`replay_recording`].
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayRecordingResult {
    pub id: String,
    pub passed: bool,
    pub steps: Vec<StepReplayResult>,
}

/// Lowercase hexadecimal SHA-256 digest of `bytes`.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        use fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

/// Persist a single-state or multi-step journey with deduplicated `blobs/<sha256>`
/// and symlink-safe atomic writes.
pub fn save_recording(
    dir: &Path,
    journey: &RecordedJourney,
) -> Result<SaveRecordingResult, RecordingError> {
    if journey.id.trim().is_empty() {
        return Err(RecordingError::InvalidInput(
            "recording id must not be empty".to_string(),
        ));
    }

    ensure_not_symlink(dir)?;
    let blobs_dir = dir.join(BLOBS_SUBDIR);
    ensure_not_symlink(&blobs_dir)?;

    fs::create_dir_all(&blobs_dir).map_err(|source| RecordingError::Io {
        path: blobs_dir.clone(),
        source,
    })?;
    // Re-check after creation in case of a pre-existing symlink race.
    ensure_not_symlink(dir)?;
    ensure_not_symlink(&blobs_dir)?;

    let mut written_blobs: BTreeSet<String> = BTreeSet::new();
    let mut step_manifests = Vec::with_capacity(journey.steps.len());

    for step in &journey.steps {
        let mut snapshot_blobs = Vec::with_capacity(step.snapshots.len());
        for snapshot in &step.snapshots {
            let json = serde_json::to_string_pretty(snapshot).map_err(|source| {
                RecordingError::Json {
                    context: format!("serializing snapshot in step `{}`", step.name),
                    source,
                }
            })?;
            let sha = write_blob_atomic(&blobs_dir, &json)?;
            written_blobs.insert(sha.clone());
            snapshot_blobs.push(sha);
        }

        step_manifests.push(RecordedStepManifest {
            name: step.name.clone(),
            snapshot_blobs,
            expected_findings: step.expected_findings.clone(),
            diff_from_prev: false,
            rules: None,
            diff_rules: None,
            failures: Vec::new(),
        });
    }

    let manifest = RecordedJourneyManifest {
        version: MANIFEST_VERSION,
        id: journey.id.clone(),
        description: journey.description.clone(),
        audit_options: journey.audit_options.clone(),
        steps: step_manifests,
    };

    let manifest_json =
        serde_json::to_string_pretty(&manifest).map_err(|source| RecordingError::Json {
            context: "serializing journey.json".to_string(),
            source,
        })?;
    atomic_write_no_symlink(&dir.join(MANIFEST_FILE), manifest_json.as_bytes())?;

    Ok(SaveRecordingResult {
        dir: dir.to_string_lossy().into_owned(),
        blob_count: written_blobs.len(),
        step_count: journey.steps.len(),
    })
}

/// Replay a saved journey offline, verifying every blob hash and comparing `audit()` output
/// against each step's `expectedFindings`.
pub fn replay_recording(dir: &Path) -> Result<ReplayRecordingResult, RecordingError> {
    ensure_not_symlink(dir)?;
    let manifest_path = dir.join(MANIFEST_FILE);
    let raw = read_regular_file_string(&manifest_path)?;
    let manifest: RecordedJourneyManifest =
        serde_json::from_str(&raw).map_err(|source| RecordingError::Json {
            context: format!("parsing {}", manifest_path.display()),
            source,
        })?;

    let blobs_dir = dir.join(BLOBS_SUBDIR);
    ensure_not_symlink(&blobs_dir)?;

    let mut step_results = Vec::with_capacity(manifest.steps.len());
    let mut previous: Option<Vec<SpatialSnapshot>> = None;
    for step in &manifest.steps {
        let mut snapshots = Vec::with_capacity(step.snapshot_blobs.len());
        for sha in &step.snapshot_blobs {
            let content = read_verified_blob(&blobs_dir, sha)?;
            let snap: SpatialSnapshot =
                serde_json::from_str(&content).map_err(|source| RecordingError::Json {
                    context: format!("parsing snapshot blob `{sha}` in step `{}`", step.name),
                    source,
                })?;
            snapshots.push(snap);
        }

        let options = step.rules.as_ref().unwrap_or(&manifest.audit_options);
        validate_forbidden_text(options).map_err(RecordingError::InvalidInput)?;
        let report = audit(&snapshots, options);
        let mismatches = diff_expected_findings(&step.expected_findings, &report.findings);
        let diff_findings = match &previous {
            Some(before) if step.diff_from_prev => {
                diff(before, &snapshots, &diff_options(options, step.diff_rules.as_ref())).findings
            }
            _ => Vec::new(),
        };
        let diff_ok = !diff_findings.iter().any(|f| f.severity == Severity::Error);
        let passed = mismatches.is_empty() && diff_ok && step.failures.is_empty();
        previous = Some(snapshots);

        step_results.push(StepReplayResult {
            name: step.name.clone(),
            passed,
            expected_count: step.expected_findings.len(),
            actual_count: report.findings.len(),
            actual_findings: report.findings,
            mismatches,
            diff_findings,
            failures: step.failures.clone(),
        });
    }

    let passed = step_results.iter().all(|s| s.passed);
    Ok(ReplayRecordingResult {
        id: manifest.id,
        passed,
        steps: step_results,
    })
}

/// Carry a step's audit thresholds over to its diff.
fn diff_options(audit: &AuditOptions, kinds: Option<&Vec<String>>) -> DiffOptions {
    DiffOptions {
        noise_floor_px: audit.noise_floor_px,
        overlap_floor_px: audit.overlap_floor_px,
        clip_tol_px: audit.clip_tol_px,
        overflow_tol_px: audit.tolerance_px,
        peer_asymmetry_px: audit.peer_asymmetry_px,
        hidden_text_px: audit.hidden_text_px,
        ignore_ids: audit.ignore_ids.clone(),
        ignore_selectors: audit.ignore_selectors.clone(),
        rules: kinds.map(|k| RuleFilter::select(k, &DIFF_KINDS, audit.rules.as_ref())).or_else(|| audit.rules.clone()),
        ..DiffOptions::default()
    }
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
struct FindingSignature {
    viewport_id: String,
    kind: FindingKind,
    severity: Severity,
    node_id: String,
    secondary_node_id: Option<String>,
}

impl FindingSignature {
    fn from_finding(f: &Finding) -> Self {
        Self {
            viewport_id: f.viewport_id.clone(),
            kind: f.kind,
            severity: f.severity,
            node_id: f.node_id.clone(),
            secondary_node_id: f.secondary_node_id.clone(),
        }
    }

    fn describe(&self) -> String {
        match &self.secondary_node_id {
            Some(sec) => format!(
                "{} [{}] {} -> {}",
                self.kind.as_str(),
                self.viewport_id,
                self.node_id,
                sec
            ),
            None => format!(
                "{} [{}] {}",
                self.kind.as_str(),
                self.viewport_id,
                self.node_id
            ),
        }
    }
}

fn diff_expected_findings(expected: &[Finding], actual: &[Finding]) -> Vec<String> {
    let mut exp_counts: BTreeMap<FindingSignature, usize> = BTreeMap::new();
    for f in expected {
        *exp_counts
            .entry(FindingSignature::from_finding(f))
            .or_insert(0) += 1;
    }

    let mut act_counts: BTreeMap<FindingSignature, usize> = BTreeMap::new();
    // An empty list means no errors are expected; warnings may appear.
    for f in actual.iter().filter(|f| !expected.is_empty() || f.severity == Severity::Error) {
        *act_counts
            .entry(FindingSignature::from_finding(f))
            .or_insert(0) += 1;
    }

    let mut mismatches = Vec::new();
    for (sig, &exp_n) in &exp_counts {
        let act_n = act_counts.get(sig).copied().unwrap_or(0);
        if act_n < exp_n {
            mismatches.push(format!(
                "missing expected finding ({}×): {}",
                exp_n - act_n,
                sig.describe()
            ));
        }
    }
    for (sig, &act_n) in &act_counts {
        let exp_n = exp_counts.get(sig).copied().unwrap_or(0);
        if act_n > exp_n {
            mismatches.push(format!(
                "unexpected finding ({}×): {}",
                act_n - exp_n,
                sig.describe()
            ));
        }
    }
    mismatches
}

fn is_valid_sha256_hex(sha: &str) -> bool {
    sha.len() == 64 && sha.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn ensure_not_symlink(path: &Path) -> Result<(), RecordingError> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                Err(RecordingError::SymlinkRejected(path.to_path_buf()))
            } else {
                Ok(())
            }
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(source) => Err(RecordingError::Io {
            path: path.to_path_buf(),
            source,
        }),
    }
}

fn read_regular_file_string(path: &Path) -> Result<String, RecordingError> {
    let meta = fs::symlink_metadata(path).map_err(|source| RecordingError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    if meta.file_type().is_symlink() {
        return Err(RecordingError::SymlinkRejected(path.to_path_buf()));
    }
    fs::read_to_string(path).map_err(|source| RecordingError::Io {
        path: path.to_path_buf(),
        source,
    })
}

fn write_blob_atomic(blobs_dir: &Path, content: &str) -> Result<String, RecordingError> {
    let sha = sha256_hex(content.as_bytes());
    let target = blobs_dir.join(format!("{sha}.json"));
    ensure_not_symlink(&target)?;
    if let Ok(existing) = fs::read_to_string(&target)
        && sha256_hex(existing.as_bytes()) == sha
    {
        return Ok(sha);
    }
    atomic_write_no_symlink(&target, content.as_bytes())?;
    Ok(sha)
}

fn read_verified_blob(blobs_dir: &Path, sha: &str) -> Result<String, RecordingError> {
    if !is_valid_sha256_hex(sha) {
        return Err(RecordingError::InvalidBlobHash(sha.to_string()));
    }
    let json_path = blobs_dir.join(format!("{sha}.json"));
    let legacy_path = blobs_dir.join(sha);
    let path = if fs::symlink_metadata(&json_path).is_ok() {
        json_path
    } else {
        legacy_path
    };
    let content = read_regular_file_string(&path)?;
    let actual = sha256_hex(content.as_bytes());
    if actual != sha {
        return Err(RecordingError::IntegrityMismatch {
            expected: sha.to_string(),
            actual,
        });
    }
    Ok(content)
}

/// Write `bytes` to a unique sibling temp file and atomically rename over `target`,
/// refusing symlinks on both parent directory and target path.
fn atomic_write_no_symlink(target: &Path, bytes: &[u8]) -> Result<(), RecordingError> {
    ensure_not_symlink(target)?;
    let parent = target.parent().ok_or_else(|| {
        RecordingError::InvalidInput(format!("target `{}` has no parent dir", target.display()))
    })?;
    ensure_not_symlink(parent)?;

    let pid = std::process::id();
    let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let tmp_path = parent.join(format!(".spatial-tmp-{pid}-{seq}-{file_name}"));

    let write_res = (|| -> Result<(), io::Error> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(source) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(RecordingError::Io {
            path: tmp_path,
            source,
        });
    }

    // Re-check right before rename to close any symlink swap window.
    if let Err(err) = ensure_not_symlink(target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    if let Err(source) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(RecordingError::Io {
            path: target.to_path_buf(),
            source,
        });
    }

    Ok(())
}
