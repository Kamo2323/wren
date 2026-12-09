use super::download::tests::{serve, sha_hex};
use super::manifest::{ModelFile, ModelPins};
use super::*;

fn temp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("wren-setup-{name}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn layout_in(root: &Path) -> Layout {
    let paths = Paths::under(root);
    Layout {
        runtime: paths.local.join("runtime"),
        models: paths.local.join("models"),
        cache: paths.local.join("setup-cache"),
        log: paths.local.join("logs").join("runtime-setup.log"),
        sidecar_dir: crate::engine::resolve_sidecar_dir(),
        hf_base: "http://127.0.0.1:9".into(),
    }
}

/// What Setup shows for a user on the default model with no request.
fn default_plan(l: &Layout) -> Plan {
    plan(l, &setup_models(l, &EngineSettings::default().model, None))
}

fn touch(p: &Path) {
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, b"x").unwrap();
}

/// Puts a fake interpreter and every pinned main/fallback model's required file in place.
fn fake_installed(l: &Layout) {
    touch(&venv_python(&l.venv()));
    if let Some((pins, _)) = manifest::platform() {
        for name in &pins.models {
            let m = &manifest::manifest().models[name];
            touch(&l.models.join(name).join(&m.required[0]));
        }
    }
}

#[test]
fn missing_files_are_named_and_custom_models_are_left_alone() {
    let root = temp("missing");
    let l = layout_in(&root);
    let s = EngineSettings::default();
    let python = venv_python(&l.venv());
    assert!(engine_files_missing(&python, &l.models, &s).unwrap().contains("isn't set up"));
    touch(&python);
    if manifest::platform().is_some() {
        assert!(engine_files_missing(&python, &l.models, &s).unwrap().contains("model"));
    }
    fake_installed(&l);
    assert_eq!(engine_files_missing(&python, &l.models, &s), None);
    // A model name Wren doesn't pin is the user's own: never reported as "needs setup".
    let custom = EngineSettings { model: "my-own-model".into(), ..EngineSettings::default() };
    let _ = std::fs::remove_dir_all(&l.models);
    assert_eq!(engine_files_missing(&python, &l.models, &custom), None);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn plan_counts_only_what_is_missing() {
    if manifest::platform().is_none() {
        return;
    }
    let root = temp("plan");
    let l = layout_in(&root);
    let p = default_plan(&l);
    assert!(p.supported);
    assert_eq!(p.parts.len(), 2, "runtime + primary model only (small.en skipped on GPU/Apple Silicon)");
    assert_eq!(p.parts[1].label, "Speech model (Cohere Transcribe 2 Nano)", "the friendly name, not the folder");
    assert!(p.parts.iter().all(|x| !x.done));
    assert_eq!(p.download_bytes, p.parts.iter().map(|x| x.bytes).sum::<u64>());
    assert!(p.download_bytes > 900_000_000, "a realistic size: {}", p.download_bytes);
    assert!(p.needed_bytes > p.download_bytes, "space includes the unpacked runtime");
    assert!(p.free_bytes.is_some_and(|f| f > 0));
    assert!(p.location.ends_with("local"), "{}", p.location);

    fake_installed(&l);
    let p = default_plan(&l);
    assert!(p.parts.iter().all(|x| x.done));
    assert_eq!((p.download_bytes, p.needed_bytes), (0, 0));

    // Only the primary model missing: only its bytes are counted.
    let (pins, _) = manifest::platform().unwrap();
    std::fs::remove_dir_all(l.models.join(&pins.models[0])).unwrap();
    let p = default_plan(&l);
    assert_eq!(p.download_bytes, manifest::manifest().models[&pins.models[0]].bytes());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn swap_puts_the_new_venv_live_and_never_loses_the_old_on_failure() {
    let root = temp("swap");
    let l = layout_in(&root);
    touch(&venv_python(&l.venv()));
    std::fs::write(l.venv().join("which"), "old").unwrap();

    // An incomplete staging venv is refused and the live one is untouched.
    std::fs::create_dir_all(l.staging()).unwrap();
    assert!(swap_venv(&l).is_err());
    assert_eq!(std::fs::read_to_string(l.venv().join("which")).unwrap(), "old");

    touch(&venv_python(&l.staging()));
    std::fs::write(l.staging().join("which"), "new").unwrap();
    swap_venv(&l).unwrap();
    assert_eq!(std::fs::read_to_string(l.venv().join("which")).unwrap(), "new");
    assert!(!l.staging().exists());
    let leftovers: Vec<_> = std::fs::read_dir(&l.runtime).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(leftovers, vec![std::ffi::OsString::from(".venv")], "old venv removed");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn an_interrupted_swap_restores_the_old_runtime() {
    let root = temp("interrupted");
    let l = layout_in(&root);
    // Wren stopped after renaming .venv away and before the new one went live.
    let old = l.runtime.join(".venv.old-123");
    touch(&venv_python(&old));
    cleanup_stale(&l);
    assert!(venv_python(&l.venv()).is_file(), "restored");
    assert!(!old.exists());
    // With a live venv, old copies are just removed.
    touch(&venv_python(&l.runtime.join(".venv.old-456")));
    cleanup_stale(&l);
    assert!(!l.runtime.join(".venv.old-456").exists() && venv_python(&l.venv()).is_file());
    let _ = std::fs::remove_dir_all(&root);
}

fn pins(files: &[(&str, &[u8])]) -> ModelPins {
    ModelPins {
        repo: "org/model".into(),
        revision: "abc123".into(),
        required: vec![files[0].0.to_string()],
        files: files.iter().map(|(n, b)| ModelFile { name: n.to_string(), size: b.len() as u64, sha256: sha_hex(b), remote_path: None, repo: None, revision: None }).collect(),
    }
}

#[test]
fn a_model_downloads_resumes_verifies_and_lands_with_its_marker() {
    let big: Vec<u8> = (0..600_000u32).map(|i| (i % 253) as u8).collect();
    let small = b"{\"a\":1}".to_vec();
    let m = pins(&[("model.bin", &big), ("config.json", &small)]);
    // The first request is cut off part-way, like a dropped connection.
    let srv = serve(
        vec![("/org/model/resolve/abc123/model.bin".into(), big.clone()), ("/org/model/resolve/abc123/config.json".into(), small.clone())],
        Some(200_000),
        true,
    );
    let root = temp("model");
    let l = layout_in(&root);
    let client = download::client().unwrap();
    let never = AtomicBool::new(false);
    let quiesced = AtomicBool::new(false);
    let err = install_model(&client, &srv.url, "tiny", &m, &l.models, &l.cache, &never, &mut |_, _| {}, &|| {
        quiesced.store(true, Ordering::SeqCst)
    })
    .unwrap_err();
    assert!(format!("{err:#}").contains("try again"), "{err:#}");
    assert!(!l.models.join("tiny").exists(), "nothing half-installed");
    assert!(!quiesced.load(Ordering::SeqCst), "the engine is not stopped for a failed download");

    let mut seen = Vec::new();
    install_model(&client, &srv.url, "tiny", &m, &l.models, &l.cache, &never, &mut |b, _| seen.push(b), &|| {
        quiesced.store(true, Ordering::SeqCst)
    })
    .unwrap();
    let dir = l.models.join("tiny");
    assert_eq!(std::fs::read(dir.join("model.bin")).unwrap(), big);
    assert_eq!(std::fs::read_to_string(dir.join(REVISION_MARKER)).unwrap().trim(), "abc123");
    assert!(m.present_in(&dir));
    assert!(quiesced.load(Ordering::SeqCst));
    assert!(*seen.first().unwrap() > 0, "progress resumed from the kept part, not zero");
    assert_eq!(*seen.last().unwrap(), m.bytes());
    assert!(!l.cache.join("models").join("tiny").exists(), "the staged folder became the model");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_model_folder_wren_did_not_make_is_moved_aside_not_deleted() {
    let data = b"weights".to_vec();
    let m = pins(&[("model.bin", &data)]);
    let srv = serve(vec![("/org/model/resolve/abc123/model.bin".into(), data.clone())], None, true);
    let root = temp("aside");
    let l = layout_in(&root);
    let mine = l.models.join("tiny");
    std::fs::create_dir_all(&mine).unwrap();
    std::fs::write(mine.join("my-notes.txt"), "keep me").unwrap();
    install_model(&download::client().unwrap(), &srv.url, "tiny", &m, &l.models, &l.cache, &AtomicBool::new(false), &mut |_, _| {}, &|| {}).unwrap();
    let backup = std::fs::read_dir(&l.models)
        .unwrap()
        .flatten()
        .find(|e| e.file_name().to_string_lossy().starts_with("tiny.user-backup-"))
        .expect("moved aside");
    assert_eq!(std::fs::read_to_string(backup.path().join("my-notes.txt")).unwrap(), "keep me");
    assert!(m.present_in(&mine));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_wren_model_with_good_files_reuses_them() {
    let a = b"aaaa".to_vec();
    let b = b"bbbb".to_vec();
    let m = pins(&[("model.bin", &a), ("vocab.txt", &b)]);
    let srv = serve(vec![("/org/model/resolve/abc123/vocab.txt".into(), b.clone())], None, true);
    let root = temp("reuse");
    let l = layout_in(&root);
    let dir = l.models.join("tiny");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("model.bin"), &a).unwrap();
    std::fs::write(dir.join("vocab.txt"), b"corrupt").unwrap();
    std::fs::write(dir.join(REVISION_MARKER), "abc123").unwrap();
    install_model(&download::client().unwrap(), &srv.url, "tiny", &m, &l.models, &l.cache, &AtomicBool::new(false), &mut |_, _| {}, &|| {}).unwrap();
    assert_eq!(std::fs::read(dir.join("vocab.txt")).unwrap(), b);
    assert_eq!(srv.requests.load(Ordering::SeqCst), 1, "only the bad file was downloaded");
    let _ = std::fs::remove_dir_all(&root);
}

fn service(l: &Layout) -> (Service, Arc<Mutex<Vec<SetupStatus>>>) {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let s2 = seen.clone();
    let svc = Service::new(l.clone(), &venv_python(&l.venv()), Box::new(EngineSettings::default), Box::new(move |s| s2.lock().push(s.clone())));
    (svc, seen)
}

/// The state a finished run leaves: files in place, waiting for an engine installed after `floor`.
fn starting(svc: &Service, l: &Layout, floor: u64) {
    *svc.inner.awaiting.lock() = Some(floor);
    svc.inner.set(SetupStatus::Starting { plan: default_plan(l) });
}

#[test]
fn a_no_change_repair_waits_for_the_new_engine_not_the_old_ones_shutdown() {
    let root = temp("s1");
    let l = layout_in(&root);
    let (svc, _) = service(&l);
    // Repair found nothing to change and started engine 5 in place of engine 4.
    starting(&svc, &l, 4);
    // The old engine's last words arrive first (it is being shut down) ...
    svc.on_engine_status(4, &EngineStatus::failed("The speech engine has been shut down."));
    svc.on_engine_status(4, &EngineStatus::Ready { model: "old".into(), device: "cuda".into(), vram_mb: 1 });
    assert!(matches!(svc.status(), SetupStatus::Starting { .. }), "nothing from the old engine counts");
    // ... then the new one warms up and is Ready.
    svc.on_engine_status(5, &EngineStatus::Starting);
    svc.on_engine_status(5, &EngineStatus::WarmingUp);
    svc.on_engine_status(5, &EngineStatus::Ready { model: "large-v3-turbo".into(), device: "cuda".into(), vram_mb: 1 });
    assert_eq!(svc.status(), SetupStatus::Done { model: "large-v3-turbo".into(), device: "cuda".into() });
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_settings_change_that_overtakes_setups_engine_still_completes_setup() {
    let root = temp("r21");
    let l = layout_in(&root);
    set_repair_pending(&l).unwrap();
    let (svc, _) = service(&l);
    // Setup handed over at generation 4; its engine (5) starts warming up ...
    starting(&svc, &l, 4);
    svc.on_engine_status(5, &EngineStatus::Starting);
    svc.on_engine_status(5, &EngineStatus::WarmingUp);
    // ... and a settings change replaces it (6) before it is Ready. Engine 5's events are stale from
    // now on (the forwarder drops them); 6 is what's installed, and its Ready finishes setup.
    svc.on_engine_status(6, &EngineStatus::Starting);
    assert!(matches!(svc.status(), SetupStatus::Starting { .. }));
    svc.on_engine_status(6, &EngineStatus::Ready { model: "small.en".into(), device: "cpu".into(), vram_mb: 0 });
    assert_eq!(svc.status(), SetupStatus::Done { model: "small.en".into(), device: "cpu".into() });
    assert!(!repair_pending(&l), "the repair ended on the converged engine's Ready");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn repair_intent_survives_pause_retry_and_relaunch_and_ends_only_on_the_new_engines_ready() {
    let root = temp("s2");
    let l = layout_in(&root);
    fake_installed(&l); // every file "looks" present, as a readable but corrupt model would
    set_repair_pending(&l).unwrap();
    assert!(effective_repair(&l, false), "a plain retry still repairs");

    // Relaunch: setup reopens although the files look fine, and a working engine doesn't close it.
    let (svc, _) = service(&l);
    assert!(matches!(svc.status(), SetupStatus::Needed { ref reason, .. } if reason.contains("repair")));
    svc.on_engine_status(0, &EngineStatus::Ready { model: "m".into(), device: "cuda".into(), vram_mb: 1 });
    assert!(matches!(svc.status(), SetupStatus::Needed { .. }));

    // Pause during the run: the intent stays.
    svc.inner.cancel.store(true, Ordering::SeqCst);
    let hooks = Hooks { quiesce: Box::new(|| {}), installed: Box::new(|| 1), configure_engine: None };
    if manifest::platform().is_some() {
        let err = svc.inner.run(true, &hooks).unwrap_err();
        assert!(err.1.downcast_ref::<Cancelled>().is_some(), "{:#}", err.1);
    }
    assert!(repair_pending(&l));
    let (svc, _) = service(&l);
    assert!(matches!(svc.status(), SetupStatus::Needed { .. }), "relaunch after the pause");

    // Finished: only the new engine's Ready (generation 3) clears it, not an older engine's.
    starting(&svc, &l, 2);
    svc.on_engine_status(2, &EngineStatus::Ready { model: "m".into(), device: "cuda".into(), vram_mb: 1 });
    assert!(repair_pending(&l));
    svc.on_engine_status(3, &EngineStatus::Ready { model: "m".into(), device: "cuda".into(), vram_mb: 1 });
    assert!(!repair_pending(&l));
    let (svc, _) = service(&l);
    assert_eq!(svc.status(), SetupStatus::NotNeeded);
    assert!(venv_python(&l.venv()).is_file(), "the usable runtime was kept");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_readable_but_corrupt_model_fails_the_repair_check() {
    let root = temp("corrupt");
    let good = b"the real weights".to_vec();
    let m = pins(&[("model.bin", &good)]);
    let dir = root.join("tiny");
    std::fs::create_dir_all(&dir).unwrap();
    // Same size, wrong bytes: present to the quick check, caught by the full one.
    std::fs::write(dir.join("model.bin"), b"the fake weights").unwrap();
    assert!(m.present_in(&dir));
    assert!(!model_verified(&dir, &m, &AtomicBool::new(false)).unwrap());
    std::fs::write(dir.join("model.bin"), &good).unwrap();
    assert!(model_verified(&dir, &m, &AtomicBool::new(false)).unwrap());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_partial_download_only_counts_what_is_left() {
    let Some((pins, uv)) = manifest::platform() else { return };
    let root = temp("s3");
    let l = layout_in(&root);
    fake_installed(&l);
    let name = &pins.models[0];
    let m = &manifest::manifest().models[name];
    std::fs::remove_dir_all(l.models.join(name)).unwrap();
    // An earlier try got 1 GB of model.bin (set_len: no data written; removed at the end) and every small file.
    let stage = l.cache.join("models").join(name);
    std::fs::create_dir_all(&stage).unwrap();
    let big = m.files.iter().max_by_key(|f| f.size).unwrap();
    let have = 1_000_000_000u64.min(big.size - 1);
    std::fs::OpenOptions::new().create(true).write(true).open(download::part_path(&stage.join(&big.name))).unwrap().set_len(have).unwrap();
    for f in m.files.iter().filter(|f| f.name != big.name) {
        std::fs::write(stage.join(&f.name), vec![0u8; f.size as usize]).unwrap();
    }
    let small: u64 = m.files.iter().filter(|f| f.name != big.name).map(|f| f.size).sum();
    assert_eq!(staged_bytes(&l.cache, name, m), have + small);
    let p = default_plan(&l);
    let left = m.bytes() - have - small;
    assert_eq!(p.download_bytes, left, "the screen shows only what is still to download");
    assert_eq!(p.needed_bytes, left + SPACE_MARGIN_BYTES, "and asks only for room for that");
    // The run's own space check agrees: with less free space than the whole model but enough for
    // the rest, a resume is allowed.
    let need = space_needed(true, pins, uv, left);
    assert_eq!(need, p.needed_bytes);
    assert!(need < m.bytes(), "a realistic resume fits where a fresh download would not");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn staged_bytes_count_only_what_a_resume_keeps() {
    let root = temp("staged");
    let cache = root.join("cache");
    let a = vec![1u8; 1000];
    let m = pins(&[("model.bin", &a), ("config.json", b"{}")]);
    let stage = cache.join("models").join("tiny");
    std::fs::create_dir_all(&stage).unwrap();
    let file = stage.join("model.bin");
    let part = download::part_path(&file);
    let set = |final_len: Option<u64>, part_len: Option<u64>| {
        let _ = std::fs::remove_file(&file);
        let _ = std::fs::remove_file(&part);
        if let Some(n) = final_len {
            std::fs::write(&file, vec![0u8; n as usize]).unwrap();
        }
        if let Some(n) = part_len {
            std::fs::write(&part, vec![0u8; n as usize]).unwrap();
        }
    };
    set(Some(1000), None);
    assert_eq!(staged_bytes(&cache, "tiny", &m), 1000, "full-size finished file");
    set(Some(400), Some(250));
    assert_eq!(staged_bytes(&cache, "tiny", &m), 250, "a short finished file is deleted; the .part resumes");
    set(Some(1500), None);
    assert_eq!(staged_bytes(&cache, "tiny", &m), 0, "an oversized finished file counts for nothing");
    set(Some(1500), Some(600));
    assert_eq!(staged_bytes(&cache, "tiny", &m), 600, "oversized finished file + a good .part");
    set(None, Some(1200));
    assert_eq!(staged_bytes(&cache, "tiny", &m), 0, "an oversized .part restarts");
    set(None, Some(700));
    assert_eq!(staged_bytes(&cache, "tiny", &m), 700);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn done_only_after_the_real_engine_is_ready() {
    let root = temp("svc");
    let l = layout_in(&root);
    let (svc, seen) = service(&l);
    assert!(matches!(svc.status(), SetupStatus::Needed { .. }));
    // Files in place, engine warming: not done yet.
    starting(&svc, &l, 0);
    svc.on_engine_status(1, &EngineStatus::Starting);
    svc.on_engine_status(1, &EngineStatus::WarmingUp);
    assert!(matches!(svc.status(), SetupStatus::Starting { .. }));
    svc.on_engine_status(1, &EngineStatus::Ready { model: "large-v3-turbo".into(), device: "cuda".into(), vram_mb: 1 });
    assert_eq!(svc.status(), SetupStatus::Done { model: "large-v3-turbo".into(), device: "cuda".into() });
    assert!(matches!(seen.lock().last(), Some(SetupStatus::Done { .. })), "the UI was told");

    // A failed warm-up after setup is shown as a setup error with the engine's reason.
    starting(&svc, &l, 0);
    svc.on_engine_status(1, &EngineStatus::failed("no speech model could be loaded"));
    match svc.status() {
        SetupStatus::Failed { step, message, paused, .. } => {
            assert_eq!(step, "engine");
            assert!(message.contains("no speech model") && !paused);
        }
        other => panic!("{other:?}"),
    }
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_ready_engine_clears_needed_and_a_lost_runtime_brings_it_back() {
    let root = temp("svc2");
    let l = layout_in(&root);
    let (svc, _) = service(&l);
    svc.on_engine_status(0, &EngineStatus::Ready { model: "m".into(), device: "cpu".into(), vram_mb: 0 });
    assert_eq!(svc.status(), SetupStatus::NotNeeded);
    svc.on_engine_status(0, &EngineStatus::NeedsSetup { reason: "gone".into() });
    assert!(matches!(svc.status(), SetupStatus::Needed { reason, .. } if reason == "gone"));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn an_installed_runtime_needs_no_setup() {
    let root = temp("svc3");
    let l = layout_in(&root);
    fake_installed(&l);
    let (svc, _) = service(&l);
    assert_eq!(svc.status(), SetupStatus::NotNeeded);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn an_unfinished_setup_stays_open_even_when_the_main_model_works() {
    let Some((pins, _)) = manifest::platform() else { return };
    let root = temp("unfinished");
    let l = layout_in(&root);
    fake_installed(&l);
    // Wren's own setup was interrupted while downloading a model (cache folder left behind).
    let primary = &pins.models[0];
    std::fs::remove_dir_all(l.models.join(primary)).unwrap();
    std::fs::create_dir_all(l.cache.join("models").join(primary)).unwrap();
    let (svc, _) = service(&l);
    assert!(matches!(svc.status(), SetupStatus::Needed { .. }));
    // Even if an engine happens to report Ready (e.g. on fallback), unfinished setup stays open.
    svc.on_engine_status(0, &EngineStatus::Ready { model: "m".into(), device: "cuda".into(), vram_mb: 1 });
    assert!(matches!(svc.status(), SetupStatus::Needed { .. }), "a working model does not close an unfinished setup");
    // Once the model is put in place and the cache is gone, no setup is needed.
    touch(&l.models.join(primary).join(&manifest::manifest().models[primary].required[0]));
    std::fs::remove_dir_all(&l.cache).unwrap();
    let (svc, _) = service(&l);
    assert_eq!(svc.status(), SetupStatus::NotNeeded);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn status_serialises_for_the_ui() {
    let s = SetupStatus::Failed { plan: default_plan(&layout_in(Path::new("/tmp/x"))), step: "models".into(), message: "m".into(), paused: true };
    let v = serde_json::to_value(&s).unwrap();
    assert_eq!(v["state"], "failed");
    assert_eq!(v["paused"], true);
    assert!(v["plan"]["downloadBytes"].is_u64() && v["plan"]["logPath"].is_string());
    assert_eq!(serde_json::to_value(SetupStatus::NotNeeded).unwrap()["state"], "notNeeded");
}

/// Engine settings for a Model picker row on this platform.
fn picked(id: &str) -> EngineSettings {
    let (_, p) = manifest::catalog_entry(id).unwrap();
    EngineSettings { model: p.model.clone(), compute_type: p.compute_type.clone(), ..EngineSettings::default() }
}

/// Marks `venv` as built with this platform's v0.1.20 packages (`onnxruntime-gpu` + CUDA runtime on
/// Windows, `parakeet-mlx` on the Mac).
pub(super) fn add_platform_packages(venv: &Path) {
    let sp = venv_site_packages(venv);
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        std::fs::create_dir_all(sp.join("onnxruntime_gpu-1.23.2.dist-info")).unwrap();
        std::fs::create_dir_all(sp.join("nvidia_cuda_runtime_cu12-12.9.79.dist-info")).unwrap();
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    std::fs::create_dir_all(sp.join("parakeet_mlx")).unwrap();
    let _ = sp;
}

/// A venv as v0.1.19 and older built it: a real site-packages with Whisper and CPU packages only.
pub(super) fn old_venv(l: &Layout) {
    touch(&venv_python(&l.venv()));
    std::fs::create_dir_all(venv_site_packages(&l.venv()).join("faster_whisper")).unwrap();
}

#[test]
fn a_pre_v0_1_20_venv_needs_setup_for_cohere_and_parakeet_while_whisper_keeps_working() {
    if manifest::platform().is_none() {
        return;
    }
    let root = temp("old-venv");
    let l = layout_in(&root);
    old_venv(&l);
    let python = venv_python(&l.venv());
    // On disk: Whisper and Parakeet; Cohere Nano is not downloaded yet.
    let whisper = picked("whisper-turbo");
    let parakeet = picked("parakeet-v2");
    let cohere = picked("cohere-nano");
    for s in [&whisper, &parakeet] {
        touch(&l.models.join(&s.model).join(&manifest::manifest().models[&s.model].required[0]));
    }
    assert!(!venv_has_platform_packages(&l.venv()));

    // A Whisper user keeps dictating: no setup.
    assert_eq!(engine_files_missing(&python, &l.models, &whisper), None);
    let svc = service_on(&l, &whisper);
    assert_eq!(svc.status(), SetupStatus::NotNeeded);

    // Cohere and Parakeet need the updated runtime first.
    assert!(engine_files_missing(&python, &l.models, &parakeet).unwrap().contains("update"), "parakeet");
    assert!(engine_files_missing(&python, &l.models, &cohere).unwrap().contains("model"), "cohere is not downloaded");
    let p = default_plan(&l);
    assert!(!p.parts[0].done, "an old venv without the platform packages is rebuilt");
    assert!(!p.parts[1].done, "Cohere Nano is not downloaded yet");
    touch(&l.models.join(&cohere.model).join(&manifest::manifest().models[&cohere.model].required[0]));
    assert!(engine_files_missing(&python, &l.models, &cohere).unwrap().contains("update"), "cohere present, venv old");

    // Once the platform packages are in, nothing needs setup.
    add_platform_packages(&l.venv());
    assert!(venv_has_platform_packages(&l.venv()));
    for s in [&whisper, &parakeet, &cohere] {
        assert_eq!(engine_files_missing(&python, &l.models, s), None, "{}", s.model);
    }
    assert!(default_plan(&l).parts.iter().all(|part| part.done));
    let svc = service_on(&l, &cohere);
    assert_eq!(svc.status(), SetupStatus::NotNeeded);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_bare_test_venv_without_site_packages_counts_as_current() {
    let root = temp("bare-venv");
    let l = layout_in(&root);
    touch(&venv_python(&l.venv()));
    assert!(venv_has_platform_packages(&l.venv()));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn the_import_check_reads_dist_entries_as_installed_distributions() {
    // Any working Python will do; skip where there is none (a CI image without one).
    let Some(python) = ["python", "python3"].into_iter().map(PathBuf::from).find(|p| python_runs(p)) else { return };
    let pins_with = |imports: &[&str]| PlatformPins {
        project: String::new(),
        verify_imports: imports.iter().map(|s| s.to_string()).collect(),
        python_download_bytes: 0,
        packages_download_bytes: 0,
        runtime_disk_bytes: 0,
        models: vec![],
    };
    let never = AtomicBool::new(false);
    verify_imports(&python, &pins_with(&["json"]), &never).unwrap();
    // Without `dist:` support this would fail as a module import (ModuleNotFoundError).
    let err = verify_imports(&python, &pins_with(&["json", "dist:wren-no-such-distribution"]), &never).unwrap_err();
    assert!(format!("{err:#}").contains("PackageNotFoundError"), "{err:#}");
}

#[test]
fn user_messages_name_the_step() {
    assert!(user_message("models", &anyhow!("no internet")).starts_with("Couldn't download the speech models: no internet"));
    assert!(user_message("packages", &anyhow!("x")).starts_with("Couldn't install the speech engine"));
    assert_eq!(user_message("space", &anyhow!("Wren needs about 5 GB")), "Wren needs about 5 GB");
}

// ------------------------------------------------------------------------------- Model picker

mod picker {
    use super::super::models::*;
    use super::*;
    use crate::settings::Settings;
    use std::sync::atomic::AtomicUsize;
    use std::net::TcpListener;

    /// Serves one file in `chunk`-byte pieces, `delay` apart (a download slow enough to cancel).
    fn serve_slow(path: &str, body: Vec<u8>, chunk: usize, delay: Duration) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let path = path.to_string();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                let _ = reader.read_line(&mut first);
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                        break;
                    }
                }
                if !first.contains(&path) {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                }
                let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                if stream.write_all(head.as_bytes()).is_err() {
                    continue;
                }
                for piece in body.chunks(chunk) {
                    if stream.write_all(piece).and_then(|_| stream.flush()).is_err() {
                        break;
                    }
                    std::thread::sleep(delay);
                }
            }
        });
        format!("http://{addr}")
    }

    fn downloads(l: &Layout) -> (Downloads, Arc<Mutex<Vec<ModelDownloadStatus>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let s2 = seen.clone();
        (Downloads::new(l.clone(), Box::new(move |s| s2.lock().push(s.clone()))), seen)
    }

    fn job(folder: &str, pins: ModelPins) -> Job {
        Job { model_id: "tiny-id".into(), label: "Tiny".into(), folder: folder.into(), pins }
    }

    /// Puts picker model `id` on disk as Wren's setup would (its required file and the revision marker).
    fn install(l: &Layout, id: &str) -> String {
        let (_, p) = manifest::catalog_entry(id).unwrap();
        let m = &manifest::manifest().models[&p.model];
        let dir = l.models.join(&p.model);
        touch(&dir.join(&m.required[0]));
        std::fs::write(dir.join(REVISION_MARKER), &m.revision).unwrap();
        p.model.clone()
    }

    fn row<'a>(s: &'a SpeechModels, id: &str) -> &'a SpeechModelEntry {
        s.models.iter().find(|m| m.id == id).unwrap_or_else(|| panic!("row {id}"))
    }

    #[test]
    fn a_picker_download_verifies_installs_flat_and_then_switches() {
        let weights: Vec<u8> = (0..300_000u32).map(|i| (i % 249) as u8).collect();
        let config = b"{\"model_type\":\"cohere_asr_v2\"}".to_vec();
        let decoder = b"decoder bytes".to_vec();
        let mut m = pins(&[("encoder.onnx_data", &weights), ("config.json", &config), ("decoder.onnx", &decoder)]);
        m.files[0].remote_path = Some("onnx/encoder.onnx_data".into());
        // One file from another repo and revision (how Wren's own decoder will be pinned).
        m.files[2].remote_path = Some("onnx/decoder.onnx".into());
        m.files[2].repo = Some("me/decoder".into());
        m.files[2].revision = Some("def456".into());
        let srv = serve(
            vec![
                ("/org/model/resolve/abc123/onnx/encoder.onnx_data".into(), weights.clone()),
                ("/org/model/resolve/abc123/config.json".into(), config.clone()),
                ("/me/decoder/resolve/def456/onnx/decoder.onnx".into(), decoder.clone()),
            ],
            None,
            true,
        );
        let root = temp("pick-dl");
        let mut l = layout_in(&root);
        l.hf_base = srv.url.clone();
        let (dl, seen) = downloads(&l);
        let calls = Arc::new(AtomicUsize::new(0));
        let c2 = calls.clone();
        dl.start_job(job("tiny", m.clone()), Box::new(move |j| {
            c2.fetch_add(1, Ordering::SeqCst);
            (true, format!("Switched to {}.", j.label))
        }))
        .unwrap();
        dl.wait(Duration::from_secs(20));
        assert_eq!(
            dl.status(),
            ModelDownloadStatus::Done { model_id: "tiny-id".into(), label: "Tiny".into(), switched: true, message: "Switched to Tiny.".into() }
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        let dir = l.models.join("tiny");
        assert_eq!(std::fs::read(dir.join("encoder.onnx_data")).unwrap(), weights, "nested repo file lands flat");
        assert_eq!(std::fs::read(dir.join("decoder.onnx")).unwrap(), decoder);
        assert!(!dir.join("onnx").exists());
        assert_eq!(std::fs::read_to_string(dir.join(REVISION_MARKER)).unwrap().trim(), "abc123");
        assert!(!l.model_downloads().exists(), "staging cleaned up");
        assert!(!l.cache.exists(), "setup's cache is never touched, so Setup doesn't reopen");
        {
            let seen = seen.lock();
            assert!(matches!(seen.first(), Some(ModelDownloadStatus::Downloading { done_bytes: 0, .. })));
            assert!(seen.iter().any(|s| matches!(s, ModelDownloadStatus::Downloading { done_bytes, total_bytes, .. } if done_bytes == total_bytes)));
            // Finding 17: the checksum check after the bytes arrive shows as checking.
            assert!(seen.iter().any(|s| matches!(s, ModelDownloadStatus::Downloading { checking: true, .. })), "{seen:?}");
            assert!(matches!(seen.first(), Some(ModelDownloadStatus::Downloading { checking: false, .. })));
        }
        // Finding 15: a later Use or Remove clears the finished note, and the UI is told.
        dl.clear_finished();
        assert_eq!(dl.status(), ModelDownloadStatus::Idle);
        assert_eq!(seen.lock().last(), Some(&ModelDownloadStatus::Idle));
        let n = seen.lock().len();
        dl.clear_finished();
        assert_eq!(seen.lock().len(), n, "nothing to clear: no event");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_file_that_fails_its_checksum_is_rejected_and_nothing_is_installed() {
        let good = b"the real weights".to_vec();
        let m = pins(&[("model.bin", &good)]);
        let srv = serve(vec![("/org/model/resolve/abc123/model.bin".into(), b"the evil weights".to_vec())], None, true);
        let root = temp("pick-hash");
        let mut l = layout_in(&root);
        l.hf_base = srv.url.clone();
        let (dl, _) = downloads(&l);
        let called = Arc::new(AtomicBool::new(false));
        let c2 = called.clone();
        dl.start_job(job("tiny", m), Box::new(move |_| {
            c2.store(true, Ordering::SeqCst);
            (true, String::new())
        }))
        .unwrap();
        dl.wait(Duration::from_secs(20));
        match dl.status() {
            ModelDownloadStatus::Failed { message, .. } => assert!(message.contains("checksum"), "{message}"),
            other => panic!("{other:?}"),
        }
        assert!(!called.load(Ordering::SeqCst), "no switch to a model that failed");
        assert!(!l.models.join("tiny").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn cancelling_a_download_deletes_its_staged_files_and_a_second_download_waits_its_turn() {
        let body: Vec<u8> = (0..2_000_000u32).map(|i| (i % 241) as u8).collect();
        let m = pins(&[("model.bin", &body)]);
        let base = serve_slow("/org/model/resolve/abc123/model.bin", body, 32 * 1024, Duration::from_millis(40));
        let root = temp("pick-cancel");
        let mut l = layout_in(&root);
        l.hf_base = base;
        let (dl, _) = downloads(&l);
        let called = Arc::new(AtomicBool::new(false));
        let c2 = called.clone();
        dl.start_job(job("tiny", m.clone()), Box::new(move |_| {
            c2.store(true, Ordering::SeqCst);
            (true, String::new())
        }))
        .unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while !matches!(dl.status(), ModelDownloadStatus::Downloading { done_bytes, .. } if done_bytes > 0) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        let staged = l.model_downloads().join("models").join("tiny");
        assert!(download::part_path(&staged.join("model.bin")).is_file(), "a partial file is on disk mid-download");
        assert_eq!(dl.downloading().as_deref(), Some("tiny-id"));
        let busy = dl.start_job(job("other", m), Box::new(|_| (true, String::new()))).unwrap_err();
        assert_eq!(busy.code, ModelErrorCode::Busy);

        dl.cancel();
        dl.wait(Duration::from_secs(10));
        assert_eq!(dl.status(), ModelDownloadStatus::Idle);
        assert!(!l.model_downloads().exists(), "nothing staged is left behind");
        assert!(!l.models.join("tiny").exists());
        assert!(!called.load(Ordering::SeqCst));
        assert_eq!(dl.downloading(), None);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_pre_v0_1_20_venv_routes_cohere_and_parakeet_through_setup_but_whisper_downloads() {
        if manifest::platform().is_none() {
            return;
        }
        let root = temp("pick-old-venv");
        let l = layout_in(&root);
        old_venv(&l);
        let (dl, _) = downloads(&l);
        for id in ["cohere-nano", "parakeet-v2"] {
            let err = dl.start(id, Box::new(|_| (true, String::new()))).unwrap_err();
            assert_eq!(err.code, ModelErrorCode::RuntimeUpdateNeeded, "{id}");
            assert!(err.message.contains("update"), "{}", err.message);
        }
        // Whisper passes the check and starts (the test layout's server refuses the connection).
        dl.start("whisper-turbo", Box::new(|_| (true, String::new()))).unwrap();
        dl.wait(Duration::from_secs(30));
        assert!(matches!(dl.status(), ModelDownloadStatus::Failed { ref model_id, .. } if model_id == "whisper-turbo"));

        // Switching follows the same rule.
        let parakeet = install(&l, "parakeet-v2");
        let whisper = install(&l, "whisper-turbo");
        let mut s = Settings::default();
        let err = select_model(&mut s, &l, "parakeet-v2", Locks::default()).unwrap_err();
        assert_eq!(err.code, ModelErrorCode::RuntimeUpdateNeeded);
        assert_ne!(s.engine.model, parakeet, "nothing changed");
        assert!(select_model(&mut s, &l, "whisper-turbo", Locks::default()).unwrap());
        assert_eq!(s.engine.model, whisper);

        let list = catalog_status(&l, &s, &ModelDownloadStatus::Idle, Locks::default());
        assert!(list.runtime_update_needed);
        assert!(row(&list, "cohere-nano").needs_runtime_update && row(&list, "parakeet-v2").needs_runtime_update);
        assert!(!row(&list, "whisper-turbo").needs_runtime_update);

        add_platform_packages(&l.venv());
        assert!(select_model(&mut s, &l, "parakeet-v2", Locks::default()).unwrap());
        assert_eq!(dl.start("cohere-nano", Box::new(|_| (true, String::new()))).map(|_| ()).map_err(|e| e.code), Ok(()));
        dl.wait(Duration::from_secs(30));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn switching_is_locked_while_a_meeting_records_and_sets_model_and_compute_together() {
        if manifest::platform().is_none() {
            return;
        }
        let root = temp("pick-select");
        let l = layout_in(&root);
        let whisper = install(&l, "whisper-turbo");
        let mut s = Settings { cohere_offer_resolved: false, ..Settings::default() };
        let before = s.clone();

        let err = select_model(&mut s, &l, "whisper-turbo", Locks { meeting_active: true, ..Locks::default() }).unwrap_err();
        assert_eq!(err.code, ModelErrorCode::MeetingActive);
        assert!(err.message.contains("meeting is recording"), "{}", err.message);
        assert_eq!(s, before, "nothing changes during a meeting");

        assert_eq!(select_model(&mut s, &l, "parakeet-v2", Locks::default()).unwrap_err().code, ModelErrorCode::NotInstalled);
        assert_eq!(select_model(&mut s, &l, "nope", Locks::default()).unwrap_err().code, ModelErrorCode::UnknownModel);
        assert_eq!(s, before);

        assert!(select_model(&mut s, &l, "whisper-turbo", Locks::default()).unwrap(), "engine changed");
        let (_, pick) = manifest::catalog_entry("whisper-turbo").unwrap();
        assert_eq!((s.engine.model.as_str(), s.engine.compute_type.as_str()), (whisper.as_str(), pick.compute_type.as_str()));
        assert!(s.cohere_offer_resolved, "picking any model answers the offer");
        assert!(!select_model(&mut s, &l, "whisper-turbo", Locks::default()).unwrap(), "same model again: no restart");

        // A download may finish during a meeting; the switch waits.
        assert_eq!(auto_switch(true, true, "a", "a"), AutoSwitch::KeepForMeeting);
        assert_eq!(auto_switch(true, false, "a", "a"), AutoSwitch::Switch);
        assert_eq!(auto_switch(true, false, "b", "a"), AutoSwitch::KeepUserChoice);
        assert_eq!(auto_switch(false, false, "a", "a"), AutoSwitch::NotRequested);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn use_and_remove_are_refused_while_speech_setup_runs() {
        if manifest::platform().is_none() {
            return;
        }
        let root = temp("pick-setup");
        let l = layout_in(&root);
        let whisper = install(&l, "whisper-turbo");
        let mut s = Settings::default();
        let before = s.clone();
        let running = Locks { setup_running: true, ..Locks::default() };
        let err = select_model(&mut s, &l, "whisper-turbo", running).unwrap_err();
        assert_eq!(err.code, ModelErrorCode::SetupRunning);
        assert_eq!(s, before, "nothing changes while Setup replaces files");
        let err = remove_model(&l, &s.engine, "whisper-turbo", None, true).unwrap_err();
        assert_eq!(err.code, ModelErrorCode::SetupRunning);
        assert!(l.models.join(&whisper).exists(), "Setup may be re-checking this folder");
        // The list tells the UI, so it can turn Use and Remove off.
        let list = catalog_status(&l, &s, &ModelDownloadStatus::Idle, Locks { setup_running: true, ..Locks::default() });
        assert!(list.setup_running);
        assert!(!catalog_status(&l, &s, &ModelDownloadStatus::Idle, Locks::default()).setup_running);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn remove_never_touches_the_active_model_the_backup_model_or_a_folder_wren_did_not_make() {
        if manifest::platform().is_none() {
            return;
        }
        let root = temp("pick-remove");
        let l = layout_in(&root);
        let cohere = install(&l, "cohere-nano");
        let parakeet = install(&l, "parakeet-v2");
        let whisper = install(&l, "whisper-turbo");
        let engine = EngineSettings::default();
        assert_eq!(engine.model, cohere);

        assert_eq!(remove_model(&l, &engine, "cohere-nano", None, false).unwrap_err().code, ModelErrorCode::ActiveModel);
        assert!(l.models.join(&cohere).exists());
        assert_eq!(remove_model(&l, &engine, "parakeet-v2", Some("parakeet-v2"), false).unwrap_err().code, ModelErrorCode::Busy);
        let backup = EngineSettings { cpu_fallback_model: whisper.clone(), ..EngineSettings::default() };
        assert_eq!(remove_model(&l, &backup, "whisper-turbo", None, false).unwrap_err().code, ModelErrorCode::BackupModel);
        assert_eq!(remove_model(&l, &engine, CUSTOM_ID, None, false).unwrap_err().code, ModelErrorCode::UnknownModel);

        std::fs::remove_file(l.models.join(&whisper).join(REVISION_MARKER)).unwrap();
        assert_eq!(remove_model(&l, &engine, "whisper-turbo", None, false).unwrap_err().code, ModelErrorCode::NotWrenMade);
        assert!(l.models.join(&whisper).exists(), "kept");

        remove_model(&l, &engine, "parakeet-v2", None, false).unwrap();
        assert!(!l.models.join(&parakeet).exists());
        assert_eq!(remove_model(&l, &engine, "parakeet-v2", None, false).unwrap_err().code, ModelErrorCode::NotInstalled);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn on_a_computer_without_the_picker_the_default_model_is_not_called_your_own() {
        // Finding 12: on an Intel Mac or Linux the default model fills the read-only row. The user
        // never set it, so it must not say "Your own model".
        let root = temp("pick-unsupported");
        let l = layout_in(&root);
        let engine = EngineSettings::default();
        let unsupported = custom_row(&l, &engine, false);
        assert!(unsupported.custom && unsupported.active && !unsupported.removable && !unsupported.downloadable);
        assert_eq!(unsupported.description, "Set in settings. This computer can't switch speech models.");
        let own = EngineSettings { model: "my-own-model".into(), ..EngineSettings::default() };
        assert_eq!(custom_row(&l, &own, true).description, "Your own model, set in settings.json.");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_list_shows_three_rows_their_actions_and_a_read_only_custom_row() {
        if manifest::platform().is_none() {
            return;
        }
        let root = temp("pick-list");
        let l = layout_in(&root);
        touch(&venv_python(&l.venv()));
        let parakeet = install(&l, "parakeet-v2");
        let mut s = Settings { cohere_offer_resolved: false, ..Settings::default() };
        s.engine.model = parakeet.clone();
        s.engine.compute_type = manifest::catalog_entry("parakeet-v2").unwrap().1.compute_type.clone();

        let list = catalog_status(&l, &s, &ModelDownloadStatus::Idle, Locks::default());
        assert!(list.supported && !list.runtime_update_needed && !list.meeting_active);
        assert_eq!(list.models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["cohere-nano", "parakeet-v2", "whisper-turbo"]);
        assert_eq!(list.active_model, parakeet);
        assert!(list.show_upgrade_offer, "an unmodified prior default with the offer unanswered");
        let p = row(&list, "parakeet-v2");
        assert!(p.installed && p.active && !p.removable && !p.downloadable && p.disk_bytes > 0);
        assert_eq!(p.label, "Parakeet TDT v2");
        let c = row(&list, "cohere-nano");
        assert!(!c.installed && !c.active && c.downloadable && !c.removable && c.disk_bytes == 0);
        assert_eq!(c.download_bytes, manifest::manifest().models[&c.model].bytes());
        assert!(c.download_bytes > 500_000_000, "a real size: {}", c.download_bytes);

        // While Cohere downloads, its row can't start another or be removed.
        let busy = ModelDownloadStatus::Downloading { model_id: "cohere-nano".into(), label: "x".into(), done_bytes: 1, total_bytes: 2, fraction: 0.5, checking: false };
        let list = catalog_status(&l, &s, &busy, Locks { meeting_active: true, ..Locks::default() });
        assert!(!row(&list, "cohere-nano").downloadable && list.meeting_active);
        assert_eq!(list.download, busy);

        // An installed inactive model can be removed.
        install(&l, "whisper-turbo");
        assert!(row(&catalog_status(&l, &s, &ModelDownloadStatus::Idle, Locks::default()), "whisper-turbo").removable);

        // A model the picker doesn't list stays active in a read-only row.
        s.engine.model = "my-own-model".into();
        touch(&l.models.join("my-own-model").join("model.bin"));
        let list = catalog_status(&l, &s, &ModelDownloadStatus::Idle, Locks::default());
        assert_eq!(list.models.len(), 4);
        let custom = row(&list, CUSTOM_ID);
        assert!(custom.custom && custom.active && custom.installed && !custom.removable && !custom.downloadable);
        assert_eq!(custom.label, "my-own-model");
        assert!(list.models.iter().filter(|m| m.active).count() == 1);
        assert!(!list.show_upgrade_offer);

        let v = serde_json::to_value(&list).unwrap();
        assert_eq!(v["download"]["state"], "idle");
        assert!(v["models"][0]["downloadBytes"].is_u64() && v["models"][0]["needsRuntimeUpdate"].is_boolean());
        assert_eq!(v["showUpgradeOffer"], false);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn an_updater_with_no_settings_file_keeps_the_model_it_has_on_disk() {
        if manifest::platform().is_none() {
            return;
        }
        let root = temp("pick-adopt");
        let l = layout_in(&root);
        let mut s = Settings::default();
        // A new install: nothing on disk, nothing changes.
        assert!(!adopt_installed_prior_default(&mut s, false, &l.models));
        assert_eq!(s, Settings::default());

        let whisper = install(&l, "whisper-turbo");
        assert!(!adopt_installed_prior_default(&mut s, true, &l.models), "a saved file speaks for itself");
        assert!(adopt_installed_prior_default(&mut s, false, &l.models));
        assert_eq!(s.engine.model, whisper);
        assert!(!s.cohere_offer_resolved && s.show_cohere_upgrade_offer());

        // Parakeet (the later default) wins over Whisper when both are there.
        let parakeet = install(&l, "parakeet-v2");
        let mut s = Settings::default();
        assert!(adopt_installed_prior_default(&mut s, false, &l.models));
        assert_eq!(s.engine.model, parakeet);

        // Cohere Nano already there: the default stands.
        install(&l, "cohere-nano");
        let mut s = Settings::default();
        assert!(!adopt_installed_prior_default(&mut s, false, &l.models));
        assert_eq!(s, Settings::default());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn using_the_model_that_is_already_active_says_no_reload_started() {
        if manifest::platform().is_none() {
            return;
        }
        let root = temp("pick-same");
        let l = layout_in(&root);
        install(&l, "whisper-turbo");
        let mut s = Settings::default();
        let first = select_model(&mut s, &l, "whisper-turbo", Locks::default()).unwrap();
        let again = select_model(&mut s, &l, "whisper-turbo", Locks::default()).unwrap();
        assert!(first && !again);
        // The reply is the list plus `reloading`, so the row leaves Loading when nothing restarts.
        let list = catalog_status(&l, &s, &ModelDownloadStatus::Idle, Locks::default());
        let v = serde_json::to_value(ModelSelected { list, reloading: again }).unwrap();
        assert_eq!(v["reloading"], false);
        assert!(v["models"].is_array() && v["activeModel"].is_string(), "the list's own fields stay at the top level");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn model_errors_reach_the_ui_as_code_and_message() {
        let e = ModelError::new(ModelErrorCode::RuntimeUpdateNeeded, "Run setup.");
        assert_eq!(serde_json::to_value(&e).unwrap(), serde_json::json!({ "code": "runtimeUpdateNeeded", "message": "Run setup." }));
        let d = ModelDownloadStatus::Done { model_id: "cohere-nano".into(), label: "C".into(), switched: false, message: "m".into() };
        let v = serde_json::to_value(&d).unwrap();
        assert_eq!((v["state"].as_str(), v["modelId"].as_str(), v["switched"].as_bool()), (Some("done"), Some("cohere-nano"), Some(false)));
    }
}

// ---- Finding 1: Setup and Repair fetch only the models this user uses

/// A Service whose engine settings are `engine`, with every status it emits recorded.
fn service_on(l: &Layout, engine: &EngineSettings) -> Service {
    let fixed = engine.clone();
    Service::new(l.clone(), &venv_python(&l.venv()), Box::new(move || fixed.clone()), Box::new(|_| {}))
}

/// A v0.1.20 runtime: an interpreter and this platform's packages.
fn current_venv(l: &Layout) {
    touch(&venv_python(&l.venv()));
    add_platform_packages(&l.venv());
}

fn put_model(l: &Layout, folder: &str) {
    touch(&l.models.join(folder).join(&manifest::manifest().models[folder].required[0]));
}

fn part_ids(p: &Plan) -> Vec<String> {
    p.parts.iter().filter_map(|x| x.id.strip_prefix("model:").map(str::to_string)).collect()
}

#[test]
fn first_run_setup_fetches_the_manifest_list() {
    let Some((pins, _)) = manifest::platform() else { return };
    let root = temp("first-run");
    let l = layout_in(&root);
    // Nothing installed yet: the default Speech model and the Backup model, as the manifest lists them.
    let fresh = EngineSettings::default();
    assert_eq!(setup_models(&l, &fresh.model, None), pins.models);
    let svc = service_on(&l, &fresh);
    match svc.status() {
        SetupStatus::Needed { plan, .. } => assert_eq!(part_ids(&plan), pins.models),
        other => panic!("{other:?}"),
    }
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_parakeet_users_repair_checks_parakeet_and_never_fetches_cohere_or_backup() {
    if manifest::platform().is_none() {
        return;
    }
    let root = temp("repair-parakeet");
    let l = layout_in(&root);
    current_venv(&l);
    let parakeet = picked("parakeet-v2");
    let cohere = picked("cohere-nano");
    put_model(&l, &parakeet.model);
    let models = setup_models(&l, &parakeet.model, None);
    assert_eq!(models, vec![parakeet.model.clone()]);
    assert!(!models.contains(&cohere.model), "Repair never downloads Cohere for a Parakeet user");
    assert!(!models.contains(&BACKUP_MODEL.to_string()), "Repair never forces small.en on GPU/Apple Silicon");
    let svc = service_on(&l, &parakeet);
    assert_eq!(svc.status(), SetupStatus::NotNeeded);
    let p = svc.inner.plan();
    assert_eq!(part_ids(&p), models);
    assert_eq!(p.parts[1].label, "Speech model (Parakeet TDT v2)");
    assert!(p.parts.iter().all(|x| x.done), "nothing to download");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_runtime_update_for_a_picked_model_fetches_that_model_and_not_cohere() {
    if manifest::platform().is_none() {
        return;
    }
    let root = temp("runtime-update");
    let l = layout_in(&root);
    // A pre-v0.1.20 Whisper user clicks Download on Parakeet: Setup updates the runtime first.
    old_venv(&l);
    let whisper = picked("whisper-turbo");
    let parakeet = picked("parakeet-v2");
    let cohere = picked("cohere-nano");
    put_model(&l, &whisper.model);
    assert_eq!(
        setup_models(&l, &whisper.model, Some(&parakeet.model)),
        vec![whisper.model.clone(), parakeet.model.clone()]
    );
    let svc = service_on(&l, &whisper);
    svc.inner.set_request(Some("parakeet-v2")).unwrap();
    let p = svc.inner.plan();
    let ids = part_ids(&p);
    assert!(ids.contains(&parakeet.model) && !ids.contains(&cohere.model), "{ids:?}");
    assert_eq!(p.download_bytes, p.parts.iter().filter(|x| !x.done).map(|x| x.bytes).sum::<u64>());
    let parakeet_part = p.parts.iter().find(|x| x.id == format!("model:{}", parakeet.model)).unwrap();
    assert!(!parakeet_part.done, "Parakeet is what the user asked for");
    // An unknown picker id is refused before anything starts.
    assert!(svc.inner.set_request(Some("nope")).is_err());
    // Done clears the request: a later repair is about the active model only.
    *svc.inner.awaiting.lock() = Some(0);
    svc.inner.set(SetupStatus::Starting { plan: p });
    svc.on_engine_status(1, &EngineStatus::Ready { model: whisper.model.clone(), device: "cuda".into(), vram_mb: 1 });
    assert!(!part_ids(&svc.inner.plan()).contains(&parakeet.model));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_parakeet_user_whose_model_folder_is_missing_gets_setup_for_parakeet() {
    if manifest::platform().is_none() {
        return;
    }
    let root = temp("parakeet-missing");
    let l = layout_in(&root);
    current_venv(&l);
    let parakeet = picked("parakeet-v2");
    let cohere = picked("cohere-nano");
    let python = venv_python(&l.venv());
    // Before: no word, and the engine fell back to small.en on the CPU.
    assert!(engine_files_missing(&python, &l.models, &parakeet).unwrap().contains("model"));
    let svc = service_on(&l, &parakeet);
    match svc.status() {
        SetupStatus::Needed { plan, .. } => {
            let ids = part_ids(&plan);
            assert_eq!(ids, vec![parakeet.model.clone()]);
            assert!(!ids.contains(&cohere.model));
        }
        other => panic!("{other:?}"),
    }
    put_model(&l, &parakeet.model);
    assert_eq!(engine_files_missing(&python, &l.models, &parakeet), None);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_custom_model_user_outside_first_run_fetches_no_extra_models_on_gpu_or_mac() {
    if manifest::platform().is_none() {
        return;
    }
    let root = temp("custom-repair");
    let l = layout_in(&root);
    current_venv(&l);
    assert_eq!(setup_models(&l, "my-own-model", None), Vec::<String>::new());
    // On Windows CPU tier, repair still keeps the CPU model in place.
    assert_eq!(
        setup_models_for_tier(&l, RuntimeTier::WindowsCpu, "my-own-model", None, SetupMode::Normal),
        vec![BACKUP_MODEL.to_string()]
    );
    let _ = std::fs::remove_dir_all(&root);
}

// ---- Hardware-tiered runtime setup (ADR-0004, Ticket 01) ----

#[test]
fn all_three_runtime_tiers_produce_expected_plans_and_sizes() {
    let root = temp("tiers");
    let l = layout_in(&root);

    // 1. Apple Silicon: MLX runtime + Cohere Nano 8-bit (~930 MB, no small.en).
    let mac_models = setup_models_for_tier(&l, RuntimeTier::AppleSilicon, "cohere-transcribe-2.0-nano-8bit", None, SetupMode::Normal);
    assert_eq!(mac_models, vec!["cohere-transcribe-2.0-nano-8bit"]);
    let mac_plan = plan_for_tier(&l, RuntimeTier::AppleSilicon, &mac_models, RuntimeTier::AppleSilicon, "cohere-transcribe-2.0-nano-8bit");
    assert!(mac_plan.supported);
    assert_eq!(mac_plan.runtime_tier, RuntimeTier::AppleSilicon);
    assert!(!mac_plan.gpu_upgrade_available);
    assert_eq!(part_ids(&mac_plan), vec!["cohere-transcribe-2.0-nano-8bit"]);
    assert!(mac_plan.download_bytes > 900_000_000 && mac_plan.download_bytes < 1_050_000_000, "Apple Silicon ~930 MB: {}", mac_plan.download_bytes);

    // 2. Windows GPU: CUDA runtime + Cohere Nano FP16 (~2.9 GB, no small.en).
    let gpu_models = setup_models_for_tier(&l, RuntimeTier::WindowsGpu, "cohere-transcribe-2.0-nano", None, SetupMode::Normal);
    assert_eq!(gpu_models, vec!["cohere-transcribe-2.0-nano"]);
    let gpu_plan = plan_for_tier(&l, RuntimeTier::WindowsGpu, &gpu_models, RuntimeTier::WindowsGpu, "cohere-transcribe-2.0-nano");
    assert!(gpu_plan.supported);
    assert_eq!(gpu_plan.runtime_tier, RuntimeTier::WindowsGpu);
    assert!(!gpu_plan.gpu_upgrade_available);
    assert_eq!(part_ids(&gpu_plan), vec!["cohere-transcribe-2.0-nano"]);
    assert!(gpu_plan.download_bytes > 2_700_000_000 && gpu_plan.download_bytes < 3_050_000_000, "Windows GPU ~2.9 GB: {}", gpu_plan.download_bytes);

    // 3. Windows CPU: CPU-only runtime + small.en (~600 MB, even if default settings name Cohere).
    let cpu_models = setup_models_for_tier(&l, RuntimeTier::WindowsCpu, "cohere-transcribe-2.0-nano", None, SetupMode::Normal);
    assert_eq!(cpu_models, vec!["small.en"]);
    let cpu_plan = plan_for_tier(&l, RuntimeTier::WindowsCpu, &cpu_models, RuntimeTier::WindowsCpu, "small.en");
    assert!(cpu_plan.supported);
    assert_eq!(cpu_plan.runtime_tier, RuntimeTier::WindowsCpu);
    assert!(!cpu_plan.gpu_upgrade_available);
    assert!(cpu_plan.runtime_tier_note.contains("No NVIDIA") && cpu_plan.runtime_tier_note.contains("slower"), "{}", cpu_plan.runtime_tier_note);
    assert_eq!(part_ids(&cpu_plan), vec!["small.en"]);
    assert!(cpu_plan.download_bytes > 550_000_000 && cpu_plan.download_bytes < 700_000_000, "Windows CPU ~600 MB: {}", cpu_plan.download_bytes);

    // 4. Unsupported hardware.
    let unsup_plan = plan_for_tier(&l, RuntimeTier::Unsupported, &[], RuntimeTier::Unsupported, "");
    assert!(!unsup_plan.supported);
    assert_eq!(unsup_plan.runtime_tier, RuntimeTier::Unsupported);
    assert!(unsup_plan.parts.is_empty());

    // JSON shape exposes camelCase runtimeTier, runtimeTierNote, gpuUpgradeAvailable.
    let v = serde_json::to_value(&cpu_plan).unwrap();
    assert_eq!(v["runtimeTier"], "windowsCpu");
    assert!(v["runtimeTierNote"].as_str().is_some_and(|s| !s.is_empty()));
    assert_eq!(v["gpuUpgradeAvailable"], false);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn env_overrides_control_windows_tier_deterministically() {
    assert_eq!(gpu::parse_tier_override(Some("1"), None), Some(false));
    assert_eq!(gpu::parse_tier_override(Some("true"), None), Some(false));
    assert_eq!(gpu::parse_tier_override(None, Some("1")), Some(true));
    assert_eq!(gpu::parse_tier_override(Some("1"), Some("1")), Some(false), "FORCE_CPU wins if both are set");
    assert_eq!(gpu::parse_tier_override(Some("0"), Some("0")), None);
    assert_eq!(gpu::parse_tier_override(None, None), None);

    // Override short-circuits the hardware probe so CPU/GPU tests are deterministic without touching hardware.
    assert!(!gpu::resolve_windows_gpu(Some("1"), None, || panic!("probe must not run when WREN_FORCE_CPU_TIER=1")));
    assert!(gpu::resolve_windows_gpu(None, Some("1"), || panic!("probe must not run when WREN_FORCE_GPU_TIER=1")));
    assert!(gpu::resolve_windows_gpu(None, None, || true));
    assert!(!gpu::resolve_windows_gpu(None, None, || false));

    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        assert_eq!(gpu::tier_for_target(true), RuntimeTier::WindowsGpu);
        assert_eq!(gpu::tier_for_target(false), RuntimeTier::WindowsCpu);
        // Live probe runs cleanly without crashing or popping dialogs.
        let tier = detect_runtime_tier();
        assert!(matches!(tier, RuntimeTier::WindowsGpu | RuntimeTier::WindowsCpu));
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        assert_eq!(gpu::tier_for_target(false), RuntimeTier::AppleSilicon);
        assert_eq!(detect_runtime_tier(), RuntimeTier::AppleSilicon);
    }
}

#[test]
fn on_demand_backup_model_download_plans_only_small_en() {
    let root = temp("backup-ondemand");
    let l = layout_in(&root);
    current_venv(&l);
    let sp = venv_site_packages(&l.venv());
    std::fs::create_dir_all(sp.join("onnxruntime_gpu-1.23.2.dist-info")).unwrap();
    std::fs::create_dir_all(sp.join("nvidia_cuda_runtime_cu12-12.9.79.dist-info")).unwrap();
    put_model(&l, "cohere-transcribe-2.0-nano");
    assert!(!backup_model_installed(&l.models));

    let models = setup_models_for_tier(&l, RuntimeTier::WindowsGpu, "cohere-transcribe-2.0-nano", None, SetupMode::BackupModel);
    assert_eq!(models, vec![BACKUP_MODEL]);
    let p = plan_for_tier(&l, RuntimeTier::WindowsGpu, &models, RuntimeTier::WindowsGpu, "cohere-transcribe-2.0-nano");
    assert!(p.parts[0].done, "GPU venv is already installed");
    assert_eq!(p.parts[1].id, "model:small.en");
    assert_eq!(p.parts[1].label, "Backup model for slower computers (small.en)");
    assert!(!p.parts[1].done);
    assert_eq!(p.download_bytes, manifest::manifest().models[BACKUP_MODEL].bytes());

    put_model(&l, BACKUP_MODEL);
    assert!(backup_model_installed(&l.models));
    let p2 = plan_for_tier(&l, RuntimeTier::WindowsGpu, &models, RuntimeTier::WindowsGpu, "cohere-transcribe-2.0-nano");
    assert_eq!(p2.download_bytes, 0);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn gpu_upgrade_available_only_for_cpu_install_on_gpu_machine() {
    let root = temp("gpu-upgrade");
    let l = layout_in(&root);

    // Nothing installed yet: no upgrade banner.
    assert!(!gpu_upgrade_available_for(&l, "small.en", RuntimeTier::WindowsGpu));
    assert!(!gpu_upgrade_available_for(&l, "small.en", RuntimeTier::WindowsCpu));

    // Installed CPU venv with marker + small.en.
    old_venv(&l);
    put_model(&l, BACKUP_MODEL);
    let cpu_pins = &manifest::manifest().platforms["windows-x86_64-cpu"];
    write_runtime_marker(&l, RuntimeTier::WindowsCpu, cpu_pins);

    assert_eq!(installed_runtime_tier(&l, BACKUP_MODEL), Some(RuntimeTier::WindowsCpu));
    assert!(venv_has_packages_for_tier(&l.venv(), RuntimeTier::WindowsCpu));
    assert!(!gpu_upgrade_available_for(&l, BACKUP_MODEL, RuntimeTier::WindowsCpu), "still no NVIDIA GPU");
    assert!(gpu_upgrade_available_for(&l, BACKUP_MODEL, RuntimeTier::WindowsGpu), "NVIDIA GPU now available");

    // Normal status on a GPU machine keeps CPU install running without forcing a surprise download,
    // while flagging gpuUpgradeAvailable on both Plan and SpeechModels.
    let eff = effective_tier_for(&l, BACKUP_MODEL, None, SetupMode::Normal, RuntimeTier::WindowsGpu);
    assert_eq!(eff, RuntimeTier::WindowsCpu);
    let cpu_settings = Settings {
        engine: EngineSettings { model: BACKUP_MODEL.into(), compute_type: "int8".into(), ..EngineSettings::default() },
        ..Settings::default()
    };
    let list = models::catalog_status_for_tier(&l, &cpu_settings, &models::ModelDownloadStatus::Idle, models::Locks::default(), RuntimeTier::WindowsGpu);
    assert_eq!(list.runtime_tier, RuntimeTier::WindowsCpu);
    assert!(list.gpu_upgrade_available);
    assert!(list.backup_model_installed);
    assert!(list.runtime_tier_note.contains("NVIDIA"), "{}", list.runtime_tier_note);

    // Explicit GPU upgrade plan targets WindowsGpu + Cohere Nano, marking the CPU venv as not done.
    let up_models = setup_models_for_tier(&l, RuntimeTier::WindowsGpu, BACKUP_MODEL, None, SetupMode::UpgradeToGpu);
    assert_eq!(up_models, vec!["cohere-transcribe-2.0-nano"]);
    let up_plan = plan_for_tier(&l, RuntimeTier::WindowsGpu, &up_models, RuntimeTier::WindowsGpu, BACKUP_MODEL);
    assert_eq!(up_plan.runtime_tier, RuntimeTier::WindowsGpu);
    assert!(up_plan.gpu_upgrade_available);
    assert!(!up_plan.parts[0].done, "CPU venv must be replaced with GPU venv");
    assert!(!up_plan.parts[1].done, "Cohere Nano must be downloaded");

    // Once upgraded to GPU packages, gpuUpgradeAvailable clears.
    let sp = venv_site_packages(&l.venv());
    std::fs::create_dir_all(sp.join("onnxruntime_gpu-1.23.2.dist-info")).unwrap();
    std::fs::create_dir_all(sp.join("nvidia_cuda_runtime_cu12-12.9.79.dist-info")).unwrap();
    let gpu_pins = &manifest::manifest().platforms["windows-x86_64"];
    write_runtime_marker(&l, RuntimeTier::WindowsGpu, gpu_pins);
    assert!(!gpu_upgrade_available_for(&l, "cohere-transcribe-2.0-nano", RuntimeTier::WindowsGpu));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn fresh_windows_cpu_profile_defaults_to_small_en_int8_without_breaking_existing_settings() {
    let mut fresh = Settings::default();
    assert!(configure_fresh_profile_for_tier(&mut fresh, false, RuntimeTier::WindowsCpu));
    assert_eq!(fresh.engine.model, "small.en");
    assert_eq!(fresh.engine.compute_type, "int8");
    assert!(fresh.cohere_offer_resolved);

    // Existing settings.json is never overwritten.
    let mut existing = Settings::default();
    assert!(!configure_fresh_profile_for_tier(&mut existing, true, RuntimeTier::WindowsCpu));
    assert_eq!(existing, Settings::default());

    // GPU and Apple Silicon fresh installs stay on Cohere Nano.
    for tier in [RuntimeTier::WindowsGpu, RuntimeTier::AppleSilicon, RuntimeTier::Unsupported] {
        let mut s = Settings::default();
        assert!(!configure_fresh_profile_for_tier(&mut s, false, tier));
        assert_eq!(s, Settings::default());
    }
}

#[test]
fn cpu_sidecar_project_and_lock_have_no_cuda_wheels_and_are_bundled() {
    let sidecar = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("sidecar");
    let pyproj = std::fs::read_to_string(sidecar.join("cpu").join("pyproject.toml")).expect("sidecar/cpu/pyproject.toml");
    let lock = std::fs::read_to_string(sidecar.join("cpu").join("uv.lock")).expect("sidecar/cpu/uv.lock");
    for req in ["faster-whisper==1.2.1", "ctranslate2==4.8.4", "numpy>=2,<3"] {
        assert!(pyproj.contains(req), "{req} in sidecar/cpu/pyproject.toml");
    }
    for pkg in ["name = \"faster-whisper\"", "name = \"ctranslate2\"", "name = \"numpy\""] {
        assert!(lock.contains(pkg), "{pkg} in sidecar/cpu/uv.lock");
    }
    for forbidden in ["onnxruntime-gpu", "nvidia-cublas", "nvidia-cudnn", "nvidia-cuda-runtime", "nvidia-cufft"] {
        assert!(!pyproj.contains(forbidden), "{forbidden} must not be in cpu pyproject.toml");
        assert!(!lock.contains(forbidden), "{forbidden} must not be in cpu uv.lock");
    }
    let tauri_conf: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let resources: Vec<&str> = tauri_conf["bundle"]["resources"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|v| v.as_str())
        .collect();
    assert!(resources.contains(&"../sidecar/cpu/pyproject.toml"), "{resources:?}");
    assert!(resources.contains(&"../sidecar/cpu/uv.lock"), "{resources:?}");
}

#[test]
fn has_completed_install_requires_runtime_model_and_no_interrupted_setup() {
    let root = temp("completed-install");
    let paths = crate::paths::Paths { roaming: root.join("roaming"), local: root.join("local") };
    let l = Layout::from_paths(&paths);
    assert!(!has_completed_install(&paths), "empty install is not completed");

    // Only .venv swapped in (user quit mid-model download before models finished): must NOT count as completed.
    touch(&paths.runtime_python());
    assert!(!has_completed_install(&paths), ".venv alone without a model is not completed");

    // Add a real manifest model (small.en) plus setup-cache (interrupted mid-setup): still NOT completed.
    let small = &manifest::manifest().models[BACKUP_MODEL];
    for f in &small.files {
        touch(&l.models.join(BACKUP_MODEL).join(&f.name));
    }
    std::fs::create_dir_all(&l.cache).unwrap();
    assert!(!has_completed_install(&paths), "setup-cache means setup was interrupted");

    // Once setup-cache is cleared, a prior install with .venv + model counts as completed.
    std::fs::remove_dir_all(&l.cache).unwrap();
    assert!(has_completed_install(&paths), "completed install without settings.json skips onboarding");

    // Pending repair marker also prevents skipping setup.
    set_repair_pending(&l).unwrap();
    assert!(!has_completed_install(&paths));

    let _ = std::fs::remove_dir_all(&root);
}
