// Embeds the built interface (`ui/dist`) into the binary.
//
// A build without `ui/dist` embeds nothing and the hub shows its placeholder
// page; a build with it serves the interface from memory with no file to
// find at run time. The files are the same as `src/ui.rs` accepts: the
// `index.html` and the files directly in `assets/`, plain names, a short
// list of types, none over 4 MiB.
//
// Cargo decides by modification times whether to run a build script again,
// and every run makes it compile the crate again, whatever the script wrote.
// So the script names the folders whose change matters:
//
// - With `ui/dist` and `ui/dist-mobile` it watches those two (cargo looks at
//   every file and folder in them): a new build of a page, a changed or
//   added file.
// - Without one of them, it watches `ui`, the folder they appear in. A folder
//   that is moved back into place keeps the old times of its files, but
//   moving it in changes the time of `ui`, so the next build sees it.
//
// What it writes holds a hash of the files and is written only when it
// differs. One case is left: a folder swapped for another one with no build
// in between; `cargo clean -p tasks-hub` builds it again.
// `tools/check-hub-rebuild.py` runs these cases through cargo.

use std::fmt::Write as _;
use std::path::{Path, PathBuf};

// The gzip versions of the phone page; the tests of `src/ui.rs` check them with the same code.
#[path = "src/precompress.rs"]
mod precompress;

const MAX_FILE: u64 = 4 * 1024 * 1024;

fn content_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "webmanifest" => "application/manifest+json",
        _ => return None,
    })
}

fn plain_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// FNV-1a, 64 bit: a fingerprint of the files, not a security measure.
fn fnv(hash: &mut u64, bytes: &[u8]) {
    for b in bytes {
        *hash ^= u64::from(*b);
        *hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
}

fn main() {
    // The engine the program may carry (`tools/pack-engine.py`, `src/bundle.rs`): only a build that names one has one.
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

    let manifest = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("manifest dir"));
    let dist = manifest.join("..").join("..").join("ui").join("dist");
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("out dir")).join("ui_embedded.rs");
    // Watch `ui/dist` and `ui/dist-mobile`, or `ui` while one is missing (see above). A path that is not there
    // counts as changed on every build, so without `ui` (the crate built on its own) the script itself is watched.
    let ui = manifest.join("..").join("..").join("ui");
    let pages = [dist.clone(), ui.join("dist-mobile")];
    if pages.iter().all(|page| page.is_dir()) {
        for page in &pages {
            println!("cargo:rerun-if-changed={}", page.display());
        }
    } else if ui.is_dir() {
        println!("cargo:rerun-if-changed={}", ui.display());
    } else {
        println!(
            "cargo:rerun-if-changed={}",
            manifest.join("build.rs").display()
        );
    }

    // The icon of the program, which Explorer shows and a link takes from its target. The file is
    // the compiled resource the icon generator writes; the linker of MSVC takes it as it is.
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        let res = manifest
            .join("..")
            .join("..")
            .join("assets")
            .join("tasks-desktop.res");
        println!("cargo:rerun-if-changed={}", res.display());
        println!("cargo:rustc-link-arg-bins={}", res.display());
    }

    let mut entries: Vec<(String, PathBuf)> = Vec::new();
    if dist.join("index.html").is_file() {
        entries.push(("index.html".to_owned(), dist.join("index.html")));
        if let Ok(dir) = std::fs::read_dir(dist.join("assets")) {
            for entry in dir.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if plain_name(&name)
                    && entry.path().is_file()
                    && content_type(&entry.path()).is_some()
                {
                    entries.push((format!("assets/{name}"), entry.path()));
                }
            }
        }
    }
    // The phone page (tasks-mobile, `tools/build-mobile.py` from `mobile.lock`), served under `/m/`: its page,
    // manifest and worker, and the files directly in `assets/` and `icons/`. CI and the release builds set
    // TASKS_HUB_REQUIRE_MOBILE, so that a build without it fails instead of shipping a hub with no phone page.
    println!("cargo:rerun-if-env-changed=TASKS_HUB_REQUIRE_MOBILE");
    let mobile = manifest
        .join("..")
        .join("..")
        .join("ui")
        .join("dist-mobile");
    if mobile.join("index.html").is_file() {
        for name in ["index.html", "manifest.webmanifest", "sw.js"] {
            if mobile.join(name).is_file() {
                entries.push((format!("m/{name}"), mobile.join(name)));
            }
        }
        for sub in ["assets", "icons"] {
            if let Ok(dir) = std::fs::read_dir(mobile.join(sub)) {
                for entry in dir.flatten() {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    if plain_name(&name)
                        && entry.path().is_file()
                        && content_type(&entry.path()).is_some()
                    {
                        entries.push((format!("m/{sub}/{name}"), entry.path()));
                    }
                }
            }
        }
    } else {
        assert!(
            std::env::var_os("TASKS_HUB_REQUIRE_MOBILE").is_none(),
            "TASKS_HUB_REQUIRE_MOBILE is set but ui/dist-mobile/index.html is missing: run tools/build-mobile.py"
        );
    }
    entries.sort();

    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut body = String::new();
    // The gzip versions of the phone page (src/precompress.rs), written beside the table and embedded with it. The
    // phone page crosses a network (the tailnet); the desktop page is answered on loopback only, where its versions
    // would add 0.8 MB to the binary and save nothing that can be measured.
    let packed_dir = out.with_file_name("ui_gzip");
    std::fs::create_dir_all(&packed_dir).expect("make the folder of the gzip versions");
    let mut packed_body = String::new();
    for (key, path) in &entries {
        let bytes = std::fs::read(path).expect("read an interface file");
        assert!(
            (bytes.len() as u64) <= MAX_FILE,
            "{} is larger than {MAX_FILE} bytes",
            path.display()
        );
        fnv(&mut hash, key.as_bytes());
        fnv(&mut hash, &bytes);
        let canonical = path.canonicalize().unwrap_or_else(|_| path.clone());
        let kind = content_type(path).expect("checked above");
        // `{:?}` escapes backslashes and quotes of a Windows path.
        writeln!(
            body,
            "    ({key:?}, {kind:?}, include_bytes!({:?})),",
            canonical.display().to_string()
        )
        .expect("write to a string");
        if let Some(packed) = (key.starts_with("m/") && precompress::compressible(kind))
            .then(|| precompress::gzip(&bytes))
            .flatten()
        {
            let file = packed_dir.join(format!("{}.gz", key.replace('/', "_")));
            // Written only when it differs, as the table below.
            if std::fs::read(&file).ok().as_deref() != Some(packed.as_slice()) {
                std::fs::write(&file, &packed).expect("write a gzip version");
            }
            let canonical = file.canonicalize().unwrap_or(file);
            writeln!(
                packed_body,
                "    ({key:?}, include_bytes!({:?})),",
                canonical.display().to_string()
            )
            .expect("write to a string");
        }
    }

    let mut code = String::new();
    writeln!(
        code,
        "// generated by build.rs; the files hash to {hash:016x}"
    )
    .expect("string");
    code.push_str("pub static EMBEDDED: &[(&str, &str, &[u8])] = &[\n");
    code.push_str(&body);
    code.push_str("];\n");
    code.push_str("pub static EMBEDDED_GZIP: &[(&str, &[u8])] = &[\n");
    code.push_str(&packed_body);
    code.push_str("];\n");

    // Written only when it differs: an unchanged file does not make the
    // crate build again.
    if std::fs::read_to_string(&out).ok().as_deref() != Some(code.as_str()) {
        std::fs::write(out, code).expect("write the embedded table");
    }
}
