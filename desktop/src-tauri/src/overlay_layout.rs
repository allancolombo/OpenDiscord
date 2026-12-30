//! Onde fica cada parte da sobreposição nos jogos: a chamada (ou o ícone), a música, a live e os
//! avisos. O lugar é uma fração do espaço livre do monitor (0 = encostado na esquerda/em cima, 1 = na
//! direita/embaixo): vale em qualquer resolução e, quando a parte cresce, ela continua encostada na
//! borda em que está. Gravado em overlay.json; mexido pela página (configurações) ou por cima do
//! próprio jogo (overlay_edit.rs).

use serde::{Deserialize, Serialize};
use windows::Win32::Foundation::RECT;

use crate::overlay::Position;

/// Distância da borda do monitor, em pixels.
pub const EDGE: i32 = 12;
const SCALE_MIN: f64 = 0.7;
const SCALE_MAX: f64 = 1.5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Piece {
    Call,
    Music,
    Live,
    Toasts,
}

impl Piece {
    pub const ALL: [Piece; 4] = [Piece::Call, Piece::Music, Piece::Live, Piece::Toasts];
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Spot {
    pub on: bool,
    pub x: f64,
    pub y: f64,
    pub scale: f64,
}

impl Spot {
    fn at(x: f64, y: f64) -> Spot {
        Spot { on: true, x, y, scale: 1.0 }
    }

    /// Valores fora da faixa (arquivo mexido à mão, página com defeito) voltam para dentro dela.
    fn clean(self) -> Spot {
        let within = |v: f64, min: f64, max: f64, or: f64| if v.is_finite() { v.clamp(min, max) } else { or };
        Spot {
            on: self.on,
            x: within(self.x, 0.0, 1.0, 0.0),
            y: within(self.y, 0.0, 1.0, 0.5),
            scale: within(self.scale, SCALE_MIN, SCALE_MAX, 1.0),
        }
    }

    /// Na metade direita: a parte se alinha à direita.
    pub fn right(&self) -> bool {
        self.x > 0.5
    }

    /// Canto superior esquerdo de uma janela `width` × `height` no monitor.
    pub fn place(&self, monitor: &RECT, width: i32, height: i32) -> (i32, i32) {
        let along = |start: i32, end: i32, size: i32, at: f64| {
            let free = (end - start - size - 2 * EDGE).max(0);
            start + EDGE + (f64::from(free) * at).round() as i32
        };
        (along(monitor.left, monitor.right, width, self.x), along(monitor.top, monitor.bottom, height, self.y))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Layout {
    pub call: Spot,
    pub music: Spot,
    pub live: Spot,
    pub toasts: Spot,
}

impl Default for Layout {
    fn default() -> Layout {
        Layout::around(Position::default())
    }
}

impl Layout {
    /// O arranjo de quem escolheu um dos 8 lugares: a chamada fica onde estava, a música logo ao lado
    /// dela, a live do outro lado da tela e os avisos no canto de baixo à direita, como sempre.
    pub fn around(position: Position) -> Layout {
        let (x, y) = position.fraction();
        let music_y = if y < 0.25 { 0.36 } else if y > 0.75 { 0.62 } else { 0.3 };
        Layout {
            call: Spot::at(x, y),
            music: Spot::at(x, music_y),
            live: Spot::at(if x > 0.5 { 0.0 } else { 1.0 }, 0.3),
            toasts: Spot::at(1.0, 1.0),
        }
    }

    pub fn clean(self) -> Layout {
        Layout { call: self.call.clean(), music: self.music.clean(), live: self.live.clean(), toasts: self.toasts.clean() }
    }

    pub fn spot(&self, piece: Piece) -> Spot {
        match piece {
            Piece::Call => self.call,
            Piece::Music => self.music,
            Piece::Live => self.live,
            Piece::Toasts => self.toasts,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const M: RECT = RECT { left: 1920, top: 0, right: 3840, bottom: 1080 };

    #[test]
    fn os_oito_lugares_continuam_iguais() {
        // 2º monitor, ícone de 56 px (48 + folga)
        let at = |p: Position| Layout::around(p).call.place(&M, 56, 56);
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
    fn as_partes_do_padrao_nao_se_cobrem() {
        // Chamada com 5 pessoas, música, live e avisos em 1080p.
        let sizes = [(210, 168), (208, 64), (268, 200), (348, 242)];
        for position in Position::ALL {
            let layout = Layout::around(position);
            let boxes: Vec<_> = Piece::ALL.iter().zip(sizes).map(|(p, (w, h))| {
                let (x, y) = layout.spot(*p).place(&M, w, h);
                (x, y, x + w, y + h)
            }).collect();
            for i in 0..3 {
                for j in i + 1..3 {
                    let (a, b) = (boxes[i], boxes[j]);
                    assert!(a.2 <= b.0 || b.2 <= a.0 || a.3 <= b.1 || b.3 <= a.1, "{position:?}: {i} e {j} se cobrem: {a:?} {b:?}");
                }
            }
        }
    }

    #[test]
    fn valores_estranhos_voltam_para_a_faixa() {
        let s = Spot { on: false, x: 9.0, y: f64::NAN, scale: 50.0 }.clean();
        assert_eq!(s, Spot { on: false, x: 1.0, y: 0.5, scale: SCALE_MAX });
        // Parte maior que o monitor: encosta na borda, sem ir para o monitor ao lado.
        assert_eq!(Spot::at(1.0, 1.0).place(&M, 4000, 4000), (1932, 12));
    }
}
