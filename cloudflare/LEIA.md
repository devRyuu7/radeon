# Cloudflare no Vertex (tudo no plano grátis)

Nada aqui muda o app de quem já usa até você fazer os passos abaixo. Nenhuma chave vai pro GitHub:
as chaves secretas ficam só no Render (Environment) e no Cloudflare.

## 1. Servidor que nunca dorme (Worker "despertador")

O Render grátis dorme depois de 15 min parado e leva ~1 min pra acordar ("o servidor está acordando").
O Worker cutuca o servidor a cada 10 min.

No PowerShell:

    cd "C:\Users\LUIZ OLIVEIRA\Documents\RADEON\radeon-vertex-teste\cloudflare\despertador"
    npx wrangler login      (abre o navegador: entre na sua conta Cloudflare e clique em Allow)
    npx wrangler deploy

Pra conferir: abra o endereço que o deploy mostrar (…workers.dev). Tem que aparecer "ok": true.
Obs.: o Render grátis dá 750 h/mês por conta. Um serviço ligado o mês todo usa ~744 h, então cabe se for o único.

## 2. Anti-robô na criação de conta (Turnstile)

1. dash.cloudflare.com > Turnstile > Add widget
   - Nome: Vertex
   - Hostname: radeon-ranking.onrender.com
   - Modo: Managed
2. Copie a Site Key e a Secret Key.
3. No Render > radeon-ranking > Environment, crie:
   - TURNSTILE_SITE_KEY = (a site key)
   - TURNSTILE_SECRET = (a secret key)
4. Salve (o Render reinicia sozinho).

Pronto: quem for criar conta no app vê uma janelinha "Só confirmando que você é gente" por 1–2 segundos.
Pra desligar é só apagar as duas variáveis no Render.

## 3. Imagens no R2

Hoje as fotos, capas e figurinhas ficam dentro do banco de dados. Pra mudar pro R2:
1. dash.cloudflare.com > R2 > ativar (pede um cartão, mas não cobra até 10 GB).
2. Me avise. Eu faço a migração com backup antes (ninguém perde foto).

## 4. Domínio próprio + e-mail

1. Compre o domínio:
   - .com.br no registro.br (~R$40/ano)
   - .com direto no Cloudflare Registrar (~US$10/ano, preço de custo)
2. dash.cloudflare.com > Add a site > o domínio > plano Free.
   Se comprou no registro.br, troque lá os DNS pros dois que o Cloudflare mostrar.
3. No Render > Settings > Custom Domains, adicione o domínio. No Cloudflare > DNS, crie o CNAME que o Render pedir.
   Isso liga o proxy laranja: proteção contra DDoS, firewall e cache grátis.
4. Pro e-mail: Cloudflare > Email > Email Routing > crie contato@seudominio apontando pro seu Gmail.
5. Me avise o domínio. Eu troco os links do site e do app; o endereço antigo continua funcionando.
