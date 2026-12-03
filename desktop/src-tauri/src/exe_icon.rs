//! Ícone de um executável como PNG (para o "Jogando" e o painel de admin já terem imagem).

use base64::Engine;
use windows::{
    core::PCWSTR,
    Win32::{
        Graphics::Gdi::{
            CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject, BITMAPINFO, BITMAPINFOHEADER,
            BI_RGB, DIB_RGB_COLORS,
        },
        UI::{
            Shell::SHDefExtractIconW,
            WindowsAndMessaging::{DestroyIcon, DrawIconEx, DI_NORMAL, HICON},
        },
    },
};

const SIZE: i32 = 64;

/// Ícone do arquivo: `data:image/png;base64,...` e a cor predominante (#rrggbb).
pub fn icon_of(path: &str) -> Option<(String, Option<String>)> {
    let rgba = pixels_of(path)?;
    let color = dominant_color(&rgba);
    let png = encode(&rgba)?;
    Some((format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)), color))
}

/// Cor que mais aparece entre os pixels visíveis e com cor (ignora fundo transparente, branco,
/// preto e cinza). Agrupa em "baldes" de cor e tira a média do balde mais cheio.
pub fn dominant_color(rgba: &[u8]) -> Option<String> {
    let mut buckets = std::collections::HashMap::<u16, (u32, u32, u32, u32)>::new();
    let mut fallback = (0u32, 0u32, 0u32, 0u32);
    for p in rgba.chunks_exact(4) {
        let (r, g, b, a) = (u32::from(p[0]), u32::from(p[1]), u32::from(p[2]), p[3]);
        if a < 128 {
            continue;
        }
        fallback = (fallback.0 + r, fallback.1 + g, fallback.2 + b, fallback.3 + 1);
        let max = r.max(g).max(b);
        let min = r.min(g).min(b);
        // Pouca saturação ou muito escuro/claro: não define a "cor" do jogo.
        if max < 40 || max - min < 40 || min > 220 {
            continue;
        }
        let key = ((r >> 5) << 6 | (g >> 5) << 3 | (b >> 5)) as u16;
        let e = buckets.entry(key).or_default();
        *e = (e.0 + r, e.1 + g, e.2 + b, e.3 + 1);
    }
    let (r, g, b, n) = buckets.into_values().max_by_key(|e| e.3).filter(|e| e.3 >= 8).unwrap_or(fallback);
    (n > 0).then(|| format!("#{:02x}{:02x}{:02x}", r / n, g / n, b / n))
}

fn pixels_of(path: &str) -> Option<Vec<u8>> {
    let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let mut icon = HICON::default();
        SHDefExtractIconW(PCWSTR(wide.as_ptr()), 0, 0, Some(&mut icon), None, SIZE as u32).ok().ok()?;
        if icon.is_invalid() {
            return None;
        }
        let pixels = render(icon);
        let _ = DestroyIcon(icon);
        pixels
    }
}

/// Desenha o ícone num bitmap 32 bits (BGRA, de cima para baixo) e devolve RGBA.
unsafe fn render(icon: HICON) -> Option<Vec<u8>> {
    let dc = CreateCompatibleDC(None);
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: SIZE,
            biHeight: -SIZE,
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
    let drawn = DrawIconEx(dc, 0, 0, icon, SIZE, SIZE, 0, None, DI_NORMAL).is_ok();
    let len = (SIZE * SIZE * 4) as usize;
    let bgra = std::slice::from_raw_parts(bits as *const u8, len).to_vec();
    SelectObject(dc, old);
    let _ = DeleteObject(bitmap.into());
    let _ = DeleteDC(dc);
    if !drawn {
        return None;
    }
    // Ícones antigos (sem transparência) chegam com alfa zerado: aí vale tudo opaco.
    let has_alpha = bgra.chunks_exact(4).any(|p| p[3] != 0);
    let mut rgba = Vec::with_capacity(len);
    for p in bgra.chunks_exact(4) {
        rgba.extend_from_slice(&[p[2], p[1], p[0], if has_alpha { p[3] } else { 255 }]);
    }
    Some(rgba)
}

fn encode(rgba: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, SIZE as u32, SIZE as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().ok()?;
        writer.write_image_data(rgba).ok()?;
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn icone_do_explorer() {
        let (url, color) = super::icon_of(r"C:\Windows\explorer.exe").expect("ícone");
        assert!(url.starts_with("data:image/png;base64,iVBOR"), "{}", &url[..40]);
        assert!(color.is_some_and(|c| c.len() == 7 && c.starts_with('#')));
    }

    #[test]
    fn cor_predominante() {
        // 3/4 vermelho, 1/4 azul, e pixels transparentes/cinzas que não contam
        let mut px = Vec::new();
        for i in 0..64 {
            px.extend_from_slice(if i < 48 { &[220, 30, 40, 255] } else { &[20, 40, 200, 255] });
        }
        px.extend_from_slice(&[128, 128, 128, 255, 0, 255, 0, 0]);
        assert_eq!(super::dominant_color(&px).as_deref(), Some("#dc1e28"));
    }
}
