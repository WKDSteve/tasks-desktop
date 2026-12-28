// Puts the built interface, the icon and, when one is named, an engine into the program. What may be in a page and when
// cargo runs this again stands in `appkit_embed`; `tools/check-hub-rebuild.py` runs those cases through cargo.

use std::path::Path;

use appkit_embed::{Folder, Pages};

fn main() {
    engine_bundle();
    // The phone page (tasks-mobile, `tools/build-mobile.py` from `mobile.lock`) is served under `/m/`. CI and the release
    // builds set TASKS_HUB_REQUIRE_MOBILE, so that a build without it fails instead of shipping a hub with no phone page.
    // It crosses a network (the tailnet), so it has gzip versions. The desktop page is answered on loopback only, where
    // they would add 0.8 MB to the binary and save nothing that can be measured.
    Pages::new("../../ui")
        .folder(Folder::new("dist"))
        .folder(
            Folder::phone("dist-mobile")
                .gzip()
                .required_by("TASKS_HUB_REQUIRE_MOBILE", "run tools/build-mobile.py"),
        )
        .write();
    appkit_embed::program_icon("../../assets/tasks-desktop.res");
}

/// The engine the program may carry (`tools/pack-engine.py`, `src/bundle.rs`): only a build that names one has one.
fn engine_bundle() {
    println!("cargo:rustc-check-cfg=cfg(engine_bundle)");
    println!("cargo:rerun-if-env-changed=TASKS_HUB_ENGINE_BUNDLE");
    if let Some(file) = std::env::var_os("TASKS_HUB_ENGINE_BUNDLE") {
        // A relative path is from the top of the workspace: cargo runs this in the folder of the crate.
        let top = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..");
        let file =
            std::fs::canonicalize(top.join(&file)).expect("TASKS_HUB_ENGINE_BUNDLE names no file");
        println!("cargo:rerun-if-changed={}", file.display());
        println!("cargo:rustc-cfg=engine_bundle");
        println!(
            "cargo:rustc-env=TASKS_HUB_ENGINE_BUNDLE_FILE={}",
            file.display()
        );
    }
}
