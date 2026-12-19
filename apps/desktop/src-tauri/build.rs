fn main() {
    // Name the app's own commands so the capability file can allow exactly these
    // for the live site, and nothing else.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&["google_sign_in", "open_external"]),
        ),
    )
    .expect("failed to run tauri-build");
}
