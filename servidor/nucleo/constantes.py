import datetime as dt
import os
import re

VERSAO = "1.1"
MOEDAS = ("BRL", "USD", "ROBUX")
# quanto vale 1 unidade em reais (edite no config_servidor.json). Robux = taxa DevEx (US$ 0,0035) x dolar.
TAXAS_PADRAO = {"BRL": 1.0, "USD": 5.40, "ROBUX": 0.0189}
METRICAS = ("foco", "entregas", "faturamento")
RANKINGS = METRICAS + ("blender", "competitivo")   # blender = horas de Blender na Steam (total da conta, nao muda por mes)
MAX_BODY = 3 * 1024 * 1024
MAX_FOTO = 1024 * 1024
MAX_LADO_FOTO = 2048
MAX_CAPA = 2 * 1024 * 1024       # capa do perfil (fundo do cartao): PNG ou GIF (animado vale)
MAX_LADO_CAPA = 4096
CODIGO_VALIDADE = 600        # codigos por e-mail valem 10 min
CODIGO_TENTATIVAS = 5        # erros no mesmo codigo antes de ele ser apagado
ENVIO_INTERVALO = 45         # segundos entre dois e-mails para a mesma conta
ENVIOS_POR_DIA = 12
CRYSTAL = "https://crystal.lat/watch/"     # tela ao vivo: sala privada de cada um no Crystal (video direto P2P)
ONLINE_ATE = 90              # segundos sem sinal = offline
STATUS = ("online", "ausente", "ocupado", "invisivel")
MAX_AMIGOS = 200
PBKDF2_ITER = 240_000
RE_USUARIO = re.compile(r"[A-Za-z0-9_.]{3,20}")
RE_MES = re.compile(r"\d{4}-(0[1-9]|1[0-2])")
RE_ROBLOX = re.compile(r"[A-Za-z0-9_]{3,20}")
RE_COR = re.compile(r"#[0-9a-fA-F]{6}")
RE_WEBHOOK_USUARIO = re.compile(r"https://(?:ptb\.|canary\.)?discord(?:app)?\.com/api(?:/v\d+)?/webhooks/\d{5,25}/"
                                r"[A-Za-z0-9_\-]{20,200}/?(?:\?[A-Za-z0-9_=&]{0,80})?")
WEBHOOK_PREFIXOS = ("https://discord.com/api/webhooks/", "https://discordapp.com/api/webhooks/",
                    "https://ptb.discord.com/api/webhooks/", "https://canary.discord.com/api/webhooks/")

SCHEMA = """
CREATE TABLE IF NOT EXISTS usuarios(
  id INTEGER PRIMARY KEY,
  usuario TEXT UNIQUE COLLATE NOCASE NOT NULL,
  senha_hash BLOB NOT NULL, sal BLOB NOT NULL,
  nome TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', cor TEXT NOT NULL DEFAULT '#e0182d',
  foto BLOB, foto_tipo TEXT, foto_ver INTEGER NOT NULL DEFAULT 0,
  roblox_id INTEGER, roblox_usuario TEXT, roblox_nome TEXT, roblox_img BLOB, roblox_img_em REAL,
  discord_webhook TEXT NOT NULL DEFAULT '', avisar_discord INTEGER NOT NULL DEFAULT 1,
  criado TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  hash TEXT UNIQUE NOT NULL, tipo TEXT NOT NULL, nome TEXT NOT NULL DEFAULT '',
  criado TEXT NOT NULL, usado TEXT);
CREATE TABLE IF NOT EXISTS stats(
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  mes TEXT NOT NULL,
  foco_seg INTEGER NOT NULL DEFAULT 0, entregas INTEGER NOT NULL DEFAULT 0,
  fat_brl REAL NOT NULL DEFAULT 0, fat_usd REAL NOT NULL DEFAULT 0, fat_robux REAL NOT NULL DEFAULT 0,
  atualizado TEXT NOT NULL,
  PRIMARY KEY(usuario_id, mes));
CREATE TABLE IF NOT EXISTS entrada(
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  dados TEXT NOT NULL, origem TEXT NOT NULL DEFAULT '', criado TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dias(
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  dia TEXT NOT NULL,
  foco_seg INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(usuario_id, dia));
CREATE TABLE IF NOT EXISTS presenca(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'online', atividade TEXT NOT NULL DEFAULT '{}', visto REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS amizades(
  de_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  para_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  estado TEXT NOT NULL DEFAULT 'pendente', criado TEXT NOT NULL,
  PRIMARY KEY(de_id, para_id));
CREATE INDEX IF NOT EXISTS amizades_para ON amizades(para_id);
CREATE TABLE IF NOT EXISTS salas(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  sala TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS emails(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  email TEXT NOT NULL, verificado INTEGER NOT NULL DEFAULT 0, dois_fatores INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS emails_email ON emails(email);
CREATE INDEX IF NOT EXISTS stats_mes ON stats(mes);
CREATE INDEX IF NOT EXISTS tokens_usuario ON tokens(usuario_id);
CREATE TABLE IF NOT EXISTS codigos(
  id TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL, hash TEXT NOT NULL, expira REAL NOT NULL, tentativas INTEGER NOT NULL DEFAULT 0,
  dados TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS capas(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  dados BLOB NOT NULL, tipo TEXT NOT NULL, ver INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS competitivo(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  rr INTEGER NOT NULL DEFAULT 0, partidas INTEGER NOT NULL DEFAULT 0, em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_cmd(chave TEXT PRIMARY KEY, valor TEXT NOT NULL, em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_usuario(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  ban_ate REAL, ban_motivo TEXT, ocio_seg INTEGER, em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT, texto TEXT NOT NULL, ip TEXT NOT NULL DEFAULT '', em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS discord_estado(chave TEXT PRIMARY KEY, valor TEXT NOT NULL, em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS discord_vinculo(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  discord_id TEXT UNIQUE NOT NULL, discord_nome TEXT NOT NULL DEFAULT '', em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS discord_auto(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  discord_id TEXT NOT NULL, discord_nome TEXT NOT NULL DEFAULT '', em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dispositivos(
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, hw TEXT NOT NULL, em TEXT NOT NULL,
  PRIMARY KEY(usuario_id, hw));
CREATE TABLE IF NOT EXISTS acessos(
  id INTEGER PRIMARY KEY, em REAL NOT NULL, usuario_id INTEGER, usuario TEXT NOT NULL DEFAULT '', tipo TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '', origem TEXT NOT NULL DEFAULT '', hw TEXT NOT NULL DEFAULT '', detalhe TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS acessos_u ON acessos(usuario_id, em);
CREATE INDEX IF NOT EXISTS acessos_ip ON acessos(ip);
CREATE INDEX IF NOT EXISTS acessos_em ON acessos(em);
CREATE TABLE IF NOT EXISTS hw_banidos(hw TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL, em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS discord_codigos(
  hash TEXT PRIMARY KEY, discord_id TEXT NOT NULL, discord_nome TEXT NOT NULL DEFAULT '', criado REAL NOT NULL,
  usado INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS donos(
  tipo TEXT NOT NULL, chave TEXT NOT NULL,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, em TEXT NOT NULL,
  PRIMARY KEY(tipo, chave));
CREATE TABLE IF NOT EXISTS steam(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  blender_min INTEGER NOT NULL DEFAULT 0, em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS visitas(
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  visitante_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  vezes INTEGER NOT NULL DEFAULT 0, ultima REAL NOT NULL DEFAULT 0,
  PRIMARY KEY(usuario_id, visitante_id));
CREATE TABLE IF NOT EXISTS com_salas(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dono_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome TEXT NOT NULL, descricao TEXT NOT NULL DEFAULT '', quem TEXT NOT NULL DEFAULT 'todos',
  convidados TEXT NOT NULL DEFAULT '', oculta INTEGER NOT NULL DEFAULT 0, criado TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS com_msgs(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sala TEXT NOT NULL, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  texto TEXT NOT NULL DEFAULT '', gif TEXT, em REAL NOT NULL);
CREATE INDEX IF NOT EXISTS com_msgs_sala ON com_msgs(sala, id);
CREATE TABLE IF NOT EXISTS com_figs(
  id TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome TEXT NOT NULL DEFAULT '', dados BLOB NOT NULL, mime TEXT NOT NULL, em REAL NOT NULL);
CREATE TABLE IF NOT EXISTS com_imgs(
  id TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  dados BLOB NOT NULL, mime TEXT NOT NULL, em REAL NOT NULL);
CREATE TABLE IF NOT EXISTS com_lidas(
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  sala TEXT NOT NULL, ult_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(usuario_id, sala));
CREATE TABLE IF NOT EXISTS com_mencoes(
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  msg_id INTEGER NOT NULL, sala TEXT NOT NULL, de_id INTEGER NOT NULL, lida INTEGER NOT NULL DEFAULT 0, em REAL NOT NULL,
  PRIMARY KEY(usuario_id, msg_id));
"""

REPO_GITHUB = "devRyuu7/radeon"
# admin: so essa conta (e, se RADEON_ADMIN_IPS estiver definido, so a partir desses IPs) pode forcar o reinicio de todos
ADMIN_USUARIO = (os.environ.get("RADEON_ADMIN_USUARIO") or "yRyuu3D").strip().lower()
ADMIN_IPS = {x.strip() for x in (os.environ.get("RADEON_ADMIN_IPS") or "").split(",") if x.strip()}
NO_AR_DESDE = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

# quem esta banido (pra sempre ou ainda no prazo) some do ranking, da galera e do perfil publico.
# Usar com a tabela de usuarios com o apelido "u". Os dados ficam guardados: desbaniu, volta tudo.
SEM_BANIDOS = ("NOT EXISTS (SELECT 1 FROM admin_usuario b WHERE b.usuario_id=u.id AND b.ban_ate IS NOT NULL "
               "AND (b.ban_ate=-1 OR b.ban_ate>CAST(strftime('%s','now') AS REAL)))")
