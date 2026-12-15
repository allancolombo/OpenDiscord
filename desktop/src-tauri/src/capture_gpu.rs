//! Redução e conversão do quadro na placa de vídeo (D3D11 Video Processor).
//!
//! O quadro capturado (BGRA, no tamanho da tela) vai direto para o tamanho da live e para NV12
//! (o formato que o codificador de vídeo usa) sem sair da placa. Só o resultado, já pequeno, é
//! copiado para a memória: em 1080p são ~3 MB por quadro, contra ~15 MB da tela 1440p em BGRA
//! que antes eram copiados, reduzidos na CPU e ainda comprimidos em JPEG.
//!
//! Se a placa (ou o driver) não tiver o processador de vídeo, `Gpu::new` falha e a captura segue
//! pelo caminho da CPU.

use std::mem::ManuallyDrop;

use windows::core::{Interface, Result};
use windows::Win32::Foundation::{E_NOTIMPL, RECT};
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT, DXGI_FORMAT_NV12, DXGI_RATIONAL, DXGI_SAMPLE_DESC};

pub struct Gpu {
    vctx: ID3D11VideoContext,
    processor: ID3D11VideoProcessor,
    /// Cópia do quadro capturado (o processador lê daqui; a textura do Windows é devolvida logo).
    pub input: ID3D11Texture2D,
    input_view: ID3D11VideoProcessorInputView,
    output: ID3D11Texture2D,
    output_view: ID3D11VideoProcessorOutputView,
    staging: ID3D11Texture2D,
    pub in_w: u32,
    pub in_h: u32,
    w: u32,
    h: u32,
}

// Os objetos COM ficam só na thread da captura.
unsafe impl Send for Gpu {}

fn texture(device: &ID3D11Device, w: u32, h: u32, format: DXGI_FORMAT, usage: D3D11_USAGE, bind: u32, cpu: u32) -> Result<ID3D11Texture2D> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: w,
        Height: h,
        MipLevels: 1,
        ArraySize: 1,
        Format: format,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Usage: usage,
        BindFlags: bind,
        CPUAccessFlags: cpu,
        MiscFlags: 0,
    };
    let mut tex = None;
    unsafe { device.CreateTexture2D(&desc, None, Some(&mut tex))? };
    tex.ok_or_else(|| E_NOTIMPL.into())
}

/// Área do quadro de saída onde a imagem cabe sem distorcer (centralizada, coordenadas pares).
pub fn fit_rect(sw: u32, sh: u32, w: u32, h: u32) -> RECT {
    let s = (w as f64 / sw.max(1) as f64).min(h as f64 / sh.max(1) as f64);
    let tw = (((sw as f64 * s) as u32) & !1).clamp(2, w);
    let th = (((sh as f64 * s) as u32) & !1).clamp(2, h);
    let (x, y) = (((w - tw) / 2) & !1, ((h - th) / 2) & !1);
    RECT { left: x as i32, top: y as i32, right: (x + tw) as i32, bottom: (y + th) as i32 }
}

impl Gpu {
    /// Processador para quadros `in_w`×`in_h` no formato `format` virando NV12 `w`×`h`.
    pub fn new(device: &ID3D11Device, context: &ID3D11DeviceContext, in_w: u32, in_h: u32, format: DXGI_FORMAT, w: u32, h: u32) -> Result<Gpu> {
        unsafe {
            let vdev: ID3D11VideoDevice = device.cast()?;
            let vctx: ID3D11VideoContext = context.cast()?;
            let rate = DXGI_RATIONAL { Numerator: 60, Denominator: 1 };
            let content = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
                InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
                InputFrameRate: rate,
                InputWidth: in_w,
                InputHeight: in_h,
                OutputFrameRate: rate,
                OutputWidth: w,
                OutputHeight: h,
                // Qualidade na redução: texto da tela continua legível.
                Usage: D3D11_VIDEO_USAGE_OPTIMAL_QUALITY,
            };
            let enumerator = vdev.CreateVideoProcessorEnumerator(&content)?;
            let fin = enumerator.CheckVideoProcessorFormat(format)?;
            let fout = enumerator.CheckVideoProcessorFormat(DXGI_FORMAT_NV12)?;
            if fin & D3D11_VIDEO_PROCESSOR_FORMAT_SUPPORT_INPUT.0 as u32 == 0 || fout & D3D11_VIDEO_PROCESSOR_FORMAT_SUPPORT_OUTPUT.0 as u32 == 0 {
                return Err(E_NOTIMPL.into());
            }
            let processor = vdev.CreateVideoProcessor(&enumerator, 0)?;

            let input = texture(device, in_w, in_h, format, D3D11_USAGE_DEFAULT, (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32, 0)?;
            let output = texture(device, w, h, DXGI_FORMAT_NV12, D3D11_USAGE_DEFAULT, D3D11_BIND_RENDER_TARGET.0 as u32, 0)?;
            let staging = texture(device, w, h, DXGI_FORMAT_NV12, D3D11_USAGE_STAGING, 0, D3D11_CPU_ACCESS_READ.0 as u32)?;

            let in_desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
                FourCC: 0,
                ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
                Anonymous: D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0 { Texture2D: D3D11_TEX2D_VPIV { MipSlice: 0, ArraySlice: 0 } },
            };
            let mut input_view = None;
            vdev.CreateVideoProcessorInputView(&input, &enumerator, &in_desc, Some(&mut input_view))?;
            let out_desc = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
                ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
                Anonymous: D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0 { Texture2D: D3D11_TEX2D_VPOV { MipSlice: 0 } },
            };
            let mut output_view = None;
            vdev.CreateVideoProcessorOutputView(&output, &enumerator, &out_desc, Some(&mut output_view))?;

            // Entrada: RGB 0–255. Saída: BT.709 com faixa de vídeo (16–235), o que a página declara
            // no VideoFrame. Campos do D3D11_VIDEO_PROCESSOR_COLOR_SPACE: bit 1 = RGB 16–235,
            // bit 2 = matriz BT.709, bits 4–5 = faixa nominal (1 = 16–235).
            vctx.VideoProcessorSetStreamColorSpace(&processor, 0, &D3D11_VIDEO_PROCESSOR_COLOR_SPACE { _bitfield: 0 });
            vctx.VideoProcessorSetOutputColorSpace(&processor, &D3D11_VIDEO_PROCESSOR_COLOR_SPACE { _bitfield: (1 << 2) | (1 << 4) });
            vctx.VideoProcessorSetStreamFrameFormat(&processor, 0, D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE);
            vctx.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
            let black = D3D11_VIDEO_COLOR { Anonymous: D3D11_VIDEO_COLOR_0 { RGBA: D3D11_VIDEO_COLOR_RGBA { R: 0.0, G: 0.0, B: 0.0, A: 1.0 } } };
            vctx.VideoProcessorSetOutputBackgroundColor(&processor, false, &black);
            let whole = RECT { left: 0, top: 0, right: w as i32, bottom: h as i32 };
            vctx.VideoProcessorSetOutputTargetRect(&processor, true, Some(&whole));

            Ok(Gpu {
                vctx,
                processor,
                input,
                input_view: input_view.ok_or_else(|| windows::core::Error::from(E_NOTIMPL))?,
                output,
                output_view: output_view.ok_or_else(|| windows::core::Error::from(E_NOTIMPL))?,
                staging,
                in_w,
                in_h,
                w,
                h,
            })
        }
    }

    /// Leva a área `src_w`×`src_h` (a partir do canto) da entrada para NV12 em `out`.
    pub fn convert(&self, context: &ID3D11DeviceContext, src_w: u32, src_h: u32, out: &mut [u8]) -> Result<()> {
        let (w, h) = (self.w as usize, self.h as usize);
        unsafe {
            let src = RECT { left: 0, top: 0, right: src_w.min(self.in_w) as i32, bottom: src_h.min(self.in_h) as i32 };
            let dst = fit_rect(src.right as u32, src.bottom as u32, self.w, self.h);
            self.vctx.VideoProcessorSetStreamSourceRect(&self.processor, 0, true, Some(&src));
            self.vctx.VideoProcessorSetStreamDestRect(&self.processor, 0, true, Some(&dst));
            let mut streams = [D3D11_VIDEO_PROCESSOR_STREAM {
                Enable: true.into(),
                pInputSurface: ManuallyDrop::new(Some(self.input_view.clone())),
                ..Default::default()
            }];
            let blt = self.vctx.VideoProcessorBlt(&self.processor, &self.output_view, 0, &streams);
            ManuallyDrop::drop(&mut streams[0].pInputSurface);
            blt?;
            context.CopyResource(&self.staging, &self.output);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            context.Map(&self.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            let pitch = mapped.RowPitch as usize;
            // NV12 na memória: as h linhas de Y e, logo depois (na mesma largura de linha), as h/2 de UV.
            let src = std::slice::from_raw_parts(mapped.pData as *const u8, pitch * (h + h / 2));
            for y in 0..h + h / 2 {
                out[y * w..(y + 1) * w].copy_from_slice(&src[y * pitch..y * pitch + w]);
            }
            context.Unmap(&self.staging, 0);
        }
        Ok(())
    }
}
