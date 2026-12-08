//! FPS e ping de quem está jogando, para mostrar na chamada.
//!
//! FPS: o mesmo jeito do PresentMon. Uma sessão de rastreamento do Windows (ETW) ouve o aviso
//! "Present" que o DirectX (DXGI, e o D3D9 dos jogos antigos) dá a cada quadro desenhado, e conta
//! os do processo do jogo. Vulkan e OpenGL não dão esse aviso: nesses jogos fica sem FPS.
//!
//! Ping: a mesma sessão vê para que endereço o jogo manda pacotes UDP (a partida); o app mede o
//! tempo de resposta desse servidor com um ping comum (ICMP). Servidor que não responde a ping
//! fica sem o número.
//!
//! Abrir uma sessão ETW pede uma permissão do Windows (administrador ou o grupo "Usuários de log
//! de desempenho"). O app pede uma vez: abre a si mesmo como administrador (`--concord-perf-grant`),
//! que dá à conta da pessoa o acesso ao rastreamento e a põe no grupo, e fecha.

use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use windows::core::{GUID, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS, ERROR_SUCCESS, HANDLE, HLOCAL, LocalFree};
use windows::Win32::System::Diagnostics::Etw::*;

const SESSION: &str = "ConcordPerf";

/// Microsoft-Windows-DXGI: Present_Start (42) a cada quadro.
const DXGI: GUID = GUID::from_u128(0xca11c036_0102_4a2d_a6ad_f03cfed5d3c9);
/// Microsoft-Windows-D3D9: Present_Start (1).
const D3D9: GUID = GUID::from_u128(0x783aca0a_790e_4d7f_8451_aa850511c6b9);
/// Microsoft-Windows-Kernel-Network: UDP IPv4 enviado (42).
const NET: GUID = GUID::from_u128(0x7dd42a49_5329_4832_8dfd_43d979153a88);
/// Segurança padrão do rastreamento (vale para as sessões e provedores sem regra própria).
const DEFAULT_TRACE_SECURITY: GUID = GUID::from_u128(0x0811c1af_7a07_4a06_82ed_869455cdf713);

/// Processo do jogo que está sendo medido (0 = nenhum).
static TARGET: AtomicU32 = AtomicU32::new(0);
static FRAMES: AtomicU64 = AtomicU64::new(0);
/// Endereço remoto (IPv4, ordem de rede) -> pacotes do jogo desde a última leitura.
static DEST: Mutex<Option<HashMap<u32, u32>>> = Mutex::new(None);

struct Running {
    handle: CONTROLTRACE_HANDLE,
    trace: PROCESSTRACE_HANDLE,
    last_use: Instant,
}

struct Meter {
    running: Option<Running>,
    /// Último resultado ao tentar abrir a sessão (para não ficar tentando a cada leitura).
    denied: bool,
    last_frames: u64,
    last_at: Instant,
    server: Option<u32>,
    ping: Option<u32>,
    ping_at: Option<Instant>,
}

static METER: Mutex<Option<Meter>> = Mutex::new(None);

#[derive(Serialize)]
pub struct PerfSample {
    /// "ok", "permission" (precisa da permissão do Windows), "relogin" (já deu a permissão, mas o
    /// Windows só aplica depois de sair e entrar de novo na conta), "error" ou "idle" (sem jogo).
    state: &'static str,
    fps: Option<u32>,
    ping: Option<u32>,
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// EVENT_TRACE_PROPERTIES seguido do nome da sessão, como a API pede.
#[repr(C)]
struct Props {
    p: EVENT_TRACE_PROPERTIES,
    name: [u16; 64],
}

fn props() -> Box<Props> {
    let mut b: Box<Props> = Box::new(unsafe { std::mem::zeroed() });
    b.p.Wnode.BufferSize = size_of::<Props>() as u32;
    b.p.Wnode.Flags = WNODE_FLAG_TRACED_GUID;
    b.p.Wnode.ClientContext = 1; // relógio QPC
    b.p.LogFileMode = EVENT_TRACE_REAL_TIME_MODE;
    b.p.BufferSize = 64; // KB
    b.p.MinimumBuffers = 4;
    b.p.MaximumBuffers = 16;
    b.p.FlushTimer = 1;
    b.p.LoggerNameOffset = size_of::<EVENT_TRACE_PROPERTIES>() as u32;
    b
}

fn stop_by_name() {
    let name = wide(SESSION);
    let mut p = props();
    unsafe {
        let _ = ControlTraceW(CONTROLTRACE_HANDLE { Value: 0 }, PCWSTR(name.as_ptr()), &mut p.p, EVENT_TRACE_CONTROL_STOP);
    }
}

unsafe extern "system" fn on_event(rec: *mut EVENT_RECORD) {
    let Some(rec) = (unsafe { rec.as_ref() }) else { return };
    let target = TARGET.load(Ordering::Relaxed);
    if target == 0 {
        return;
    }
    let h = &rec.EventHeader;
    let id = h.EventDescriptor.Id;
    if (h.ProviderId == DXGI && id == 42) || (h.ProviderId == D3D9 && id == 1) {
        if h.ProcessId == target {
            FRAMES.fetch_add(1, Ordering::Relaxed);
        }
    } else if h.ProviderId == NET && id == 42 && rec.UserDataLength >= 20 && !rec.UserData.is_null() {
        // UdpIpSend IPv4: PID, size, daddr, saddr, dport, sport
        let data = unsafe { std::slice::from_raw_parts(rec.UserData as *const u8, rec.UserDataLength as usize) };
        let pid = u32::from_le_bytes([data[0], data[1], data[2], data[3]]);
        if pid != target {
            return;
        }
        let [a, b, c, d] = [data[8], data[9], data[10], data[11]];
        let private = a == 10 || a == 127 || (a == 172 && (16..32).contains(&b)) || (a == 192 && b == 168) || (a == 169 && b == 254) || a >= 224 || a == 0 || (a == 100 && (64..128).contains(&b));
        if private {
            return;
        }
        let addr = u32::from_ne_bytes([a, b, c, d]);
        let mut map = DEST.lock().unwrap_or_else(|e| e.into_inner());
        *map.get_or_insert_with(HashMap::new).entry(addr).or_insert(0) += 1;
    }
}

/// Abre a sessão e começa a ler em outra thread. Err(true) = sem permissão.
fn start() -> Result<Running, bool> {
    let name = wide(SESSION);
    let mut handle = CONTROLTRACE_HANDLE { Value: 0 };
    let mut p = props();
    let mut err = unsafe { StartTraceW(&mut handle, PCWSTR(name.as_ptr()), &mut p.p) };
    if err == ERROR_ALREADY_EXISTS {
        // Sobrou de uma vez que o app fechou sem parar: fecha e abre de novo.
        stop_by_name();
        let mut p = props();
        err = unsafe { StartTraceW(&mut handle, PCWSTR(name.as_ptr()), &mut p.p) };
    }
    if err == ERROR_ACCESS_DENIED {
        return Err(true);
    }
    if err != ERROR_SUCCESS {
        eprintln!("[perf] StartTrace: {err:?}");
        return Err(false);
    }
    let enable = |guid: &GUID, keywords: u64| unsafe {
        EnableTraceEx2(handle, guid, EVENT_CONTROL_CODE_ENABLE_PROVIDER.0, 5, keywords, 0, 0, None)
    };
    let dx = enable(&DXGI, u64::MAX);
    let _ = enable(&D3D9, u64::MAX);
    // KERNEL_NETWORK_KEYWORD_IPV4
    let _ = enable(&NET, 0x10);
    if dx == ERROR_ACCESS_DENIED {
        let mut p = props();
        unsafe { let _ = ControlTraceW(handle, PCWSTR::null(), &mut p.p, EVENT_TRACE_CONTROL_STOP); }
        return Err(true);
    }
    let mut name_buf = wide(SESSION);
    let mut log: EVENT_TRACE_LOGFILEW = unsafe { std::mem::zeroed() };
    log.LoggerName = PWSTR(name_buf.as_mut_ptr());
    log.Anonymous1.ProcessTraceMode = PROCESS_TRACE_MODE_REAL_TIME | PROCESS_TRACE_MODE_EVENT_RECORD;
    log.Anonymous2.EventRecordCallback = Some(on_event);
    let trace = unsafe { OpenTraceW(&mut log) };
    if trace.Value == u64::MAX {
        let denied = windows::core::Error::from_thread().code() == ERROR_ACCESS_DENIED.to_hresult();
        let mut p = props();
        unsafe { let _ = ControlTraceW(handle, PCWSTR::null(), &mut p.p, EVENT_TRACE_CONTROL_STOP); }
        return Err(denied);
    }
    let raw = trace.Value;
    std::thread::Builder::new()
        .name("concord-perf".into())
        .spawn(move || unsafe {
            // Bloqueia até a sessão parar.
            let _ = ProcessTrace(&[PROCESSTRACE_HANDLE { Value: raw }], None, None);
        })
        .map_err(|_| false)?;
    Ok(Running { handle, trace, last_use: Instant::now() })
}

fn stop(r: Running) {
    let mut p = props();
    unsafe {
        let _ = ControlTraceW(r.handle, PCWSTR::null(), &mut p.p, EVENT_TRACE_CONTROL_STOP);
        let _ = CloseTrace(r.trace);
    }
}

/// Ping comum (ICMP) até o servidor. None = não respondeu.
fn icmp(addr: u32) -> Option<u32> {
    use windows::Win32::NetworkManagement::IpHelper::{IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY};
    unsafe {
        let h = IcmpCreateFile().ok()?;
        let data = [0x43u8; 32];
        let mut reply = vec![0u8; size_of::<ICMP_ECHO_REPLY>() + data.len() + 16];
        let n = IcmpSendEcho(h, addr, data.as_ptr() as _, data.len() as u16, None, reply.as_mut_ptr() as _, reply.len() as u32, 1000);
        let _ = IcmpCloseHandle(h);
        if n == 0 {
            return None;
        }
        let r = &*(reply.as_ptr() as *const ICMP_ECHO_REPLY);
        (r.Status == 0).then_some(r.RoundTripTime.max(1))
    }
}

/// A página pergunta a cada ~2 s enquanto a pessoa está numa chamada jogando.
#[tauri::command]
pub async fn perf_sample() -> PerfSample {
    tauri::async_runtime::spawn_blocking(sample).await.unwrap_or(PerfSample { state: "error", fps: None, ping: None })
}

fn sample() -> PerfSample {
    let Some(pid) = crate::overlay::current_game_pid() else {
        TARGET.store(0, Ordering::Relaxed);
        return PerfSample { state: "idle", fps: None, ping: None };
    };
    let mut guard = METER.lock().unwrap_or_else(|e| e.into_inner());
    let m = guard.get_or_insert_with(|| Meter {
        running: None,
        denied: false,
        last_frames: 0,
        last_at: Instant::now(),
        server: None,
        ping: None,
        ping_at: None,
    });
    if TARGET.swap(pid, Ordering::Relaxed) != pid {
        // Outro jogo: zera as contas.
        m.last_frames = FRAMES.load(Ordering::Relaxed);
        m.last_at = Instant::now();
        m.server = None;
        m.ping = None;
        m.ping_at = None;
        *DEST.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
    if m.running.is_none() {
        if m.denied {
            return PerfSample { state: "permission", fps: None, ping: None };
        }
        match start() {
            Ok(r) => {
                m.running = Some(r);
                m.last_frames = FRAMES.load(Ordering::Relaxed);
                m.last_at = Instant::now();
                return PerfSample { state: "ok", fps: None, ping: None };
            }
            Err(true) => {
                m.denied = true;
                return PerfSample { state: "permission", fps: None, ping: None };
            }
            Err(false) => return PerfSample { state: "error", fps: None, ping: None },
        }
    }
    if let Some(r) = m.running.as_mut() {
        r.last_use = Instant::now();
    }
    let now = Instant::now();
    let frames = FRAMES.load(Ordering::Relaxed);
    let dt = now.duration_since(m.last_at).as_secs_f64();
    let fps = if dt > 0.25 { Some(((frames - m.last_frames) as f64 / dt).round() as u32) } else { None };
    m.last_frames = frames;
    m.last_at = now;

    // Servidor da partida: o endereço que mais recebeu pacotes do jogo neste intervalo.
    let dests = DEST.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some(best) = dests.and_then(|d| d.into_iter().max_by_key(|(_, n)| *n)).filter(|(_, n)| *n >= 5).map(|(a, _)| a) {
        if m.server != Some(best) {
            m.server = Some(best);
            m.ping = None;
            m.ping_at = None;
        }
    }
    let due = m.ping_at.is_none_or(|t| now.duration_since(t) >= Duration::from_millis(1900));
    if let (Some(server), true) = (m.server, due) {
        m.ping_at = Some(now);
        m.ping = icmp(server);
    }
    PerfSample { state: "ok", fps: fps.filter(|f| *f > 0), ping: m.ping }
}

/// Para a sessão quando ninguém mais pergunta (saiu da chamada, fechou o jogo).
pub fn start_watchdog() {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(5));
        let mut guard = METER.lock().unwrap_or_else(|e| e.into_inner());
        let Some(m) = guard.as_mut() else { continue };
        if m.running.as_ref().is_some_and(|r| r.last_use.elapsed() > Duration::from_secs(12)) {
            if let Some(r) = m.running.take() {
                TARGET.store(0, Ordering::Relaxed);
                stop(r);
            }
        }
    });
}

/// Pede a permissão do Windows uma vez (aparece o aviso de administrador). Depois tenta de novo.
#[tauri::command]
pub async fn perf_grant() -> PerfSample {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(sid) = my_sid() else { return PerfSample { state: "error", fps: None, ping: None } };
        if !run_elevated(&format!("--concord-perf-grant {sid}")) {
            return PerfSample { state: "permission", fps: None, ping: None };
        }
        if let Some(m) = METER.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
            m.denied = false;
        }
        let s = sample();
        if s.state == "permission" || (s.state == "idle" && !can_trace()) {
            // A conta já está no grupo, mas o Windows só aplica no próximo login.
            if let Some(m) = METER.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
                m.denied = false;
            }
            return PerfSample { state: "relogin", fps: None, ping: None };
        }
        s
    })
    .await
    .unwrap_or(PerfSample { state: "error", fps: None, ping: None })
}

/// Sem jogo aberto: testa se já dá para abrir a sessão.
fn can_trace() -> bool {
    match start() {
        Ok(r) => {
            stop(r);
            true
        }
        Err(_) => false,
    }
}

/// SID da conta que está usando o app (S-1-5-21-...).
fn my_sid() -> Option<String> {
    use windows::Win32::Security::Authorization::ConvertSidToStringSidW;
    use windows::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).ok()?;
        let mut len = 0u32;
        let _ = GetTokenInformation(token, TokenUser, None, 0, &mut len);
        let mut buf = vec![0u8; len as usize];
        let ok = GetTokenInformation(token, TokenUser, Some(buf.as_mut_ptr() as _), len, &mut len).is_ok();
        let _ = CloseHandle(token);
        if !ok {
            return None;
        }
        let user = &*(buf.as_ptr() as *const TOKEN_USER);
        let mut s = PWSTR::null();
        ConvertSidToStringSidW(user.User.Sid, &mut s).ok()?;
        let out = s.to_string().ok();
        let _ = LocalFree(Some(HLOCAL(s.0 as _)));
        out
    }
}

/// Abre o próprio app como administrador com estes argumentos e espera terminar.
/// false = a pessoa recusou o aviso ou deu erro.
fn run_elevated(args: &str) -> bool {
    use windows::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE};
    use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
    let Ok(exe) = std::env::current_exe() else { return false };
    let exe = wide(&exe.to_string_lossy());
    let verb = wide("runas");
    let params = wide(args);
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: PCWSTR(verb.as_ptr()),
        lpFile: PCWSTR(exe.as_ptr()),
        lpParameters: PCWSTR(params.as_ptr()),
        nShow: 0,
        ..Default::default()
    };
    unsafe {
        if ShellExecuteExW(&mut info).is_err() || info.hProcess.is_invalid() {
            return false;
        }
        WaitForSingleObject(info.hProcess, INFINITE);
        let mut code = 1u32;
        let _ = GetExitCodeProcess(info.hProcess, &mut code);
        let _ = CloseHandle(info.hProcess);
        code == 0
    }
}

/// Rodando como administrador (`--concord-perf-grant <SID>`): dá à conta o acesso ao rastreamento
/// e a põe no grupo "Usuários de log de desempenho". Volta o código de saída.
pub fn grant_main(sid: &str) -> i32 {
    use windows::Win32::NetworkManagement::NetManagement::{NetLocalGroupAddMembers, LOCALGROUP_MEMBERS_INFO_0};
    use windows::Win32::Security::Authorization::ConvertStringSidToSidW;
    use windows::Win32::Security::{LookupAccountSidW, PSID, SID_NAME_USE};
    if !sid.starts_with("S-1-") || sid.len() > 200 {
        return 2;
    }
    unsafe {
        let mut user = PSID::default();
        let s = wide(sid);
        if ConvertStringSidToSidW(PCWSTR(s.as_ptr()), &mut user).is_err() {
            return 2;
        }
        // Na hora: acesso ao rastreamento (abrir sessão em tempo real e ligar os provedores).
        let rights = WMIGUID_QUERY | TRACELOG_CREATE_REALTIME | TRACELOG_GUID_ENABLE | TRACELOG_ACCESS_REALTIME;
        let acl = EventAccessControl(&DEFAULT_TRACE_SECURITY, EventSecurityAddDACL.0 as u32, user, rights, true);
        // Garantia (vale a partir do próximo login): o grupo "Usuários de log de desempenho" (S-1-5-32-559),
        // achado pelo SID porque o nome muda com o idioma do Windows.
        let mut group = PSID::default();
        let gs = wide("S-1-5-32-559");
        let mut added = false;
        if ConvertStringSidToSidW(PCWSTR(gs.as_ptr()), &mut group).is_ok() {
            let mut name = [0u16; 256];
            let mut domain = [0u16; 256];
            let (mut nl, mut dl) = (256u32, 256u32);
            let mut used = SID_NAME_USE::default();
            if LookupAccountSidW(PCWSTR::null(), group, Some(PWSTR(name.as_mut_ptr())), &mut nl, Some(PWSTR(domain.as_mut_ptr())), &mut dl, &mut used).is_ok() {
                let member = LOCALGROUP_MEMBERS_INFO_0 { lgrmi0_sid: user };
                let r = NetLocalGroupAddMembers(PCWSTR::null(), PCWSTR(name.as_ptr()), 0, &member as *const _ as *const u8, 1);
                // 1378 = já está no grupo
                added = r == 0 || r == 1378;
            }
            let _ = LocalFree(Some(HLOCAL(group.0)));
        }
        let _ = LocalFree(Some(HLOCAL(user.0)));
        if acl == 0 || added { 0 } else { 1 }
    }
}
