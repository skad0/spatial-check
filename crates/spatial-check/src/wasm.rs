//! Zero-dependency raw WebAssembly ABI (`wasm32-unknown-unknown`) exposing `audit_json` & `diff_json`.
//!
//! Host protocol:
//! 1. Call `alloc(len)` -> `ptr`, write UTF-8 JSON bytes into `memory[ptr..ptr+len]`.
//! 2. Call `audit_json(ptr, len)` or `diff_json(ptr, len)` -> packed `u64 = (out_ptr << 32) | out_len`.
//! 3. Read UTF-8 JSON result from `memory[out_ptr..out_ptr+out_len]`.
//! 4. Call `dealloc(ptr, len)` and `dealloc(out_ptr, out_len)`.

use std::alloc::{Layout, alloc as std_alloc, dealloc as std_dealloc};
use std::slice;

use serde::Deserialize;

use crate::{AuditOptions, DiffOptions, SpatialSnapshot, audit, diff, validate_forbidden_text};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuditReq {
    #[serde(default)]
    snapshots: Vec<SpatialSnapshot>,
    #[serde(default)]
    options: AuditOptions,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiffReq {
    #[serde(default)]
    before: Vec<SpatialSnapshot>,
    #[serde(default)]
    after: Vec<SpatialSnapshot>,
    #[serde(default)]
    options: DiffOptions,
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let size = len.max(1);
    let layout = Layout::from_size_align(size, 1).expect("valid layout");
    // SAFETY: layout has non-zero size.
    unsafe { std_alloc(layout) }
}

#[unsafe(no_mangle)]
pub extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    let size = len.max(1);
    let layout = Layout::from_size_align(size, 1).expect("valid layout");
    // SAFETY: ptr was allocated by `alloc(len)` with alignment 1.
    unsafe { std_dealloc(ptr, layout) }
}

fn pack_string(s: String) -> u64 {
    let bytes = s.into_bytes();
    let len = bytes.len();
    let ptr = alloc(len);
    // SAFETY: `ptr` has at least `len` writable bytes.
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, len);
    }
    ((ptr as u64) << 32) | (len as u64)
}

fn read_utf8<'a>(ptr: *const u8, len: usize) -> Result<&'a str, String> {
    if ptr.is_null() || len == 0 {
        return Ok("{}");
    }
    // SAFETY: host wrote `len` valid bytes into `ptr` allocated via `alloc`.
    let slice = unsafe { slice::from_raw_parts(ptr, len) };
    std::str::from_utf8(slice).map_err(|e| format!("invalid UTF-8 input: {e}"))
}

#[unsafe(no_mangle)]
pub extern "C" fn audit_json(ptr: *const u8, len: usize) -> u64 {
    let out = match read_utf8(ptr, len).and_then(|s| {
        let req = serde_json::from_str::<AuditReq>(s).map_err(|e| format!("invalid audit JSON: {e}"))?;
        validate_forbidden_text(&req.options)?;
        Ok(req)
    }) {
        Ok(req) => {
            let report = audit(&req.snapshots, &req.options);
            serde_json::to_string(&report)
                .unwrap_or_else(|e| format!(r#"{{"ok":false,"error":"serialize failed: {e}"}}"#))
        }
        Err(msg) => serde_json::json!({ "ok": false, "error": msg }).to_string(),
    };
    pack_string(out)
}

#[unsafe(no_mangle)]
pub extern "C" fn diff_json(ptr: *const u8, len: usize) -> u64 {
    let out = match read_utf8(ptr, len).and_then(|s| {
        serde_json::from_str::<DiffReq>(s).map_err(|e| format!("invalid diff JSON: {e}"))
    }) {
        Ok(req) => {
            let report = diff(&req.before, &req.after, &req.options);
            serde_json::to_string(&report)
                .unwrap_or_else(|e| format!(r#"{{"ok":false,"error":"serialize failed: {e}"}}"#))
        }
        Err(msg) => serde_json::json!({ "ok": false, "error": msg }).to_string(),
    };
    pack_string(out)
}
