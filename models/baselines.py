"""
Comparative Benchmark Traffic Signal Controllers:
1. Fixed-Time Control (Standard municipal Webster/cycle timing)
2. Independent RL (IPPO - Independent Actors and Critics, no communication)
3. Standard MAPPO (Centralized Critic, mean neighbor pooling, no GAT/uncertainty)
4. Proposed Uncertainty-Aware GAT-MAPPO (GAT communication, MC Dropout, spillback mitigation)
"""

from typing import Dict, Tuple, Any, Optional
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.distributions import Categorical

from models.gat_layer import GraphAttentionLayer
from models.mappo import MAPPOPolicy


class FixedTimeController:
    """
    Traditional Webster-style fixed-time signal plan.
    Fixed cycle: 30s NS Green -> 4s NS Yellow -> 30s EW Green -> 4s EW Yellow.
    """
    def __init__(self, green_time: float = 30.0, yellow_time: float = 4.0):
        self.green_time = green_time
        self.yellow_time = yellow_time

    def get_actions(self, sim_phases: Dict[int, int], sim_phase_times: Dict[int, float]) -> Dict[int, int]:
        actions = {}
        for nid in range(4):
            phase = sim_phases[nid]
            t = sim_phase_times[nid]
            if phase in [0, 2] and t >= self.green_time:
                actions[nid] = 1  # Trigger switch to yellow
            else:
                actions[nid] = 0  # Maintain current phase
        return actions


class IndependentRLController(nn.Module):
    """
    Independent PPO (IPPO):
    Each agent acts strictly based on local observations without communication (A = I).
    """
    def __init__(self, obs_dim: int = 19, action_dim: int = 2, hidden_dim: int = 64):
        super(IndependentRLController, self).__init__()
        self.obs_dim = obs_dim
        self.action_dim = action_dim

        # Local Actor MLP per agent (shared weights for parameter efficiency)
        self.actor_net = nn.Sequential(
            nn.Linear(obs_dim, hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, action_dim)
        )
        # Local Critic MLP
        self.critic_net = nn.Sequential(
            nn.Linear(obs_dim, hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, 1)
        )

    def get_actions(self, obs: np.ndarray, deterministic: bool = False) -> Tuple[Dict[int, int], np.ndarray]:
        """
        obs: [4, 19]
        """
        self.eval()
        with torch.no_grad():
            t_obs = torch.tensor(obs, dtype=torch.float32)
            logits = self.actor_net(t_obs)
            dist = Categorical(logits=logits)
            if deterministic:
                actions = torch.argmax(logits, dim=-1).cpu().numpy()
            else:
                actions = dist.sample().cpu().numpy()

        act_dict = {i: int(actions[i]) for i in range(4)}
        # Empty / identity attention weights (no communication)
        dummy_attn = np.eye(4, dtype=np.float32)
        return act_dict, dummy_attn


class StandardMAPPOController(nn.Module):
    """
    Standard MAPPO:
    Centralized Critic with global state, but decentralized Actor uses uniform
    mean-pooling of neighbor observations (no learned GAT attention weights, no uncertainty).
    """
    def __init__(self, obs_dim: int = 19, action_dim: int = 2, hidden_dim: int = 64):
        super(StandardMAPPOController, self).__init__()
        self.obs_dim = obs_dim
        self.action_dim = action_dim

        # Concatenates local obs with mean-pooled neighbor obs (19 + 19 = 38)
        self.actor_net = nn.Sequential(
            nn.Linear(obs_dim * 2, hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, action_dim)
        )
        self.critic_net = nn.Sequential(
            nn.Linear(obs_dim * 4, hidden_dim * 2),
            nn.ReLU(),
            nn.Linear(hidden_dim * 2, 4)
        )

    def get_actions(
        self,
        obs: np.ndarray,
        adj: np.ndarray,
        deterministic: bool = False
    ) -> Tuple[Dict[int, int], np.ndarray]:
        self.eval()
        with torch.no_grad():
            # Uniform mean-pooling over neighbors
            norm_adj = adj / np.maximum(1.0, adj.sum(axis=1, keepdims=True))
            pooled_neighbors = np.dot(norm_adj, obs)  # [4, 19]
            combined = np.concatenate([obs, pooled_neighbors], axis=-1)  # [4, 38]

            t_in = torch.tensor(combined, dtype=torch.float32)
            logits = self.actor_net(t_in)
            dist = Categorical(logits=logits)
            if deterministic:
                actions = torch.argmax(logits, dim=-1).cpu().numpy()
            else:
                actions = dist.sample().cpu().numpy()

        act_dict = {i: int(actions[i]) for i in range(4)}
        return act_dict, norm_adj
