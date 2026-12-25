//! Find Neovim, the engine checkout and the vault, and probe them: the search is the kit's, the
//! names it looks for (`TASKS_VAULT`, `TASKS_NVIM`, `TASKS_ENGINE_DIR`, the `tasks.nvim` checkout
//! and its `scripts/tasks.lua`) are stated here.

use std::path::{Path, PathBuf};

use appkit_hub::discovery::AppInputs;
pub use appkit_hub::discovery::{parse_nvim_version, DiscoverySpec, Setup, SetupProblem, MIN_NVIM};

use crate::bundle::Bundled;
use crate::config::{Env, FileConfig};

/// What the hub looks for.
pub const SPEC: DiscoverySpec = DiscoverySpec {
    vault_var: "TASKS_VAULT",
    nvim_var: "TASKS_NVIM",
    engine_dir_var: "TASKS_ENGINE_DIR",
    engine_name: "tasks.nvim",
    engine_script: &["scripts", "tasks.lua"],
};

/// The engine entry point inside a tasks.nvim checkout.
#[must_use]
pub fn engine_script(engine_dir: &Path) -> PathBuf {
    appkit_hub::discovery::engine_script(&SPEC, engine_dir)
}

/// Resolve everything the engine needs and probe Neovim.
///
/// # Errors
///
/// The first [`SetupProblem`] in the order settings, vault, Neovim, engine.
pub async fn discover(file: &FileConfig, env: &Env) -> Result<Setup, SetupProblem> {
    let file = with_bundled(file, env, crate::bundle::current(env));
    let inputs = AppInputs {
        lib_dir: file.app.lib_dir.as_deref(),
        extra_areas: &file.app.extra_areas,
    };
    appkit_hub::discovery::discover(&SPEC, &file, inputs, env).await
}

/// The testing.nvim that lists the machines of the pool (`testing machines --json`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TestingEngine {
    pub dir: PathBuf,
    /// The lib.nvim to name to it in `LIB_NVIM_DIR`; `None`: it finds its own.
    pub lib_dir: Option<PathBuf>,
}

/// Where testing.nvim stands, in the order of the engine: `TESTING_ENGINE_DIR`, then what this program carries, then
/// `$REPOS_DIR/testing.nvim`. `None` when none of them is there: then there is no pool to show, and nothing else changes.
/// A folder set by hand is taken as it is, also a wrong one: its error is told instead of another engine answering.
#[must_use]
pub fn testing_engine(file: &FileConfig, env: &Env) -> Option<TestingEngine> {
    testing_engine_of(file, env, crate::bundle::current(env))
}

fn testing_engine_of(
    file: &FileConfig,
    env: &Env,
    bundled: Option<&Bundled>,
) -> Option<TestingEngine> {
    let own = |dir| TestingEngine { dir, lib_dir: None };
    if let Some(dir) = env.path("TESTING_ENGINE_DIR") {
        return Some(own(dir));
    }
    if let Some(bundled) = bundled {
        // A lib.nvim set by hand is the one of both engines.
        let lib = file.app.lib_dir.clone();
        let lib = lib.or_else(|| env.path("LIB_NVIM_DIR"));
        let lib = lib.or_else(|| env.path("LIB_NVIM_PATH"));
        return Some(TestingEngine {
            dir: bundled.testing_dir.clone(),
            lib_dir: Some(lib.unwrap_or_else(|| bundled.lib_dir.clone())),
        });
    }
    let dir = env.path("REPOS_DIR")?.join("testing.nvim");
    testing_script(&dir).is_file().then(|| own(dir))
}

/// The Neovim the engines run in, without a probe, in the order of [`discover`]: the settings, `TASKS_NVIM`, what this
/// program carries, `PATH`. `None` when there is none, or when the one set by hand is not there.
#[must_use]
pub fn nvim_program(file: &FileConfig, env: &Env) -> Option<PathBuf> {
    let set = with_bundled(file, env, crate::bundle::current(env)).nvim;
    let wanted = set
        .or_else(|| env.path(SPEC.nvim_var))
        .unwrap_or_else(|| "nvim".into());
    // A bare name is looked up on `PATH`; a path is taken as it is.
    if wanted.components().count() == 1 && wanted.is_relative() {
        let name = wanted.to_string_lossy();
        let name = name.strip_suffix(".exe").unwrap_or(&name);
        return crate::repos::status::program_on(
            env.get("PATH").map(std::ffi::OsString::as_os_str),
            name,
        );
    }
    let wanted = std::path::absolute(&wanted).ok()?;
    wanted.is_file().then_some(wanted)
}

/// The entry point inside a testing.nvim checkout.
#[must_use]
pub fn testing_script(dir: &Path) -> PathBuf {
    dir.join("scripts").join("testing.lua")
}

/// What was set by hand goes first; what was not comes from the engine this program carries, and only without one is the
/// machine searched. The kit searches `PATH` and `REPOS_DIR` after the settings, so that is where the bundle goes in.
fn with_bundled(file: &FileConfig, env: &Env, bundled: Option<&Bundled>) -> FileConfig {
    let mut out = file.clone();
    let Some(bundled) = bundled else {
        return out;
    };
    if out.nvim.is_none() && env.get(SPEC.nvim_var).is_none() {
        out.nvim = Some(bundled.nvim.clone());
    }
    // The lib goes with its engine: a checkout of the engine set by hand looks for the lib beside it, as it always did.
    if out.engine_dir.is_none() && env.get(SPEC.engine_dir_var).is_none() {
        out.engine_dir = Some(bundled.engine_dir.clone());
        let lib_set = env.get("LIB_NVIM_DIR").is_some() || env.get("LIB_NVIM_PATH").is_some();
        if out.app.lib_dir.is_none() && !lib_set {
            out.app.lib_dir = Some(bundled.lib_dir.clone());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_was_set_by_hand_goes_before_the_engine_of_the_program() {
        let bundled = Bundled {
            root: PathBuf::from("B"),
            nvim: PathBuf::from("B/nvim.exe"),
            engine_dir: PathBuf::from("B/tasks.nvim"),
            lib_dir: PathBuf::from("B/lib.nvim"),
            testing_dir: PathBuf::from("B/testing.nvim"),
        };
        let none = Env::from_pairs(Vec::<(&str, &str)>::new());
        let empty = FileConfig::default();

        // Nothing set: the bundle.
        let got = with_bundled(&empty, &none, Some(&bundled));
        assert_eq!(got.nvim, Some(bundled.nvim.clone()));
        assert_eq!(got.engine_dir, Some(bundled.engine_dir.clone()));
        assert_eq!(got.app.lib_dir, Some(bundled.lib_dir.clone()));

        // No bundle: nothing is filled in, the kit searches the machine.
        let got = with_bundled(&empty, &none, None);
        assert_eq!(
            (got.nvim, got.engine_dir, got.app.lib_dir),
            (None, None, None)
        );

        // The environment.
        let set = Env::from_pairs([
            ("TASKS_NVIM", "n"),
            ("TASKS_ENGINE_DIR", "e"),
            ("LIB_NVIM_DIR", "l"),
        ]);
        let got = with_bundled(&empty, &set, Some(&bundled));
        assert_eq!(
            (got.nvim, got.engine_dir, got.app.lib_dir),
            (None, None, None)
        );

        // An engine set by hand keeps the lib it finds itself.
        let set = Env::from_pairs([("TASKS_ENGINE_DIR", "e")]);
        let got = with_bundled(&empty, &set, Some(&bundled));
        assert_eq!(got.nvim, Some(bundled.nvim.clone()));
        assert_eq!((got.engine_dir, got.app.lib_dir), (None, None));

        // The settings.
        let file = FileConfig {
            nvim: Some(PathBuf::from("mine")),
            ..FileConfig::default()
        };
        let got = with_bundled(&file, &none, Some(&bundled));
        assert_eq!(got.nvim, Some(PathBuf::from("mine")));
        assert_eq!(got.engine_dir, Some(bundled.engine_dir.clone()));
    }

    #[test]
    fn the_testing_engine_is_the_one_set_by_hand_then_the_bundled_then_the_one_on_the_machine() {
        let bundled = Bundled {
            root: PathBuf::from("B"),
            nvim: PathBuf::from("B/nvim.exe"),
            engine_dir: PathBuf::from("B/tasks.nvim"),
            lib_dir: PathBuf::from("B/lib.nvim"),
            testing_dir: PathBuf::from("B/testing.nvim"),
        };
        let none = FileConfig::default();
        let repos = std::env::temp_dir().join(format!("tasks-testing-dir-{}", std::process::id()));
        let checkout = repos.join("testing.nvim");
        std::fs::create_dir_all(checkout.join("scripts")).unwrap();
        let repos_dir = repos.to_str().unwrap();
        let env = |pairs: &[(&str, &str)]| Env::from_pairs(pairs.to_vec());
        let found = |dir: &Path, lib: Option<&str>| {
            Some(TestingEngine {
                dir: dir.to_owned(),
                lib_dir: lib.map(PathBuf::from),
            })
        };

        // A folder without the script is no checkout.
        let machine = env(&[("REPOS_DIR", repos_dir)]);
        let empty = testing_engine_of(&none, &machine, None);
        std::fs::write(testing_script(&checkout), "").unwrap();
        let there = testing_engine_of(&none, &machine, None);
        let both = testing_engine_of(&none, &machine, Some(&bundled));
        std::fs::remove_dir_all(&repos).unwrap();
        assert_eq!(empty, None);
        assert_eq!(there, found(&checkout, None));
        assert_eq!(both, found(Path::new("B/testing.nvim"), Some("B/lib.nvim")));

        assert_eq!(testing_engine_of(&none, &env(&[]), None), None);
        // By hand: with the lib it finds itself, and also when nothing is there.
        let set = env(&[("TESTING_ENGINE_DIR", "mine"), ("REPOS_DIR", repos_dir)]);
        assert_eq!(
            testing_engine_of(&none, &set, Some(&bundled)),
            found(Path::new("mine"), None)
        );
        // A lib set by hand goes with the engine of the program, the settings first.
        let mut file = FileConfig::default();
        for (name, value) in [("LIB_NVIM_PATH", "p"), ("LIB_NVIM_DIR", "l")] {
            let lib = env(&[("LIB_NVIM_PATH", "p"), (name, value)]);
            assert_eq!(
                testing_engine_of(&none, &lib, Some(&bundled)),
                found(Path::new("B/testing.nvim"), Some(value))
            );
        }
        file.app.lib_dir = Some(PathBuf::from("s"));
        assert_eq!(
            testing_engine_of(&file, &env(&[("LIB_NVIM_DIR", "l")]), Some(&bundled)),
            found(Path::new("B/testing.nvim"), Some("s"))
        );
    }

    /// These names are in the environments of people: a rename is a migration.
    #[test]
    fn the_names_that_are_searched_do_not_move() {
        assert_eq!(SPEC.vault_var, "TASKS_VAULT");
        assert_eq!(SPEC.nvim_var, "TASKS_NVIM");
        assert_eq!(SPEC.engine_dir_var, "TASKS_ENGINE_DIR");
        let script = engine_script(Path::new("E"));
        assert_eq!(
            script,
            Path::new("E").join("scripts").join("tasks.lua"),
            "{script:?}"
        );
    }

    #[test]
    fn the_engine_is_looked_for_under_its_own_name() {
        let problem = SetupProblem::EngineNotFound {
            name: SPEC.engine_name,
            tried: vec!["x".to_owned()],
        };
        assert_eq!(
            problem.to_string(),
            "the tasks.nvim checkout was not found (tried: x)"
        );
    }
}
