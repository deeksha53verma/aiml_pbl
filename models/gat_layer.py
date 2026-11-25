"""
Multi-Head Graph Attention Network (GAT) for Selective Agent-to-Agent Communication.
Learns dynamic communication weights between neighboring traffic signal agents.
Includes uncertainty gating to suppress noisy or compromised agent messages.
"""

from typing import Tuple, Optional
import torch
import torch.nn as nn
import torch.nn.functional as F


class GraphAttentionLayer(nn.Module):
    def __init__(
        self,
        in_features: int,
        out_features: int,
        num_heads: int = 4,
        dropout: float = 0.1,
        alpha: float = 0.2,
        concat: bool = True
    ):
        super(GraphAttentionLayer, self).__init__()
        self.in_features = in_features
        self.out_features = out_features
        self.num_heads = num_heads
        self.concat = concat
        self.dropout = dropout

        # Weight matrices for each head: W_k in R^{in x out}
        self.W = nn.Parameter(torch.empty(size=(num_heads, in_features, out_features)))
        nn.init.xavier_uniform_(self.W.data, gain=1.414)

        # Attention vectors: a_src and a_dst in R^{out x 1}
        self.a_src = nn.Parameter(torch.empty(size=(num_heads, out_features, 1)))
        self.a_dst = nn.Parameter(torch.empty(size=(num_heads, out_features, 1)))
        nn.init.xavier_uniform_(self.a_src.data, gain=1.414)
        nn.init.xavier_uniform_(self.a_dst.data, gain=1.414)

        self.leakyrelu = nn.LeakyReLU(alpha)
        self.dropout_layer = nn.Dropout(dropout)

    def forward(
        self,
        h: torch.Tensor,
        adj: torch.Tensor,
        uncertainties: Optional[torch.Tensor] = None
    ) -> Tuple[torch.Tensor, torch.Tensor]:
        """
        Args:
            h: Node feature tensor [batch_size, num_nodes, in_features] or [num_nodes, in_features]
            adj: Adjacency matrix [num_nodes, num_nodes]
            uncertainties: Optional agent uncertainty vector [batch_size, num_nodes] or [num_nodes]
        Returns:
            h_prime: Transformed node embeddings [..., num_nodes, out_features * num_heads (if concat)]
            attn_weights: Attention matrix [num_nodes, num_nodes] averaged across heads and batch
        """
        has_batch = (h.dim() == 3)
        if not has_batch:
            h = h.unsqueeze(0)
            if uncertainties is not None and uncertainties.dim() == 1:
                uncertainties = uncertainties.unsqueeze(0)

        B, N, _ = h.shape
        K = self.num_heads
        F_out = self.out_features

        # Linear projection for each head: [B, K, N, F_out]
        # h: [B, 1, N, in_features], W: [1, K, in_features, F_out]
        h_expanded = h.unsqueeze(1).expand(B, K, N, self.in_features)
        W_expanded = self.W.unsqueeze(0).expand(B, K, self.in_features, F_out)
        h_trans = torch.matmul(h_expanded, W_expanded)  # [B, K, N, F_out]

        # Fast and memory-efficient self-attention:
        # a^T [Wh_i || Wh_j] = a_src^T Wh_i + a_dst^T Wh_j
        # a_src: [1, K, F_out, 1], h_trans: [B, K, N, F_out]
        a_src_exp = self.a_src.unsqueeze(0).expand(B, K, F_out, 1)
        a_dst_exp = self.a_dst.unsqueeze(0).expand(B, K, F_out, 1)

        f_src = torch.matmul(h_trans, a_src_exp)  # [B, K, N, 1]
        f_dst = torch.matmul(h_trans, a_dst_exp)  # [B, K, N, 1]

        # Broadcast addition: [B, K, N, 1] + [B, K, 1, N] -> [B, K, N, N]
        raw_e = f_src + f_dst.transpose(-1, -2)
        e = self.leakyrelu(raw_e)

        # Mask non-adjacent connections
        # adj: [N, N] -> [1, 1, N, N]
        adj_expanded = adj.unsqueeze(0).unsqueeze(0).expand(B, K, N, N)
        zero_vec = -9e15 * torch.ones_like(e)
        attention = torch.where(adj_expanded > 0, e, zero_vec)

        # Softmax over neighbors j
        attention = F.softmax(attention, dim=-1)  # [B, K, N, N]

        # Uncertainty Gating:
        # If neighbor j has high uncertainty U_j, downweight its incoming message to node i
        if uncertainties is not None:
            # uncertainties: [B, N] -> [B, 1, 1, N]
            u_j = uncertainties.unsqueeze(1).unsqueeze(2).expand(B, K, N, N)
            # Confidence gating: (1 - 0.7 * u_j)
            gating_factor = torch.clamp(1.0 - 0.7 * u_j, min=0.1, max=1.0)
            attention = attention * gating_factor
            # Re-normalize across neighbors
            attention = attention / (attention.sum(dim=-1, keepdim=True) + 1e-8)

        attention_dropped = self.dropout_layer(attention)

        # Aggregate neighbor features: [B, K, N, F_out]
        h_prime = torch.matmul(attention_dropped, h_trans)

        if self.concat:
            # Concatenate heads: [B, N, K * F_out]
            h_prime = h_prime.permute(0, 2, 1, 3).contiguous().view(B, N, K * F_out)
        else:
            # Average heads: [B, N, F_out]
            h_prime = h_prime.mean(dim=1)

        # Attention weight matrix averaged across batch and heads for visualization: [N, N]
        avg_attn = attention.mean(dim=(0, 1)).detach()

        if not has_batch:
            h_prime = h_prime.squeeze(0)

        return h_prime, avg_attn
