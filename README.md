# Roleta de Vídeo (MVP)

## Pastas
    roleta/
    ├── package.json
    ├── server.js          sinalização, fila FIFO, chat, denúncia, /ice
    ├── README.md
    └── public/
        ├── index.html
        ├── style.css
        ├── app.js         cliente WebRTC
        └── moderation.js  gancho NSFW (stub)

## Rodar localmente
1. Instale o Node 18 ou superior.
2. `npm install && npm start`
3. Abra http://localhost:3000 em duas abas (use fones para evitar microfonia).

No celular, o IP da rede local não libera a câmera: é preciso HTTPS (um túnel como cloudflared ou ngrok resolve).

## Publicar
- Render, Railway ou Fly.io: build `npm install`, start `npm start`, HTTPS já incluso. Use `TRUST_PROXY=1`.
- VPS: rode o Node e coloque o Caddy na frente: `caddy reverse-proxy --from seudominio.com --to :3000`.
- Use uma única instância (a fila fica em memória).

## STUN e TURN
STUN só descobre o endereço público; o vídeo vai direto entre os dois (P2P).
TURN retransmite o vídeo quando o P2P falha (NAT simétrico, 4G/CGNAT, redes corporativas). Em produção, considere obrigatório.
Com coturn: ative `use-auth-secret` e `static-auth-secret=SEGREDO`, depois defina
`TURN_URL=turn:turn.seudominio.com:3478,turns:turn.seudominio.com:5349` e `TURN_SECRET=SEGREDO`.

## Gargalos de escala
- **Salas e fila:** em memória, uma instância só; reiniciar apaga tudo. Para escalar: Redis (fila atômica) e adaptador Redis do Socket.io, com sessões fixas. O pareamento atual é O(n²) no pior caso: separe filas por idioma/região.
- **TURN:** é o maior custo (banda). Monitore, limite e use servidores regionais.
- **Abuso:** banimento por IP é fraco (VPN) e injusto em CGNAT. Denúncias sem prova podem ser abusadas.

## Antes de abrir ao público
O termo de 18+ é só autodeclaração e a moderação de imagem é um stub. Implemente verificação de idade, moderação real, painel de denúncias, termos e privacidade (LGPD e regras brasileiras de proteção de menores online). O filtro de palavras é simples e contornável.
