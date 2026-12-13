import calendar
import datetime as dt
import threading
import time
import urllib.error

from nucleo.constantes import ADMIN_USUARIO, MOEDAS, RANKINGS, RE_COR, RE_MES, SEM_BANIDOS
from nucleo.erros import ApiErro
from nucleo.utilitarios import agora, mes_atual, nome_mes


class StatsMixin:
    def salvar_stats(self, u, body):
        meses = body.get("meses")
        if not isinstance(meses, dict) or len(meses) > 600:
            raise ApiErro(400, "Mande {\"meses\": {\"2026-12\": {\"foco_seg\": ..., \"entregas\": ..., "
                               "\"faturamento\": {\"BRL\": ..., \"USD\": ..., \"ROBUX\": ...}}}}")
        limpo = {}
        agora_dt = dt.datetime.now()
        mes_ja = agora_dt.strftime("%Y-%m")
        for mes, v in meses.items():
            if not RE_MES.fullmatch(str(mes)) or not isinstance(v, dict):
                raise ApiErro(400, f"Mês inválido: {mes!r} (use AAAA-MM).")
            if mes > mes_ja:
                continue                      # mes que ainda nao chegou: ignora (nao da pra ter foco no futuro)
            a, m = map(int, mes.split("-"))
            max_seg = calendar.monthrange(a, m)[1] * 86400
            if mes == mes_ja:                 # no mes atual, no maximo o tempo que ja passou (+1 dia de folga de fuso)
                max_seg = min(max_seg, int((agora_dt - agora_dt.replace(day=1, hour=0, minute=0, second=0,
                                                                         microsecond=0)).total_seconds()) + 86400)
            fat = v.get("faturamento") or {}
            if not isinstance(fat, dict):
                raise ApiErro(400, "faturamento deve ser um objeto {BRL, USD, ROBUX}.")
            try:
                limpo[mes] = (int(min(max_seg, max(0, float(v.get("foco_seg") or 0)))),
                              int(min(10000, max(0, float(v.get("entregas") or 0)))),
                              *(round(min(1e9, max(0.0, float(fat.get(k) or 0))), 2) for k in MOEDAS))
            except (TypeError, ValueError, OverflowError):
                raise ApiErro(400, f"Números inválidos em {mes}.")
        # foco por dia (opcional): alimenta o mapa de quadradinhos do perfil (ultimo ano)
        dias_in = body.get("dias") or {}
        if not isinstance(dias_in, dict) or len(dias_in) > 400:
            raise ApiErro(400, "dias = {\"AAAA-MM-DD\": segundos_de_foco} (no máximo 400 dias).")
        hoje = dt.date.today()
        dias = {}
        for k, v in dias_in.items():
            try:
                d = dt.date.fromisoformat(str(k))
                seg = int(min(86400, max(0, float(v or 0))))
            except (TypeError, ValueError, OverflowError):
                raise ApiErro(400, f"Dia inválido: {k!r} (use AAAA-MM-DD).")
            if (hoje - d).days <= 400 and d <= hoje + dt.timedelta(days=1):
                dias[d.isoformat()] = seg
        comp = body.get("competitivo")
        if comp is not None:
            if not isinstance(comp, dict):
                raise ApiErro(400, "competitivo = {\"rr\": ..., \"partidas\": ...}")
            try:
                comp = (int(min(1_000_000, max(0, float(comp.get("rr") or 0)))),
                        int(min(1_000_000, max(0, float(comp.get("partidas") or 0)))))
            except (TypeError, ValueError, OverflowError):
                raise ApiErro(400, "RR inválido.")
        antes = self.posicoes(u["id"], mes_atual())
        with self.lock:
            if comp is not None:
                self.db.execute("INSERT INTO competitivo(usuario_id, rr, partidas, em) VALUES(?,?,?,?) ON CONFLICT(usuario_id) "
                                "DO UPDATE SET rr=excluded.rr, partidas=excluded.partidas, em=excluded.em",
                                (u["id"], *comp, agora()))
            if body.get("substituir"):
                self.db.execute("DELETE FROM stats WHERE usuario_id=?", (u["id"],))
                if dias:
                    self.db.execute("DELETE FROM dias WHERE usuario_id=?", (u["id"],))
            for dia, seg in dias.items():
                self.db.execute("INSERT INTO dias(usuario_id, dia, foco_seg) VALUES(?,?,?) ON CONFLICT(usuario_id, dia) "
                                "DO UPDATE SET foco_seg=excluded.foco_seg", (u["id"], dia, seg))
            for mes, (foco, ent, brl, usd, rbx) in limpo.items():
                self.db.execute(
                    "INSERT INTO stats(usuario_id, mes, foco_seg, entregas, fat_brl, fat_usd, fat_robux, atualizado) "
                    "VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(usuario_id, mes) DO UPDATE SET foco_seg=excluded.foco_seg, "
                    "entregas=excluded.entregas, fat_brl=excluded.fat_brl, fat_usd=excluded.fat_usd, "
                    "fat_robux=excluded.fat_robux, atualizado=excluded.atualizado",
                    (u["id"], mes, foco, ent, brl, usd, rbx, agora()))
            self.db.commit()
        self.esquecer_ranking()
        depois = self.posicoes(u["id"], mes_atual())
        subiu = {k: (antes.get(k), p) for k, p in depois.items() if p and (antes.get(k) is None or p < antes[k])}
        if subiu:
            self._avisar_subida(u, subiu)
        return {"ok": True, "meses": len(limpo), "posicoes": depois,
                "subiu": {k: {"antes": a, "agora": p} for k, (a, p) in subiu.items()}}

    def _avisar_subida(self, u, subiu):
        if not (u["discord_webhook"] and u["avisar_discord"]):
            return
        if not self._limite(f"subida:{u['id']}", 3, 600):      # no maximo 3 avisos a cada 10 min por pessoa
            return
        rot = {"foco": "⏱ Tempo de foco", "entregas": "✔ Comissões entregues", "faturamento": "💰 Faturamento",
               "blender": "🧊 Horas de Blender", "competitivo": "🏆 Rank competitivo"}
        campos = [{"name": rot.get(k, k), "value": f"**#{p}**" + (f"  (era #{a})" if a else ""), "inline": True}
                  for k, (a, p) in subiu.items()]
        self._discord_async(u["discord_webhook"], {
            "username": "RADEON · Ranking",
            "embeds": [{"title": f"🏆 {u['nome'] or u['usuario']} subiu no ranking de {nome_mes(mes_atual())}!",
                        "color": int(u["cor"][1:], 16) if RE_COR.fullmatch(u["cor"] or "") else 0xE0182D,
                        "fields": campos,
                        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z"}]})

    def _discord_async(self, url, payload):
        def run():
            for _ in range(3):
                try:
                    self.discord(url, payload)
                    return
                except urllib.error.HTTPError as e:
                    if e.code != 429:
                        return
                    time.sleep(2)
                except Exception:
                    time.sleep(2)
        if self.discord_async:
            threading.Thread(target=run, daemon=True).start()
        else:
            run()

    def testar_discord(self, u):
        if not u["discord_webhook"]:
            raise ApiErro(400, "Salve o link do webhook do Discord primeiro.")
        if not self._limite(f"dc_teste:{u['id']}", 3, 60):      # nao vira metralhadora de spam em webhook alheio
            raise ApiErro(429, "Calma: dá pra testar de novo em 1 minuto.")
        try:
            self.discord(u["discord_webhook"], {"username": "RADEON · Ranking", "embeds": [{
                "title": "✅ Webhook conectado ao ranking", "color": 0x22DD55,
                "description": f"Avisos de **{u['nome'] or u['usuario']}** vão chegar aqui."}]})
        except urllib.error.HTTPError as e:
            raise ApiErro(502, f"O Discord recusou (erro {e.code}). Confira o link do webhook.")
        except Exception:
            raise ApiErro(502, "Não consegui falar com o Discord.")
        return {"ok": True}

    def _linhas(self, periodo):
        where, args = (f"WHERE {SEM_BANIDOS}", ()) if periodo == "total" else (f"WHERE s.mes=? AND {SEM_BANIDOS}", (periodo,))
        return self._q(
            "SELECT u.id, u.usuario, u.nome, u.cor, u.foto IS NOT NULL tem_foto, u.foto_ver, u.roblox_id, "
            "u.roblox_usuario, u.roblox_nome, "
            "SUM(s.foco_seg) foco, SUM(s.entregas) entregas, SUM(s.fat_brl) brl, SUM(s.fat_usd) usd, "
            f"SUM(s.fat_robux) robux FROM usuarios u JOIN stats s ON s.usuario_id=u.id {where} GROUP BY u.id", args)

    def total_em(self, brl, usd, rbx, moeda):
        reais = brl * self.taxas["BRL"] + usd * self.taxas["USD"] + rbx * self.taxas["ROBUX"]
        return reais / self.taxas[moeda]

    RANK_CACHE_S = 30.0      # o ranking/perfil publico refazia tudo a cada pedido (1 s de CPU com 3000 contas)

    def _rank_cache(self):
        return self.__dict__.setdefault("_rank_mem", {})

    def esquecer_ranking(self):
        self._rank_cache().clear()

    def _rank_lista(self, periodo, por, moeda):
        """Lista completa ja ordenada (com _id e pos). Guardada por 30 s; nao mexer nos itens."""
        chave = (periodo, por, moeda)
        mem = self._rank_cache()
        t = time.time()
        c = mem.get(chave)
        if c and t - c[0] < self.RANK_CACHE_S:
            return c[1]
        if por == "blender":
            itens = self._itens_blender()
        elif por == "competitivo":
            itens = self._itens_competitivo()
        else:
            itens = self._itens_mes(periodo, por, moeda)
        itens.sort(key=lambda x: (-x["valor"], x["nome"].lower()))
        pos, ult = 0, None
        for i, it in enumerate(itens):
            if it["valor"] != ult:
                pos, ult = i + 1, it["valor"]
            it["pos"] = pos
        if len(mem) > 200:
            mem.clear()
        mem[chave] = (t, itens)
        return itens

    def ranking(self, periodo=None, por="foco", moeda="BRL", limite=50, eu=None):
        periodo = periodo or mes_atual()
        if periodo != "total" and not RE_MES.fullmatch(periodo):
            raise ApiErro(400, "periodo = AAAA-MM ou total")
        if por not in RANKINGS:
            raise ApiErro(400, "por = foco, entregas, faturamento ou blender")
        if por in ("blender", "competitivo"):
            periodo, moeda = "total", "BRL"
        else:
            moeda = (moeda or "BRL").upper()
            if moeda not in MOEDAS:
                raise ApiErro(400, "moeda = BRL, USD ou ROBUX")
        itens = self._rank_lista(periodo, por, moeda)
        tira = lambda it: {k: v for k, v in it.items() if k != "_id"}
        meu = next((tira(it) for it in itens if eu is not None and it["_id"] == eu), None)
        limite = max(1, min(200, int(limite or 50)))
        return {"periodo": periodo, "por": por, "moeda": moeda, "taxas_brl": self.taxas,
                "participantes": len(itens), "itens": [tira(it) for it in itens[:limite]], "eu": meu}

    def _itens_mes(self, periodo, por, moeda):
        itens = []
        for r in self._linhas(periodo):
            fat = {"BRL": round(r["brl"] or 0, 2), "USD": round(r["usd"] or 0, 2), "ROBUX": round(r["robux"] or 0)}
            total = self.total_em(fat["BRL"], fat["USD"], fat["ROBUX"], moeda)
            valor = {"foco": r["foco"] or 0, "entregas": r["entregas"] or 0, "faturamento": round(total, 2)}[por]
            if valor <= 0:
                continue
            itens.append({"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "cor": r["cor"],
                          "avatar": self.avatar_url(r), "dono": str(r["usuario"]).strip().lower() == ADMIN_USUARIO, "verificado": self.verificado(r),
                          "roblox": r["roblox_usuario"], "foco_seg": r["foco"] or 0, "entregas": r["entregas"] or 0,
                          "faturamento": fat, "faturamento_total": round(total, 2), "valor": valor, "_id": r["id"]})
        return itens

    def _itens_competitivo(self):
        """Rank competitivo (RR que o app calcula do historico: foco, entregas, prazos). Nao muda por mes."""
        rows = self._q(
            "SELECT u.id, u.usuario, u.nome, u.cor, u.foto IS NOT NULL tem_foto, u.foto_ver, u.roblox_id, "
            f"u.roblox_usuario, c.rr, c.partidas FROM usuarios u JOIN competitivo c ON c.usuario_id=u.id WHERE c.partidas>0 AND {SEM_BANIDOS}")
        return [{"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "cor": r["cor"], "avatar": self.avatar_url(r),
                 "dono": str(r["usuario"]).strip().lower() == ADMIN_USUARIO, "verificado": self.verificado(r),
                 "roblox": r["roblox_usuario"], "rr": r["rr"], "partidas": r["partidas"], "valor": r["rr"], "_id": r["id"]}
                for r in rows]

    def _itens_blender(self):
        """Ranking das horas de Blender na Steam (o total da conta; vale para qualquer periodo)."""
        rows = self._q(
            "SELECT u.id, u.usuario, u.nome, u.cor, u.foto IS NOT NULL tem_foto, u.foto_ver, u.roblox_id, "
            f"u.roblox_usuario, st.blender_min FROM usuarios u JOIN steam st ON st.usuario_id=u.id WHERE st.blender_min>0 AND {SEM_BANIDOS}")
        return [{"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "cor": r["cor"], "avatar": self.avatar_url(r),
                 "dono": str(r["usuario"]).strip().lower() == ADMIN_USUARIO, "verificado": self.verificado(r),
                 "roblox": r["roblox_usuario"], "blender_min": r["blender_min"], "valor": r["blender_min"], "_id": r["id"]}
                for r in rows]

    def ranking_competitivo(self, limite=50, eu=None):
        return self.ranking("total", "competitivo", "BRL", limite, eu)

    def ranking_blender(self, limite=50, eu=None):
        return self.ranking("total", "blender", "BRL", limite, eu)

    def posicoes(self, uid, periodo):
        out = {}
        for por in RANKINGS:
            itens = self._rank_lista("total" if por in ("blender", "competitivo") else periodo, por, "BRL")
            out[por] = next((it["pos"] for it in itens if it["_id"] == uid), None)
        return out
