# TURN próprio em São Paulo (Oracle Cloud grátis + coturn)

Relay da tela ao vivo num servidor seu, em São Paulo. Só é usado quando os dois PCs não conseguem ligar direto.
O app mede o ping de cada rota (Cloudflare e esta) e usa a melhor sozinho.

A senha do TURN **não é fixa**: o servidor do RADEON (Render) gera uma credencial que vence em 12 h a partir de um
segredo que só ele e o coturn conhecem. Mesmo que alguém tire a credencial do app, ela para de funcionar.

## 1. Criar a máquina (Oracle Cloud)

1. Crie a conta em cloud.oracle.com e escolha **Brazil East (São Paulo)** como região principal. Essa escolha não muda
   depois. A Oracle pede cartão para confirmar identidade, mas o *Always Free* não cobra.
2. Menu → **Compute → Instances → Create instance**.
   - Imagem: **Ubuntu 22.04** ou 24.04.
   - Shape: **VM.Standard.A1.Flex** (Ampere, 1 OCPU, 6 GB), que tem rede melhor. Se der "out of capacity", use
     **VM.Standard.E2.1.Micro**, que também é grátis e mais fraca, mas aguenta algumas transmissões.
   - Baixe a chave SSH que ela oferece.
3. Anote o **IP público** e o **IP privado** da instância.

## 2. Abrir as portas

Na Oracle tem **dois** firewalls, e os dois precisam ser abertos.

**a) Security List** (Networking → Virtual Cloud Networks → sua VCN → Security Lists → Default → Add Ingress Rules),
com origem `0.0.0.0/0`:
- UDP, porta de destino `3478`
- TCP, porta de destino `3478`
- UDP, portas de destino `49160-49999`

**b) Dentro da máquina** (o Ubuntu da Oracle já vem com regras que bloqueiam tudo). Conecte por SSH e rode:

```bash
sudo iptables -I INPUT 6 -p udp --dport 3478 -j ACCEPT
sudo iptables -I INPUT 6 -p tcp --dport 3478 -j ACCEPT
sudo iptables -I INPUT 6 -p udp --dport 49160:49999 -j ACCEPT
sudo netfilter-persistent save
```

## 3. Instalar o coturn

```bash
sudo apt update && sudo apt install -y coturn
openssl rand -hex 32        # este é o SEGREDO: guarde, vai no Render também
```

Crie `/etc/turnserver.conf` (`sudo nano /etc/turnserver.conf`), trocando os três valores entre `< >`:

```ini
listening-port=3478
fingerprint
use-auth-secret
static-auth-secret=<SEGREDO>
realm=radeon
external-ip=<IP_PUBLICO>/<IP_PRIVADO>
min-port=49160
max-port=49999
no-tls
no-dtls
no-cli
no-multicast-peers
# nao deixa usar o relay para entrar na rede interna da Oracle
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
user-quota=12
total-quota=60
log-file=syslog
```

Ligue e deixe iniciando sozinho:

```bash
sudo sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn
sudo systemctl enable --now coturn
sudo systemctl status coturn --no-pager
```

## 4. Ligar no RADEON (Render)

No serviço `radeon-ranking` → **Environment**:

| Variável | Valor |
|---|---|
| `TURN_PROPRIO_HOST` | o IP público da máquina (ou um domínio apontando para ela) |
| `TURN_PROPRIO_SECRET` | o mesmo SEGREDO do `static-auth-secret` |
| `TURN_PROPRIO_NOME` | opcional; o padrão é "São Paulo (próprio)" |

Sem as duas primeiras, a rota própria simplesmente não aparece. A Cloudflare continua funcionando junto.

## Conferir

- No app, ao assistir uma tela, o HUD mostra `retransmissão · São Paulo (próprio)` quando a conexão passou pelo relay.
  Quando aparece `direta`, o relay nem foi preciso, e isso é o normal.
- Na máquina: `sudo journalctl -u coturn -f` mostra as sessões abrindo.
- Se o ping da rota aparecer vazio, a porta TCP 3478 está fechada num dos dois firewalls do passo 2.
