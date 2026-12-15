//! Transmissão de tela nativa (sem a barra "está compartilhando sua tela" do navegador).
//!
//! Captura o monitor com a duplicação de tela do DXGI (a mesma que o OBS usa; o Windows não
//! desenha borda amarela), desenha o cursor, reduz para a qualidade escolhida e manda cada quadro
//! por um WebSocket só local (127.0.0.1, porta aleatória, com senha de uso único). Quando a página
//! pede (`raw`), o quadro vai cru em NV12, reduzido e convertido na placa de vídeo (capture_gpu.rs);
//! senão, em JPEG.
//! A página monta uma trilha de vídeo com esses quadros e envia na chamada como antes.
//! O áudio WASAPI segue em PCM por outro WebSocket, com o mesmo ciclo de vida da captura.

use std::io::ErrorKind;
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

#[path = "capture_audio.rs"]
mod audio;
#[cfg(windows)]
#[path = "capture_gpu.rs"]
mod gpu;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    /// "screen:adaptador:saída" ou "window:<hwnd>"
    id: String,
    kind: &'static str,
    name: String,
    width: u32,
    height: u32,
    primary: bool,
    /// Miniatura JPEG (data URL) e ícone do programa (PNG, só janelas).
    thumb: Option<String>,
    icon: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartArgs {
    source_id: String,
    max_width: u32,
    max_height: u32,
    fps: u32,
    /// A página sabe montar o vídeo a partir de NV12 cru (sem JPEG). Página antiga: não manda.
    #[serde(default)]
    raw: bool,
}

#[derive(Serialize)]
pub struct Started {
    url: String,
    width: u32,
    height: u32,
    audio_url: Option<String>,
    audio_error: Option<String>,
    /// "nv12" (quadro cru) ou "jpeg". App antigo não manda: a página assume JPEG.
    format: &'static str,
    /// A redução e a conversão acontecem na placa de vídeo.
    gpu: bool,
}

/// Captura em andamento (só uma por vez).
struct Running {
    stop: Arc<AtomicBool>,
    generation: u64,
}
static RUNNING: Mutex<Option<Running>> = Mutex::new(None);
/// O que está sendo transmitido agora (rabiscos e controle da tela usam a posição na tela).
static TARGET: Mutex<Option<Target>> = Mutex::new(None);

/// Tela ou janela da captura em andamento (None: não está transmitindo pelo app).
pub fn current_target() -> Option<Target> {
    if RUNNING.lock().map(|r| r.is_none()).unwrap_or(true) {
        return None;
    }
    *TARGET.lock().unwrap_or_else(|e| e.into_inner())
}
static GENERATION: AtomicU64 = AtomicU64::new(0);

#[tauri::command]
pub fn capture_sources() -> Result<Vec<Source>, String> {
    imp::sources().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn capture_start(args: StartArgs) -> Result<Started, String> {
    capture_stop();
    let target = parse_id(&args.source_id).ok_or("Tela inválida")?;
    let fps = args.fps.clamp(1, 60);
    let max_w = args.max_width.clamp(320, 3840);
    let max_h = args.max_height.clamp(180, 2160);
    // Abre a captura já aqui: se a tela não puder ser capturada, a página fica sabendo na hora.
    let mut screen = imp::Capture::open(target).map_err(|e| format!("Não foi possível capturar: {e}"))?;
    *TARGET.lock().unwrap_or_else(|e| e.into_inner()) = Some(target);
    let (sw, sh) = screen.size();
    let (w, h) = fit(sw, sh, max_w, max_h);
    let raw = args.raw;
    let gpu = raw && screen.enable_nv12(w, h);

    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = token();
    let stop = Arc::new(AtomicBool::new(false));
    let (audio_url, audio_error) = match audio::start(target, stop.clone()) {
        Ok(url) => (Some(url), None),
        Err(error) => (None, Some(error)),
    };
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    *RUNNING.lock().unwrap() = Some(Running { stop: stop.clone(), generation });

    let path = format!("/{token}");
    std::thread::spawn(move || {
        let result = serve(listener, &path, screen, w, h, fps, raw, &stop);
        if let Err(e) = result {
            eprintln!("[captura] {e}");
        }
        stop.store(true, Ordering::SeqCst);
        let mut running = RUNNING.lock().unwrap();
        if running.as_ref().is_some_and(|r| r.generation == generation) {
            *running = None;
        }
    });
    let format = if raw { "nv12" } else { "jpeg" };
    Ok(Started { url: format!("ws://127.0.0.1:{port}/{token}"), width: w, height: h, audio_url, audio_error, format, gpu })
}

#[tauri::command]
pub fn capture_stop() {
    if let Some(r) = RUNNING.lock().unwrap().take() {
        r.stop.store(true, Ordering::SeqCst);
    }
    *TARGET.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

#[derive(Clone, Copy, Debug)]
pub enum Target {
    Screen(u32, u32),
    Window(isize),
}

fn parse_id(id: &str) -> Option<Target> {
    if let Some(rest) = id.strip_prefix("window:") {
        return Some(Target::Window(rest.parse().ok()?));
    }
    let rest = id.strip_prefix("screen:").unwrap_or(id);
    let (a, o) = rest.split_once(':')?;
    Some(Target::Screen(a.parse().ok()?, o.parse().ok()?))
}

/// Maior tamanho que cabe em max_w × max_h mantendo a proporção (pares, para o codificador).
fn fit(w: u32, h: u32, max_w: u32, max_h: u32) -> (u32, u32) {
    let scale = (max_w as f64 / w as f64).min(max_h as f64 / h as f64).min(1.0);
    let even = |v: f64| ((v.round() as u32) & !1).max(2);
    (even(w as f64 * scale), even(h as f64 * scale))
}

fn token() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    (0..2)
        .map(|_| {
            let mut h = RandomState::new().build_hasher();
            h.write_u128(Instant::now().elapsed().as_nanos());
            format!("{:016x}", h.finish())
        })
        .collect()
}

/// Espera uma conexão local autenticada (até 10 s), para vídeo ou áudio.
fn accept_socket(listener: TcpListener, path: &str, stop: &AtomicBool) -> Result<tungstenite::WebSocket<std::net::TcpStream>, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(10);
    let stream = loop {
        if stop.load(Ordering::SeqCst) {
            return Err("captura encerrada".into());
        }
        match listener.accept() {
            Ok((s, _)) => break s,
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                if Instant::now() > deadline {
                    return Err("a página não conectou".into());
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(e) => return Err(e.to_string()),
        }
    };
    drop(listener);
    stream.set_nonblocking(false).map_err(|e| e.to_string())?;
    stream.set_nodelay(true).ok();
    stream.set_read_timeout(Some(Duration::from_secs(2))).map_err(|e| e.to_string())?;
    stream.set_write_timeout(Some(Duration::from_secs(2))).map_err(|e| e.to_string())?;
    let expected = path.to_string();
    tungstenite::accept_hdr(stream, |req: &tungstenite::handshake::server::Request, res| {
        if req.uri().path() == expected {
            Ok(res)
        } else {
            Err(tungstenite::http::Response::builder().status(403).body(None).unwrap())
        }
    })
    .map_err(|e| e.to_string())
}

#[allow(clippy::too_many_arguments)]
fn serve(listener: TcpListener, path: &str, mut screen: imp::Capture, w: u32, h: u32, fps: u32, raw: bool, stop: &AtomicBool) -> Result<(), String> {
    let mut ws = accept_socket(listener, path, stop)?;
    let size = if raw { nv12_len(w, h) } else { (w * h * 4) as usize };
    let handoff = Handoff::default();
    let closed = AtomicBool::new(false);
    let metrics = Metrics::default();
    let screen_gpu = screen.gpu_active();

    // Duas etapas em paralelo: esta thread captura e reduz; a outra comprime em JPEG (ou só manda
    // o NV12 cru) e envia.
    // Antes era tudo em fila e a espera entre quadros só começava depois do JPEG, então 30 fps
    // viravam ~13 (33 ms de espera + ~25 ms de captura + ~16 ms de JPEG em 1080p).
    std::thread::scope(|scope| {
        scope.spawn(|| {
            let mut jpeg = Vec::new();
            let mut report_at = Instant::now();
            while let Some(frame) = handoff.take(stop, &closed) {
                let started = Instant::now();
                let message = if raw {
                    // NV12 cru: nada a comprimir; o tempo medido é o da cópia para a mensagem.
                    let bytes = frame.clone();
                    handoff.recycle(frame);
                    bytes
                } else {
                    jpeg.clear();
                    let encoded = jpeg_encoder::Encoder::new(&mut jpeg, 82).encode(&frame, w as u16, h as u16, jpeg_encoder::ColorType::Bgra);
                    handoff.recycle(frame);
                    if let Err(e) = encoded {
                        eprintln!("[captura] jpeg: {e}");
                        break;
                    }
                    jpeg.clone()
                };
                metrics.encoded(started.elapsed());
                if ws.send(tungstenite::Message::Binary(message.into())).is_err() {
                    break;
                }
                metrics.sent.fetch_add(1, Ordering::Relaxed);
                // Uma vez por segundo, os números do caminho nativo para o diagnóstico da live.
                if report_at.elapsed() >= Duration::from_secs(1) {
                    let report = metrics.take(report_at.elapsed(), w, h, if raw { "nv12" } else { "jpeg" }, screen_gpu);
                    report_at = Instant::now();
                    if ws.send(tungstenite::Message::Text(report.into())).is_err() {
                        break;
                    }
                }
            }
            closed.store(true, Ordering::SeqCst);
            handoff.wake();
            let _ = ws.close(None);
            let _ = ws.flush();
        });

        let result = capture_loop(&mut screen, w, h, fps, size, raw, &handoff, &metrics, stop, &closed);
        closed.store(true, Ordering::SeqCst);
        handoff.wake();
        result
    })
}

/// Tempos do caminho nativo, somados entre um relatório e outro (as duas threads escrevem).
#[derive(Default)]
struct Metrics {
    capture_us: AtomicU64,
    captured: AtomicU64,
    encode_us: AtomicU64,
    encoded: AtomicU64,
    sent: AtomicU64,
    dropped: AtomicU64,
}

impl Metrics {
    fn captured(&self, took: Duration) {
        self.capture_us.fetch_add(took.as_micros() as u64, Ordering::Relaxed);
        self.captured.fetch_add(1, Ordering::Relaxed);
    }

    fn encoded(&self, took: Duration) {
        self.encode_us.fetch_add(took.as_micros() as u64, Ordering::Relaxed);
        self.encoded.fetch_add(1, Ordering::Relaxed);
    }

    /// Relatório JSON do período e zera os contadores.
    fn take(&self, period: Duration, w: u32, h: u32, format: &str, gpu: bool) -> String {
        let avg = |us: &AtomicU64, n: &AtomicU64| {
            let (us, n) = (us.swap(0, Ordering::Relaxed), n.swap(0, Ordering::Relaxed));
            if n == 0 { 0.0 } else { us as f64 / n as f64 / 1000.0 }
        };
        let capture_ms = avg(&self.capture_us, &self.captured);
        let encode_ms = avg(&self.encode_us, &self.encoded);
        let sent = self.sent.swap(0, Ordering::Relaxed);
        let dropped = self.dropped.swap(0, Ordering::Relaxed);
        let fps = sent as f64 / period.as_secs_f64().max(0.001);
        format!(
            r#"{{"type":"stats","captureMs":{capture_ms:.1},"encodeMs":{encode_ms:.1},"sentFps":{fps:.1},"dropped":{dropped},"width":{w},"height":{h},"format":"{format}","gpu":{gpu}}}"#
        )
    }
}

/// Captura no ritmo pedido. O prazo de cada quadro conta a partir do anterior, e não do fim do
/// trabalho dele, para o tempo de captura não somar à espera.
#[allow(clippy::too_many_arguments)]
fn capture_loop(screen: &mut imp::Capture, w: u32, h: u32, fps: u32, size: usize, raw: bool, handoff: &Handoff, metrics: &Metrics, stop: &AtomicBool, closed: &AtomicBool) -> Result<(), String> {
    let interval = Duration::from_secs_f64(1.0 / fps as f64);
    let mut out = vec![0u8; size];
    let mut next = Instant::now();
    let mut last_sent = Instant::now() - Duration::from_secs(10);
    let mut have_frame = false;
    while !stop.load(Ordering::SeqCst) && !closed.load(Ordering::SeqCst) {
        let now = Instant::now();
        if next > now {
            std::thread::sleep(next - now);
        }
        let changed = if raw { screen.next_frame_nv12(&mut out, w, h, 100)? } else { screen.next_frame(&mut out, w, h, 100)? };
        // Tela parada: reenvia o último quadro de vez em quando para a trilha não "morrer".
        if !changed && (!have_frame || last_sent.elapsed() < Duration::from_millis(1000)) {
            continue;
        }
        // Só conta o trabalho dos quadros novos (copiar da placa e reduzir), sem a espera da tela mudar.
        if changed {
            metrics.captured(screen.work());
        }
        have_frame = true;
        last_sent = Instant::now();
        // Atrasou (ex.: esperou a tela mudar)? Recomeça o relógio em vez de mandar uma rajada.
        next = (next + interval).max(last_sent);
        if handoff.put(&out) {
            metrics.dropped.fetch_add(1, Ordering::Relaxed);
        }
    }
    Ok(())
}

/// Entrega do quadro mais novo para a thread do JPEG. Se ela ainda estiver ocupada, o quadro
/// anterior que não foi comprimido é descartado (fica só o mais recente, sem acumular atraso).
#[derive(Default)]
struct Handoff {
    slot: Mutex<Slot>,
    ready: std::sync::Condvar,
}

/// Quadro esperando o JPEG e buffers já usados (para não alocar ~8 MB a cada quadro).
#[derive(Default)]
struct Slot {
    frame: Option<Vec<u8>>,
    spare: Vec<Vec<u8>>,
}

impl Handoff {
    /// Devolve se um quadro que ainda esperava o JPEG foi descartado.
    fn put(&self, frame: &[u8]) -> bool {
        let mut g = self.slot.lock().unwrap();
        let replaced = g.frame.is_some();
        let mut buf = g.frame.take().or_else(|| g.spare.pop()).unwrap_or_default();
        buf.clear();
        buf.extend_from_slice(frame);
        g.frame = Some(buf);
        drop(g);
        self.ready.notify_one();
        replaced
    }

    fn take(&self, stop: &AtomicBool, closed: &AtomicBool) -> Option<Vec<u8>> {
        let mut g = self.slot.lock().unwrap();
        loop {
            if stop.load(Ordering::SeqCst) || closed.load(Ordering::SeqCst) {
                return None;
            }
            if let Some(frame) = g.frame.take() {
                return Some(frame);
            }
            g = self.ready.wait_timeout(g, Duration::from_millis(200)).unwrap().0;
        }
    }

    fn recycle(&self, frame: Vec<u8>) {
        self.slot.lock().unwrap().spare.push(frame);
    }

    fn wake(&self) {
        self.ready.notify_all();
    }
}

/// Tamanho de um quadro NV12 (Y inteiro + UV pela metade).
pub fn nv12_len(w: u32, h: u32) -> usize {
    (w * h + w * h / 2) as usize
}

/// RGB (0–255) para Y, Cb e Cr em BT.709 com faixa de vídeo (16–235), em inteiros.
fn rgb_to_yuv(r: i32, g: i32, b: i32) -> (u8, u8, u8) {
    let y = ((47 * r + 157 * g + 16 * b + 128) >> 8) + 16;
    let u = ((-26 * r - 86 * g + 112 * b + 128) >> 8) + 128;
    let v = ((112 * r - 102 * g - 10 * b + 128) >> 8) + 128;
    (y.clamp(0, 255) as u8, u.clamp(0, 255) as u8, v.clamp(0, 255) as u8)
}

/// BGRA `w`×`h` (pares) para NV12: o caminho da CPU, quando a placa não converte.
pub fn bgra_to_nv12(src: &[u8], w: u32, h: u32, out: &mut [u8]) {
    let (w, h) = (w as usize, h as usize);
    let (luma, chroma) = out.split_at_mut(w * h);
    for (y, row) in src.chunks_exact(w * 4).take(h).enumerate() {
        for (x, p) in row.chunks_exact(4).enumerate() {
            luma[y * w + x] = rgb_to_yuv(p[2] as i32, p[1] as i32, p[0] as i32).0;
        }
    }
    // Cor: média de cada bloco 2×2.
    for by in 0..h / 2 {
        for bx in 0..w / 2 {
            let (mut r, mut g, mut b) = (0, 0, 0);
            for (dy, dx) in [(0, 0), (0, 1), (1, 0), (1, 1)] {
                let i = ((by * 2 + dy) * w + bx * 2 + dx) * 4;
                b += src[i] as i32;
                g += src[i + 1] as i32;
                r += src[i + 2] as i32;
            }
            let (_, u, v) = rgb_to_yuv(r / 4, g / 4, b / 4);
            chroma[by * w + bx * 2] = u;
            chroma[by * w + bx * 2 + 1] = v;
        }
    }
}

/// Mistura um pixel (RGB com alfa) num quadro NV12. A cor só é escrita nos pixels pares
/// (um por bloco 2×2), o que basta para o cursor.
#[cfg_attr(not(windows), allow(dead_code))]
fn blend_nv12(out: &mut [u8], w: u32, h: u32, x: u32, y: u32, rgb: (u8, u8, u8), a: u32) {
    let (yy, u, v) = rgb_to_yuv(rgb.0 as i32, rgb.1 as i32, rgb.2 as i32);
    let mix = |d: u8, s: u8| ((s as u32 * a + d as u32 * (255 - a)) / 255) as u8;
    let i = (y * w + x) as usize;
    out[i] = mix(out[i], yy);
    if x.is_multiple_of(2) && y.is_multiple_of(2) {
        let c = (w * h + (y / 2) * w + x) as usize;
        out[c] = mix(out[c], u);
        out[c + 1] = mix(out[c + 1], v);
    }
}

#[cfg(windows)]
mod imp {
    use super::gpu::Gpu;
    use super::Source;
    use windows::core::Interface;
    use windows::Graphics::Capture::{Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession};
    use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
    use windows::Graphics::DirectX::DirectXPixelFormat;
    use windows::Graphics::SizeInt32;
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HMODULE, HWND, LPARAM, POINT, RECT};
    use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE, D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_UNKNOWN};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS, PW_CLIENTONLY};
    use windows::Win32::System::WinRT::Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess};
    use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
    use windows::Win32::Graphics::Direct3D11::*;
    use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
    use windows::Win32::Graphics::Dxgi::*;
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::UI::WindowsAndMessaging::*;

    /// Dispositivo D3D11 com suporte a vídeo (para reduzir e converter na placa); se o driver não
    /// tiver, um sem esse suporte (a captura segue pela CPU).
    unsafe fn create_device(adapter: Option<&IDXGIAdapter1>, driver: D3D_DRIVER_TYPE) -> windows::core::Result<(ID3D11Device, ID3D11DeviceContext)> {
        let mut last = None;
        for flags in [D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT, D3D11_CREATE_DEVICE_BGRA_SUPPORT] {
            let mut device = None;
            let mut context = None;
            let adapter: Option<IDXGIAdapter> = adapter.and_then(|a| a.cast().ok());
            match D3D11CreateDevice(adapter.as_ref(), driver, HMODULE::default(), flags, None, D3D11_SDK_VERSION, Some(&mut device), None, Some(&mut context)) {
                Ok(()) => return Ok((device.unwrap(), context.unwrap())),
                Err(e) => last = Some(e),
            }
        }
        Err(last.unwrap())
    }

    fn wide(s: &[u16]) -> String {
        let end = s.iter().position(|&c| c == 0).unwrap_or(s.len());
        String::from_utf16_lossy(&s[..end])
    }

    pub fn sources() -> windows::core::Result<Vec<Source>> {
        let mut list = Vec::new();
        unsafe {
            let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
            let mut a = 0;
            while let Ok(adapter) = factory.EnumAdapters1(a) {
                let mut o = 0;
                while let Ok(output) = adapter.EnumOutputs(o) {
                    let desc = output.GetDesc()?;
                    if desc.AttachedToDesktop.as_bool() {
                        let r = desc.DesktopCoordinates;
                        let (w, h) = (r.right - r.left, r.bottom - r.top);
                        list.push(Source {
                            id: format!("screen:{a}:{o}"),
                            kind: "screen",
                            name: wide(&desc.DeviceName).trim_start_matches(r"\\.\").replace("DISPLAY", "Tela "),
                            width: w as u32,
                            height: h as u32,
                            primary: r.left == 0 && r.top == 0,
                            thumb: screen_thumb(r.left, r.top, w, h),
                            icon: None,
                        });
                    }
                    o += 1;
                }
                a += 1;
            }
        }
        list.sort_by_key(|s| (!s.primary, s.id.clone()));
        // Nomes na ordem em que aparecem: Tela 1 (principal), Tela 2…
        for (i, s) in list.iter_mut().enumerate() {
            s.name = format!("Tela {}", i + 1);
        }
        list.extend(windows_list());
        Ok(list)
    }

    /// Janelas que dá para transmitir: visíveis, com título, não minimizadas nem escondidas
    /// (as "fantasmas" do Windows 10/11), fora o próprio Concord.
    fn windows_list() -> Vec<Source> {
        unsafe extern "system" fn each(hwnd: HWND, data: LPARAM) -> BOOL {
            let list = &mut *(data.0 as *mut Vec<HWND>);
            list.push(hwnd);
            true.into()
        }
        let mut hwnds: Vec<HWND> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(each), LPARAM(&mut hwnds as *mut _ as isize));
        }
        let me = std::process::id();
        let mut out = Vec::new();
        for hwnd in hwnds {
            unsafe {
                if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                    continue;
                }
                let style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
                if style & WS_EX_TOOLWINDOW.0 != 0 || !GetWindow(hwnd, GW_OWNER).unwrap_or_default().is_invalid() {
                    continue;
                }
                let mut cloaked = 0u32;
                let _ = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut _, 4);
                if cloaked != 0 {
                    continue;
                }
                let title = crate::overlay::window_title(hwnd);
                if title.is_empty() || title == "Program Manager" {
                    continue;
                }
                let mut pid = 0u32;
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
                if pid == me {
                    continue;
                }
                let mut r = RECT::default();
                if GetClientRect(hwnd, &mut r).is_err() || r.right - r.left < 120 || r.bottom - r.top < 80 {
                    continue;
                }
                let path = crate::overlay::process_path(pid);
                out.push(Source {
                    id: format!("window:{}", hwnd.0 as isize),
                    kind: "window",
                    name: title,
                    width: (r.right - r.left) as u32,
                    height: (r.bottom - r.top) as u32,
                    primary: false,
                    thumb: window_thumb(hwnd, r.right - r.left, r.bottom - r.top),
                    icon: path.as_deref().and_then(crate::exe_icon::icon_of).map(|(icon, _)| icon),
                });
            }
        }
        out
    }

    const THUMB_W: i32 = 320;
    const THUMB_H: i32 = 180;

    /// Desenha com `paint` num DC de memória e devolve a miniatura (já reduzida, com faixas
    /// pretas se a proporção não for 16:9) em JPEG.
    unsafe fn thumb_with(w: i32, h: i32, paint: impl FnOnce(HDC) -> bool) -> Option<String> {
        let screen = GetDC(None);
        let full_dc = CreateCompatibleDC(Some(screen));
        let full = CreateCompatibleBitmap(screen, w, h);
        let old_full = SelectObject(full_dc, full.into());
        let painted = paint(full_dc);

        let thumb_dc = CreateCompatibleDC(Some(screen));
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: THUMB_W,
                biHeight: -THUMB_H,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let dib = CreateDIBSection(Some(thumb_dc), &info, DIB_RGB_COLORS, &mut bits, None, 0).ok();
        let mut result = None;
        if let (Some(dib), true) = (dib, painted) {
            let old = SelectObject(thumb_dc, dib.into());
            let scale = (THUMB_W as f64 / w as f64).min(THUMB_H as f64 / h as f64);
            let (tw, th) = ((w as f64 * scale) as i32, (h as f64 * scale) as i32);
            SetStretchBltMode(thumb_dc, HALFTONE);
            let _ = StretchBlt(thumb_dc, (THUMB_W - tw) / 2, (THUMB_H - th) / 2, tw, th, Some(full_dc), 0, 0, w, h, SRCCOPY);
            let px = std::slice::from_raw_parts(bits as *const u8, (THUMB_W * THUMB_H * 4) as usize);
            let mut jpeg = Vec::new();
            if jpeg_encoder::Encoder::new(&mut jpeg, 70)
                .encode(px, THUMB_W as u16, THUMB_H as u16, jpeg_encoder::ColorType::Bgra)
                .is_ok()
            {
                use base64::Engine;
                result = Some(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(&jpeg)));
            }
            SelectObject(thumb_dc, old);
            let _ = DeleteObject(dib.into());
        }
        let _ = DeleteDC(thumb_dc);
        SelectObject(full_dc, old_full);
        let _ = DeleteObject(full.into());
        let _ = DeleteDC(full_dc);
        ReleaseDC(None, screen);
        result
    }

    fn screen_thumb(left: i32, top: i32, w: i32, h: i32) -> Option<String> {
        unsafe {
            thumb_with(w, h, |dc| {
                let screen = GetDC(None);
                let ok = BitBlt(dc, 0, 0, w, h, Some(screen), left, top, SRCCOPY).is_ok();
                ReleaseDC(None, screen);
                ok
            })
        }
    }

    fn window_thumb(hwnd: HWND, w: i32, h: i32) -> Option<String> {
        // PW_RENDERFULLCONTENT: pega também janelas com aceleração (navegadores, jogos em janela).
        unsafe { thumb_with(w, h, |dc| PrintWindow(hwnd, dc, PRINT_WINDOW_FLAGS(PW_CLIENTONLY.0 | 2)).as_bool()) }
    }

    /// Tela inteira (DXGI) ou uma janela (Windows Graphics Capture).
    pub enum Capture {
        Screen(Screen),
        Window(WindowCapture),
    }

    impl Capture {
        pub fn open(target: super::Target) -> Result<Capture, String> {
            match target {
                super::Target::Screen(a, o) => Screen::open(a, o).map(Capture::Screen).map_err(|e| e.to_string()),
                super::Target::Window(h) => WindowCapture::open(HWND(h as *mut _)).map(Capture::Window).map_err(|e| e.to_string()),
            }
        }
        pub fn size(&self) -> (u32, u32) {
            match self {
                Capture::Screen(s) => (s.width, s.height),
                Capture::Window(w) => (w.width, w.height),
            }
        }
        pub fn next_frame(&mut self, out: &mut [u8], w: u32, h: u32, timeout_ms: u32) -> Result<bool, String> {
            match self {
                Capture::Screen(s) => s.next_frame(out, w, h, timeout_ms),
                Capture::Window(c) => c.next_frame(out, w, h, timeout_ms),
            }
        }
        /// Quadros em NV12 `w`×`h`: tenta reduzir e converter na placa. Devolve se conseguiu
        /// (senão, `next_frame_nv12` converte na CPU).
        pub fn enable_nv12(&mut self, w: u32, h: u32) -> bool {
            match self {
                Capture::Screen(s) => s.enable_nv12(w, h),
                Capture::Window(c) => c.enable_nv12(w, h),
            }
        }
        pub fn gpu_active(&self) -> bool {
            match self {
                Capture::Screen(s) => s.gpu.is_some(),
                Capture::Window(c) => c.gpu.is_some(),
            }
        }
        /// Próximo quadro já em NV12 `w`×`h` em `out`. Devolve se algo mudou.
        pub fn next_frame_nv12(&mut self, out: &mut [u8], w: u32, h: u32, timeout_ms: u32) -> Result<bool, String> {
            match self {
                Capture::Screen(s) => s.next_frame_nv12(out, w, h, timeout_ms),
                Capture::Window(c) => c.next_frame_nv12(out, w, h, timeout_ms),
            }
        }
        /// Tempo de trabalho do último quadro (cópia da placa de vídeo + redução), sem a espera.
        pub fn work(&self) -> std::time::Duration {
            match self {
                Capture::Screen(s) => s.work,
                Capture::Window(c) => c.work,
            }
        }
    }

    /// Captura de uma janela pelo Windows Graphics Capture: pega a janela mesmo atrás de outras.
    /// Sem a borda amarela (Windows 11) e com o cursor desenhado pelo próprio Windows.
    pub struct WindowCapture {
        hwnd: HWND,
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        winrt_device: IDirect3DDevice,
        pool: Direct3D11CaptureFramePool,
        _session: GraphicsCaptureSession,
        pool_size: SizeInt32,
        pub work: std::time::Duration,
        /// Redução e conversão na placa (só no modo NV12); `nv12`: tamanho de saída pedido.
        pub gpu: Option<Gpu>,
        nv12: Option<(u32, u32)>,
        /// Quadro BGRA reduzido, para converter na CPU quando a placa não converte.
        bgra: Vec<u8>,
        staging: Option<(ID3D11Texture2D, u32, u32)>,
        pub width: u32,
        pub height: u32,
        frame: Vec<u8>,
        frame_w: u32,
        frame_h: u32,
    }

    unsafe impl Send for WindowCapture {}

    impl WindowCapture {
        fn open(hwnd: HWND) -> windows::core::Result<WindowCapture> {
            unsafe {
                let (device, context) = create_device(None, D3D_DRIVER_TYPE_HARDWARE)?;
                let dxgi: IDXGIDevice = device.cast()?;
                let winrt_device: IDirect3DDevice = CreateDirect3D11DeviceFromDXGIDevice(&dxgi)?.cast()?;
                let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
                let item: GraphicsCaptureItem = interop.CreateForWindow(hwnd)?;
                let size = item.Size()?;
                let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&winrt_device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, size)?;
                let session = pool.CreateCaptureSession(&item)?;
                let _ = session.SetIsBorderRequired(false);
                let _ = session.SetIsCursorCaptureEnabled(true);
                session.StartCapture()?;
                Ok(WindowCapture {
                    hwnd,
                    device,
                    context,
                    winrt_device,
                    pool,
                    _session: session,
                    pool_size: size,
                    work: std::time::Duration::ZERO,
                    gpu: None,
                    nv12: None,
                    bgra: Vec::new(),
                    staging: None,
                    width: size.Width.max(2) as u32,
                    height: size.Height.max(2) as u32,
                    frame: Vec::new(),
                    frame_w: 0,
                    frame_h: 0,
                })
            }
        }

        fn next_frame(&mut self, out: &mut [u8], w: u32, h: u32, timeout_ms: u32) -> Result<bool, String> {
            let deadline = std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms as u64);
            loop {
                if unsafe { !IsWindow(Some(self.hwnd)).as_bool() } {
                    return Err("a janela foi fechada".into());
                }
                if let Ok(frame) = self.pool.TryGetNextFrame() {
                    let started = std::time::Instant::now();
                    let got = unsafe { self.read(&frame) }.map_err(|e| e.to_string())?;
                    let _ = frame.Close();
                    if got {
                        super::imp::scale_fit(&self.frame, self.frame_w, self.frame_h, out, w, h);
                        self.work = started.elapsed();
                        return Ok(true);
                    }
                }
                if std::time::Instant::now() >= deadline {
                    return Ok(false);
                }
                std::thread::sleep(std::time::Duration::from_millis(4));
            }
        }

        fn enable_nv12(&mut self, w: u32, h: u32) -> bool {
            self.nv12 = Some((w, h));
            // A textura de entrada é criada no primeiro quadro (com o tamanho dele); aqui só
            // confirma que a placa converte.
            match Gpu::new(&self.device, &self.context, self.width, self.height, DXGI_FORMAT_B8G8R8A8_UNORM, w, h) {
                Ok(g) => {
                    self.gpu = Some(g);
                    true
                }
                Err(e) => {
                    eprintln!("[captura] conversão na placa indisponível: {e}");
                    false
                }
            }
        }

        fn next_frame_nv12(&mut self, out: &mut [u8], w: u32, h: u32, timeout_ms: u32) -> Result<bool, String> {
            if self.gpu.is_none() {
                // Caminho da CPU: reduz em BGRA e converte.
                self.bgra.resize((w * h * 4) as usize, 0);
                let mut bgra = std::mem::take(&mut self.bgra);
                let changed = self.next_frame(&mut bgra, w, h, timeout_ms);
                if matches!(changed, Ok(true)) {
                    let started = std::time::Instant::now();
                    super::bgra_to_nv12(&bgra, w, h, out);
                    self.work += started.elapsed();
                }
                self.bgra = bgra;
                return changed;
            }
            let deadline = std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms as u64);
            loop {
                if unsafe { !IsWindow(Some(self.hwnd)).as_bool() } {
                    return Err("a janela foi fechada".into());
                }
                if let Ok(frame) = self.pool.TryGetNextFrame() {
                    let started = std::time::Instant::now();
                    let got = unsafe { self.read_gpu(&frame) };
                    let _ = frame.Close();
                    match got {
                        Ok(true) => {
                            let g = self.gpu.as_ref().unwrap();
                            match g.convert(&self.context, self.frame_w, self.frame_h, out) {
                                Ok(()) => {
                                    self.work = started.elapsed();
                                    return Ok(true);
                                }
                                Err(e) => {
                                    // A placa parou de converter: segue pela CPU daqui em diante.
                                    eprintln!("[captura] conversão na placa falhou: {e}");
                                    self.gpu = None;
                                    return Ok(false);
                                }
                            }
                        }
                        Ok(false) => {}
                        Err(e) => return Err(e.to_string()),
                    }
                }
                if std::time::Instant::now() >= deadline {
                    return Ok(false);
                }
                std::thread::sleep(std::time::Duration::from_millis(4));
            }
        }

        /// Copia o quadro da janela para a entrada do conversor (sem sair da placa).
        unsafe fn read_gpu(&mut self, frame: &Direct3D11CaptureFrame) -> windows::core::Result<bool> {
            let content = frame.ContentSize()?;
            if content.Width != self.pool_size.Width || content.Height != self.pool_size.Height {
                self.pool.Recreate(&self.winrt_device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, content)?;
                self.pool_size = content;
                return Ok(false);
            }
            let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
            let tex: ID3D11Texture2D = access.GetInterface()?;
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            tex.GetDesc(&mut desc);
            let (w, h) = self.nv12.unwrap_or((self.width, self.height));
            // A entrada precisa ter o tamanho exato da textura da janela: refaz quando ela muda.
            if !matches!(&self.gpu, Some(g) if g.in_w == desc.Width && g.in_h == desc.Height) {
                match Gpu::new(&self.device, &self.context, desc.Width, desc.Height, desc.Format, w, h) {
                    Ok(g) => self.gpu = Some(g),
                    Err(e) => {
                        eprintln!("[captura] conversão na placa indisponível: {e}");
                        self.gpu = None;
                        return Ok(false);
                    }
                }
            }
            let g = self.gpu.as_ref().unwrap();
            self.context.CopyResource(&g.input, &tex);
            self.frame_w = (content.Width as u32).min(desc.Width).max(1);
            self.frame_h = (content.Height as u32).min(desc.Height).max(1);
            Ok(true)
        }

        unsafe fn read(&mut self, frame: &Direct3D11CaptureFrame) -> windows::core::Result<bool> {
            let content = frame.ContentSize()?;
            // A janela mudou de tamanho: refaz o pool no tamanho novo (o vídeo mantém o tamanho
            // e a imagem se ajusta dentro dele).
            if content.Width != self.pool_size.Width || content.Height != self.pool_size.Height {
                self.pool.Recreate(&self.winrt_device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, content)?;
                self.pool_size = content;
                return Ok(false);
            }
            let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
            let tex: ID3D11Texture2D = access.GetInterface()?;
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            tex.GetDesc(&mut desc);
            if !matches!(&self.staging, Some((_, sw, sh)) if *sw == desc.Width && *sh == desc.Height) {
                let mut sd = desc;
                sd.Usage = D3D11_USAGE_STAGING;
                sd.BindFlags = 0;
                sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                sd.MiscFlags = 0;
                let mut staging = None;
                self.device.CreateTexture2D(&sd, None, Some(&mut staging))?;
                self.staging = Some((staging.unwrap(), desc.Width, desc.Height));
            }
            let staging = &self.staging.as_ref().unwrap().0;
            self.context.CopyResource(staging, &tex);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context.Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            let fw = (content.Width as u32).min(desc.Width).max(1);
            let fh = (content.Height as u32).min(desc.Height).max(1);
            let row = (fw * 4) as usize;
            let pitch = mapped.RowPitch as usize;
            self.frame.resize(row * fh as usize, 0);
            let src = std::slice::from_raw_parts(mapped.pData as *const u8, pitch * fh as usize);
            for y in 0..fh as usize {
                self.frame[y * row..(y + 1) * row].copy_from_slice(&src[y * pitch..y * pitch + row]);
            }
            self.context.Unmap(staging, 0);
            self.frame_w = fw;
            self.frame_h = fh;
            Ok(true)
        }
    }

    /// Reduz mantendo a proporção, centralizado com faixas pretas (janela redimensionada).
    pub fn scale_fit(src: &[u8], sw: u32, sh: u32, dst: &mut [u8], dw: u32, dh: u32) {
        let s = (dw as f64 / sw as f64).min(dh as f64 / sh as f64);
        let (tw, th) = (((sw as f64 * s) as u32).clamp(1, dw), ((sh as f64 * s) as u32).clamp(1, dh));
        if tw == dw && th == dh {
            scale(src, sw, sh, dst, dw, dh);
            return;
        }
        let mut tmp = vec![0u8; (tw * th * 4) as usize];
        scale(src, sw, sh, &mut tmp, tw, th);
        for p in dst.chunks_exact_mut(4) {
            p.copy_from_slice(&[0, 0, 0, 255]);
        }
        let (ox, oy) = ((dw - tw) / 2, (dh - th) / 2);
        for y in 0..th {
            let d = (((y + oy) * dw + ox) * 4) as usize;
            let t = (y * tw * 4) as usize;
            dst[d..d + (tw * 4) as usize].copy_from_slice(&tmp[t..t + (tw * 4) as usize]);
        }
    }

    pub struct Screen {
        adapter: u32,
        output: u32,
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        dup: IDXGIOutputDuplication,
        staging: Option<ID3D11Texture2D>,
        pub width: u32,
        pub height: u32,
        left: i32,
        top: i32,
        /// Último quadro inteiro (BGRA), para redesenhar o cursor quando só ele se mexe.
        full: Vec<u8>,
        cursor: Option<(isize, Vec<u8>, i32, i32)>,
        /// Tempo de trabalho do último quadro (cópia + redução + cursor), sem a espera do DXGI.
        pub work: std::time::Duration,
        /// Quando o DXGI entregou o quadro em andamento.
        got_at: std::time::Instant,
        /// Redução e conversão na placa (só no modo NV12); `nv12`: tamanho de saída pedido.
        pub gpu: Option<Gpu>,
        nv12: Option<(u32, u32)>,
        /// Quadro BGRA reduzido, para converter na CPU quando a placa não converte.
        bgra: Vec<u8>,
    }

    // Os objetos COM ficam só na thread da captura.
    unsafe impl Send for Screen {}

    impl Screen {
        pub fn open(adapter: u32, output: u32) -> windows::core::Result<Screen> {
            unsafe {
                let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
                let dxgi_adapter = factory.EnumAdapters1(adapter)?;
                let out = dxgi_adapter.EnumOutputs(output)?;
                let desc = out.GetDesc()?;
                let (device, context) = create_device(Some(&dxgi_adapter), D3D_DRIVER_TYPE_UNKNOWN)?;
                let dup = out.cast::<IDXGIOutput1>()?.DuplicateOutput(&device)?;
                let r = desc.DesktopCoordinates;
                let (width, height) = ((r.right - r.left) as u32, (r.bottom - r.top) as u32);
                Ok(Screen {
                    adapter,
                    output,
                    device,
                    context,
                    dup,
                    staging: None,
                    width,
                    height,
                    left: r.left,
                    top: r.top,
                    full: vec![0; (width * height * 4) as usize],
                    cursor: None,
                    work: std::time::Duration::ZERO,
                    got_at: std::time::Instant::now(),
                    gpu: None,
                    nv12: None,
                    bgra: Vec::new(),
                })
            }
        }

        /// Próximo quadro já reduzido para `w`×`h` em `out`. Devolve se algo mudou.
        pub fn next_frame(&mut self, out: &mut [u8], w: u32, h: u32, timeout_ms: u32) -> Result<bool, String> {
            let got = match unsafe { self.acquire(timeout_ms) } {
                Ok(v) => v,
                Err(e) => return self.recover(e),
            };
            let cursor_moved = self.update_cursor();
            if !got && !cursor_moved {
                return Ok(false);
            }
            if !got {
                self.got_at = std::time::Instant::now();
            }
            scale(&self.full, self.width, self.height, out, w, h);
            if let Some((_, pixels, cx, cy)) = &self.cursor {
                let sx = w as f64 / self.width as f64;
                let sy = h as f64 / self.height as f64;
                draw_cursor(out, w, h, pixels, *cx, *cy, sx, sy);
            }
            self.work = self.got_at.elapsed();
            Ok(true)
        }

        /// Erro do DXGI. Troca de resolução, UAC, jogo em tela cheia exclusiva…: reabre a captura
        /// (sem quadro desta vez). Outros erros encerram.
        fn recover(&mut self, e: windows::core::Error) -> Result<bool, String> {
            if e.code() != DXGI_ERROR_ACCESS_LOST && e.code() != DXGI_ERROR_INVALID_CALL {
                return Err(e.to_string());
            }
            std::thread::sleep(std::time::Duration::from_millis(200));
            match Screen::open(self.adapter, self.output) {
                Ok(s) if s.width == self.width && s.height == self.height => {
                    let nv12 = self.nv12;
                    *self = s;
                    if let Some((w, h)) = nv12 {
                        self.enable_nv12(w, h);
                    }
                    Ok(false)
                }
                Ok(_) => Err("a resolução da tela mudou".into()),
                Err(_) => Ok(false),
            }
        }

        fn enable_nv12(&mut self, w: u32, h: u32) -> bool {
            self.nv12 = Some((w, h));
            match Gpu::new(&self.device, &self.context, self.width, self.height, DXGI_FORMAT_B8G8R8A8_UNORM, w, h) {
                Ok(g) => {
                    self.gpu = Some(g);
                    true
                }
                Err(e) => {
                    eprintln!("[captura] conversão na placa indisponível: {e}");
                    false
                }
            }
        }

        /// Próximo quadro em NV12 `w`×`h` em `out`. Devolve se algo mudou.
        pub fn next_frame_nv12(&mut self, out: &mut [u8], w: u32, h: u32, timeout_ms: u32) -> Result<bool, String> {
            if self.gpu.is_none() {
                // Caminho da CPU: reduz em BGRA (com o cursor) e converte.
                self.bgra.resize((w * h * 4) as usize, 0);
                let mut bgra = std::mem::take(&mut self.bgra);
                let changed = self.next_frame(&mut bgra, w, h, timeout_ms);
                if matches!(changed, Ok(true)) {
                    super::bgra_to_nv12(&bgra, w, h, out);
                    self.work = self.got_at.elapsed();
                }
                self.bgra = bgra;
                return changed;
            }
            let got = match unsafe { self.acquire(timeout_ms) } {
                Ok(v) => v,
                Err(e) => return self.recover(e),
            };
            let cursor_moved = self.update_cursor();
            if !got && !cursor_moved {
                return Ok(false);
            }
            if !got {
                self.got_at = std::time::Instant::now();
            }
            // A entrada do conversor guarda o último quadro: com só o cursor mexendo, converte de novo.
            let converted = self.gpu.as_ref().unwrap().convert(&self.context, self.width, self.height, out);
            if let Err(e) = converted {
                eprintln!("[captura] conversão na placa falhou: {e}");
                self.gpu = None;
                return Ok(false);
            }
            if let Some((_, pixels, cx, cy)) = &self.cursor {
                let sx = w as f64 / self.width as f64;
                let sy = h as f64 / self.height as f64;
                draw_cursor_nv12(out, w, h, pixels, *cx, *cy, sx, sy);
            }
            self.work = self.got_at.elapsed();
            Ok(true)
        }

        unsafe fn acquire(&mut self, timeout_ms: u32) -> windows::core::Result<bool> {
            let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut resource = None;
            match self.dup.AcquireNextFrame(timeout_ms, &mut info, &mut resource) {
                Ok(()) => {}
                Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => return Ok(false),
                Err(e) => return Err(e),
            }
            self.got_at = std::time::Instant::now();
            let result = self.copy(resource, info.LastPresentTime != 0);
            let _ = self.dup.ReleaseFrame();
            result
        }

        unsafe fn copy(&mut self, resource: Option<IDXGIResource>, presented: bool) -> windows::core::Result<bool> {
            if !presented {
                return Ok(false);
            }
            let tex: ID3D11Texture2D = resource.unwrap().cast()?;
            if let Some(g) = &self.gpu {
                // Fica na placa: o conversor reduz e passa para NV12 depois.
                self.context.CopyResource(&g.input, &tex);
                return Ok(true);
            }
            if self.staging.is_none() {
                let mut desc = D3D11_TEXTURE2D_DESC::default();
                tex.GetDesc(&mut desc);
                desc.Usage = D3D11_USAGE_STAGING;
                desc.BindFlags = 0;
                desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                desc.MiscFlags = 0;
                desc.MipLevels = 1;
                desc.ArraySize = 1;
                desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
                let mut staging = None;
                self.device.CreateTexture2D(&desc, None, Some(&mut staging))?;
                self.staging = staging;
            }
            let staging = self.staging.as_ref().unwrap();
            self.context.CopyResource(staging, &tex);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context.Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            let row = (self.width * 4) as usize;
            let pitch = mapped.RowPitch as usize;
            let src = std::slice::from_raw_parts(mapped.pData as *const u8, pitch * self.height as usize);
            for y in 0..self.height as usize {
                self.full[y * row..(y + 1) * row].copy_from_slice(&src[y * pitch..y * pitch + row]);
            }
            self.context.Unmap(staging, 0);
            Ok(true)
        }

        /// Lê o cursor do sistema (posição e desenho). Devolve se mudou.
        fn update_cursor(&mut self) -> bool {
            unsafe {
                let mut info = CURSORINFO { cbSize: size_of::<CURSORINFO>() as u32, ..Default::default() };
                if GetCursorInfo(&mut info).is_err() || info.flags.0 & CURSOR_SHOWING.0 == 0 || info.hCursor.is_invalid() {
                    let had = self.cursor.is_some();
                    self.cursor = None;
                    return had;
                }
                let handle = info.hCursor.0 as isize;
                let mut icon = ICONINFO::default();
                let (hx, hy) = if GetIconInfo(info.hCursor.into(), &mut icon).is_ok() {
                    if !icon.hbmColor.is_invalid() {
                        let _ = DeleteObject(icon.hbmColor.into());
                    }
                    if !icon.hbmMask.is_invalid() {
                        let _ = DeleteObject(icon.hbmMask.into());
                    }
                    (icon.xHotspot as i32, icon.yHotspot as i32)
                } else {
                    (0, 0)
                };
                let POINT { x, y } = info.ptScreenPos;
                let (cx, cy) = (x - self.left - hx, y - self.top - hy);
                let pixels = match &self.cursor {
                    Some((h, p, ..)) if *h == handle => p.clone(),
                    _ => render_cursor(info.hCursor.into()).unwrap_or_default(),
                };
                let changed = !matches!(&self.cursor, Some((h, _, ox, oy)) if *h == handle && *ox == cx && *oy == cy);
                self.cursor = Some((handle, pixels, cx, cy));
                changed
            }
        }
    }

    const CURSOR: i32 = 32;

    /// Desenha o cursor num quadrado 32×32 BGRA com transparência.
    unsafe fn render_cursor(icon: HICON) -> Option<Vec<u8>> {
        let dc = CreateCompatibleDC(None);
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: CURSOR,
                biHeight: -CURSOR,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let Ok(bitmap) = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) else {
            let _ = DeleteDC(dc);
            return None;
        };
        let old = SelectObject(dc, bitmap.into());
        let drawn = DrawIconEx(dc, 0, 0, icon, CURSOR, CURSOR, 0, None, DI_NORMAL).is_ok();
        let len = (CURSOR * CURSOR * 4) as usize;
        let mut px = std::slice::from_raw_parts(bits as *const u8, len).to_vec();
        SelectObject(dc, old);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(dc);
        if !drawn {
            return None;
        }
        // Cursores antigos (sem alfa): o que não é preto puro conta como opaco.
        if !px.chunks_exact(4).any(|p| p[3] != 0) {
            for p in px.chunks_exact_mut(4) {
                p[3] = if p[0] | p[1] | p[2] != 0 { 255 } else { 0 };
            }
        }
        Some(px)
    }

    /// Cursor no quadro NV12 (mesma escala e posição do desenho em BGRA).
    #[allow(clippy::too_many_arguments)]
    fn draw_cursor_nv12(out: &mut [u8], w: u32, h: u32, px: &[u8], cx: i32, cy: i32, sx: f64, sy: f64) {
        each_cursor_pixel(w, h, px, cx, cy, sx, sy, |x, y, si, a| {
            super::blend_nv12(out, w, h, x, y, (px[si + 2], px[si + 1], px[si]), a);
        });
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_cursor(out: &mut [u8], w: u32, h: u32, px: &[u8], cx: i32, cy: i32, sx: f64, sy: f64) {
        each_cursor_pixel(w, h, px, cx, cy, sx, sy, |x, y, si, a| {
            let di = ((y * w + x) * 4) as usize;
            for c in 0..3 {
                out[di + c] = ((px[si + c] as u32 * a + out[di + c] as u32 * (255 - a)) / 255) as u8;
            }
        });
    }

    /// Cada pixel visível do cursor no quadro: (x, y, índice no desenho do cursor, alfa).
    #[allow(clippy::too_many_arguments)]
    fn each_cursor_pixel(w: u32, h: u32, px: &[u8], cx: i32, cy: i32, sx: f64, sy: f64, mut put: impl FnMut(u32, u32, usize, u32)) {
        if px.is_empty() {
            return;
        }
        // O cursor acompanha a escala do quadro, mas nunca fica menor que 60%.
        let s = sx.min(sy).max(0.6);
        let size = (CURSOR as f64 * s).round().max(1.0) as i32;
        let (ox, oy) = ((cx as f64 * sx) as i32, (cy as f64 * sy) as i32);
        for dy in 0..size {
            let y = oy + dy;
            if y < 0 || y >= h as i32 {
                continue;
            }
            let src_y = ((dy as f64 / s) as i32).min(CURSOR - 1);
            for dx in 0..size {
                let x = ox + dx;
                if x < 0 || x >= w as i32 {
                    continue;
                }
                let src_x = ((dx as f64 / s) as i32).min(CURSOR - 1);
                let si = ((src_y * CURSOR + src_x) * 4) as usize;
                let a = px[si + 3] as u32;
                if a == 0 {
                    continue;
                }
                put(x as u32, y as u32, si, a);
            }
        }
    }

    /// Reduz BGRA (média da área de cada pixel de destino: texto continua legível).
    /// As faixas de colunas são calculadas uma vez por quadro e a conta é toda inteira; com
    /// contas em ponto flutuante por pixel, reduzir 1440p levava dezenas de ms por quadro.
    pub fn scale(src: &[u8], sw: u32, sh: u32, dst: &mut [u8], dw: u32, dh: u32) {
        if sw == dw && sh == dh {
            dst.copy_from_slice(src);
            return;
        }
        let span = |i: u32, s: u32, d: u32| {
            let a = (i as u64 * s as u64 / d as u64) as u32;
            let b = (((i + 1) as u64 * s as u64 / d as u64) as u32).clamp(a + 1, s);
            (a as usize, b as usize)
        };
        let cols: Vec<(usize, usize)> = (0..dw).map(|x| span(x, sw, dw)).collect();
        let stride = sw as usize * 4;
        for (y, line) in dst.chunks_exact_mut(dw as usize * 4).enumerate().take(dh as usize) {
            let (y0, y1) = span(y as u32, sh, dh);
            let rows = &src[y0 * stride..y1 * stride];
            for (o, &(x0, x1)) in line.chunks_exact_mut(4).zip(&cols) {
                let (mut b, mut g, mut r) = (0u32, 0u32, 0u32);
                for row in rows.chunks_exact(stride) {
                    for p in row[x0 * 4..x1 * 4].chunks_exact(4) {
                        b += p[0] as u32;
                        g += p[1] as u32;
                        r += p[2] as u32;
                    }
                }
                let n = ((x1 - x0) * (y1 - y0)) as u32;
                o[0] = (b / n) as u8;
                o[1] = (g / n) as u8;
                o[2] = (r / n) as u8;
                o[3] = 255;
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::Source;
    pub fn sources() -> Result<Vec<Source>, String> {
        Ok(Vec::new())
    }
    pub struct Capture {
        pub width: u32,
        pub height: u32,
    }
    impl Capture {
        pub fn size(&self) -> (u32, u32) {
            (self.width, self.height)
        }
        pub fn open(_: super::Target) -> Result<Capture, String> {
            Err("só no Windows".into())
        }
        pub fn next_frame(&mut self, _: &mut [u8], _: u32, _: u32, _: u32) -> Result<bool, String> {
            Ok(false)
        }
        pub fn work(&self) -> std::time::Duration {
            std::time::Duration::ZERO
        }
        pub fn enable_nv12(&mut self, _: u32, _: u32) -> bool {
            false
        }
        pub fn gpu_active(&self) -> bool {
            false
        }
        pub fn next_frame_nv12(&mut self, _: &mut [u8], _: u32, _: u32, _: u32) -> Result<bool, String> {
            Ok(false)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cabe_na_qualidade() {
        assert_eq!(fit(1920, 1080, 1280, 720), (1280, 720));
        assert_eq!(fit(2560, 1080, 1920, 1080), (1920, 810));
        assert_eq!(fit(1280, 720, 1920, 1080), (1280, 720));
    }

    #[test]
    fn relatorio_da_captura() {
        let m = Metrics::default();
        m.captured(Duration::from_millis(10));
        m.captured(Duration::from_millis(20));
        m.encoded(Duration::from_millis(8));
        m.sent.fetch_add(15, Ordering::Relaxed);
        m.dropped.fetch_add(2, Ordering::Relaxed);
        let r = m.take(Duration::from_millis(500), 1920, 1080, "nv12", true);
        assert_eq!(r, r#"{"type":"stats","captureMs":15.0,"encodeMs":8.0,"sentFps":30.0,"dropped":2,"width":1920,"height":1080,"format":"nv12","gpu":true}"#);
        // Zera para o próximo período.
        assert!(m.take(Duration::from_secs(1), 1920, 1080, "jpeg", false).contains(r#""captureMs":0.0"#));
    }

    #[test]
    fn converte_para_nv12() {
        // 2x2 de uma cor só: Y e UV são os da cor (BT.709, faixa de vídeo).
        let solid = |b: u8, g: u8, r: u8| -> Vec<u8> { (0..4).flat_map(|_| [b, g, r, 255]).collect() };
        let mut out = vec![0u8; nv12_len(2, 2)];
        bgra_to_nv12(&solid(0, 0, 0), 2, 2, &mut out);
        assert_eq!(out, [16, 16, 16, 16, 128, 128]);
        bgra_to_nv12(&solid(255, 255, 255), 2, 2, &mut out);
        assert_eq!(out, [235, 235, 235, 235, 128, 128]);
        bgra_to_nv12(&solid(0, 0, 255), 2, 2, &mut out);
        // Vermelho puro em BT.709: Y≈63, Cb≈102, Cr≈240.
        assert!((62..=64).contains(&out[0]) && (101..=103).contains(&out[4]) && (239..=241).contains(&out[5]), "{out:?}");
        // Cursor opaco por cima vira a cor dele.
        blend_nv12(&mut out, 2, 2, 0, 0, (255, 255, 255), 255);
        assert_eq!((out[0], out[4], out[5]), (235, 128, 128));
    }

    #[cfg(windows)]
    #[test]
    fn reduz_pela_media() {
        // 4x2 -> 2x1: cada pixel de destino é a média de um bloco 2x2.
        let px = |v: u8| [v, v, v, 255];
        let src: Vec<u8> = [0, 40, 100, 100, 80, 40, 200, 0].iter().flat_map(|&v| px(v)).collect();
        let mut dst = vec![0u8; 2 * 4];
        imp::scale(&src, 4, 2, &mut dst, 2, 1);
        assert_eq!(dst, [40, 40, 40, 255, 100, 100, 100, 255]);
        // Proporção quebrada (3 -> 2): nenhuma coluna fica sem origem.
        let src: Vec<u8> = [10, 20, 30].iter().flat_map(|&v| px(v)).collect();
        let mut dst = vec![0u8; 2 * 4];
        imp::scale(&src, 3, 1, &mut dst, 2, 1);
        assert_eq!(dst, [10, 10, 10, 255, 25, 25, 25, 255]);
    }

    #[cfg(windows)]
    #[test]
    fn captura_um_quadro() {
        let list = imp::sources().unwrap();
        assert!(!list.is_empty(), "nenhuma tela encontrada");
        let screen_src = list.iter().find(|s| s.kind == "screen").unwrap();
        let mut screen = imp::Capture::open(parse_id(&screen_src.id).unwrap()).unwrap();
        let (sw, sh) = screen.size();
        let (w, h) = fit(sw, sh, 1280, 720);
        let mut out = vec![0u8; (w * h * 4) as usize];
        let mut got = false;
        for _ in 0..20 {
            if screen.next_frame(&mut out, w, h, 100).unwrap() {
                got = true;
                break;
            }
        }
        assert!(got, "nenhum quadro em 2 s");
        let mut jpeg = Vec::new();
        let t = Instant::now();
        jpeg_encoder::Encoder::new(&mut jpeg, 82).encode(&out, w as u16, h as u16, jpeg_encoder::ColorType::Bgra).unwrap();
        eprintln!("{w}x{h}: jpeg {} KB em {:?}", jpeg.len() / 1024, t.elapsed());
        let windows: Vec<_> = list.iter().filter(|s| s.kind == "window").map(|s| (&s.name, s.thumb.is_some(), s.icon.is_some())).collect();
        eprintln!("janelas: {windows:?}");
    }

    /// Tela inteira pela placa de vídeo (NV12) comparada com o caminho da CPU, com os tempos.
    #[cfg(windows)]
    #[test]
    fn captura_em_nv12_pela_placa() {
        let list = imp::sources().unwrap();
        let src = list.iter().find(|s| s.kind == "screen").unwrap();
        let target = parse_id(&src.id).unwrap();
        let (sw, sh) = imp::Capture::open(target).unwrap().size();
        // Menor que a tela: testa a redução também.
        let (w, h) = fit(sw, sh, sw * 2 / 3, sh * 2 / 3);
        let grab = |gpu: bool| -> (Vec<u8>, Vec<Duration>) {
            if !gpu {
                // Caminho da CPU: reduz em BGRA e converte.
                let mut cpu = imp::Capture::open(target).unwrap();
                let mut out = vec![0u8; nv12_len(w, h)];
                let mut times = Vec::new();
                for _ in 0..40 {
                    let mut bgra = vec![0u8; (w * h * 4) as usize];
                    if cpu.next_frame(&mut bgra, w, h, 50).unwrap() {
                        let t = Instant::now();
                        bgra_to_nv12(&bgra, w, h, &mut out);
                        times.push(cpu.work() + t.elapsed());
                    }
                }
                return (out, times);
            }
            let mut cap = imp::Capture::open(target).unwrap();
            let on = cap.enable_nv12(w, h);
            assert!(on, "a placa não converteu (driver sem processador de vídeo?)");
            assert!(cap.gpu_active());
            let mut out = vec![0u8; nv12_len(w, h)];
            let mut times = Vec::new();
            for _ in 0..40 {
                if cap.next_frame_nv12(&mut out, w, h, 50).unwrap() {
                    times.push(cap.work());
                }
            }
            (out, times)
        };
        let (gpu, gt) = grab(true);
        let (cpu, ct) = grab(false);
        assert!(!gt.is_empty() && !ct.is_empty(), "nenhum quadro");
        let avg = |t: &[Duration]| t.iter().sum::<Duration>() / t.len() as u32;
        // A tela muda entre as duas capturas: compara só a faixa da esquerda (barra de tarefas,
        // menus), que costuma ficar parada. A cor vai inteira (média, muda pouco).
        let strip = (w / 10) as usize;
        let ydiff = (0..h as usize)
            .flat_map(|y| (0..strip).map(move |x| y * w as usize + x))
            .map(|i| (gpu[i] as i32 - cpu[i] as i32).unsigned_abs())
            .sum::<u32>() as f64
            / (strip * h as usize) as f64;
        let cdiff = gpu[(w * h) as usize..].iter().zip(&cpu[(w * h) as usize..]).map(|(a, b)| (*a as i32 - *b as i32).unsigned_abs()).sum::<u32>() as f64 / (w * h / 2) as f64;
        if let Ok(dir) = std::env::var("CAPTURA_PGM") {
            // Para olhar as duas imagens (só o Y, em tons de cinza).
            for (name, buf) in [("placa", &gpu), ("cpu", &cpu)] {
                let mut f = format!("P5\n{w} {h}\n255\n").into_bytes();
                f.extend_from_slice(&buf[..(w * h) as usize]);
                std::fs::write(format!("{dir}/{name}.pgm"), f).unwrap();
            }
        }
        eprintln!("{sw}x{sh} -> {w}x{h} NV12: placa {:?}/quadro ({} quadros), CPU {:?}/quadro ({} quadros); diferença média Y {ydiff:.1}, UV {cdiff:.1}", avg(&gt), gt.len(), avg(&ct), ct.len());
        assert!(ydiff < 12.0 && cdiff < 8.0, "placa e CPU deram imagens diferentes demais");
    }

    #[cfg(windows)]
    #[test]
    fn captura_uma_janela() {
        let list = imp::sources().unwrap();
        let Some(win) = list.iter().find(|s| s.kind == "window") else { return };
        let mut cap = imp::Capture::open(parse_id(&win.id).unwrap()).unwrap();
        let (cw, ch) = cap.size();
        let (w, h) = fit(cw, ch, 1280, 720);
        let mut out = vec![0u8; (w * h * 4) as usize];
        let mut got = false;
        for _ in 0..30 {
            if cap.next_frame(&mut out, w, h, 100).unwrap() {
                got = true;
                break;
            }
        }
        eprintln!("janela {} {w}x{h}: quadro={got}", win.name);
        assert!(got, "nenhum quadro da janela");
        // A mesma janela pela placa de vídeo, em NV12.
        drop(cap);
        let mut cap = imp::Capture::open(parse_id(&win.id).unwrap()).unwrap();
        assert!(cap.enable_nv12(w, h), "a placa não converteu");
        let mut nv12 = vec![0u8; nv12_len(w, h)];
        let mut got = false;
        for _ in 0..30 {
            if cap.next_frame_nv12(&mut nv12, w, h, 100).unwrap() {
                got = true;
                break;
            }
        }
        assert!(got && cap.gpu_active(), "nenhum quadro NV12 da janela pela placa");
        eprintln!("janela em NV12 pela placa: {:?}", cap.work());
    }
}
