"""
Training Pipeline for LSTM/GRU Traffic Demand and Queue Growth Predictor.
Generates synthetic multi-pattern traffic sequences (corridor flows, peak surges, sensor noise)
and optimizes the predictor with MSE loss and Monte Carlo Dropout regularizations.
"""

import os
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import DataLoader, TensorDataset

from models.predictor import TrafficPredictor


def generate_synthetic_traffic_dataset(
    num_sequences: int = 1200,
    seq_len: int = 10,
    forecast_horizon: int = 5,
    num_features: int = 8
) -> Tuple[torch.Tensor, torch.Tensor]:
    """
    Generates realistic temporal traffic demand sequences:
    - Base daily flow curve: sin(t)
    - Stochastic Poisson arrival noise
    - Transient rush-hour pulses
    - Detector dropouts
    """
    np.random.seed(42)
    X = np.zeros((num_sequences, seq_len, num_features), dtype=np.float32)
    Y = np.zeros((num_sequences, forecast_horizon), dtype=np.float32)

    for i in range(num_sequences):
        # Time base
        t0 = np.random.uniform(0, 20 * np.pi)
        step_dt = 0.2
        t_hist = np.linspace(t0, t0 + seq_len * step_dt, seq_len)
        t_future = np.linspace(t0 + seq_len * step_dt, t0 + (seq_len + forecast_horizon) * step_dt, forecast_horizon)

        # Baseline flow with diurnal rhythm
        base_hist = np.sin(t_hist) * 0.4 + 0.5
        base_future = np.sin(t_future) * 0.4 + 0.5

        # Stochastic burst/surge injection in 20% of samples
        if np.random.rand() < 0.25:
            surge_center = np.random.randint(3, seq_len + forecast_horizon)
            peak = np.exp(-0.5 * ((np.arange(seq_len + forecast_horizon) - surge_center) / 2.0) ** 2) * 0.8
            base_hist += peak[:seq_len]
            base_future += peak[seq_len:seq_len + forecast_horizon]

        # Populate features for 4 intersections
        for f in range(num_features):
            noise = np.random.normal(0, 0.05, seq_len)
            X[i, :, f] = np.clip(base_hist + noise, 0.0, 1.5)

        # Target is future average queue growth
        noise_fut = np.random.normal(0, 0.03, forecast_horizon)
        Y[i, :] = np.clip(base_future + noise_fut, 0.0, 2.0)

    return torch.tensor(X), torch.tensor(Y)


def train_predictor(
    epochs: int = 25,
    batch_size: int = 32,
    lr: float = 0.003,
    save_path: str = "checkpoints/lstm_predictor.pt"
) -> TrafficPredictor:
    os.makedirs(os.path.dirname(save_path), exist_ok=True)
    print(f"Generating synthetic traffic sequence dataset...")
    X_train, Y_train = generate_synthetic_traffic_dataset(num_sequences=1500)
    dataset = TensorDataset(X_train, Y_train)
    loader = DataLoader(dataset, batch_size=batch_size, shuffle=True)

    model = TrafficPredictor(input_dim=8, hidden_dim=64, forecast_horizon=5, dropout=0.25)
    criterion = nn.MSELoss()
    optimizer = torch.optim.Adam(model.parameters(), lr=lr, weight_decay=1e-4)

    print(f"Training LSTM Predictor over {epochs} epochs...")
    model.train()
    for epoch in range(1, epochs + 1):
        total_loss = 0.0
        for batch_x, batch_y in loader:
            optimizer.zero_grad()
            preds = model(batch_x)
            loss = criterion(preds, batch_y)
            loss.backward()
            optimizer.step()
            total_loss += loss.item() * batch_x.size(0)

        epoch_loss = total_loss / len(dataset)
        if epoch % 5 == 0 or epoch == 1:
            print(f"Epoch [{epoch:02d}/{epochs:02d}] - MSE Loss: {epoch_loss:.5f}")

    torch.save(model.state_dict(), save_path)
    print(f"LSTM Predictor checkpoint successfully saved to {save_path}")
    return model


if __name__ == "__main__":
    train_predictor()
