//! O app do Concord: no Windows (desktop) e no Android (mobile). As duas versões abrem a página do
//! servidor; o que só existe no computador (bandeja, ícone nos jogos, atalhos globais, captura de
//! tela nativa, atualização automática) fica em `cfg(desktop)` / `cfg(windows)`.

#[cfg(windows)]
mod autostart;
#[cfg(windows)]
mod capture;
#[cfg(windows)]
mod exe_icon;
#[cfg(windows)]
mod game_view;
#[cfg(windows)]
mod hotkeys;
#[cfg(windows)]
mod overlay;
#[cfg(windows)]
mod overlay_edit;
#[cfg(windows)]
mod overlay_layout;
#[cfg(windows)]
mod stream_extras;
#[cfg(windows)]
mod perf;
#[cfg(windows)]
mod titlebar;
#[cfg(windows)]
mod valorant;
#[cfg(windows)]
mod lol;
#[cfg(windows)]
mod steam_local;
#[cfg(windows)]
mod cs2;
#[cfg(desktop)]
mod updater;

#[cfg(desktop)]
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    WindowEvent,
};
use tauri::{
    ipc::CapabilityBuilder, webview::NewWindowResponse, AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;
#[cfg(desktop)]
use tauri_plugin_deep_link::DeepLinkExt;
#[cfg(desktop)]
use tauri_plugin_window_state::{AppHandleExt, StateFlags, WindowExt};
use url::Url;

/// Servidor que o app abre. Dá para trocar com a variável OPENDISCORD_URL
/// (ex.: `http://localhost:3001` para testar contra o servidor local).
const DEFAULT_URL: &str = "https://servidor-opendiscord.ul1ge4.easypanel.host";
pub(crate) const MAIN: &str = "main";

/// Chromium no WebView2: mantém o padrão do wry e libera som sem clique
/// (sons de entrar/sair, mensagem nova) e evita que o app seja "congelado"
/// quando a janela está minimizada ou na bandeja durante uma chamada.
///
/// Som dos outros programas na chamada: `EnforceSystemEchoCancellation` faria o microfone abrir em
/// "modo de comunicação" do Windows (cancelador de eco do sistema), e o Windows então abaixa ou
/// processa o som dos outros apps (YouTube Music etc.). `AudioDuckingWin` é o Chromium abaixando os
/// outros apps por conta própria. Os dois ficam desligados: o eco já é tratado pelo WebRTC.
#[cfg(desktop)]
pub(crate) const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,EnforceSystemEchoCancellation,AudioDuckingWin \
    --autoplay-policy=no-user-gesture-required \
    --disable-background-timer-throttling \
    --disable-backgrounding-occluded-windows \
    --disable-renderer-backgrounding";

/// Marca que a página lê para saber em qual app está (e não oferecer "baixe o app para Windows").
/// No computador, avisa também que este app recebe a volta do login pelo Google/GitHub (concord://oauth).
#[cfg(desktop)]
const PAGE_FLAG: &str = "window.__CONCORD_DESKTOP__ = true; window.__CONCORD_OAUTH__ = true;";
#[cfg(mobile)]
const PAGE_FLAG: &str = "window.__CONCORD_ANDROID__ = true;";

/// Tamanho, posição e maximizado são lembrados; a visibilidade não
/// (senão quem saiu pela bandeja abriria com a janela escondida), nem a moldura
/// (no Windows quem decide é a barra de título da página, ver titlebar.rs).
#[cfg(desktop)]
fn window_state_flags() -> StateFlags {
    StateFlags::all() - StateFlags::VISIBLE - StateFlags::DECORATIONS
}

pub(crate) fn server_url() -> Url {
    std::env::var("OPENDISCORD_URL")
        .ok()
        .and_then(|s| Url::parse(s.trim()).ok())
        .filter(|u| matches!(u.scheme(), "https" | "http"))
        .unwrap_or_else(|| Url::parse(DEFAULT_URL).expect("DEFAULT_URL válida"))
}

fn same_origin(a: &Url, b: &Url) -> bool {
    a.origin() == b.origin()
}

/// Abre no navegador padrão. Só http(s) e mailto: outros esquemas vindos
/// de uma página poderiam disparar programas instalados.
pub(crate) fn open_outside<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

#[cfg(desktop)]
fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Entrar com Google/GitHub (A6): o login acontece no navegador padrão (o Google não aceita entrar
/// dentro de apps) e volta por `concord://oauth?code=...` (ou `?error=...`). O app só repassa o código
/// para a página, que termina a entrada com o segredo que só ela tem.
#[cfg(desktop)]
fn handle_deep_link<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if url.scheme() != "concord" || url.host_str() != Some("oauth") {
        return;
    }
    let get = |key: &str| {
        url.query_pairs()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.chars().take(500).collect::<String>())
    };
    let payload = serde_json::json!({ "code": get("code"), "error": get("error") });
    if let Some(main) = app.get_webview_window(MAIN) {
        let _ = main.eval(format!("window.__concordOAuth&&window.__concordOAuth({payload})"));
    }
    show_main(app);
}

fn build_main_window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    let server = server_url();

    let nav_app = app.clone();
    let nav_server = server.clone();
    let popup_app = app.clone();

    let builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(server.clone()));
    #[cfg(desktop)]
    let builder = builder
        .title("Concord")
        .inner_size(1280.0, 800.0)
        .min_inner_size(940.0, 560.0)
        .center()
        .visible(false)
        .background_color(tauri::window::Color(0x0d, 0x0f, 0x14, 0xff))
        .additional_browser_args(BROWSER_ARGS)
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(if title.trim().is_empty() { "Concord" } else { &title });
        });
    // Sem a moldura branca do Windows: a página desenha a barra de título escura (titlebar.rs).
    // Redimensionar pelas bordas continua funcionando (o Tauri cuida disso em janelas sem moldura).
    #[cfg(windows)]
    let builder = builder
        // Arrastar e soltar fica com a página (pessoa para outra call, ordem dos canais, arquivo no
        // chat): com o tratador do Tauri ligado, o WebView2 engole o arrasto e o HTML não recebe.
        .disable_drag_drop_handler()
        .decorations(false)
        .shadow(true)
        .initialization_script(titlebar::PAGE_FLAG)
        .on_page_load(|window, payload| {
            titlebar::on_page_load(&window, payload.event());
            // Recarregou: o jogo por cima do quadro da atividade (game_view.rs) fecha junto.
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                game_view::on_main_page_load(window.app_handle());
            }
        });
    let window = builder
        // A página sabe que está no app (e não mostra o convite "baixe o app para Windows").
        .initialization_script(PAGE_FLAG)
        // Navegar para fora do servidor abre o navegador em vez de trocar o app.
        .on_navigation(move |url| {
            if same_origin(url, &nav_server) || matches!(url.scheme(), "about" | "blob" | "data") {
                return true;
            }
            open_outside(&nav_app, url);
            false
        })
        // Links com target=_blank (anexos, prévias, links nas mensagens) vão
        // para o navegador padrão.
        .on_new_window(move |url, _features| {
            open_outside(&popup_app, &url);
            NewWindowResponse::Deny
        })
        .build()?;

    #[cfg(windows)]
    {
        let origin = server.origin();
        let _ = window.with_webview(move |webview| windows_permissions::install(webview, origin));
    }

    #[cfg(windows)]
    titlebar::style(&window);

    #[cfg(desktop)]
    {
        let _ = window.restore_state(window_state_flags());
        // Aberto pelo Windows ao entrar na conta com "só na bandeja": a janela fica escondida até
        // clicar no ícone da bandeja ou abrir o atalho de novo (autostart.rs).
        #[cfg(windows)]
        let hidden = autostart::started_hidden();
        #[cfg(not(windows))]
        let hidden = false;
        if !hidden {
            window.show()?;
            window.set_focus()?;
        }
    }
    Ok(window)
}

/// Tema Deadlock (Turbo): a página pede o ícone do tema, ou o de sempre, na janela e na bandeja.
#[cfg(desktop)]
#[tauri::command]
fn set_app_icon<R: Runtime>(window: tauri::WebviewWindow<R>, deadlock: bool) -> Result<(), String> {
    if window.label() != MAIN {
        return Ok(());
    }
    let app = window.app_handle();
    let icon = if deadlock {
        tauri::image::Image::from_bytes(include_bytes!("../icons/deadlock.png")).map_err(|e| e.to_string())?
    } else {
        app.default_window_icon().cloned().ok_or("sem ícone padrão")?
    };
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_icon(Some(icon.clone())).map_err(|e| e.to_string())?;
    }
    window.set_icon(icon).map_err(|e| e.to_string())
}

#[cfg(desktop)]
fn build_tray<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Abrir Concord", true, None::<&str>)?;
    #[cfg(windows)]
    let overlay_on = overlay::enabled();
    #[cfg(not(windows))]
    let overlay_on = false;
    let overlay_item = CheckMenuItem::with_id(app, "overlay", "Sobreposição nos jogos", cfg!(windows), overlay_on, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Sair do Concord", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &overlay_item, &separator, &quit])?;

    // As configurações (aba App desktop) também ligam/desligam: o item acompanha.
    #[cfg(windows)]
    app.manage(overlay::TrayItem(overlay_item.clone()));
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Concord")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => show_main(app),
            #[cfg(windows)]
            "overlay" => {
                let now = overlay::settings();
                overlay::apply(app, overlay::Settings { enabled: !now.enabled, ..now });
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // FPS e ping: o próprio app aberto como administrador uma vez, só para dar a permissão (perf.rs).
    #[cfg(windows)]
    {
        let args: Vec<String> = std::env::args().collect();
        if let Some(i) = args.iter().position(|a| a == "--concord-perf-grant") {
            std::process::exit(perf::grant_main(args.get(i + 1).map(String::as_str).unwrap_or("")));
        }
    }
    let builder = tauri::Builder::default().plugin(tauri_plugin_opener::init());
    #[cfg(desktop)]
    let builder = builder
        // Abrir o atalho de novo só traz a janela existente para frente.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(window_state_flags())
                .skip_initial_state(MAIN)
                // A bolinha e os avisos dos jogos se posicionam sozinhos no monitor do jogo.
                .with_denylist(&["overlay", "overlay-music", "overlay-live", "overlay-toast", "overlay-edit", "stream-ink"])
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build());
    // Página da bolinha dos jogos, servida de dentro do app.
    #[cfg(windows)]
    let builder = builder
        .register_uri_scheme_protocol(overlay::SCHEME, overlay::serve)
        .invoke_handler(tauri::generate_handler![overlay::overlay_settings, overlay::set_overlay_settings, overlay::set_overlay_call, overlay::overlay_toast, overlay::set_overlay_live, overlay::overlay_live_frame, overlay_edit::overlay_edit, overlay::current_game, updater::app_info, updater::install_update, overlay::set_game_whitelist, overlay::game_candidates, overlay::idle_ms, overlay::idle_state, hotkeys::set_global_keys, capture::capture_sources, capture::capture_start, capture::capture_stop, titlebar::titlebar_ready, set_app_icon, game_view::game_view_open, game_view::game_view_place, game_view::game_view_close, valorant::valorant_match, lol::lol_match, steam_local::steam_account, cs2::cs2_match, stream_extras::ink_draw, stream_extras::ink_clear, stream_extras::remote_input, stream_extras::remote_release, perf::perf_sample, perf::perf_grant, autostart::autostart_settings, autostart::set_autostart]);

    let builder = builder.setup(|app| {
            let handle = app.handle();
            // A página vem do servidor (remota): só ela, e só na página principal, pode chamar os
            // comandos do app (ler/gravar a configuração do ícone flutuante). Pela página (webview) e
            // não pela janela: o jogo de uma atividade abre noutra página dentro desta janela
            // (game_view.rs) e não pode chamar nada.
            let origin = server_url().origin().ascii_serialization();
            app.add_capability(
                CapabilityBuilder::new("pagina-do-servidor")
                    .remote(format!("{origin}/*"))
                    // No build de release o frontendDist (tauri.conf.json) é o próprio servidor, e o
                    // Tauri trata essa página como "local", não remota: sem isto os comandos são recusados.
                    // A janela principal só navega no servidor (on_navigation), então não abre mais nada.
                    .local(true)
                    .webview(MAIN)
                    .permission("allow-overlay-settings")
                    .permission("allow-set-overlay-settings")
                    .permission("allow-set-overlay-call")
                    // "Fulano iniciou tal jogo" por cima do jogo.
                    .permission("allow-overlay-toast")
                    // A live da chamada por cima do jogo e a tela de arrumar a sobreposição.
                    .permission("allow-set-overlay-live")
                    .permission("allow-overlay-live-frame")
                    .permission("allow-overlay-edit")
                    .permission("allow-set-global-keys")
                    .permission("allow-current-game")
                    .permission("allow-set-app-icon")
                    .permission("allow-app-info")
                    .permission("allow-install-update")
                    .permission("allow-set-game-whitelist")
                    .permission("allow-game-candidates")
                    .permission("allow-idle-ms")
                    .permission("allow-idle-state")
                    // Placar do Valorant (API local do cliente da Riot).
                    .permission("allow-valorant-match")
                    // Rabiscos e controle da tela durante a transmissão nativa.
                    .permission("allow-ink-draw")
                    .permission("allow-ink-clear")
                    .permission("allow-remote-input")
                    .permission("allow-remote-release")
                    .permission("allow-perf-sample")
                    .permission("allow-perf-grant")
                    .permission("allow-lol-match")
                    // Conta da Steam deste PC (placar do Deadlock pela API da comunidade).
                    .permission("allow-steam-account")
                    // Placar do CS2 (integração de estado oficial do jogo, cs2.rs).
                    .permission("allow-cs2-match")
                    // Iniciar com o Windows (aba App desktop).
                    .permission("allow-autostart-settings")
                    .permission("allow-set-autostart")
                    .permission("allow-capture-sources")
                    .permission("allow-capture-start")
                    .permission("allow-capture-stop")
                    // Barra de título própria: arrastar, clique duplo para maximizar e os botões da janela.
                    .permission("allow-titlebar-ready")
                    // Atividades por link que o site não deixa abrir num iframe (game_view.rs).
                    .permission("allow-game-view-open")
                    .permission("allow-game-view-place")
                    .permission("allow-game-view-close")
                    .permission("core:window:allow-start-dragging")
                    .permission("core:window:allow-minimize")
                    .permission("core:window:allow-toggle-maximize")
                    .permission("core:window:allow-is-maximized")
                    .permission("core:window:allow-close"),
            )?;
            #[cfg(windows)]
            overlay::load_setting(handle);
            // CS2: escuta o jogo e grava o arquivo da integração na pasta dele.
            #[cfg(windows)]
            cs2::start();
            // Iniciar com o Windows ligado: o registro acompanha o .exe se ele mudou de pasta.
            #[cfg(windows)]
            autostart::refresh();
            #[cfg(desktop)]
            build_tray(handle)?;
            build_main_window(handle)?;
            // Links concord:// (volta do login pelo Google/GitHub). O instalador registra o esquema; isto
            // registra também para o .exe avulso e para quem atualizou pelo atualizador automático.
            #[cfg(windows)]
            if let Err(err) = app.deep_link().register_all() {
                eprintln!("links concord:// não registrados: {err}");
            }
            #[cfg(desktop)]
            {
                let link_app = handle.clone();
                app.deep_link().on_open_url(move |event| {
                    for url in event.urls() {
                        handle_deep_link(&link_app, &url);
                    }
                });
            }
            // Se a bolinha falhar, o app continua normal.
            #[cfg(windows)]
            if let Err(err) = overlay::start(handle, BROWSER_ARGS) {
                eprintln!("ícone flutuante desativado: {err}");
            }
            // Rabiscos da live por cima da tela transmitida.
            #[cfg(windows)]
            if let Err(err) = stream_extras::start(handle, BROWSER_ARGS) {
                eprintln!("rabiscos na live desativados: {err}");
            }
            // FPS e ping: para a sessão de medição quando ninguém mais pergunta.
            #[cfg(windows)]
            perf::start_watchdog();
            // Silenciar, ensurdecer e apertar para falar com o jogo (ou outro programa) em foco.
            #[cfg(windows)]
            hotkeys::start(handle);
            #[cfg(desktop)]
            updater::start(handle);
            Ok(())
        });
    #[cfg(desktop)]
    let builder = builder
        // Fechar a janela manda para a bandeja (como o Discord); a chamada de
        // voz continua. Para sair de verdade: bandeja > Sair.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == MAIN {
                    let _ = window.app_handle().save_window_state(window_state_flags());
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        });
    builder
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Concord");
}

/// Microfone, câmera e notificações: liberados sem pergunta só para o
/// servidor do app; qualquer outra origem (ex.: um iframe) é negada.
#[cfg(windows)]
mod windows_permissions {
    use tauri::webview::PlatformWebview;
    use url::{Origin, Url};
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY,
            COREWEBVIEW2_PERMISSION_KIND_CAMERA, COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ,
            COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS,
            COREWEBVIEW2_PERMISSION_KIND_WINDOW_MANAGEMENT, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
            COREWEBVIEW2_PERMISSION_STATE_DENY,
        },
        PermissionRequestedEventHandler,
    };
    use windows::core::PWSTR;

    pub fn install(webview: PlatformWebview, origin: Origin) {
        unsafe {
            let Ok(core) = webview.controller().CoreWebView2() else {
                return;
            };
            let handler = PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };

                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                let uri = webview2_com::take_pwstr(uri);
                let trusted = Url::parse(&uri).map(|u| u.origin() == origin).unwrap_or(false);
                if !trusted {
                    return args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY);
                }

                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                args.PermissionKind(&mut kind)?;
                match kind {
                    COREWEBVIEW2_PERMISSION_KIND_MICROPHONE
                    | COREWEBVIEW2_PERMISSION_KIND_CAMERA
                    | COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS
                    | COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ
                    | COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY
                    | COREWEBVIEW2_PERMISSION_KIND_WINDOW_MANAGEMENT => {
                        args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)
                    }
                    // O resto (localização etc.) fica com a pergunta padrão.
                    _ => Ok(()),
                }
            }));
            let mut token = 0i64;
            let _ = core.add_PermissionRequested(&handler, &mut token);
        }
    }
}
