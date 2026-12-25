//! The pool of machines (`GET /api/tasks/pool`): the kit asks testing.nvim and passes its answer on (`appkit_hub::pool`);
//! what is this hub's own is which engine it asks, with which Neovim and in which environment, and the name of this
//! computer, which the page compares the claims of the tasks with.

use std::ffi::{OsStr, OsString};
use std::path::PathBuf;
use std::sync::Arc;

use appkit_hub::pool::{FindEngine, PoolProgram};

use crate::config::{self, Env, FileConfig};
use crate::discovery::{self, TestingEngine};

/// How this hub finds the engine: the settings are read anew at each look, as a person may have changed them since the
/// start. No engine, no Neovim or settings that cannot be read: `None`, and the page says so.
#[must_use]
pub fn find_engine(dir: PathBuf, env: Env) -> FindEngine {
    Arc::new(move || {
        let file = config::load_file(&dir).ok()?.effective();
        program(&file, &env, std::env::vars_os())
    })
}

fn program(
    file: &FileConfig,
    env: &Env,
    inherited: impl IntoIterator<Item = (OsString, OsString)>,
) -> Option<PoolProgram> {
    let engine = discovery::testing_engine(file, env)?;
    Some(PoolProgram {
        program: discovery::nvim_program(file, env)?,
        args: ["--headless", "-u", "NONE", "-i", "NONE", "-n", "-l"]
            .into_iter()
            .map(OsString::from)
            .chain([discovery::testing_script(&engine.dir).into_os_string()])
            .collect(),
        env: environment(&engine, inherited),
    })
}

/// The whole environment of the child: that of the hub, as testing.nvim starts `ssh`, `git` and `wsl` and finds its list
/// of machines, its queue and the role of this computer by variables (`HOME`, `XDG_*`, `TESTING_*`, `NVIM_MACHINE_ROLE`).
/// Left out: the runtime of another Neovim, and what is the business of the tasks engine alone (`TASKS_*`: the vault).
fn environment(
    engine: &TestingEngine,
    inherited: impl IntoIterator<Item = (OsString, OsString)>,
) -> Vec<(OsString, OsString)> {
    const LIB: &str = "LIB_NVIM_DIR";
    let named = |name: &OsStr, other: &str| name.eq_ignore_ascii_case(other);
    let mut out: Vec<(OsString, OsString)> = inherited
        .into_iter()
        .filter(|(name, _)| {
            !named(name, "VIM")
                && !named(name, "VIMRUNTIME")
                && !crate::sheetrun::is_engine_var(name)
                && !(engine.lib_dir.is_some() && named(name, LIB))
        })
        .collect();
    if let Some(lib) = &engine.lib_dir {
        out.push((LIB.into(), lib.into()));
    }
    out
}

/// The name of this computer, as a claim of a task made here gives it (tasks.nvim asks the system for it); empty where
/// it is not known, and then the page finds this computer in the list like any other. Windows says it in
/// `COMPUTERNAME`, Linux in a file; macOS says it in neither.
#[must_use]
pub fn host_name(env: &Env) -> String {
    let said = env
        .get("COMPUTERNAME")
        .and_then(|name| name.to_str().map(str::to_owned));
    let said = said.or_else(|| std::fs::read_to_string("/proc/sys/kernel/hostname").ok());
    said.map(|name| name.trim().to_owned())
        .filter(|name| plain(name))
        .unwrap_or_default()
}

/// A name as the engine takes one into a claim.
fn plain(name: &str) -> bool {
    (1..=253).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use hub_testkit::scratch::Scratch;

    fn pairs(list: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
        list.iter().map(|(n, v)| (n.into(), v.into())).collect()
    }

    fn value<'a>(env: &'a [(OsString, OsString)], name: &str) -> Vec<&'a str> {
        env.iter()
            .filter(|(n, _)| n.eq_ignore_ascii_case(name))
            .filter_map(|(_, v)| v.to_str())
            .collect()
    }

    #[test]
    fn the_child_gets_the_environment_of_the_hub_without_the_vault_and_a_foreign_runtime() {
        let engine = TestingEngine {
            dir: "t".into(),
            lib_dir: Some("of-the-bundle".into()),
        };
        let env = environment(
            &engine,
            pairs(&[
                ("PATH", "p"),
                ("XDG_STATE_HOME", "s"),
                ("TESTING_HOSTS", "h"),
                ("NVIM_MACHINE_ROLE", "workstation"),
                ("TASKS_VAULT", "secret"),
                ("tasks_marker_docs", "secret"),
                ("VIMRUNTIME", "r"),
                ("Vim", "r"),
                ("lib_nvim_dir", "of-the-shell"),
            ]),
        );
        for (name, kept) in [
            ("PATH", "p"),
            ("XDG_STATE_HOME", "s"),
            ("TESTING_HOSTS", "h"),
            // without it the engine would not know that it is on the work machine
            ("NVIM_MACHINE_ROLE", "workstation"),
            ("LIB_NVIM_DIR", "of-the-bundle"),
        ] {
            assert_eq!(value(&env, name), [kept], "{name}");
        }
        for gone in ["TASKS_VAULT", "TASKS_MARKER_DOCS", "VIMRUNTIME", "VIM"] {
            assert!(value(&env, gone).is_empty(), "{gone}");
        }
    }

    #[test]
    fn an_engine_that_finds_its_own_lib_keeps_the_one_of_the_shell() {
        let engine = TestingEngine {
            dir: "t".into(),
            lib_dir: None,
        };
        let env = environment(&engine, pairs(&[("LIB_NVIM_DIR", "of-the-shell")]));
        assert_eq!(value(&env, "LIB_NVIM_DIR"), ["of-the-shell"]);
    }

    #[test]
    fn the_program_is_the_neovim_of_the_settings_with_the_script_of_the_engine() {
        let dir = Scratch::new("pool-program");
        let nvim = dir.join("nvim-of-the-settings");
        std::fs::write(&nvim, "").unwrap();
        let env = Env::from_pairs([("TESTING_ENGINE_DIR", dir.join("testing.nvim"))]);
        let file = FileConfig {
            nvim: Some(nvim.clone()),
            ..FileConfig::default()
        };
        let found = program(&file, &env, []).unwrap();
        assert_eq!(found.program, nvim);
        let script = discovery::testing_script(&dir.join("testing.nvim"));
        assert_eq!(found.args[found.args.len() - 2], "-l");
        assert_eq!(found.args.last().unwrap(), script.as_os_str());
        // a Neovim that is not there is no program
        std::fs::remove_file(&nvim).unwrap();
        assert_eq!(program(&file, &env, []), None);
    }

    #[test]
    fn the_name_of_this_computer_is_a_plain_name_or_none() {
        let of = |name: &str| host_name(&Env::from_pairs([("COMPUTERNAME", name)]));
        assert_eq!(of("DESK-1"), "DESK-1");
        assert_eq!(of("two words"), "");
        assert_eq!(of("<b>"), "");
    }
}
