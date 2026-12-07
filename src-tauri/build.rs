fn main() {
    // Each command becomes a permission (`allow-set-timer-state`, `allow-open-print-page`); the
    // remote capabilities grant exactly these to the production origin and nothing else.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["set_timer_state", "open_print_page"])),
    )
    .expect("failed to run tauri-build");
}
