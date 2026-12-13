from nucleo.admin import AdminMixin
from nucleo.amigos import AmigosMixin
from nucleo.autenticacao import AutenticacaoMixin
from nucleo.base import ServicoBase
from nucleo.capa import CapaMixin
from nucleo.comunidade import ComunidadeMixin
from nucleo.donos import DonosMixin
from nucleo.email import EmailMixin
from nucleo.entrada import EntradaMixin
from nucleo.perfil import PerfilMixin
from nucleo.presenca import PresencaMixin
from nucleo.sinalizacao import SinalizacaoMixin
from nucleo.stats import StatsMixin
from nucleo.tela import TelaMixin
from nucleo.tokens import TokensMixin
from nucleo.verificacao import DispositivoMixin, VerificacaoMixin
from nucleo.acessos import AcessosMixin


class Servico(AutenticacaoMixin, EmailMixin, DonosMixin, PerfilMixin, CapaMixin, TokensMixin,
              EntradaMixin, PresencaMixin, AmigosMixin, TelaMixin, SinalizacaoMixin, StatsMixin, AdminMixin,
              ComunidadeMixin, VerificacaoMixin, DispositivoMixin, AcessosMixin, ServicoBase):
    """Tudo que o servidor faz, sem HTTP (da pra testar direto)."""
