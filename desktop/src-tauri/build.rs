fn main() {
    // Comandos do app que a página do servidor pode chamar (liberados em lib.rs, na capability
    // "pagina-do-servidor"): o Tauri gera as permissões allow-<comando>.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["overlay_settings", "set_overlay_settings", "set_overlay_call", "overlay_toast", "set_overlay_live", "overlay_live_frame", "overlay_edit", "set_global_keys", "current_game", "app_info", "install_update", "set_game_whitelist", "game_candidates", "idle_ms", "idle_state", "capture_sources", "capture_start", "capture_stop", "titlebar_ready", "set_app_icon", "game_view_open", "game_view_place", "game_view_close", "valorant_match", "lol_match", "steam_account", "cs2_match", "ink_draw", "ink_clear", "remote_input", "remote_release", "perf_sample", "perf_grant", "autostart_settings", "set_autostart"])),
    )
    .expect("erro no build do Tauri");
}
