"""
Unified Policy Manager for Real-Time Runtime Switching between
1. Fixed-Time Control
2. Independent RL (IPPO)
3. Standard MAPPO
4. Proposed Uncertainty-Aware GAT-MAPPO
Integrates GAT communication weights, LSTM prediction, and uncertainty estimation.
"""

from typing import Dict, Tuple, Any, Optional
import os
import numpy as np
import torch

from models.gat_layer import GraphAttentionLayer
from models.predictor import TrafficPredictor
from models.uncertainty import UncertaintyEstimator
from models.mappo import MAPPOPolicy
from models.baselines import (
    FixedTimeController,
    IndependentRLController,
    StandardMAPPOController
)


class PolicyManager:
    def __init__(self, checkpoints_dir: str = "checkpoints"):
        self.checkpoints_dir = checkpoints_dir
        self.active_policy_name = "Uncertainty-Aware GAT-MAPPO"

        # Instantiate all 4 controllers
        self.fixed_time = FixedTimeController()
        self.ippo = IndependentRLController()
        self.standard_mappo = StandardMAPPOController()
        self.gat_mappo = MAPPOPolicy()

        # Neural traffic predictor & uncertainty estimator
        self.predictor = TrafficPredictor(input_dim=8, hidden_dim=64, forecast_horizon=5)
        self.uncertainty_estimator = UncertaintyEstimator(history_len=12)

        # Ring buffer of queue histories for LSTM predictor [seq_len=10, 8 dims]
        self.predictor_history = np.zeros((10, 8), dtype=np.float32)

        # Attempt to load pretrained checkpoints if available
        self._load_checkpoints()

    def set_active_policy(self, name: str):
        valid = [
            "Fixed-Time Control",
            "Independent RL (IPPO)",
            "Standard MAPPO",
            "Uncertainty-Aware GAT-MAPPO"
        ]
        if name in valid:
            self.active_policy_name = name
        else:
            raise ValueError(f"Unknown policy: {name}. Must be one of {valid}")

    def _load_checkpoints(self):
        """Loads weights from disk if available."""
        gat_path = os.path.join(self.checkpoints_dir, "gat_mappo_policy.pt")
        lstm_path = os.path.join(self.checkpoints_dir, "lstm_predictor.pt")
        ippo_path = os.path.join(self.checkpoints_dir, "ippo_policy.pt")
        std_path = os.path.join(self.checkpoints_dir, "standard_mappo.pt")

        if os.path.exists(gat_path):
            try:
                self.gat_mappo.load_state_dict(torch.load(gat_path, weights_only=True))
            except Exception as e:
                print(f"Warning: Could not load GAT-MAPPO weights: {e}")

        if os.path.exists(lstm_path):
            try:
                self.predictor.load_state_dict(torch.load(lstm_path, weights_only=True))
            except Exception as e:
                print(f"Warning: Could not load LSTM weights: {e}")

        if os.path.exists(ippo_path):
            try:
                self.ippo.load_state_dict(torch.load(ippo_path, weights_only=True))
            except Exception as e:
                pass

        if os.path.exists(std_path):
            try:
                self.standard_mappo.load_state_dict(torch.load(std_path, weights_only=True))
            except Exception as e:
                pass

    def update_predictor_history(self, env_sim):
        """Updates rolling history of queue lengths across key approach corridors."""
        # Feature vector: 4 intersections x (inbound queue, wait time) = 8 features
        step_feat = np.zeros(8, dtype=np.float32)
        for i in range(4):
            q_sum = sum(env_sim.get_intersection_queues(i).values())
            # record into uncertainty estimator
            self.uncertainty_estimator.record_queues(i, float(q_sum))
            step_feat[i * 2] = q_sum / 25.0
            step_feat[i * 2 + 1] = min(1.0, env_sim.phase_times[i] / 60.0)

        # Shift ring buffer
        self.predictor_history = np.roll(self.predictor_history, -1, axis=0)
        self.predictor_history[-1] = step_feat

    def get_predictions_and_uncertainty(self) -> Dict[str, Any]:
        """Runs MC Dropout inference on LSTM predictor and computes uncertainties."""
        # Convert history to tensor [1, 10, 8]
        hist_tensor = torch.tensor(self.predictor_history, dtype=torch.float32).unsqueeze(0)
        mc_results = self.predictor.predict_with_mc_dropout(hist_tensor, num_samples=15)

        # Forecast mean and CI bounds for future horizons (t+1, t+2, t+3, t+4, t+5)
        mean_forecast = mc_results["mean"][0]   # [5]
        std_forecast = mc_results["std"][0]     # [5]
        ci_lower = mc_results["ci_lower"][0]    # [5]
        ci_upper = mc_results["ci_upper"][0]    # [5]

        # Calculate composite uncertainty per agent
        agent_uncertainties = np.zeros(4, dtype=np.float32)
        for i in range(4):
            agent_uncertainties[i] = self.uncertainty_estimator.combine_uncertainties(
                node_id=i,
                lstm_uncertainty_std=float(np.mean(std_forecast)),
                policy_entropy=0.45
            )

        return {
            "mean_forecast": [round(float(x), 2) for x in mean_forecast],
            "std_forecast": [round(float(x), 3) for x in std_forecast],
            "ci_lower": [round(float(x), 2) for x in ci_lower],
            "ci_upper": [round(float(x), 2) for x in ci_upper],
            "agent_uncertainties": [round(float(u), 3) for u in agent_uncertainties]
        }

    def compute_step_actions(
        self,
        obs: np.ndarray,
        adj: np.ndarray,
        env_sim,
        deterministic: bool = False
    ) -> Tuple[Dict[int, int], np.ndarray, Dict[str, Any]]:
        """
        Computes actions under the currently active policy, returning:
        - actions: Dict[node_id -> action (0 or 1)]
        - attention_weights: [4, 4] matrix
        - telemetry: Dict with predictions, uncertainties, risk overrides
        """
        # 1. Update predictor sequence history and compute uncertainties
        self.update_predictor_history(env_sim)
        pred_meta = self.get_predictions_and_uncertainty()
        u_vec = np.array(pred_meta["agent_uncertainties"], dtype=np.float32)

        actions = {}
        attn_matrix = np.eye(4, dtype=np.float32)
        overrides = {}

        if self.active_policy_name == "Fixed-Time Control":
            actions = self.fixed_time.get_actions(env_sim.phases, env_sim.phase_times)
            # Baseline attention is identity (no communication)
            attn_matrix = np.eye(4, dtype=np.float32)

        elif self.active_policy_name == "Independent RL (IPPO)":
            actions, attn_matrix = self.ippo.get_actions(obs, deterministic=deterministic)

        elif self.active_policy_name == "Standard MAPPO":
            actions, attn_matrix = self.standard_mappo.get_actions(obs, adj, deterministic=deterministic)

        elif self.active_policy_name == "Uncertainty-Aware GAT-MAPPO":
            t_obs = torch.tensor(obs, dtype=torch.float32)
            t_adj = torch.tensor(adj, dtype=torch.float32)
            t_u = torch.tensor(u_vec, dtype=torch.float32)

            raw_actions, log_probs, entropies, raw_attn = self.gat_mappo.act(
                t_obs, t_adj, uncertainties=t_u, deterministic=deterministic
            )
            attn_matrix = raw_attn

            # Apply Risk-Sensitive Uncertainty Action Overrides
            for i in range(4):
                act_val = int(raw_actions[i])
                phase_time = env_sim.phase_times[i]
                adapted_act, overridden = self.uncertainty_estimator.get_conservative_action_override(
                    node_id=i,
                    nominal_action=act_val,
                    uncertainty=float(u_vec[i]),
                    phase_time=phase_time
                )
                actions[i] = adapted_act
                overrides[i] = overridden

        telemetry = {
            "policy": self.active_policy_name,
            "predictions": pred_meta,
            "uncertainties": pred_meta["agent_uncertainties"],
            "overrides": overrides
        }

        return actions, attn_matrix, telemetry
