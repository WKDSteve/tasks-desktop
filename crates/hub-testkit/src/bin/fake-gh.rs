//! A stand-in for `gh` in the tests of the choice of a vault on GitHub (`tests/it/github_vault.rs`). It is copied into a
//! folder of the test and answers from `answers.json` beside it: the first key that is one of its arguments says what
//! to print (`stdout`, a JSON value; `stderr`, a text) and how to end (`code`). What it was called with goes to
//! `calls.txt`.

use std::io::Write as _;

fn main() {
    let me = std::env::current_exe().expect("the path of this program");
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(me.with_file_name("calls.txt"))
        .expect("calls.txt");
    writeln!(log, "{}", args.join(" ")).expect("calls.txt");
    let answers = std::fs::read(me.with_file_name("answers.json")).expect("answers.json");
    let answers: serde_json::Value = serde_json::from_slice(&answers).expect("answers.json");
    let Some(answer) = args.iter().find_map(|a| answers.get(a)) else {
        eprintln!("no answer");
        std::process::exit(1);
    };
    if let Some(out) = answer.get("stdout") {
        println!("{out}");
    }
    if let Some(text) = answer["stderr"].as_str() {
        eprintln!("{text}");
    }
    std::process::exit(
        answer["code"]
            .as_i64()
            .and_then(|code| i32::try_from(code).ok())
            .unwrap_or(0),
    );
}
