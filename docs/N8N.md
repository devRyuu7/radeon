# RADEON + n8n

O n8n conversa com o RADEON nos dois sentidos:

| Sentido | Como | Pra quê |
|---|---|---|
| **RADEON → n8n** | o app faz POST no seu nó **Webhook** | avisar no Telegram/WhatsApp, anotar entregas numa planilha, mandar e-mail pro cliente… |
| **n8n → RADEON** | o n8n faz POST na API do servidor do ranking | um formulário, DM no Discord ou e-mail de pedido vira **comissão na sua fila** |

Fluxos prontos para importar (no n8n: menu **⋯ › Import from File**) estão na pasta `n8n/`.

---

## 1. RADEON → n8n (eventos)

1. No n8n, importe `n8n/RADEON_eventos.json` (ou crie um nó **Webhook**, método **POST**).
2. Copie a URL do Webhook:
   - **Test URL** funciona só enquanto você clica em *Listen for test event*;
   - **Production URL** funciona com o fluxo **ativo** (botão Active).
3. No RADEON: **Ajustes › N8N · AUTOMAÇÕES** › cole a URL › **SALVAR**. Ele manda um evento `teste` na hora.
4. Clique em **Copiar segredo** e cole no nó *Conferir segredo* (linha `const SEGREDO = ...`).
   Assim o fluxo só aceita o que veio do seu app (o segredo vai no cabeçalho `X-RADEON-Segredo`).
5. Ligue o que quiser depois do nó *Conferir segredo*: Telegram, Google Sheets, Gmail, Discord… O campo
   `mensagem` já vem pronto em português. Use um nó **Switch** no campo `evento` para tratar cada caso.

### O que o app manda

```json
{
  "app": "RADEON", "versao": 1,
  "evento": "comissao_entregue",
  "quando": "2026-12-07T15:42:10-03:00",
  "usuario": "voce_3d",
  "dados": {
    "comissao": {"id": "a1b2c3", "cliente": "Ana", "descricao": "dragão low poly", "tipo": "modelo",
                 "valor": 850.0, "moeda": "BRL", "valor_texto": "R$ 850,00", "valor_brl": 850.0,
                 "prazo": "2026-12-11", "horas_estimadas": 12.0, "horas_trabalhadas": 11.5,
                 "reais_por_hora": 73.91, "apelido": "dragao", "status": "entregue", "...": "..."},
    "origem": "manual", "proxima": {"cliente": "Bob", "...": "..."}, "na_fila": 3
  }
}
```

| `evento` | quando | `dados` |
|---|---|---|
| `teste` | botão Testar / ao salvar a URL | `mensagem`, `atual`, `na_fila` |
| `comissao_adicionada` | comissão nova (adicionar rápido, nova comissão ou vinda do n8n) | `comissao`, `origem` |
| `comissao_entregue` | entregou | `comissao`, `origem`, `proxima`, `na_fila` |
| `comissao_desfeita` | desfez a entrega | `comissao` |
| `entrega_detectada` | render/export/pasta de entregas pediu confirmação | `comissao`, `motivo` |
| `meta_batida` | bateu a meta do dia | `dia`, `meta_horas`, `feito_horas`, `sequencia_dias` |
| `subiu_ranking` | subiu de posição | `periodo`, `subiu` (`{"foco": {"antes": 4, "agora": 2}}`), `posicoes` |

O resultado de cada envio aparece embaixo da seção do n8n em Ajustes (ex.: `erro 404` = fluxo não está ativo).

---

## 2. n8n → RADEON (criar comissão na fila)

1. No RADEON: **Ranking › Meu perfil › Editar perfil › Tokens de API › + Criar token** (nome: `n8n`). Copie o token
   (`c3d_…`) — ele só aparece uma vez.
2. No n8n, importe `n8n/RADEON_nova_comissao.json` e no nó *Mandar pro RADEON* troque
   `COLE_SEU_TOKEN_c3d_AQUI` pelo token.
3. Troque o gatilho (*Quando clicar em Test workflow*) pelo que quiser: **n8n Form**, **Discord**, **Gmail**,
   **Telegram**… e use expressões no corpo, ex.: `{"texto": "{{ $json.mensagem }}"}`.
4. Com o RADEON aberto, a comissão entra na fila em até ~20 s, com pop-up e som.

```
POST /api/v1/eu/comissoes
Authorization: Bearer c3d_...
Content-Type: application/json
```

Jeito fácil (o mesmo texto do *adicionar rápido*):
```json
{"texto": "Ana dragão 850 sexta 12h"}
```
Ou campo a campo (todos opcionais, mas mande pelo menos `cliente` ou `descricao`):
```json
{"cliente": "Bob", "descricao": "espada lendária", "tipo": "modelo", "valor": 49.9, "moeda": "USD",
 "prazo": "2026-12-20", "horas": "3h30", "apelido": "espada"}
```
Vários de uma vez: `{"comissoes": [ {...}, {...} ]}` (até 20).
`moeda`: `BRL`, `USD`, `ROBUX` (ou `reais`, `dólar`, `robux`). `prazo`: `AAAA-MM-DD`, `dd/mm`, `+3`, `amanhã`.
Se mandar `texto` **e** campos, os campos ganham.

Resposta `201`: `{"ok": true, "ids": [12], "pendentes": 1}`. As comissões ficam esperando no servidor
(no máximo 100) até o app buscar; o app confirma e elas somem de lá.

---

## Onde o n8n roda × onde o servidor está

O servidor do RADEON, por padrão, é **deste PC** (`http://127.0.0.1:8765`, liga sozinho quando você entra).

| n8n | endereço do RADEON no nó HTTP Request |
|---|---|
| no mesmo PC (`npx n8n`, app desktop) | `http://127.0.0.1:8765` |
| no Docker deste PC | `http://host.docker.internal:8765` (o servidor precisa ouvir em `0.0.0.0`: `python servidor/rank_server.py --host 0.0.0.0`) |
| n8n Cloud / outro PC | o n8n **não enxerga** o 127.0.0.1 do seu PC: hospede a pasta `servidor` na internet com HTTPS (e troque o servidor na tela de entrar) |

O sentido **RADEON → n8n** funciona com qualquer n8n (local ou Cloud): é o seu app que chama a URL do Webhook.

## Segurança

- A URL do webhook e o segredo ficam só no `config.json` deste PC (o campo aparece com •••).
- O token de API **não** consegue mudar perfil, senha ou apagar a conta. Apague em *Tokens de API* se vazar.
- Na internet, use sempre **https://**.
