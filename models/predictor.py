"""
LSTM/GRU Short-Term Traffic Demand & Queue Growth Predictor with Monte Carlo Dropout.
Forecasts future queue dynamics and provides epistemic uncertainty estimates (95% CI).
"""

from typing import Dict, Tuple, List
import torch
import torch.nn as nn
import numpy as np


class TrafficPredictor(nn.Module):
    def __init__(
        self,
        input_dim: int = 8,       # History of 4 approaches x (queue, flow)
        hidden_dim: int = 64,
        num_layers: int = 2,
        forecast_horizon: int = 5,
        dropout: float = 0.25
    ):
        super(TrafficPredictor, self).__init__()
        self.input_dim = input_dim
        self.hidden_dim = hidden_dim
        self.num_layers = num_layers
        self.forecast_horizon = forecast_horizon
        self.dropout_rate = dropout

        self.gru = nn.GRU(
            input_size=input_dim,
            hidden_size=hidden_dim,
            num_layers=num_layers,
            batch_first=True,
            dropout=dropout if num_layers > 1 else 0.0
        )
        self.dropout_layer = nn.Dropout(p=dropout)
        self.fc_mean = nn.Sequential(
            nn.Linear(hidden_dim, 32),
            nn.ReLU(),
            nn.Dropout(p=dropout),
            nn.Linear(32, forecast_horizon)
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """
        x: [batch_size, seq_len, input_dim]
        returns: [batch_size, forecast_horizon]
        """
        out, _ = self.gru(x)
        # Take final time step hidden representation
        last_hidden = out[:, -1, :]
        last_hidden = self.dropout_layer(last_hidden)
        preds = self.fc_mean(last_hidden)
        return preds

    def predict_with_mc_dropout(
        self,
        x: torch.Tensor,
        num_samples: int = 15
    ) -> Dict[str, np.ndarray]:
        """
        Performs Monte Carlo Dropout inference to quantify epistemic prediction uncertainty.
        Keeps dropout active during evaluation to sample from posterior approximation.
        """
        self.train()  # Keep dropout active
        predictions = []

        with torch.no_grad():
            for _ in range(num_samples):
                pred = self.forward(x)  # [B, horizon]
                predictions.append(pred.unsqueeze(0))

        # [num_samples, B, horizon]
        stacked = torch.cat(predictions, dim=0)

        mean_pred = stacked.mean(dim=0).cpu().numpy()
        var_pred = stacked.var(dim=0).cpu().numpy()
        std_pred = np.sqrt(np.maximum(1e-6, var_pred))

        # 95% Confidence Interval
        ci_lower = mean_pred - 1.96 * std_pred
        ci_upper = mean_pred + 1.96 * std_pred

        return {
            "mean": mean_pred,
            "std": std_pred,
            "variance": var_pred,
            "ci_lower": ci_lower,
            "ci_upper": ci_upper,
            "samples": stacked.cpu().numpy()
        }
