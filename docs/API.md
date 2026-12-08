# API do RADEON · Ranking (v1)

Servidor: `rank_server.py` (só Python, sem instalar nada). Ligar à mão:

```
python rank_server.py --porta 8765            # dados em servidor/dados
python rank_server.py --host 0.0.0.0 --porta 8765 --dados D:\radeon_dados
```

Também lê as variáveis `PORT`, `HOST` e `C3D_RANK_DADOS` (útil em hospedagens). Na internet, use **sempre HTTPS**
(atrás de um proxy/hospedagem com certificado): a senha e o token viajam no corpo/cabeçalho.
As taxas de câmbio ficam em `dados/config_servidor.json`.

Tudo é JSON (`Content-Type: application/json`), menos a foto (PNG/GIF cru). Erros: `{"erro": "mensagem"}` com o
status HTTP certo (400, 401, 403, 404, 413, 429). CORS liberado (`*`), corpo máx. 2 MB.

## Autenticação

`Authorization: Bearer <token>`

| Tipo | Como pega | Pode |
|---|---|---|
| **sessão** | `POST /api/v1/sessoes` (login) ou ao criar a conta | tudo |
| **token de API** (`c3d_…`) | `POST /api/v1/eu/tokens` (passo a passo em [N8N.md](N8N.md)) | ler `/eu`, mandar stats, ranking. **Não** muda perfil/senha nem apaga a conta |

Login errado 10 vezes em 10 min no mesmo IP → `429`. Senhas: PBKDF2-SHA256; tokens guardados só como hash.

## Rotas

| Método | Caminho | Auth | O que faz |
|---|---|---|---|
| GET | `/api/v1` | — | versão, moedas, métricas, mês atual |
| GET | `/api/v1/moedas` | — | `{"taxas_brl": {"BRL":1,"USD":5.4,"ROBUX":0.0189}}` |
| POST | `/api/v1/contas` | — | cria conta → `201 {token, perfil}` |
| POST | `/api/v1/sessoes` | — | login → `{token, perfil}` |
| DELETE | `/api/v1/sessoes` | conta | sai (apaga o token usado) |
| GET | `/api/v1/eu` | conta | seu perfil + `posicoes` no mês |
| PATCH | `/api/v1/eu` | sessão | muda perfil (campos abaixo) |
| DELETE | `/api/v1/eu` | sessão | apaga a conta: `{"senha": "..."}` |
| PUT | `/api/v1/eu/foto` | sessão | corpo = PNG ou GIF (máx. 1 MB, 2048 px) |
| DELETE | `/api/v1/eu/foto` | sessão | tira a foto |
| POST | `/api/v1/eu/senha` | sessão | `{"atual": "...", "nova": "..."}` |
| POST | `/api/v1/eu/discord/teste` | sessão | manda uma mensagem de teste no seu webhook |
| PUT | `/api/v1/eu/stats` | conta | manda seus números (abaixo) |
| POST | `/api/v1/eu/comissoes` | conta | coloca comissão(ões) na fila do app (n8n, bots) → `201` — veja `N8N.md` |
| GET | `/api/v1/eu/comissoes/entrada` | conta | o que está esperando o app buscar |
| POST | `/api/v1/eu/comissoes/entrada/confirmar` | conta | `{"ids": [..]}` o app confirma que colocou na fila |
| GET | `/api/v1/eu/tokens` | sessão | lista tokens de API (sem o valor) |
| POST | `/api/v1/eu/tokens` | sessão | `{"nome": "meu bot"}` → `201 {token}` (aparece **uma vez**) |
| DELETE | `/api/v1/eu/tokens/<id>` | sessão | apaga um token de API |
| POST | `/api/v1/tela/sinal` | sessão | tela ao vivo: `{"para", "sessao", "tipo", "dados"}` para um **amigo** → `201 {ok, id}` (máx. 64 KB, 600/min) — veja [TELA.md](TELA.md) |
| GET | `/api/v1/tela/sinais?desde=&espera=` | sessão | sinais para mim com `id > desde` (long-poll até 25 s) → `{sinais, ultimo}` |
| GET | `/api/v1/tela/ice` | sessão | `{ice_servers, rotas}`: STUN públicos + TURN de `TELA_ROTAS` |
| GET | `/api/v1/tela/ping` | — | `{"ok": true}` (o app mede o ping até o servidor) |
| GET | `/api/v1/ranking` | opcional | ranking (abaixo) |
| GET | `/api/v1/usuarios/<usuario>` | — | perfil público + mês, total, posições e foco por dia (último ano) |
| GET | `/api/v1/usuarios/<usuario>/avatar` | — | a foto de perfil (ou a do Roblox, se não tiver foto) |
| GET | `/` | — | página pública do ranking |

### Criar conta / entrar

```json
POST /api/v1/contas   {"usuario": "voce_3d", "senha": "minimo6", "nome": "Você"}
POST /api/v1/sessoes  {"usuario": "voce_3d", "senha": "minimo6", "dispositivo": "meu-bot"}
```

Usuário: 3 a 20 letras, números, `_` ou `.` (não diferencia maiúsculas). Senha: 6 a 200 caracteres.

### Perfil (`PATCH /api/v1/eu`) — mande só o que mudar

| Campo | Regra |
|---|---|
| `nome` | 1 a 40 caracteres |
| `bio` | até 160 |
| `cor` | `#rrggbb` |
| `roblox` | nome de usuário do Roblox (a foto vem sozinha) · `""` tira |
| `discord_webhook` | link de webhook do Discord · `""` tira. **Nunca é devolvido** (só `discord_webhook_configurado`) |
| `avisar_discord` | `true/false`: avisa no webhook quando você sobe no ranking |

### Mandar números (`PUT /api/v1/eu/stats`)

```json
{
  "meses": {"2026-12": {"foco_seg": 111480, "entregas": 3,
                        "faturamento": {"BRL": 850, "USD": 150, "ROBUX": 20000}}},
  "dias": {"2026-12-07": 5400, "2026-12-06": 3600},
  "substituir": true
}
```

`substituir: true` troca os meses enviados (o app manda o histórico inteiro); `false` soma.
Resposta: `{"ok": true, "posicoes": {...}, "subiu": {"foco": {"antes": 4, "agora": 2}}}`.

### Ranking (`GET /api/v1/ranking`)

`?periodo=2026-12|total&por=foco|entregas|faturamento&moeda=BRL|USD|ROBUX&limite=1..200`

```json
{"periodo": "2026-12", "por": "foco", "moeda": "BRL", "participantes": 5,
 "itens": [{"pos": 1, "usuario": "lucas_blend", "nome": "Lucas", "cor": "#e0182d", "avatar": "/api/v1/usuarios/lucas_blend/avatar",
            "roblox": "builderman", "foco_seg": 180000, "entregas": 6,
            "faturamento": {"BRL": 1200, "USD": 0, "ROBUX": 0}, "faturamento_total": 1200, "valor": 180000}],
 "eu": {"pos": 3, "...": "..."}}
```

`faturamento_total` e `valor` (no ranking de faturamento) vêm convertidos para a `moeda` pedida.
Empate = mesma posição. Mandando um token, `eu` traz a sua linha mesmo fora do `limite`.

### Exemplo (PowerShell)

```powershell
$t = (Invoke-RestMethod http://127.0.0.1:8765/api/v1/sessoes -Method Post -ContentType application/json -Body '{"usuario":"voce_3d","senha":"minimo6"}').token
Invoke-RestMethod "http://127.0.0.1:8765/api/v1/ranking?por=faturamento&moeda=USD" -Headers @{Authorization="Bearer $t"}
```

> Os números são enviados pelo app de cada pessoa: dá para trapacear mandando valores falsos. É um ranking entre amigos.
