"""Regra de negócio de pedidos: estoque, total, transições de status e persistência transacional."""
from config.constants import STATUS_CANCELADO
from middlewares.error_handler import AppError
from models.pedido_model import EstoqueInsuficienteError


class PedidoService:
    def __init__(self, pedido_model, produto_model):
        self._pedidos = pedido_model
        self._produtos = produto_model

    def criar(self, usuario_id, itens):
        produtos = self._produtos.buscar_por_ids([item["produto_id"] for item in itens])

        total = 0
        linhas = []
        for item in itens:
            produto = produtos.get(item["produto_id"])
            if produto is None:
                raise AppError("Produto " + str(item["produto_id"]) + " não encontrado", 400, {"sucesso": False})
            if produto["estoque"] < item["quantidade"]:
                raise AppError("Estoque insuficiente para " + produto["nome"], 400, {"sucesso": False})
            total = total + (produto["preco"] * item["quantidade"])
            linhas.append({
                "produto_id": item["produto_id"],
                "quantidade": item["quantidade"],
                "preco_unitario": produto["preco"],
            })

        try:
            pedido_id = self._pedidos.criar_com_itens(usuario_id, linhas, total)
        except EstoqueInsuficienteError as erro:
            nome = produtos[erro.produto_id]["nome"]
            raise AppError("Estoque insuficiente para " + nome, 400, {"sucesso": False})
        return {"pedido_id": pedido_id, "total": total}

    def atualizar_status(self, pedido_id, novo_status):
        """Aplica a transição de status com seus efeitos.

        Cancelar devolve ao estoque os itens do pedido (uma única vez). Um pedido cancelado não volta
        para outro status, porque o estoque já foi devolvido.
        """
        status_atual = self._pedidos.buscar_status(pedido_id)
        if status_atual == STATUS_CANCELADO and novo_status != STATUS_CANCELADO:
            raise AppError("Pedido cancelado não pode mudar de status", 400)
        if novo_status == STATUS_CANCELADO:
            self._pedidos.cancelar_e_devolver_estoque(pedido_id)
        else:
            self._pedidos.atualizar_status(pedido_id, novo_status)
