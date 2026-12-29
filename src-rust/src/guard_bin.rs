#[allow(dead_code)]
mod config;
mod vault_guard;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() == 2 {
        match args[1].as_str() {
            "--cal-list" => std::process::exit(vault_guard::run_cal_list()),
            "--task-list" => std::process::exit(vault_guard::run_task_list()),
            _ => {}
        }
    }
    if args.len() == 3 {
        match args[1].as_str() {
            "--list" => std::process::exit(vault_guard::run_list_dir(&args[2])),
            "--read-doc" | "--read" => std::process::exit(vault_guard::run_read_doc(&args[2])),
            "--cal-add-file" | "--cal-update-file" => {
                std::process::exit(vault_guard::run_cal_add_file(&args[2]))
            }
            "--cal-del" => std::process::exit(vault_guard::run_cal_del(&args[2])),
            "--task-add-file" => std::process::exit(vault_guard::run_task_add_file(&args[2])),
            "--task-done" => std::process::exit(vault_guard::run_task_done(&args[2])),
            "--task-del" => std::process::exit(vault_guard::run_task_del(&args[2])),
            _ => {}
        }
    }
    if args.len() == 4 {
        match args[1].as_str() {
            "--task-eval" => std::process::exit(vault_guard::run_task_eval(&args[2], &args[3])),
            "--md-to-pdf" | "--html-to-pdf" => {
                std::process::exit(vault_guard::run_pdf_export(&args[1], &args[2], &args[3]));
            }
            "--copy" | "--move" | "--sync" => {
                std::process::exit(vault_guard::run_file_op(&args[1], &args[2], &args[3]));
            }
            _ => {}
        }
    }
    std::process::exit(vault_guard::run_cli_guard());
}
