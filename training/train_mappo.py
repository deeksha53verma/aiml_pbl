"""
Multi-Agent PPO (MAPPO) Training Pipeline for Traffic Signal Control.
Orchestrates rollout collection, Generalized Advantage Estimation (GAE),
and mini-batch PPO clipped updates for GAT-enabled cooperative agents.
"""

import os
from typing import Dict, List, Tuple
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.distributions import Categorical

from simulation.environment import MultiAgentTrafficEnv
from models.mappo import MAPPOPolicy


class RolloutBuffer:
    def __init__(self, buffer_size: int, num_agents: int = 4, obs_dim: int = 19):
        self.buffer_size = buffer_size
        self.num_agents = num_agents
        self.obs_dim = obs_dim
        self.reset()

    def reset(self):
        self.obs = np.zeros((self.buffer_size, self.num_agents, self.obs_dim), dtype=np.float32)
        self.global_states = np.zeros((self.buffer_size, self.num_agents * self.obs_dim), dtype=np.float32)
        self.actions = np.zeros((self.buffer_size, self.num_agents), dtype=np.int64)
        self.log_probs = np.zeros((self.buffer_size, self.num_agents), dtype=np.float32)
        self.rewards = np.zeros((self.buffer_size, self.num_agents), dtype=np.float32)
        self.values = np.zeros((self.buffer_size, self.num_agents), dtype=np.float32)
        self.dones = np.zeros((self.buffer_size, self.num_agents), dtype=np.float32)
        self.ptr = 0

    def add(
        self,
        obs: np.ndarray,
        global_state: np.ndarray,
        action: np.ndarray,
        log_prob: np.ndarray,
        reward: np.ndarray,
        value: np.ndarray,
        done: bool
    ):
        idx = self.ptr
        self.obs[idx] = obs
        self.global_states[idx] = global_state
        self.actions[idx] = action
        self.log_probs[idx] = log_prob
        self.rewards[idx] = reward
        self.values[idx] = value
        self.dones[idx] = float(done)
        self.ptr += 1

    def compute_gae(
        self,
        last_value: np.ndarray,
        gamma: float = 0.99,
        gae_lambda: float = 0.95
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Calculates Generalized Advantage Estimation and returns."""
        advantages = np.zeros_like(self.rewards)
        last_gae = np.zeros(self.num_agents, dtype=np.float32)

        for t in reversed(range(self.buffer_size)):
            if t == self.buffer_size - 1:
                next_val = last_value
                next_non_terminal = 1.0 - self.dones[t]
            else:
                next_val = self.values[t + 1]
                next_non_terminal = 1.0 - self.dones[t]

            delta = self.rewards[t] + gamma * next_val * next_non_terminal - self.values[t]
            last_gae = delta + gamma * gae_lambda * next_non_terminal * last_gae
            advantages[t] = last_gae

        returns = advantages + self.values
        return advantages, returns


def train_mappo(
    total_episodes: int = 40,
    rollout_len: int = 64,
    batch_size: int = 32,
    ppo_epochs: int = 4,
    lr: float = 5e-4,
    save_path: str = "checkpoints/gat_mappo_policy.pt"
) -> MAPPOPolicy:
    os.makedirs(os.path.dirname(save_path), exist_ok=True)
    env = MultiAgentTrafficEnv(dt=1.0)
    policy = MAPPOPolicy()
    optimizer = torch.optim.Adam([
        {'params': policy.actor.parameters(), 'lr': lr},
        {'params': policy.critic.parameters(), 'lr': lr * 1.5}
    ])

    adj = torch.tensor(env.sim.network.adj_matrix, dtype=torch.float32)
    buffer = RolloutBuffer(buffer_size=rollout_len)

    print(f"Beginning MAPPO training for {total_episodes} iterations...")
    obs = env.reset(seed=42)

    for episode in range(1, total_episodes + 1):
        buffer.reset()
        episode_rewards = []

        # 1. Collect rollout
        for step in range(rollout_len):
            t_obs = torch.tensor(obs, dtype=torch.float32)
            global_state = obs.reshape(-1)
            t_global = torch.tensor(global_state, dtype=torch.float32)

            with torch.no_grad():
                actions, log_probs, _, _ = policy.act(t_obs, adj)
                values = policy.critic(t_global).cpu().numpy()

            act_dict = {i: int(actions[i]) for i in range(4)}
            next_obs, rewards, done, info = env.step(act_dict)

            buffer.add(obs, global_state, actions, log_probs, rewards, values, done)
            obs = next_obs
            episode_rewards.append(np.mean(rewards))

        # Compute GAE
        with torch.no_grad():
            last_global = torch.tensor(obs.reshape(-1), dtype=torch.float32)
            last_val = policy.critic(last_global).cpu().numpy()
        advantages, returns = buffer.compute_gae(last_val)

        # Normalize advantages
        adv_mean = np.mean(advantages)
        adv_std = np.std(advantages) + 1e-8
        norm_advantages = (advantages - adv_mean) / adv_std

        # 2. PPO Optimization
        b_obs = torch.tensor(buffer.obs, dtype=torch.float32)
        b_glob = torch.tensor(buffer.global_states, dtype=torch.float32)
        b_act = torch.tensor(buffer.actions, dtype=torch.int64)
        b_old_lp = torch.tensor(buffer.log_probs, dtype=torch.float32)
        b_adv = torch.tensor(norm_advantages, dtype=torch.float32)
        b_ret = torch.tensor(returns, dtype=torch.float32)

        total_actor_loss = 0.0
        total_critic_loss = 0.0

        for _ in range(ppo_epochs):
            indices = np.random.permutation(rollout_len)
            for start_idx in range(0, rollout_len, batch_size):
                end_idx = min(rollout_len, start_idx + batch_size)
                batch_ids = indices[start_idx:end_idx]

                mb_obs = b_obs[batch_ids]
                mb_glob = b_glob[batch_ids]
                mb_act = b_act[batch_ids]
                mb_old_lp = b_old_lp[batch_ids]
                mb_adv = b_adv[batch_ids]
                mb_ret = b_ret[batch_ids]

                # Evaluate actions
                log_probs, entropies, values = policy.evaluate_actions(
                    mb_obs, mb_glob, mb_act, adj
                )

                # Ratio r_t(theta)
                ratios = torch.exp(log_probs - mb_old_lp)

                # Clipped surrogate objective
                surr1 = ratios * mb_adv
                surr2 = torch.clamp(ratios, 1.0 - policy.clip_param, 1.0 + policy.clip_param) * mb_adv
                actor_loss = -torch.min(surr1, surr2).mean() - policy.entropy_coef * entropies.mean()

                # Critic loss (MSE)
                critic_loss = 0.5 * F.mse_loss(values, mb_ret)

                total_loss = actor_loss + policy.value_loss_coef * critic_loss

                optimizer.zero_grad()
                total_loss.backward()
                nn.utils.clip_grad_norm_(policy.parameters(), max_norm=0.5)
                optimizer.step()

                total_actor_loss += actor_loss.item()
                total_critic_loss += critic_loss.item()

        if episode % 5 == 0 or episode == 1:
            mean_ep_r = np.mean(episode_rewards)
            print(
                f"Episode [{episode:02d}/{total_episodes:02d}] - "
                f"Mean Step Reward: {mean_ep_r:.2f} | "
                f"Actor Loss: {total_actor_loss:.3f} | "
                f"Critic Loss: {total_critic_loss:.3f}"
            )

    torch.save(policy.state_dict(), save_path)
    print(f"MAPPO Policy checkpoint saved successfully to {save_path}")
    return policy


if __name__ == "__main__":
    train_mappo()
