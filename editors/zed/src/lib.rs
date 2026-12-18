use zed_extension_api as zed;

struct TautExtension;

impl zed::Extension for TautExtension {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        _language_server_id: &zed::LanguageServerId,
        worktree: &zed::Worktree,
    ) -> zed::Result<zed::Command> {
        // 1. Prefer a globally or locally installed `taut-lsp` binary on PATH.
        if let Some(path) = worktree.which("taut-lsp") {
            return Ok(zed::Command {
                command: path,
                args: vec!["--stdio".to_string()],
                env: worktree.shell_env(),
            });
        }

        // 2. Fallback to `npx -y @taut-format/lsp --stdio` if npx is available.
        if let Some(npx_path) = worktree.which("npx") {
            return Ok(zed::Command {
                command: npx_path,
                args: vec![
                    "-y".to_string(),
                    "@taut-format/lsp".to_string(),
                    "--stdio".to_string(),
                ],
                env: worktree.shell_env(),
            });
        }

        Err("`taut-lsp` not found on PATH. Install it via `npm install -g @taut-format/lsp`.".to_string())
    }
}

zed::register_extension!(TautExtension);
