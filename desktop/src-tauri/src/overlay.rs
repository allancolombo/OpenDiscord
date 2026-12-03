//! Ícone flutuante nos jogos: o ícone do Concord (quadradinho de cantos arredondados, como o logo
//! no app) aparece por cima do jogo em tela cheia, e só nele. Não rouba o foco do jogo; clicar nele
//! abre o Concord. Liga/desliga e tamanho (24, 36, 48 ou 72 px): Configurações > App desktop, ou a
//! bandeja.
//!
//! "Jogo" = a janela em primeiro plano é de outro programa, cobre o monitor inteiro (tela cheia
//! ou janela sem borda) e não é de um programa conhecido que não é jogo (navegador, player de
//! vídeo, Office, área de trabalho remota…). Jogos em janela não mostram o ícone.

use std::{
    borrow::Cow,
    path::PathBuf,
    sync::atomic::{AtomicBool, AtomicU32, AtomicU8, Ordering},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{http, menu::CheckMenuItem, AppHandle, Manager, Runtime, UriSchemeContext, WebviewUrl, WebviewWindowBuilder};
use url::Url;
use windows::{
    core::PWSTR,
    Win32::{
        Foundation::{CloseHandle, HWND, RECT},
        Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST},
        System::Threading::{
            AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::HiDpi::GetDpiForWindow,
        UI::WindowsAndMessaging::{
            BringWindowToTop, GetClassNameW, GetDesktopWindow, GetForegroundWindow, GetShellWindow, GetWindowLongW,
            GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible, IsZoomed, SetForegroundWindow,
            SetWindowLongW, SetWindowPos, GWL_EXSTYLE, GWL_STYLE, HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_HIDEWINDOW,
            SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, WS_CAPTION,
            WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
        },
    },
};

pub const LABEL: &str = "overlay";
/// Esquema da página da bolinha (no Windows vira http://concord-overlay.localhost/).
pub const SCHEME: &str = "concord-overlay";
/// Tamanhos do ícone (lado, em pixels lógicos) que dá para escolher nas configurações.
pub const SIZES: [u32; 4] = [24, 36, 48, 72];
const DEFAULT_SIZE: u32 = 48;
/// Folga em volta do ícone para a sombra (a janela tem o ícone + 2 × MARGIN de lado).
const MARGIN: u32 = 4;

/// Distância da borda do monitor, em pixels.
const EDGE: i32 = 12;

/// Lembrados em overlay.txt (ex.: "on 48 left").
static ENABLED: AtomicBool = AtomicBool::new(true);
static SIZE: AtomicU32 = AtomicU32::new(DEFAULT_SIZE);
static POSITION: AtomicU8 = AtomicU8::new(Position::Left as u8);

/// Onde o ícone fica no monitor do jogo: cantos, meio de cima/de baixo ou meio das laterais.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Position {
    TopLeft,
    Top,
    TopRight,
    /// Meio da borda esquerda (padrão: o canto de cima costuma ter minimapa e radar).
    #[default]
    Left,
    Right,
    BottomLeft,
    Bottom,
    BottomRight,
}

impl Position {
    const ALL: [Position; 8] = [
        Position::TopLeft,
        Position::Top,
        Position::TopRight,
        Position::Left,
        Position::Right,
        Position::BottomLeft,
        Position::Bottom,
        Position::BottomRight,
    ];

    fn name(self) -> &'static str {
        match self {
            Position::TopLeft => "top-left",
            Position::Top => "top",
            Position::TopRight => "top-right",
            Position::Left => "left",
            Position::Right => "right",
            Position::BottomLeft => "bottom-left",
            Position::Bottom => "bottom",
            Position::BottomRight => "bottom-right",
        }
    }

    fn parse(name: &str) -> Option<Position> {
        Position::ALL.into_iter().find(|p| p.name() == name)
    }

    fn load() -> Position {
        Position::ALL.get(usize::from(POSITION.load(Ordering::Relaxed))).copied().unwrap_or_default()
    }

    /// Canto superior esquerdo do ícone (janela `width` × `height`) no monitor.
    fn place(self, monitor: &RECT, width: i32, height: i32) -> (i32, i32) {
        let left = monitor.left + EDGE;
        let right = monitor.right - width - EDGE;
        let center_x = monitor.left + (monitor.right - monitor.left - width) / 2;
        let top = monitor.top + EDGE;
        let bottom = monitor.bottom - height - EDGE;
        let center_y = monitor.top + (monitor.bottom - monitor.top - height) / 2;
        match self {
            Position::TopLeft => (left, top),
            Position::Top => (center_x, top),
            Position::TopRight => (right, top),
            Position::Left => (left, center_y),
            Position::Right => (right, center_y),
            Position::BottomLeft => (left, bottom),
            Position::Bottom => (center_x, bottom),
            Position::BottomRight => (right, bottom),
        }
    }
}

/// O que a aba "App desktop" das configurações lê e grava.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Settings {
    pub enabled: bool,
    pub size: u32,
    pub position: Position,
}

/// Item "Ícone flutuante nos jogos" da bandeja, para acompanhar mudanças feitas nas configurações.
pub struct TrayItem<R: Runtime>(pub CheckMenuItem<R>);

/// Programas que ficam em tela cheia sem ser jogo.
const NOT_GAMES: &[&str] = &[
    // navegadores
    "chrome.exe", "msedge.exe", "firefox.exe", "opera.exe", "opera_gx.exe", "brave.exe", "vivaldi.exe", "iexplore.exe",
    "arc.exe", "zen.exe", "librewolf.exe", "waterfox.exe", "yandex.exe",
    // vídeo, música e fotos
    "vlc.exe", "mpc-hc.exe", "mpc-hc64.exe", "mpc-be64.exe", "mpv.exe", "potplayermini.exe", "potplayermini64.exe",
    "wmplayer.exe", "microsoft.media.player.exe", "video.ui.exe", "kodi.exe", "plex.exe", "stremio.exe", "spotify.exe",
    "netflix.exe", "photos.exe", "microsoft.photos.exe", "obs64.exe", "obs32.exe",
    // trabalho, apresentação e acesso remoto
    "powerpnt.exe", "winword.exe", "excel.exe", "outlook.exe", "onenote.exe", "acrord32.exe", "acrobat.exe",
    "sumatrapdf.exe", "code.exe", "devenv.exe", "mstsc.exe", "msrdc.exe", "anydesk.exe", "teamviewer.exe",
    "rustdesk.exe", "vmware.exe", "vmplayer.exe", "virtualboxvm.exe", "vmconnect.exe", "teams.exe", "ms-teams.exe",
    "zoom.exe", "slack.exe", "discord.exe", "whatsapp.exe", "telegram.exe",
    // sistema
    "explorer.exe", "searchhost.exe", "startmenuexperiencehost.exe", "shellexperiencehost.exe", "lockapp.exe",
    "applicationframehost.exe", "taskmgr.exe", "magnify.exe", "screenclippinghost.exe", "snippingtool.exe",
];

/// Classes de janela do próprio Windows (área de trabalho, barra de tarefas, apps da loja).
const SHELL_CLASSES: &[&str] = &[
    "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow", "ApplicationFrameWindow",
];

/// O ícone ocupa a janela inteira menos a folga da sombra, então serve para todos os tamanhos.
/// Fundo e fone iguais ao logo do app (web/src/components/Logo.tsx e .rail-logo).
const PAGE: &str = r##"<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Concord</title><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;user-select:none;-webkit-user-select:none}
a{position:absolute;inset:4px;display:grid;place-items:center;border-radius:28%;background:#10b4af;color:#fff;
  box-shadow:0 0 0 1px rgba(255,255,255,.14),0 2px 6px rgba(0,0,0,.55);opacity:.72;transition:opacity .15s,transform .15s}
a:hover{opacity:1;transform:scale(1.05)}
svg{width:62%;height:auto;pointer-events:none}
</style></head>
<body oncontextmenu="return false"><a href="/open" title="Abrir o Concord" draggable="false"><svg viewBox="288 396 959 755" aria-hidden="true">
<path d="M456 786a312 312 0 0 1 624 0" fill="none" stroke="currentColor" stroke-width="154"/>
<rect x="288" y="668" width="335" height="483" rx="140" fill="currentColor"/>
<rect x="912" y="668" width="335" height="483" rx="140" fill="currentColor"/>
<circle cx="1079.5" cy="908.5" r="43" fill="#10b4af"/></svg></a></body></html>"##;

/// Página da bolinha (registrada no Builder com `register_uri_scheme_protocol`).
pub fn serve<R: Runtime>(_ctx: UriSchemeContext<'_, R>, request: http::Request<Vec<u8>>) -> http::Response<Cow<'static, [u8]>> {
    let _ = request;
    http::Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Cache-Control", "no-store")
        .body(Cow::Borrowed(PAGE.as_bytes()))
        .expect("resposta da bolinha")
}

fn setting_file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("overlay.txt"))
}

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

pub fn settings() -> Settings {
    Settings { enabled: enabled(), size: SIZE.load(Ordering::Relaxed), position: Position::load() }
}

/// O tamanho permitido mais perto do pedido.
fn snap_size(size: u32) -> u32 {
    *SIZES.iter().min_by_key(|s| s.abs_diff(size)).expect("SIZES não é vazio")
}

/// "on 48 left", "off 36 bottom-right"… (versões antigas gravavam só "on"/"off" ou "on 48").
fn parse_setting(text: &str) -> Settings {
    let mut words = text.split_whitespace();
    let enabled = words.next() != Some("off");
    let size = words.next().and_then(|w| w.parse().ok()).map_or(DEFAULT_SIZE, snap_size);
    let position = words.next().and_then(Position::parse).unwrap_or_default();
    Settings { enabled, size, position }
}

pub fn load_setting<R: Runtime>(app: &AppHandle<R>) {
    let saved = setting_file(app).and_then(|f| std::fs::read_to_string(f).ok());
    let s = parse_setting(saved.as_deref().unwrap_or(""));
    ENABLED.store(s.enabled, Ordering::Relaxed);
    SIZE.store(s.size, Ordering::Relaxed);
    POSITION.store(s.position as u8, Ordering::Relaxed);
}

/// Aplica e grava (das configurações ou da bandeja). Devolve o que ficou valendo.
pub fn apply<R: Runtime>(app: &AppHandle<R>, wanted: Settings) -> Settings {
    let s = Settings { enabled: wanted.enabled, size: snap_size(wanted.size), position: wanted.position };
    let resized = SIZE.swap(s.size, Ordering::Relaxed) != s.size;
    ENABLED.store(s.enabled, Ordering::Relaxed);
    // A próxima leitura do jogo (até 1,5 s) já posiciona no lugar novo.
    POSITION.store(s.position as u8, Ordering::Relaxed);
    if resized {
        resize(app, s.size);
    }
    if let Some(item) = app.try_state::<TrayItem<R>>() {
        let _ = item.0.set_checked(s.enabled);
    }
    if let Some(file) = setting_file(app) {
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(file, format!("{} {} {}", if s.enabled { "on" } else { "off" }, s.size, s.position.name()));
    }
    s
}

#[tauri::command]
pub fn overlay_settings() -> Settings {
    settings()
}

#[tauri::command]
pub fn set_overlay_settings<R: Runtime>(app: AppHandle<R>, settings: Settings) -> Settings {
    apply(&app, settings)
}

fn window_side(size: u32) -> f64 {
    f64::from(size + 2 * MARGIN)
}

/// Lado da janela em pixels físicos, na escala (DPI) do monitor onde ela está.
fn side_px(bubble: HWND) -> i32 {
    let dpi = match unsafe { GetDpiForWindow(bubble) } {
        0 => 96,
        dpi => dpi,
    };
    physical_side(SIZE.load(Ordering::Relaxed), dpi)
}

fn physical_side(size: u32, dpi: u32) -> i32 {
    (window_side(size) * f64::from(dpi) / 96.0).round() as i32
}

/// Sem barra de título nem borda de redimensionar: com elas o Windows não deixa a janela ter menos
/// de 136 px de largura (a bolinha ficava um retângulo transparente bem mais largo que o ícone).
/// O tao põe esses estilos mesmo sem decoração, então tira de novo sempre que for mexer na janela.
fn make_popup(bubble: HWND) -> bool {
    unsafe {
        let style = GetWindowLongW(bubble, GWL_STYLE) as u32;
        let frame = WS_CAPTION.0 | WS_THICKFRAME.0 | WS_SYSMENU.0 | WS_MINIMIZEBOX.0 | WS_MAXIMIZEBOX.0;
        let popup = (style & !frame) | WS_POPUP.0;
        if popup == style {
            return false;
        }
        SetWindowLongW(bubble, GWL_STYLE, popup as i32);
        true
    }
}

/// Novo tamanho escolhido nas configurações.
fn resize<R: Runtime>(app: &AppHandle<R>, _size: u32) {
    let Some(Ok(hwnd)) = app.get_webview_window(LABEL).map(|w| w.hwnd()) else { return };
    fit(hwnd);
}

/// Ajusta estilo e tamanho (sem mexer na posição nem na ordem das janelas).
fn fit(bubble: HWND) {
    let changed = make_popup(bubble);
    let side = side_px(bubble);
    let flags = SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | if changed { SWP_FRAMECHANGED } else { Default::default() };
    unsafe {
        let _ = SetWindowPos(bubble, None, 0, 0, side, side, flags);
    }
}

/// Cria a janela da bolinha (escondida) e começa a observar a janela em primeiro plano.
pub fn start<R: Runtime>(app: &AppHandle<R>, browser_args: &str) -> tauri::Result<()> {
    let open_app = app.clone();
    let side = window_side(SIZE.load(Ordering::Relaxed));
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::CustomProtocol(Url::parse(&format!("{SCHEME}://localhost/")).expect("url da bolinha")))
        .title("Concord: ícone flutuante")
        // Sem o mínimo/máximo o Windows alarga a janela para 136 px (largura mínima de janela).
        .inner_size(side, side)
        .min_inner_size(side, side)
        .max_inner_size(side, side)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false)
        // Todas as janelas usam o mesmo WebView2: os argumentos precisam ser iguais aos da principal.
        .additional_browser_args(browser_args)
        .on_navigation(move |url| {
            if url.path() == "/open" {
                open_main(&open_app);
                return false;
            }
            url.scheme() == SCHEME || url.host_str().is_some_and(|h| h == format!("{SCHEME}.localhost"))
        })
        .build()?;

    let hwnd = window.hwnd()?;
    // Nunca ativa (não tira o foco do jogo) e fica fora do Alt+Tab.
    unsafe {
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
        SetWindowLongW(hwnd, GWL_EXSTYLE, ex | (WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) as i32);
    }
    fit(hwnd);

    // O HWND não é Send; o número dele é.
    let raw = hwnd.0 as isize;
    std::thread::Builder::new()
        .name("concord-overlay".into())
        .spawn(move || watch(HWND(raw as *mut _)))
        .map(|_| ())
        .map_err(tauri::Error::Io)
}

fn watch(bubble: HWND) {
    let mut streak = 0u8;
    let mut shown = false;
    // Só no build de desenvolvimento: CONCORD_OVERLAY_DEMO=1 mostra a bolinha sem precisar de jogo.
    #[cfg(debug_assertions)]
    let demo = std::env::var_os("CONCORD_OVERLAY_DEMO").is_some();
    #[cfg(not(debug_assertions))]
    let demo = false;
    loop {
        std::thread::sleep(Duration::from_millis(1500));
        let game = if demo { monitor_of(unsafe { GetDesktopWindow() }) } else { enabled().then(foreground_game).flatten() };
        match game {
            Some(monitor) => {
                // Só depois de ~3 s no jogo (não pisca ao trocar de janela).
                streak = streak.saturating_add(1);
                if streak >= 2 {
                    show(bubble, &monitor);
                    shown = true;
                }
            }
            None => {
                streak = 0;
                if shown {
                    hide(bubble);
                    shown = false;
                }
            }
        }
    }
}

/// No lugar escolhido do monitor do jogo. Repetido a cada leitura para continuar por cima de jogos
/// que também ficam "sempre no topo" (e para acompanhar mudança de posição nas configurações).
fn show(bubble: HWND, monitor: &RECT) {
    // Tamanho a cada vez: muda nas configurações e com a escala (DPI) do monitor do jogo.
    let frame_changed = make_popup(bubble);
    let side = side_px(bubble);
    let (x, y) = Position::load().place(monitor, side, side);
    let mut flags = SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS;
    if frame_changed {
        flags |= SWP_FRAMECHANGED;
    }
    unsafe {
        let _ = SetWindowPos(bubble, Some(HWND_TOPMOST), x, y, side, side, flags);
    }
}

fn hide(bubble: HWND) {
    unsafe {
        let _ = SetWindowPos(bubble, None, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_HIDEWINDOW | SWP_ASYNCWINDOWPOS);
    }
}

/// Clique na bolinha: mostra o Concord por cima do jogo.
fn open_main<R: Runtime>(app: &AppHandle<R>) {
    let Some(main) = app.get_webview_window(crate::MAIN) else { return };
    let _ = main.unminimize();
    let _ = main.show();
    if let Ok(hwnd) = main.hwnd() {
        bring_to_front(hwnd);
    }
}

/// Quem recebe o clique é o WebView2 (outro processo), então o Windows não deixa o Concord tomar o
/// primeiro plano do jogo. Ligando por um instante a fila de entrada da thread da janela principal
/// à do jogo, ele deixa. (Chamada da thread da janela principal: o on_navigation roda nela.)
fn bring_to_front(hwnd: HWND) {
    unsafe {
        let current = GetForegroundWindow();
        if current == hwnd {
            return;
        }
        let theirs = GetWindowThreadProcessId(current, None);
        let ours = GetCurrentThreadId();
        let attached = theirs != 0 && theirs != ours && AttachThreadInput(ours, theirs, true).as_bool();
        let _ = SetForegroundWindow(hwnd);
        let _ = BringWindowToTop(hwnd);
        if attached {
            let _ = AttachThreadInput(ours, theirs, false);
        }
    }
}

/// Se a janela em primeiro plano for um jogo, o retângulo do monitor dela.
fn foreground_game() -> Option<RECT> {
    game_monitor(unsafe { GetForegroundWindow() })
}

/// Se `hwnd` for um jogo (ver o topo do arquivo), o retângulo do monitor dele.
fn game_monitor(hwnd: HWND) -> Option<RECT> {
    unsafe {
        if hwnd.is_invalid() || hwnd == GetShellWindow() || hwnd == GetDesktopWindow() {
            return None;
        }
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 || pid == std::process::id() {
            return None;
        }
        if SHELL_CLASSES.contains(&class_name(hwnd).as_str()) {
            return None;
        }

        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect).ok()?;
        let monitor = monitor_of(hwnd)?;
        // Programa maximizado com barra de título (ex.: barra de tarefas escondida) não é tela cheia.
        let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
        let maximized_with_caption = IsZoomed(hwnd).as_bool() && style & WS_CAPTION.0 == WS_CAPTION.0;
        if !is_fullscreen(&rect, &monitor, maximized_with_caption) {
            return None;
        }

        // Sem conseguir ler o nome (alguns jogos com anti-cheat protegem o processo): conta como jogo.
        match process_name(pid) {
            Some(exe) if is_known_non_game(&exe) => None,
            _ => Some(monitor),
        }
    }
}

fn monitor_of(hwnd: HWND) -> Option<RECT> {
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    unsafe { GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut info).as_bool() }.then_some(info.rcMonitor)
}

/// A janela cobre o monitor inteiro (tela cheia ou janela sem borda)?
fn is_fullscreen(window: &RECT, monitor: &RECT, maximized_with_caption: bool) -> bool {
    !maximized_with_caption
        && window.left <= monitor.left
        && window.top <= monitor.top
        && window.right >= monitor.right
        && window.bottom >= monitor.bottom
}

fn is_known_non_game(exe: &str) -> bool {
    NOT_GAMES.contains(&exe.to_lowercase().as_str())
}

fn class_name(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let n = unsafe { GetClassNameW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

/// Nome do executável em minúsculas (ex.: "cs2.exe").
fn process_name(pid: u32) -> Option<String> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let read = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(process);
        read.ok()?;
        let path = String::from_utf16_lossy(&buf[..len as usize]);
        path.rsplit(['\\', '/']).next().map(str::to_lowercase)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(left: i32, top: i32, right: i32, bottom: i32) -> RECT {
        RECT { left, top, right, bottom }
    }

    #[test]
    fn tela_cheia_e_janela_sem_borda_contam() {
        let monitor = rect(1920, 0, 3840, 1080);
        assert!(is_fullscreen(&rect(1920, 0, 3840, 1080), &monitor, false));
        // alguns jogos passam um pouco da borda
        assert!(is_fullscreen(&rect(1912, -8, 3848, 1088), &monitor, false));
    }

    #[test]
    fn janela_comum_ou_maximizada_nao_conta() {
        let monitor = rect(0, 0, 1920, 1080);
        assert!(!is_fullscreen(&rect(100, 100, 1500, 900), &monitor, false));
        // maximizada: a barra de tarefas fica de fora
        assert!(!is_fullscreen(&rect(-8, -8, 1928, 1040), &monitor, false));
        // maximizada com barra de título e a barra de tarefas escondida
        assert!(!is_fullscreen(&rect(-8, -8, 1928, 1088), &monitor, true));
    }

    #[test]
    fn navegador_video_e_sistema_nao_sao_jogo() {
        for exe in ["chrome.exe", "MSEDGE.EXE", "vlc.exe", "POWERPNT.EXE", "explorer.exe", "mstsc.exe"] {
            assert!(is_known_non_game(exe), "{exe}");
        }
        for exe in ["cs2.exe", "valorant-win64-shipping.exe", "minecraft.exe", "eldenring.exe"] {
            assert!(!is_known_non_game(exe), "{exe}");
        }
    }

    #[test]
    fn configuracao_gravada() {
        let left = Position::Left;
        assert_eq!(parse_setting(""), Settings { enabled: true, size: 48, position: left });
        assert_eq!(parse_setting("off"), Settings { enabled: false, size: 48, position: left });
        assert_eq!(parse_setting("on 72"), Settings { enabled: true, size: 72, position: left });
        assert_eq!(parse_setting("off 24 bottom-right\n"), Settings { enabled: false, size: 24, position: Position::BottomRight });
        assert_eq!(parse_setting("on 36 lugar-nenhum").position, left);
        for p in Position::ALL {
            assert_eq!(Position::parse(p.name()), Some(p));
            assert_eq!(Position::ALL[p as usize], p, "ALL na mesma ordem do enum");
        }
        // tamanho fora da lista vai para o mais perto; lixo vira o padrão
        assert_eq!(parse_setting("on 40").size, 36);
        assert_eq!(parse_setting("on 500").size, 72);
        assert_eq!(parse_setting("on abc").size, 48);
    }

    #[test]
    fn posicoes_no_monitor() {
        // 2º monitor, ícone de 56 px (48 + folga)
        let m = rect(1920, 0, 3840, 1080);
        let at = |p: Position| p.place(&m, 56, 56);
        assert_eq!(at(Position::TopLeft), (1932, 12));
        assert_eq!(at(Position::Top), (2852, 12));
        assert_eq!(at(Position::TopRight), (3772, 12));
        assert_eq!(at(Position::Left), (1932, 512));
        assert_eq!(at(Position::Right), (3772, 512));
        assert_eq!(at(Position::BottomLeft), (1932, 1012));
        assert_eq!(at(Position::Bottom), (2852, 1012));
        assert_eq!(at(Position::BottomRight), (3772, 1012));
    }

    #[test]
    fn lado_em_pixels_fisicos() {
        // ícone + 4 px de folga de cada lado
        assert_eq!(physical_side(24, 96), 32);
        assert_eq!(physical_side(48, 96), 56);
        assert_eq!(physical_side(72, 96), 80);
        // monitor em 150%
        assert_eq!(physical_side(48, 144), 84);
    }

    #[test]
    fn posicao_vai_e_volta_da_pagina() {
        let json = r#"{"enabled":true,"size":36,"position":"bottom-left"}"#;
        let s: Settings = serde_json::from_str(json).expect("lê");
        assert_eq!(s.position, Position::BottomLeft);
        assert_eq!(serde_json::to_string(&s).expect("grava"), json);
        assert!(serde_json::from_str::<Settings>(r#"{"enabled":true,"size":36,"position":"meio"}"#).is_err());
    }

    /// Com uma janela de verdade: CONCORD_TEST_HWND=<número> CONCORD_TEST_EXPECT=game|not
    /// cargo test -- --ignored janela_de_verdade
    #[test]
    #[ignore]
    fn janela_de_verdade() {
        let raw: isize = std::env::var("CONCORD_TEST_HWND").expect("CONCORD_TEST_HWND").parse().expect("número");
        let expect_game = std::env::var("CONCORD_TEST_EXPECT").as_deref() == Ok("game");
        let found = game_monitor(HWND(raw as *mut _));
        assert_eq!(found.is_some(), expect_game, "monitor encontrado: {:?}", found.map(|m| (m.left, m.top, m.right, m.bottom)));
    }
}
