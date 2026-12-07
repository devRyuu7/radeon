# Ranking online do RADEON (Render + Turso, grátis)

Com o servidor na internet, todo mundo que usa o RADEON aparece no mesmo ranking, dá pra adicionar
amigos, ver quem está online e o que cada um está fazendo, ao vivo.

- **Turso** guarda os dados (contas, ranking, amigos). Grátis, não apaga nada.
- **Supabase** guarda a reserva (backup) e restaura se precisar.
- **Render** roda o servidor (`servidor/rank_server.py`). Grátis; dorme depois de 15 min sem ninguém
  usando e acorda sozinho em até 1 minuto. A tela de carregamento do app já espera ele acordar.

Você só precisa fazer isto **uma vez**. Nenhuma senha ou token vai para o GitHub: eles ficam só no painel do Render.

---

## 1. Criar o banco na Turso (5 min)

1. Entre em <https://turso.tech> e clique em **Sign up** (dá pra entrar com a conta do GitHub).
2. No painel: **Databases → Create Database**. Nome: `radeon`. Região: a mais perto (ex.: São Paulo `gru`, se tiver).
3. Abra o banco criado e copie a **URL**. Ela é assim: `libsql://radeon-SEUUSUARIO.turso.io`
4. Na mesma tela, clique em **Create Token** (ou *Generate Token*), deixe **sem expirar** e permissão de
   **leitura e escrita**. Copie o token (um texto bem grande começando com `ey...`).
   Guarde os dois num bloco de notas por enquanto.

## 2. Colocar o servidor no Render (5 min)

1. Entre em <https://render.com> e crie a conta (de novo, dá pra usar o GitHub).
2. Clique em **New → Blueprint** e escolha o repositório **devRyuu7/radeon**.
   O Render lê o arquivo `render.yaml` e já sabe tudo: nome `radeon-ranking`, plano Free, comando de início.
3. Ele vai pedir duas variáveis:
   - `TURSO_URL` → cole a URL da Turso (`libsql://...`)
   - `TURSO_TOKEN` → cole o token
4. Clique em **Apply**. Em 1–2 minutos aparece **Live** e um endereço tipo
   `https://radeon-ranking.onrender.com` (o seu pode ter um final diferente).
5. Teste abrindo esse endereço no navegador: deve aparecer a página do ranking.
   Em `https://SEU-ENDERECO.onrender.com/api/v1` deve aparecer `"servico": "RADEON · Ranking"`.

## 3. Fazer o RADEON usar o servidor online

**Para todo mundo (recomendado):** abra o `atualizacao.json` e coloque o endereço:

```json
{
  "repo": "devRyuu7/radeon",
  "ramo": "main",
  "verificar_a_cada_min": 30,
  "servidor": "https://radeon-ranking.onrender.com"
}
```

Mande pro GitHub. Na próxima abertura, **todos os apps** se atualizam e passam a usar o servidor online.
Quem nunca trocou o servidor na mão vai junto automaticamente.

**Só no seu PC (para testar antes):** Ranking → *Sair da conta* → embaixo, em "servidor", clique em **trocar**
e cole o endereço.

## 3b. Reserva (backup) no Supabase

O servidor guarda uma cópia compactada de tudo num bucket **privado** `radeon-backup` do Supabase
(a cada 6 h, só quando algo mudou) e, se o banco um dia subir vazio, **restaura sozinho** dessa cópia.

No Render → `radeon-ranking` → **Environment**, preencha:
- `SUPABASE_URL` → `https://SEUPROJETO.supabase.co`
- `SUPABASE_SECRET_KEY` → a chave `sb_secret_...` (Supabase → Project Settings → API Keys)

A chave secreta dá acesso total ao projeto: ela fica **só** no servidor (Render / `servidor/dados/` deste PC),
nunca no app nem no GitHub. Comandos na mão: `python servidor\reserva.py backup` e
`python servidor\reserva.py restaurar`.

## 4. (Opcional) Levar as contas que já existem neste PC

Se você já criou contas no servidor deste PC e quer levá-las (com ranking, foto e tudo, e sem precisar
entrar de novo), rode no PowerShell, dentro da pasta do RADEON:

```powershell
python servidor\migrar_para_turso.py
```

Ele pergunta a URL e o token da Turso (o token não aparece enquanto você digita) e copia tudo.
Faça isso **antes** do passo 3, para ninguém criar a mesma conta duas vezes.

---

## Dúvidas comuns

- **"Fora do ar, abro mesmo assim" na tela de carregamento:** o Render estava dormindo e demorou mais de
  1 minuto. O app tenta de novo sozinho a cada 30 s.
- **Atualizei o código e quero que o servidor pegue:** com `autoDeploy: true`, todo push no `main` já
  reinicia o servidor no Render.
- **Trocar o token da Turso:** Render → `radeon-ranking` → **Environment** → edite `TURSO_TOKEN` → *Save*.
- **Rodar sem internet / só no seu PC:** deixe `"servidor"` fora do `atualizacao.json`. O app liga o
  servidor local sozinho (SQLite em `servidor/dados/`).
- **Privacidade da prévia da tela:** só aparece para quem é seu amigo, só se você ligar
  *Compartilhar prévia da tela* e só enquanto um app de trabalho (Blender, Substance, ZBrush…) está na frente.
  A imagem fica só na memória do servidor (some em 3 minutos ou quando você sai).
