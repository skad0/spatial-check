use std::fs;
use std::io::Write;
use std::process::{Command, Stdio};

use spatial_check::{
    AuditOptions, DiffOptions, FindingKind, RecordedJourney, RecordedStep, RecordingError, Rect,
    ReportMode, Severity, SpatialNode, SpatialReport, SpatialSnapshot, audit, diff,
    replay_recording, save_recording,
};
use tempfile::TempDir;

fn leaf(id: &str, parent: Option<&str>, rect: Rect) -> SpatialNode {
    SpatialNode {
        id: id.to_string(),
        parent_id: parent.map(String::from),
        tag: "div".to_string(),
        rect,
        is_leaf: true,
        ..Default::default()
    }
}

fn container(id: &str, parent: Option<&str>, rect: Rect, overflow: &str) -> SpatialNode {
    SpatialNode {
        id: id.to_string(),
        parent_id: parent.map(String::from),
        tag: "div".to_string(),
        rect,
        overflow: overflow.to_string(),
        overflow_x: overflow.to_string(),
        overflow_y: overflow.to_string(),
        client_width: rect.w,
        scroll_width: rect.w,
        client_height: rect.h,
        scroll_height: rect.h,
        is_leaf: false,
        ..Default::default()
    }
}

fn snap(vp_id: &str, width: f64, height: f64, nodes: Vec<SpatialNode>) -> SpatialSnapshot {
    SpatialSnapshot {
        viewport_id: vp_id.to_string(),
        viewport_width_px: width,
        viewport_height_px: height,
        url: "http://127.0.0.1:3000/test".to_string(),
        nodes,
        ..Default::default()
    }
}

#[test]
fn canonical_interface_json_round_trip_and_rect_math() {
    let raw = r#"{
      "viewportId": "mobile-390",
      "viewportWidthPx": 390,
      "viewportHeightPx": 844,
      "url": "http://127.0.0.1:3000/checkout",
      "nodes": [
        {
          "id": "[data-testid=\"hero-title\"]",
          "parentId": "[data-testid=\"hero-section\"]",
          "tag": "h1",
          "role": "heading",
          "label": "Hero title",
          "rect": { "x": 24, "y": 80, "w": 342, "h": 48 },
          "display": "block",
          "position": "static",
          "overflow": "visible",
          "overflowX": "visible",
          "overflowY": "visible",
          "scrollWidth": 342,
          "clientWidth": 342,
          "scrollHeight": 48,
          "clientHeight": 48,
          "isLeaf": true,
          "isInteractive": false,
          "isPopover": false,
          "isFloating": false,
          "ignored": false,
          "peerGroup": null,
          "gridRow": 1,
          "gridCol": 1,
          "gridRowTrackPx": null,
          "textSnippet": "Hero title"
        }
      ]
    }"#;

    let parsed: SpatialSnapshot = serde_json::from_str(raw).expect("valid INTERFACE.md JSON");
    assert_eq!(parsed.viewport_id, "mobile-390");
    assert_eq!(parsed.nodes.len(), 1);
    let r = parsed.nodes[0].rect;
    assert_eq!(r.right(), 366.0);
    assert_eq!(r.bottom(), 128.0);
    assert_eq!(r.center_x(), 195.0);
    assert_eq!(r.center_y(), 104.0);

    let other = Rect::new(300.0, 100.0, 100.0, 40.0);
    assert_eq!(r.overlap_xy(other), (66.0, 28.0));
    assert_eq!(r.intersection_area(other), 66.0 * 28.0);

    // Partial node JSON deserializes cleanly using #[serde(default)].
    let partial: SpatialNode =
        serde_json::from_str(r#"{"id":"btn","rect":{"x":1,"y":2,"w":10,"h":20}}"#)
            .expect("partial JSON should deserialize");
    assert_eq!(partial.overflow, "visible");
    assert!(!partial.is_leaf);

    // Report serializes camelCase & SCREAMING_SNAKE_CASE.
    let report = audit(&[parsed], &AuditOptions::default());
    assert!(report.ok);
    let val = serde_json::to_value(&report).expect("serialize report");
    assert_eq!(val["mode"], "audit");
    assert_eq!(val["viewportsChecked"][0], "mobile-390");
    assert!(val.get("durationMs").is_some());
}

#[test]
fn audit_detects_horizontal_overflow_and_respects_ignore() {
    let mut ignored = leaf("ignored-banner", Some("root"), Rect::new(350.0, 0.0, 200.0, 40.0));
    ignored.ignored = true;

    let snapshot = snap(
        "mobile-390",
        390.0,
        844.0,
        vec![
            leaf("ok-title", Some("root"), Rect::new(16.0, 20.0, 358.0, 40.0)),
            leaf("wide-card", Some("root"), Rect::new(24.0, 80.0, 410.0, 120.0)),
            leaf("offscreen-left", Some("root"), Rect::new(-18.0, 220.0, 120.0, 40.0)),
            ignored,
            leaf("selector-ignored", Some("root"), Rect::new(380.0, 280.0, 100.0, 40.0)),
        ],
    );

    let opts = AuditOptions {
        ignore_selectors: vec!["selector-ignored".to_string()],
        ..Default::default()
    };
    let report = audit(&[snapshot], &opts);
    assert!(!report.ok);
    assert_eq!(report.findings.len(), 2);
    assert!(report.findings.iter().all(|f| f.kind == FindingKind::HorizontalOverflow));
    assert_eq!(report.findings[0].node_id, "offscreen-left");
    assert_eq!(report.findings[1].node_id, "wide-card");
}

#[test]
fn audit_detects_unintended_overlap_only_on_non_floating_sibling_leaves() {
    let mut floating = leaf("badge", Some("card"), Rect::new(20.0, 20.0, 40.0, 20.0));
    floating.is_floating = true;

    let snapshot = snap(
        "desktop-1280",
        1280.0,
        800.0,
        vec![
            container("card", None, Rect::new(0.0, 0.0, 400.0, 200.0), "visible"),
            leaf("title", Some("card"), Rect::new(16.0, 16.0, 200.0, 40.0)),
            leaf("subtitle", Some("card"), Rect::new(16.0, 40.0, 180.0, 30.0)),
            // Barely touching (1.5px <= 2.0px overlap_floor_px) -> ignored.
            leaf("caption", Some("card"), Rect::new(16.0, 68.5, 180.0, 20.0)),
            floating,
            // Different parent -> never flagged as sibling overlap.
            leaf("other-parent", Some("sidebar"), Rect::new(16.0, 16.0, 100.0, 40.0)),
        ],
    );

    let report = audit(&[snapshot], &AuditOptions::default());
    assert!(!report.ok);
    assert_eq!(report.findings.len(), 1);
    let f = &report.findings[0];
    assert_eq!(f.kind, FindingKind::UnintendedOverlap);
    assert_eq!(f.node_id, "subtitle");
    assert_eq!(f.secondary_node_id.as_deref(), Some("title"));
}

#[test]
fn audit_detects_narrow_toolbar_container_clip_and_child_clip() {
    let mut toolbar = container("toolbar", None, Rect::new(0.0, 0.0, 240.0, 44.0), "hidden");
    toolbar.client_width = 240.0;
    toolbar.scroll_width = 320.0;

    let mut scrollable = container("scroll-list", None, Rect::new(0.0, 80.0, 240.0, 100.0), "auto");
    scrollable.client_height = 100.0;
    scrollable.scroll_height = 400.0;

    let child_clipped = leaf("save-btn", Some("toolbar"), Rect::new(210.0, 6.0, 80.0, 32.0));

    let snapshot = snap(
        "desktop-1280",
        1280.0,
        800.0,
        vec![toolbar, scrollable, child_clipped],
    );

    let report = audit(&[snapshot], &AuditOptions::default());
    assert!(!report.ok);
    // The clipped child explains the container's scroll overflow, so it is one finding, as in JS.
    assert_eq!(report.findings.len(), 1);
    assert_eq!(report.findings[0].kind, FindingKind::ContainerClip);
    assert!(report
        .findings
        .iter()
        .any(|f| f.node_id == "toolbar" && f.secondary_node_id.as_deref() == Some("save-btn")));
}

#[test]
fn audit_detects_popover_clip_by_viewport_and_ancestor_and_handles_cycles() {
    let clipped_card = container("card", None, Rect::new(100.0, 100.0, 200.0, 80.0), "hidden");
    let inner_wrap = container("wrap", Some("card"), Rect::new(100.0, 100.0, 200.0, 80.0), "visible");

    let mut menu = leaf("dropdown-menu", Some("wrap"), Rect::new(220.0, 140.0, 160.0, 120.0));
    menu.is_popover = true;
    menu.is_floating = true;
    // Viewport rect extends past 390px viewport right edge by 30px.
    menu.viewport_rect = Some(Rect::new(260.0, 140.0, 160.0, 120.0));

    // Malformed cycle in parentId must not infinite-loop.
    let mut cyc_a = container("cyc-a", Some("cyc-b"), Rect::new(0.0, 0.0, 100.0, 100.0), "visible");
    cyc_a.is_popover = true;
    let cyc_b = container("cyc-b", Some("cyc-a"), Rect::new(0.0, 0.0, 100.0, 100.0), "visible");

    let snapshot = snap(
        "mobile-390",
        390.0,
        844.0,
        vec![clipped_card, inner_wrap, menu, cyc_a, cyc_b],
    );

    let report = audit(&[snapshot], &AuditOptions::default());
    assert!(!report.ok);
    let popover_findings: Vec<_> = report
        .findings
        .iter()
        .filter(|f| f.kind == FindingKind::PopoverClip)
        .collect();
    assert_eq!(popover_findings.len(), 2);
    assert!(popover_findings
        .iter()
        .any(|f| f.node_id == "dropdown-menu" && f.secondary_node_id.is_none()));
    assert!(popover_findings
        .iter()
        .any(|f| f.node_id == "dropdown-menu" && f.secondary_node_id.as_deref() == Some("card")));
}

#[test]
fn audit_detects_grid_row_crush_peer_asymmetry_target_size_and_forbidden_text() {
    let mut crushed = leaf("grid-heading", Some("grid"), Rect::new(0.0, 0.0, 300.0, 112.0));
    crushed.grid_row = Some(1);
    crushed.grid_col = Some(1);
    crushed.grid_row_track_px = Some(80.0);

    let mut card_a = leaf("card-a", Some("cards"), Rect::new(0.0, 160.0, 200.0, 260.0));
    card_a.peer_group = Some("pricing-cards".to_string());
    let mut card_b = leaf("card-b", Some("cards"), Rect::new(220.0, 164.0, 200.0, 200.0));
    card_b.peer_group = Some("pricing-cards".to_string());
    // Different horizontal band (y = 500 vs 160) -> must NOT compare against row 1!
    let mut card_row2 = leaf("card-c", Some("cards"), Rect::new(0.0, 500.0, 200.0, 120.0));
    card_row2.peer_group = Some("pricing-cards".to_string());

    let mut tiny_btn = leaf("icon-btn", Some("bar"), Rect::new(10.0, 700.0, 18.0, 18.0));
    tiny_btn.is_interactive = true;

    let mut leak = leaf("debug-label", Some("bar"), Rect::new(50.0, 700.0, 140.0, 28.0));
    leak.text_snippet = Some("Inspecting comp-hero-99 {{missing}}".to_string());

    let snapshot = snap(
        "desktop-1280",
        1280.0,
        800.0,
        vec![crushed, card_a, card_b, card_row2, tiny_btn, leak],
    );

    let opts = AuditOptions {
        min_target_px: Some(24.0),
        forbidden_text: vec![r"\bcomp-[a-z0-9-]+\b".to_string(), "[invalid(".to_string()],
        ..Default::default()
    };

    let report = audit(&[snapshot], &opts);
    assert!(!report.ok);
    let kinds: Vec<FindingKind> = report.findings.iter().map(|f| f.kind).collect();
    assert!(kinds.contains(&FindingKind::GridRowCrush));
    assert!(kinds.contains(&FindingKind::PeerAsymmetry));
    assert!(kinds.contains(&FindingKind::TargetTooSmall));
    assert!(kinds.contains(&FindingKind::ForbiddenText));
    assert_eq!(kinds.len(), 4);
}

#[test]
fn audit_output_is_deterministic_regardless_of_node_order() {
    let nodes_a = vec![
        leaf("z-node", Some("p"), Rect::new(350.0, 10.0, 100.0, 40.0)),
        leaf("a-node", Some("p"), Rect::new(360.0, 20.0, 100.0, 40.0)),
    ];
    let mut nodes_b = nodes_a.clone();
    nodes_b.reverse();

    let r1 = audit(&[snap("m", 390.0, 844.0, nodes_a)], &AuditOptions::default());
    let r2 = audit(&[snap("m", 390.0, 844.0, nodes_b)], &AuditOptions::default());
    assert_eq!(r1.findings, r2.findings);
}

#[test]
fn diff_detects_all_new_regressions_and_ignores_preexisting_issues() {
    let mut grid_b = leaf("grid-title", Some("grid"), Rect::new(0.0, 0.0, 300.0, 76.0));
    grid_b.grid_row = Some(1);
    grid_b.grid_col = Some(1);
    grid_b.grid_row_track_px = Some(80.0);

    let mut grid_a = grid_b.clone();
    grid_a.rect.h = 120.0;

    let mut peer1_b = leaf("p1", Some("peers"), Rect::new(0.0, 400.0, 180.0, 200.0));
    peer1_b.peer_group = Some("cards".to_string());
    let mut peer2_b = leaf("p2", Some("peers"), Rect::new(200.0, 400.0, 180.0, 200.0));
    peer2_b.peer_group = Some("cards".to_string());

    let mut peer1_a = peer1_b.clone();
    peer1_a.rect.h = 260.0;
    let peer2_a = peer2_b.clone();

    let mut tb_b = container("toolbar", None, Rect::new(0.0, 700.0, 300.0, 40.0), "hidden");
    tb_b.client_width = 300.0;
    tb_b.scroll_width = 300.0;
    let mut tb_a = tb_b.clone();
    tb_a.scroll_width = 360.0;

    // Pre-existing overlap that must NOT be reported as a new diff regression.
    let pre_a = leaf("pre-a", Some("legacy"), Rect::new(0.0, 800.0, 100.0, 40.0));
    let pre_b = leaf("pre-b", Some("legacy"), Rect::new(50.0, 810.0, 100.0, 40.0));

    let before = vec![
        snap(
            "desktop-1280",
            1280.0,
            900.0,
            vec![
                // Overlap pair: h1 (bottom=88) and sub (y=104), 16px gap
                leaf("h1", Some("hero"), Rect::new(64.0, 40.0, 400.0, 48.0)),
                leaf("sub", Some("hero"), Rect::new(64.0, 104.0, 400.0, 28.0)),
                // Gap collapse + alignment drift pair: cta1 (bottom=240) and cta2 (y=264), 24px gap, left-aligned at 64
                leaf("cta1", Some("actions"), Rect::new(64.0, 200.0, 160.0, 40.0)),
                leaf("cta2", Some("actions"), Rect::new(64.0, 264.0, 160.0, 40.0)),
                grid_b,
                peer1_b,
                peer2_b,
                tb_b,
                pre_a.clone(),
                pre_b.clone(),
            ],
        ),
        snap(
            "mobile-390",
            390.0,
            844.0,
            vec![leaf("mobile-h1", Some("hero"), Rect::new(16.0, 24.0, 358.0, 48.0))],
        ),
    ];

    let after = vec![
        snap(
            "desktop-1280",
            1280.0,
            900.0,
            vec![
                // h1 grew to h=84 (bottom=124), overlapping sub by 20px!
                leaf("h1", Some("hero"), Rect::new(64.0, 40.0, 400.0, 84.0)),
                leaf("sub", Some("hero"), Rect::new(64.0, 104.0, 400.0, 28.0)),
                // cta2 moved up (gap 24 -> 6, >=50% collapse) AND shifted right by 18px (alignment drift)!
                leaf("cta1", Some("actions"), Rect::new(64.0, 200.0, 160.0, 40.0)),
                leaf("cta2", Some("actions"), Rect::new(82.0, 246.0, 160.0, 40.0)),
                grid_a,
                peer1_a,
                peer2_a,
                tb_a,
                pre_a,
                pre_b,
            ],
        ),
        snap(
            "mobile-390",
            390.0,
            844.0,
            // Now overflows 390px viewport by 46px!
            vec![leaf("mobile-h1", Some("hero"), Rect::new(16.0, 24.0, 420.0, 72.0))],
        ),
    ];

    let report = diff(&before, &after, &DiffOptions::default());
    assert!(!report.ok);
    assert_eq!(report.mode, ReportMode::Diff);

    let kinds: Vec<FindingKind> = report.findings.iter().map(|f| f.kind).collect();
    assert!(kinds.contains(&FindingKind::Overlap), "expected OVERLAP: {report:#?}");
    assert!(kinds.contains(&FindingKind::GapCollapse), "expected GAP_COLLAPSE: {report:#?}");
    assert!(kinds.contains(&FindingKind::AlignmentDrift), "expected ALIGNMENT_DRIFT: {report:#?}");
    assert!(kinds.contains(&FindingKind::ContainerClip), "expected CONTAINER_CLIP: {report:#?}");
    assert!(kinds.contains(&FindingKind::GridRowCrush), "expected GRID_ROW_CRUSH: {report:#?}");
    assert!(kinds.contains(&FindingKind::PeerAsymmetry), "expected PEER_ASYMMETRY: {report:#?}");
    assert!(kinds.contains(&FindingKind::BreakpointOverflow), "expected BREAKPOINT_OVERFLOW: {report:#?}");

    // Ensure pre-existing overlap was NOT reported.
    assert!(!report
        .findings
        .iter()
        .any(|f| f.node_id == "pre-a" || f.secondary_node_id.as_deref() == Some("pre-b")));
}

#[test]
fn diff_coincidental_alignment_negative_case_emits_zero_findings() {
    let before = vec![snap(
        "desktop-1280",
        1280.0,
        1600.0,
        vec![
            container("hero", None, Rect::new(0.0, 0.0, 1280.0, 500.0), "visible"),
            leaf("hero-title", Some("hero"), Rect::new(64.0, 40.0, 400.0, 48.0)),
            // Far away sibling in same parent (> 64px distance, no grid row/col)
            leaf("hero-footnote", Some("hero"), Rect::new(64.0, 400.0, 300.0, 24.0)),
            container("footer", None, Rect::new(0.0, 1200.0, 1280.0, 200.0), "visible"),
            // Coincidentally shares x = 64.0 in a completely separate section!
            leaf("footer-logo", Some("footer"), Rect::new(64.0, 1240.0, 120.0, 32.0)),
        ],
    )];

    let after = vec![snap(
        "desktop-1280",
        1280.0,
        1600.0,
        vec![
            container("hero", None, Rect::new(0.0, 0.0, 1280.0, 500.0), "visible"),
            // Shifted hero-title right by 36px — neither footer-logo nor distant hero-footnote should fire!
            leaf("hero-title", Some("hero"), Rect::new(100.0, 40.0, 400.0, 48.0)),
            leaf("hero-footnote", Some("hero"), Rect::new(64.0, 400.0, 300.0, 24.0)),
            container("footer", None, Rect::new(0.0, 1200.0, 1280.0, 200.0), "visible"),
            leaf("footer-logo", Some("footer"), Rect::new(64.0, 1240.0, 120.0, 32.0)),
        ],
    )];

    let report = diff(&before, &after, &DiffOptions::default());
    assert!(report.ok, "coincidental alignment should produce 0 findings, got: {report:#?}");
    assert!(report.findings.is_empty());
}

#[test]
fn diff_matches_viewports_by_closest_width_when_ids_differ() {
    let before = vec![
        snap("bp-a", 1280.0, 800.0, vec![leaf("box", Some("p"), Rect::new(10.0, 10.0, 300.0, 40.0))]),
        snap("bp-b", 390.0, 844.0, vec![leaf("box", Some("p"), Rect::new(10.0, 10.0, 300.0, 40.0))]),
    ];
    let after = vec![snap(
        "mobile-renamed",
        392.0,
        844.0,
        vec![leaf("box", Some("p"), Rect::new(10.0, 10.0, 420.0, 40.0))],
    )];

    let report = diff(&before, &after, &DiffOptions::default());
    assert!(!report.ok);
    assert_eq!(report.findings.len(), 1);
    assert_eq!(report.findings[0].kind, FindingKind::BreakpointOverflow);
}

#[test]
fn recordings_save_deduplicate_and_replay_multistep_journey() {
    let tmp = TempDir::new().expect("tempdir");
    let rec_dir = tmp.path().join("checkout-journey");

    let idle_snap = snap(
        "mobile-390",
        390.0,
        844.0,
        vec![leaf("hero", Some("page"), Rect::new(16.0, 16.0, 358.0, 48.0))],
    );

    let mut menu = leaf("menu", Some("page"), Rect::new(260.0, 100.0, 180.0, 160.0));
    menu.is_popover = true;
    menu.is_floating = true;
    let menu_snap = snap("mobile-390", 390.0, 844.0, vec![menu]);

    let menu_findings = audit(std::slice::from_ref(&menu_snap), &AuditOptions::default()).findings;
    assert!(!menu_findings.is_empty());

    let journey = RecordedJourney {
        id: "checkout-flow".to_string(),
        description: Some("Idle -> open menu -> return to idle (dedup blob)".to_string()),
        audit_options: AuditOptions::default(),
        steps: vec![
            RecordedStep {
                name: "idle".to_string(),
                snapshots: vec![idle_snap.clone()],
                expected_findings: vec![],
            },
            RecordedStep {
                name: "menu-open".to_string(),
                snapshots: vec![menu_snap],
                expected_findings: menu_findings,
            },
            RecordedStep {
                name: "closed".to_string(),
                snapshots: vec![idle_snap],
                expected_findings: vec![],
            },
        ],
    };

    let saved = save_recording(&rec_dir, &journey).expect("save journey");
    // 3 steps, 2 unique snapshots -> 2 content-addressed blobs!
    assert_eq!(saved.blob_count, 2);
    assert_eq!(saved.step_count, 3);
    assert!(rec_dir.join("journey.json").is_file());

    let replayed = replay_recording(&rec_dir).expect("replay journey");
    assert!(replayed.passed, "replay mismatches: {replayed:#?}");
    assert_eq!(replayed.id, "checkout-flow");
    assert_eq!(replayed.steps.len(), 3);
    assert!(replayed.steps.iter().all(|s| s.passed));

    // Tamper with a blob and verify integrity rejection.
    let blobs_dir = rec_dir.join("blobs");
    let first_blob = fs::read_dir(&blobs_dir)
        .expect("read blobs")
        .next()
        .expect("at least one blob")
        .expect("dir entry")
        .path();
    fs::write(&first_blob, r#"{"tampered":true}"#).expect("tamper blob");

    let err = replay_recording(&rec_dir).expect_err("tampered blob must fail");
    assert!(matches!(err, RecordingError::IntegrityMismatch { .. }));
}

#[test]
fn recordings_reject_path_traversal_and_symlinks() {
    let tmp = TempDir::new().expect("tempdir");

    // 1. Path traversal in blob hash
    let evil_dir = tmp.path().join("evil-traversal");
    fs::create_dir_all(evil_dir.join("blobs")).expect("create evil dir");
    fs::write(
        evil_dir.join("journey.json"),
        r#"{
          "version": 1,
          "id": "evil",
          "steps": [
            { "name": "s1", "snapshotBlobs": ["../../etc/passwd"], "expectedFindings": [] }
          ]
        }"#,
    )
    .expect("write evil manifest");
    let err = replay_recording(&evil_dir).expect_err("path traversal must fail");
    assert!(matches!(err, RecordingError::InvalidBlobHash(_)));

    // 2. Symlink rejection on save & replay
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;

        let real_target = tmp.path().join("real-outside");
        fs::create_dir_all(&real_target).expect("create real target");
        let symlink_dir = tmp.path().join("symlink-rec");
        symlink(&real_target, &symlink_dir).expect("create dir symlink");

        let journey = RecordedJourney {
            id: "sym".to_string(),
            description: None,
            audit_options: AuditOptions::default(),
            steps: vec![RecordedStep {
                name: "idle".to_string(),
                snapshots: vec![snap("m", 390.0, 844.0, vec![])],
                expected_findings: vec![],
            }],
        };

        let save_err = save_recording(&symlink_dir, &journey).expect_err("symlink dir must fail");
        assert!(matches!(save_err, RecordingError::SymlinkRejected(_)));

        // Symlinked journey.json inside a normal directory must be rejected on both save and replay.
        let sym_manifest_dir = tmp.path().join("sym-manifest-dir");
        fs::create_dir_all(sym_manifest_dir.join("blobs")).expect("create dir");
        let secret_file = tmp.path().join("secret.json");
        fs::write(&secret_file, r#"{"version":1,"id":"x","steps":[]}"#).expect("write secret");
        symlink(&secret_file, sym_manifest_dir.join("journey.json")).expect("symlink manifest");

        let replay_err =
            replay_recording(&sym_manifest_dir).expect_err("symlink manifest replay must fail");
        assert!(matches!(replay_err, RecordingError::SymlinkRejected(_)));

        let save_err2 = save_recording(&sym_manifest_dir, &journey)
            .expect_err("symlink manifest save must fail");
        assert!(matches!(save_err2, RecordingError::SymlinkRejected(_)));
    }
}

#[test]
fn binary_cli_audit_and_diff_stdin_stdout() {
    let bin = env!("CARGO_BIN_EXE_spatial-check-core");

    // 1. `spatial-check-core audit`
    let audit_input = serde_json::json!({
        "snapshots": [
            {
                "viewportId": "mobile-390",
                "viewportWidthPx": 390,
                "viewportHeightPx": 844,
                "url": "http://localhost/test",
                "nodes": [
                    { "id": "overflower", "rect": { "x": 100, "y": 10, "w": 350, "h": 40 }, "isLeaf": true }
                ]
            }
        ],
        "options": {}
    });

    let mut child = Command::new(bin)
        .arg("audit")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn spatial-check-core audit");
    child
        .stdin
        .as_mut()
        .expect("stdin")
        .write_all(audit_input.to_string().as_bytes())
        .expect("write stdin");
    let out = child.wait_with_output().expect("wait audit");
    assert!(out.status.success(), "stderr: {}", String::from_utf8_lossy(&out.stderr));
    let report: SpatialReport = serde_json::from_slice(&out.stdout).expect("parse audit report");
    assert!(!report.ok);
    assert_eq!(report.mode, ReportMode::Audit);
    assert_eq!(report.findings.len(), 1);
    assert_eq!(report.findings[0].kind, FindingKind::HorizontalOverflow);
    assert_eq!(report.findings[0].severity, Severity::Error);

    // 2. `spatial-check-core diff`
    let diff_input = serde_json::json!({
        "before": [
            {
                "viewportId": "desktop",
                "viewportWidthPx": 1280,
                "viewportHeightPx": 800,
                "nodes": [
                    { "id": "a", "parentId": "p", "rect": { "x": 20, "y": 20, "w": 200, "h": 40 } },
                    { "id": "b", "parentId": "p", "rect": { "x": 20, "y": 80, "w": 200, "h": 40 } }
                ]
            }
        ],
        "after": [
            {
                "viewportId": "desktop",
                "viewportWidthPx": 1280,
                "viewportHeightPx": 800,
                "nodes": [
                    { "id": "a", "parentId": "p", "rect": { "x": 20, "y": 20, "w": 200, "h": 80 } },
                    { "id": "b", "parentId": "p", "rect": { "x": 20, "y": 80, "w": 200, "h": 40 } }
                ]
            }
        ]
    });

    let mut child = Command::new(bin)
        .arg("diff")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn spatial-check-core diff");
    child
        .stdin
        .as_mut()
        .expect("stdin")
        .write_all(diff_input.to_string().as_bytes())
        .expect("write stdin");
    let out = child.wait_with_output().expect("wait diff");
    assert!(out.status.success(), "stderr: {}", String::from_utf8_lossy(&out.stderr));
    let report: SpatialReport = serde_json::from_slice(&out.stdout).expect("parse diff report");
    assert!(!report.ok);
    assert_eq!(report.mode, ReportMode::Diff);
    assert_eq!(report.findings.len(), 1);
    assert_eq!(report.findings[0].kind, FindingKind::Overlap);
}

#[test]
fn performance_200_nodes_audit_and_diff_stays_sub_50ms_debug() {
    let mut nodes_before = Vec::with_capacity(200);
    let mut nodes_after = Vec::with_capacity(200);
    for i in 0..200 {
        let col = i % 4;
        let row = i / 4;
        let rect = Rect::new((col as f64) * 280.0 + 20.0, (row as f64) * 60.0 + 20.0, 260.0, 44.0);
        nodes_before.push(leaf(&format!("n-{i:03}"), Some("grid"), rect));
        nodes_after.push(leaf(&format!("n-{i:03}"), Some("grid"), rect));
    }

    let before = vec![snap("desktop-1280", 1280.0, 4000.0, nodes_before)];
    let after = vec![snap("desktop-1280", 1280.0, 4000.0, nodes_after)];

    let audit_report = audit(&before, &AuditOptions::default());
    assert!(audit_report.ok);
    assert!(
        audit_report.duration_ms < 50.0,
        "audit took {}ms",
        audit_report.duration_ms
    );

    let diff_report = diff(&before, &after, &DiffOptions::default());
    assert!(diff_report.ok);
    assert!(
        diff_report.duration_ms < 50.0,
        "diff took {}ms",
        diff_report.duration_ms
    );
}

#[test]
fn diff_detects_horizontal_gap_collapse_horizontal_overlap_and_grid_col_drift() {
    let mut g_top_b = leaf("g-top", Some("grid"), Rect::new(40.0, 20.0, 200.0, 40.0));
    g_top_b.grid_col = Some(1);
    g_top_b.grid_row = Some(1);
    // Distance > 64px vertically, yet shares grid_col = 1 -> intentional alignment!
    let mut g_bot_b = leaf("g-bot", Some("grid"), Rect::new(40.0, 240.0, 200.0, 40.0));
    g_bot_b.grid_col = Some(1);
    g_bot_b.grid_row = Some(4);

    let mut g_bot_a = g_bot_b.clone();
    g_bot_a.rect.x = 60.0; // 20px drift on shared grid column

    let before = vec![snap(
        "desktop",
        1280.0,
        800.0,
        vec![
            // Horizontal gap collapse: 20px -> 4px
            leaf("btn-1", Some("row"), Rect::new(10.0, 10.0, 80.0, 36.0)),
            leaf("btn-2", Some("row"), Rect::new(110.0, 10.0, 80.0, 36.0)),
            // Horizontal overlap: 12px gap -> -14px overlap
            leaf("tab-1", Some("tabs"), Rect::new(10.0, 100.0, 100.0, 36.0)),
            leaf("tab-2", Some("tabs"), Rect::new(122.0, 100.0, 100.0, 36.0)),
            g_top_b.clone(),
            g_bot_b,
        ],
    )];

    let after = vec![snap(
        "desktop",
        1280.0,
        800.0,
        vec![
            leaf("btn-1", Some("row"), Rect::new(10.0, 10.0, 96.0, 36.0)),
            leaf("btn-2", Some("row"), Rect::new(110.0, 10.0, 80.0, 36.0)),
            leaf("tab-1", Some("tabs"), Rect::new(10.0, 100.0, 126.0, 36.0)),
            leaf("tab-2", Some("tabs"), Rect::new(122.0, 100.0, 100.0, 36.0)),
            g_top_b,
            g_bot_a,
        ],
    )];

    let report = diff(&before, &after, &DiffOptions::default());
    assert!(!report.ok);
    assert!(report.findings.iter().any(|f| f.kind == FindingKind::GapCollapse && f.node_id == "btn-1"));
    assert!(report.findings.iter().any(|f| f.kind == FindingKind::Overlap && f.node_id == "tab-1"));
    assert!(report
        .findings
        .iter()
        .any(|f| f.kind == FindingKind::AlignmentDrift && f.node_id == "g-bot"));
}

#[test]
fn warnings_are_reported_without_failing_an_audit_or_a_replay() {
    let wide = snap("m", 390.0, 800.0, vec![leaf("wide", Some("root"), Rect::new(0.0, 0.0, 900.0, 40.0))]);
    let options = |setting: &str| {
        serde_json::from_str::<AuditOptions>(&format!(r#"{{"rules":{{"HORIZONTAL_OVERFLOW":"{setting}"}}}}"#))
    };
    let warn = options("warning").unwrap();
    let report = audit(std::slice::from_ref(&wide), &warn);
    assert!(report.ok);
    assert_eq!(report.findings[0].severity, Severity::Warn);
    assert!(!audit(std::slice::from_ref(&wide), &options("error").unwrap()).ok);
    assert!(options("loud").is_err());

    let dir = TempDir::new().expect("tempdir");
    let step = RecordedStep { name: "s".to_string(), snapshots: vec![wide], expected_findings: vec![] };
    let journey =
        RecordedJourney { id: "j".to_string(), description: None, audit_options: warn, steps: vec![step] };
    save_recording(dir.path(), &journey).unwrap();
    assert!(replay_recording(dir.path()).unwrap().passed);
}

#[test]
fn replayed_diff_kinds_keep_their_severity() {
    let page = |w: f64| snap("m", 390.0, 800.0, vec![leaf("wide", Some("root"), Rect::new(0.0, 0.0, w, 40.0))]);
    let rules = r#"{"HORIZONTAL_OVERFLOW":"warning","BREAKPOINT_OVERFLOW":"SEVERITY"}"#;
    for (severity, passes) in [("warning", true), ("error", false)] {
        let dir = TempDir::new().expect("tempdir");
        let options = format!(r#"{{"rules":{}}}"#, rules.replace("SEVERITY", severity));
        let step = |name: &str, w| RecordedStep { name: name.to_string(), snapshots: vec![page(w)], expected_findings: vec![] };
        let journey = RecordedJourney {
            id: "j".to_string(),
            description: None,
            audit_options: serde_json::from_str(&options).unwrap(),
            steps: vec![step("a", 300.0), step("b", 900.0)],
        };
        save_recording(dir.path(), &journey).unwrap();
        let path = dir.path().join("journey.json");
        let mut manifest: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        manifest["steps"][1]["diffFromPrev"] = true.into();
        manifest["steps"][1]["diffRules"] = serde_json::json!(["BREAKPOINT_OVERFLOW"]);
        fs::write(&path, manifest.to_string()).unwrap();
        let result = replay_recording(dir.path()).unwrap();
        assert_eq!(result.steps[1].diff_findings.len(), 1);
        assert_eq!(result.passed, passes, "{severity}");
    }
}

#[test]
fn rule_filters_and_pattern_validation() {
    let wide = leaf("wide", Some("root"), Rect::new(0.0, 0.0, 900.0, 40.0));
    let snapshots = [snap("m", 390.0, 800.0, vec![wide])];
    let run = |rules: &str| {
        let opts: AuditOptions = serde_json::from_str(&format!(r#"{{"rules":{rules}}}"#)).unwrap();
        audit(&snapshots, &opts).findings.len()
    };
    assert_eq!(run("null"), 1);
    assert_eq!(run("[]"), 0);
    assert_eq!(run(r#"["HORIZONTAL_OVERFLOW"]"#), 1);
    assert_eq!(run(r#"{"HORIZONTAL_OVERFLOW":false}"#), 0);
    assert_eq!(run(r#"{"CONTAINER_CLIP":false}"#), 1);

    let lookahead = AuditOptions {
        forbidden_text: vec!["id-(?!ok)".to_string()],
        ..AuditOptions::default()
    };
    assert!(spatial_check::validate_forbidden_text(&lookahead).is_err());
}

#[test]
fn audit_grid_row_crush_handles_clamped_scroll_height_and_scrollable_exemption() {
    let mut clamped = leaf("clamped-cell", Some("grid"), Rect::new(0.0, 0.0, 200.0, 80.0));
    clamped.grid_row_track_px = Some(80.0);
    clamped.overflow = "hidden".to_string();
    clamped.overflow_y = "hidden".to_string();
    clamped.client_height = 80.0;
    clamped.scroll_height = 124.0;

    let mut scrollable = leaf("scroll-cell", Some("grid"), Rect::new(220.0, 0.0, 200.0, 80.0));
    scrollable.grid_row_track_px = Some(80.0);
    scrollable.overflow_y = "auto".to_string();
    scrollable.client_height = 80.0;
    scrollable.scroll_height = 240.0;

    let report = audit(
        &[snap("desktop", 1280.0, 800.0, vec![clamped, scrollable])],
        &AuditOptions::default(),
    );
    let crushes: Vec<_> = report
        .findings
        .iter()
        .filter(|f| f.kind == FindingKind::GridRowCrush)
        .collect();
    assert_eq!(crushes.len(), 1);
    assert_eq!(crushes[0].node_id, "clamped-cell");
}

#[test]
fn recordings_report_finding_mismatches_and_reject_symlink_blob() {
    let tmp = TempDir::new().expect("tempdir");
    let rec_dir = tmp.path().join("mismatch-case");

    let bad_snap = snap(
        "mobile-390",
        390.0,
        844.0,
        vec![leaf("wide", Some("p"), Rect::new(100.0, 10.0, 340.0, 40.0))],
    );
    let journey = RecordedJourney {
        id: "mismatch-id".to_string(),
        description: None,
        audit_options: AuditOptions::default(),
        steps: vec![RecordedStep {
            name: "s1".to_string(),
            snapshots: vec![bad_snap],
            // Expecting 0 findings when there is 1 overflow -> replay must fail cleanly!
            expected_findings: vec![],
        }],
    };

    save_recording(&rec_dir, &journey).expect("save");
    let replay = replay_recording(&rec_dir).expect("replay");
    assert!(!replay.passed);
    assert_eq!(replay.steps[0].expected_count, 0);
    assert_eq!(replay.steps[0].actual_count, 1);
    assert_eq!(replay.steps[0].mismatches.len(), 1);
    assert!(replay.steps[0].mismatches[0].contains("unexpected finding"));

    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;

        let blobs_dir = rec_dir.join("blobs");
        let blob_path = fs::read_dir(&blobs_dir)
            .expect("read blobs")
            .next()
            .expect("blob entry")
            .expect("entry")
            .path();
        let outside = tmp.path().join("outside-blob.json");
        fs::copy(&blob_path, &outside).expect("copy outside");
        fs::remove_file(&blob_path).expect("remove real blob");
        symlink(&outside, &blob_path).expect("symlink blob");

        let err = replay_recording(&rec_dir).expect_err("symlinked blob must fail");
        assert!(matches!(err, RecordingError::SymlinkRejected(_)));
    }
}
