# Mídia nas chamadas Android

Transmissão de tela e seleção de saída precisam de um APK compilado com estas mudanças e do frontend atualizado. Atualizar apenas o site não adiciona a ponte nativa aos APKs antigos.

Na chamada, compartilhar tela abre o consentimento do Android a cada sessão. A captura usa MediaProjection em serviço de primeiro plano e pode ser encerrada pelo Concord, pelo Android ou pela notificação. Sair da chamada também encerra a captura. A imagem é limitada a 1280 × 720 (ou 720 × 1280), 15 fps; o áudio interno dos aplicativos não é capturado. O microfone da chamada continua independente.

O botão de saída alterna entre telefone, viva-voz e fones que o Android disponibiliza. Android 12 ou superior usa dispositivos de comunicação; versões anteriores usam a seleção de viva-voz do sistema. Ao sair, o app libera a seleção. A ponte aceita somente a página principal de `https://appconcord.com.br` e `https://servidor-opendiscord.ul1ge4.easypanel.host`, sem curingas. Outros domínios exigem atualização explícita dessa lista e novo APK.

No navegador móvel sem suporte a captura, o botão explica a necessidade do app atualizado. Não existe API web que permita forçar o viva-voz do Android.

## Validação no aparelho

- Em Samsung com One UI 9.0, entrar na chamada, abrir ouvir junto e assistir junto, digitar e colar links com o teclado aberto, rolar o painel e confirmar. Repetir com rotação e teclado fechado.
- Compartilhar tela, autorizar uma janela ou a tela inteira, conferir imagem em outro participante, girar o aparelho e parar pelo Android. Repetir negando consentimento e saindo da chamada com o diálogo aberto.
- Alternar telefone/viva-voz ouvindo outro participante. Conectar e desconectar fone/Bluetooth, conferir seleção e sair da chamada.
- Ajustar volume para 37% e 38%, conferir persistência e a mudança de áudio.

Os testes automatizados cobrem o posicionamento com teclado, o protocolo da ponte e o encerramento da captura. Eles não substituem esta validação com aparelho físico.
