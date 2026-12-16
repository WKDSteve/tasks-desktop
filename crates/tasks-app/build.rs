// Reads tauri.conf.json and capabilities/ into the program (tauri::generate_context!) and, on Windows, gives the
// program its icon and manifest.
fn main() {
    tauri_build::build();
}
