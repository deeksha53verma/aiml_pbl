"""
Uncertainty Estimation and Risk-Aware Coordination Module.
Quantifies epistemic (model/MC dropout) and aleatoric (sensor noise/dropout)
uncertainty to dynamically adapt multi-agent coordination and phase decisions.
"""

from typing import Dict, List, Tuple
import numpy as np
import torch


class UncertaintyEstimator:
    def __init__(self, history_len: int = 10):
        self.history_len = history_len
        # Queue measurement history per intersection for variance analysis
        self.queue_histories: Dict[int, List[float]] = {i: [] for i in range(4)}

    def record_queues(self, node_id: int, total_queue: float):
        hist = self.queue_histories[node_id]
        hist.append(total_queue)
        if len(hist) > self.history_len:
            hist.pop(0)

    def estimate_sensor_noise_uncertainty(self, node_id: int) -> float:
        """
        Estimates detector observation uncertainty based on high-frequency residuals
        and sudden unnatural dropouts.
        """
        hist = self.queue_histories[node_id]
        if len(hist) < 4:
            return 0.1

        diffs = np.diff(hist)
        # Large erratic jumps or high variance suggest noise or detector malfunction
        var_diff = np.var(diffs)
        # Normalize to [0, 1] range
        norm_noise = float(np.tanh(var_diff / 8.0))
        return norm_noise

    def combine_uncertainties(
        self,
        node_id: int,
        lstm_uncertainty_std: float,
        policy_entropy: float = 0.5
    ) -> float:
        """
        Fuses epistemic model uncertainty (LSTM MC Dropout), aleatoric detector noise,
        and policy entropy into a unified scalar U_i in [0, 1].
        """
        sensor_u = self.estimate_sensor_noise_uncertainty(node_id)
        # Model uncertainty from LSTM standard deviation
        model_u = float(np.tanh(lstm_uncertainty_std / 3.0))
        # Entropy uncertainty (normalized by ln(2) for 2 actions)
        entropy_u = min(1.0, max(0.0, policy_entropy / 0.693))

        # Weighted combination: 45% sensor, 40% model forecast, 15% policy
        combined_u = 0.45 * sensor_u + 0.40 * model_u + 0.15 * entropy_u
        return float(np.clip(combined_u, 0.0, 1.0))

    def get_conservative_action_override(
        self,
        node_id: int,
        nominal_action: int,
        uncertainty: float,
        phase_time: float,
        min_green: float = 5.0
    ) -> Tuple[int, bool]:
        """
        Risk-sensitive action adaptation under high uncertainty:
        If uncertainty is critical (U > 0.6) and policy wants to switch green phase (act=1),
        prevent switching if green time is short, ensuring safety buffer against
        sensor dropouts that could falsely report an empty queue.
        """
        is_overridden = False
        adapted_action = nominal_action

        if nominal_action == 1 and uncertainty > 0.55:
            # Under high uncertainty, require at least 15s green before switching
            if phase_time < 15.0:
                adapted_action = 0  # Hold green safely
                is_overridden = True

        return adapted_action, is_overridden
