// The Outpost program travels inside the setup program. CI builds Outpost first
// and names its .exe in OUTPOST_PAYLOAD; without it (a local check) the setup
// program is built with an empty payload and refuses to install.
use std::{env, fs, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-env-changed=OUTPOST_PAYLOAD");
    let out = PathBuf::from(env::var("OUT_DIR").unwrap()).join("payload.bin");
    match env::var("OUTPOST_PAYLOAD") {
        Ok(path) if !path.is_empty() => {
            println!("cargo:rerun-if-changed={path}");
            fs::copy(&path, &out).unwrap_or_else(|e| panic!("OUTPOST_PAYLOAD {path}: {e}"));
        }
        _ => fs::write(&out, b"").unwrap(),
    }
    tauri_build::build()
}
