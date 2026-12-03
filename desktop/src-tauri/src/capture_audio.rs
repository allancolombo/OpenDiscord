//! WASAPI process loopback: window audio, or system audio excluding Concord and its WebView.
//! PCM float32 interleaved stereo, 48 kHz, in 10 ms WebSocket messages.
use super::{accept_socket, token, Target};
use std::collections::VecDeque;
use std::net::TcpListener;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc,
};
use std::time::Duration;
use wasapi::{AudioClient, Direction, SampleType, StreamMode, WaveFormat};

struct Com;
impl Drop for Com {
    fn drop(&mut self) {
        // All audio COM objects are declared after this guard and drop first.
        unsafe { wasapi::deinitialize() };
    }
}

pub(super) fn start(target: Target, stop: Arc<AtomicBool>) -> Result<String, String> {
    let (pid, include) = match target {
        Target::Screen(..) => (std::process::id(), false),
        Target::Window(hwnd) => {
            let mut pid = 0;
            unsafe {
                windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(
                    windows::Win32::Foundation::HWND(hwnd as *mut _),
                    Some(&mut pid),
                );
            }
            if pid == 0 {
                return Err("O aplicativo selecionado já foi fechado.".into());
            }
            (pid, true)
        }
    };
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let path = format!("/{}", token());
    let url = format!("ws://127.0.0.1:{port}{path}");
    let (ready_tx, ready_rx) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let result = run(listener, &path, pid, include, &stop, &ready_tx);
        if let Err(error) = result {
            let _ = ready_tx.try_send(Err(error.clone()));
            eprintln!("[captura/áudio] {error}");
            // Fechar a transmissão derruba o WebSocket do áudio; isso não é falha.
            if !stop.load(Ordering::SeqCst) {
                crate::log_failure(&format!("áudio da captura: {error}"));
            }
        }
    });
    ready_rx
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| "A captura de áudio demorou para iniciar.".to_string())??;
    Ok(url)
}

fn run(
    listener: TcpListener,
    path: &str,
    pid: u32,
    include: bool,
    stop: &AtomicBool,
    ready: &mpsc::SyncSender<Result<(), String>>,
) -> Result<(), String> {
    wasapi::initialize_mta().ok().map_err(|e| e.to_string())?;
    let _com = Com;
    // false excludes the entire Concord process tree, including WebView audio.
    let mut client = AudioClient::new_application_loopback_client(pid, include)
        .map_err(|e| format!("Não foi possível capturar áudio deste aplicativo/Windows: {e}"))?;
    let format = WaveFormat::new(32, 32, SampleType::Float, 48_000, 2, None);
    client
        .initialize_client(
            &format,
            Direction::Capture,
            StreamMode::EventsShared {
                autoconvert: true,
                buffer_duration_hns: 0,
            },
            None,
        )
        .map_err(|e| e.to_string())?;
    let event = client.set_get_eventhandle().map_err(|e| e.to_string())?;
    let capture = client.get_audiocaptureclient().map_err(|e| e.to_string())?;
    ready.send(Ok(())).map_err(|e| e.to_string())?;
    let mut ws = accept_socket(listener, path, stop)?;
    client.start_stream().map_err(|e| e.to_string())?;
    let result = (|| {
        let mut samples = VecDeque::new();
        const CHUNK: usize = 480 * 2 * 4;
        while !stop.load(Ordering::SeqCst) {
            // Silence may produce no event; a timeout is not a capture failure.
            let _ = event.wait_for_event(50);
            while capture
                .get_next_packet_size()
                .map_err(|e| e.to_string())?
                .unwrap_or(0)
                > 0
            {
                capture
                    .read_from_device_to_deque(&mut samples)
                    .map_err(|e| e.to_string())?;
            }
            // Bound latency after a blocked local socket; retain the newest 100 ms.
            if samples.len() > CHUNK * 10 {
                samples.drain(..samples.len() - CHUNK * 10);
            }
            while samples.len() >= CHUNK {
                let data: Vec<u8> = samples.drain(..CHUNK).collect();
                ws.send(tungstenite::Message::Binary(data.into()))
                    .map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    })();
    let _ = client.stop_stream();
    let _ = ws.close(None);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires Windows audio service and an output device"]
    fn loopback_pcm_over_websocket() {
        let stop = Arc::new(AtomicBool::new(false));
        struct Stop(Arc<AtomicBool>);
        impl Drop for Stop {
            fn drop(&mut self) {
                self.0.store(true, Ordering::SeqCst);
            }
        }
        let _stop = Stop(stop.clone());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let capture_stop = stop.clone();
        let (tx, rx) = mpsc::sync_channel(1);
        let capture_thread = std::thread::spawn(move || {
            run(
                listener,
                "/audio-test",
                std::process::id(),
                true,
                &capture_stop,
                &tx,
            )
        });
        rx.recv_timeout(Duration::from_secs(5)).unwrap().unwrap();
        let (mut socket, _) =
            tungstenite::connect(format!("ws://127.0.0.1:{port}/audio-test")).unwrap();
        if let tungstenite::stream::MaybeTlsStream::Plain(stream) = socket.get_mut() {
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
        }
        let render_stop = stop.clone();
        let render_thread = std::thread::spawn(move || {
            wasapi::initialize_mta().ok().unwrap();
            let _com = Com;
            let mut client = AudioClient::new_default_device_client(Direction::Render).unwrap();
            let format = WaveFormat::new(32, 32, SampleType::Float, 48_000, 2, None);
            client
                .initialize_client(
                    &format,
                    Direction::Render,
                    StreamMode::EventsShared {
                        autoconvert: true,
                        buffer_duration_hns: 200_000,
                    },
                    None,
                )
                .unwrap();
            let event = client.set_get_eventhandle().unwrap();
            let render = client.get_audiorenderclient().unwrap();
            client.start_stream().unwrap();
            let mut frame = 0usize;
            while !render_stop.load(Ordering::SeqCst) {
                let _ = event.wait_for_event(50);
                let frames = client.get_available_space_in_frames().unwrap();
                let mut data = Vec::with_capacity(frames as usize * 8);
                for _ in 0..frames {
                    // Very quiet probe signal, sufficient to prove non-silent capture.
                    let value = ((frame as f32 * 440.0 * std::f32::consts::TAU / 48_000.0).sin()
                        * 0.0001)
                        .to_le_bytes();
                    data.extend_from_slice(&value);
                    data.extend_from_slice(&value);
                    frame += 1;
                }
                render.write_to_device(&data, None).unwrap();
            }
            client.stop_stream().unwrap();
        });
        let mut peak = 0.0f32;
        for _ in 0..50 {
            let message = socket.read().expect("native PCM packet");
            if let tungstenite::Message::Binary(data) = message {
                assert_eq!(data.len(), 480 * 2 * 4);
                for sample in data.chunks_exact(4) {
                    peak = peak.max(f32::from_le_bytes(sample.try_into().unwrap()).abs());
                }
                if peak > 0.00001 {
                    break;
                }
            }
        }
        stop.store(true, Ordering::SeqCst);
        render_thread.join().unwrap();
        capture_thread.join().unwrap().unwrap();
        assert!(
            peak > 0.00001,
            "capture must contain the rendered probe, peak={peak}"
        );
    }
}
