# RADEON

Painel para artista 3D freelancer: cronômetro de foco no Blender, fila de comissões com prazos e valores
(R$, US$ e Robux), metas do dia, ranking com os amigos, integração com n8n e um companheiro com voz que
conversa com você.

## Baixar

**[⬇ RADEON-Instalador.exe](https://radeon-ranking.onrender.com/baixar)** (ou na aba **Releases** deste repositório)

Dois cliques e pronto. Não precisa de administrador.
O RADEON se atualiza sozinho: seus dados, sua conta e suas chaves nunca são tocados.

> O Windows pode mostrar "O Windows protegeu o computador" porque o instalador não é assinado:
> clique em **Mais informações › Executar assim mesmo**.

## Licença

**Todos os direitos reservados.** O código está público só para consulta e para as atualizações
funcionarem: você pode baixar e usar o RADEON, mas não pode copiar, modificar nem redistribuir o código.
Veja [LICENSE](LICENSE).

## Como funciona a atualização (para o autor)

- `push` no `main` → o servidor (Render) passa a entregar a versão nova; quem abrir o app recebe a atualização.
- Instalador novo: `git tag v2.0.1` e `git push origin v2.0.1` → o Action `Instalador` gera o
  `RADEON-Instalador.exe` e publica em Releases (o link `/baixar` sempre pega o mais novo).

## Desenvolver

```
cd electron
npm install
npm start                         # abre o app a partir do código
npm test                          # testes
npm run empacotar                 # gera electron/dist/RADEON-Instalador.exe
python servidor/teste_servidor.py # testes do servidor (na pasta de cima)
```

Guia completo em [docs/LEIA-ME.md](docs/LEIA-ME.md) · API do ranking em [docs/API.md](docs/API.md) ·
n8n em [docs/N8N.md](docs/N8N.md).

## Ranking online e amigos

Para todo mundo se ver no ranking, adicionar amigos e ver quem está online, coloque o servidor na internet (grátis, Render + Turso): veja [docs/DEPLOY.md](docs/DEPLOY.md).
