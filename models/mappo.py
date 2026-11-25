"""
Multi-Agent Proximal Policy Optimization (MAPPO) with Centralized Critic
and Decentralized GAT-Communicating Actors.
Implements PPO clipping, Generalized Advantage Estimation (GAE),
and attention weight extraction.
"""

from typing import Tuple, Dict, Any, Optional
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.distributions import Categorical
import numpy as np

from models.gat_layer import GraphAttentionLayer


class GATActor(nn.Module):
    def __init__(
        self,
        obs_dim: int = 19,
        action_dim: int = 2,
        gat_hidden: int = 32,
        num_heads: int = 4,
        mlp_hidden: int = 64,
        dropout: float = 0.15
    ):
        super(GATActor, self).__init__()
        self.obs_dim = obs_dim
        self.action_dim = action_dim

        # Multi-head GAT layer for inter-agent communication
        self.gat = GraphAttentionLayer(
            in_features=obs_dim,
            out_features=gat_hidden,
            num_heads=num_heads,
            dropout=dropout,
            concat=True
        )
        gat_out_dim = gat_hidden * num_heads  # 32 * 4 = 128

        # Decentralized Policy MLP fusing local obs and GAT context
        self.fc1 = nn.Linear(obs_dim + gat_out_dim, mlp_hidden)
        self.ln1 = nn.LayerNorm(mlp_hidden)
        self.dropout1 = nn.Dropout(p=dropout)
        self.fc2 = nn.Linear(mlp_hidden, mlp_hidden)
        self.ln2 = nn.LayerNorm(mlp_hidden)
        self.dropout2 = nn.Dropout(p=dropout)
        self.action_head = nn.Linear(mlp_hidden, action_dim)

    def forward(
        self,
        obs: torch.Tensor,
        adj: torch.Tensor,
        uncertainties: Optional[torch.Tensor] = None
    ) -> Tuple[torch.Tensor, torch.Tensor]:
        """
        Args:
            obs: [B, N, obs_dim] or [N, obs_dim]
            adj: [N, N]
            uncertainties: [B, N] or [N]
        Returns:
            logits: [..., N, action_dim]
            attn_weights: [N, N] attention matrix
        """
        has_batch = (obs.dim() == 3)
        if not has_batch:
            obs = obs.unsqueeze(0)
            if uncertainties is not None and uncertainties.dim() == 1:
                uncertainties = uncertainties.unsqueeze(0)

        # Inter-agent communication via GAT
        gat_features, attn_weights = self.gat(obs, adj, uncertainties)

        # Concatenate local obs and neighbor context: [B, N, obs_dim + gat_out_dim]
        combined = torch.cat([obs, gat_features], dim=-1)

        x = F.relu(self.ln1(self.fc1(combined)))
        x = self.dropout1(x)
        x = F.relu(self.ln2(self.fc2(x)))
        x = self.dropout2(x)
        logits = self.action_head(x)

        if not has_batch:
            logits = logits.squeeze(0)

        return logits, attn_weights


class CentralizedCritic(nn.Module):
    def __init__(
        self,
        global_state_dim: int = 19 * 4,  # 76 dims
        hidden_dim: int = 128,
        num_agents: int = 4
    ):
        super(CentralizedCritic, self).__init__()
        self.net = nn.Sequential(
            nn.Linear(global_state_dim, hidden_dim),
            nn.LayerNorm(hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, hidden_dim),
            nn.LayerNorm(hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, num_agents)  # Value estimate V_i(S) for each agent
        )

    def forward(self, global_state: torch.Tensor) -> torch.Tensor:
        """
        global_state: [B, global_state_dim] or [global_state_dim]
        returns: [..., num_agents]
        """
        return self.net(global_state)


class MAPPOPolicy(nn.Module):
    def __init__(
        self,
        obs_dim: int = 19,
        action_dim: int = 2,
        num_agents: int = 4,
        clip_param: float = 0.2,
        entropy_coef: float = 0.02,
        value_loss_coef: float = 0.5
    ):
        super(MAPPOPolicy, self).__init__()
        self.obs_dim = obs_dim
        self.action_dim = action_dim
        self.num_agents = num_agents
        self.clip_param = clip_param
        self.entropy_coef = entropy_coef
        self.value_loss_coef = value_loss_coef

        self.actor = GATActor(obs_dim=obs_dim, action_dim=action_dim)
        self.critic = CentralizedCritic(global_state_dim=obs_dim * num_agents, num_agents=num_agents)

    def act(
        self,
        obs: torch.Tensor,
        adj: torch.Tensor,
        uncertainties: Optional[torch.Tensor] = None,
        deterministic: bool = False
    ) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        """
        Executes decentralized action selection across all 4 intersections.
        Returns:
            actions: [N] numpy array
            action_log_probs: [N] numpy array
            entropies: [N] numpy array
            attn_weights: [N, N] numpy array
        """
        self.eval()
        with torch.no_grad():
            logits, attn = self.actor(obs, adj, uncertainties)
            dist = Categorical(logits=logits)
            if deterministic:
                actions = torch.argmax(logits, dim=-1)
            else:
                actions = dist.sample()

            log_probs = dist.log_prob(actions)
            entropies = dist.entropy()

        return (
            actions.cpu().numpy(),
            log_probs.cpu().numpy(),
            entropies.cpu().numpy(),
            attn.cpu().numpy()
        )

    def evaluate_actions(
        self,
        obs: torch.Tensor,
        global_state: torch.Tensor,
        actions: torch.Tensor,
        adj: torch.Tensor,
        uncertainties: Optional[torch.Tensor] = None
    ) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        """
        Evaluates batch actions for PPO gradient updates.
        """
        logits, _ = self.actor(obs, adj, uncertainties)
        dist = Categorical(logits=logits)
        log_probs = dist.log_prob(actions)
        entropies = dist.entropy()
        values = self.critic(global_state)

        return log_probs, entropies, values
