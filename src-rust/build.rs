use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let ico_path = manifest_dir
        .parent()
        .unwrap()
        .join("frontend")
        .join("agydesk.ico");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed={}", ico_path.display());

    if !ico_path.exists() {
        return;
    }

    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let rc_path = out_dir.join("agydesk.rc");
    let obj_path = out_dir.join("agydesk_res.o");

    let ico_escaped = ico_path.to_string_lossy().replace('\\', "/");
    let rc_content = format!(
        r#"1 ICON "{ico}"

1 VERSIONINFO
FILEVERSION 2,0,0,0
PRODUCTVERSION 2,0,0,0
FILEFLAGSMASK 0x3fL
FILEFLAGS 0x0L
FILEOS 0x40004L
FILETYPE 0x1L
FILESUBTYPE 0x0L
BEGIN
    BLOCK "StringFileInfo"
    BEGIN
        BLOCK "040904b0"
        BEGIN
            VALUE "CompanyName", "AgyDesk\0"
            VALUE "FileDescription", "AgyDesk\0"
            VALUE "FileVersion", "2.0.0.0\0"
            VALUE "InternalName", "AgyDesk\0"
            VALUE "OriginalFilename", "AgyDesk.exe\0"
            VALUE "ProductName", "AgyDesk\0"
            VALUE "ProductVersion", "2.0.0.0\0"
        END
    END
    BLOCK "VarFileInfo"
    BEGIN
        VALUE "Translation", 0x409, 1200
    END
END
"#,
        ico = ico_escaped
    );
    if fs::write(&rc_path, rc_content).is_err() {
        return;
    }

    let windres_cmd = if PathBuf::from(r"C:\TDM-GCC-64\bin\windres.exe").exists() {
        r"C:\TDM-GCC-64\bin\windres.exe"
    } else {
        "windres"
    };

    if let Ok(status) = Command::new(windres_cmd)
        .args([
            "-i",
            &rc_path.to_string_lossy(),
            "-o",
            &obj_path.to_string_lossy(),
            "-O",
            "coff",
        ])
        .status()
    {
        if status.success() && obj_path.exists() {
            println!("cargo:rustc-link-arg-bin=AgyDesk={}", obj_path.display());
        }
    }
}
