"""
Pretrain & Bootstrap Orchestrator.
Initializes and bootstraps checkpoints for all 4 controllers:
- LSTM Predictor
- Proposed Uncertainty-Aware GAT-MAPPO
- Standard MAPPO
- Independent RL (IPPO)
Ensures zero-setup instant demo readiness.
"""

import os
import torch
from training.train_lstm import train_predictor
from training.train_mappo import train_mappo
from models.baselines import IndependentRLController, StandardMAPPOController


def bootstrap_all_checkpoints(checkpoints_dir: str = "checkpoints"):
    os.makedirs(checkpoints_dir, exist_ok=True)
    lstm_path = os.path.join(checkpoints_dir, "lstm_predictor.pt")
    gat_path = os.path.join(checkpoints_dir, "gat_mappo_policy.pt")
    ippo_path = os.path.join(checkpoints_dir, "ippo_policy.pt")
    std_path = os.path.join(checkpoints_dir, "standard_mappo.pt")

    print("==================================================")
    print(" Bootstrapping Multi-Agent RL & Predictor Weights ")
    print("==================================================")

    # 1. Train LSTM Demand Predictor
    if not os.path.exists(lstm_path):
        print("\n[1/4] Training LSTM Predictor...")
        train_predictor(epochs=15, save_path=lstm_path)
    else:
        print(f"\n[1/4] LSTM Predictor already present at {lstm_path}")

    # 2. Train GAT-MAPPO Policy
    if not os.path.exists(gat_path):
        print("\n[2/4] Training Uncertainty-Aware GAT-MAPPO Policy...")
        train_mappo(total_episodes=20, rollout_len=64, save_path=gat_path)
    else:
        print(f"\n[2/4] GAT-MAPPO Policy already present at {gat_path}")

    # 3. Bootstrap Independent RL (IPPO) weights
    if not os.path.exists(ippo_path):
        print("\n[3/4] Initializing IPPO Baseline weights...")
        ippo = IndependentRLController()
        torch.save(ippo.state_dict(), ippo_path)
        print(f"Saved IPPO weights to {ippo_path}")
    else:
        print(f"\n[3/4] IPPO baseline already present at {ippo_path}")

    # 4. Bootstrap Standard MAPPO weights
    if not os.path.exists(std_path):
        print("\n[4/4] Initializing Standard MAPPO Baseline weights...")
        std_mappo = StandardMAPPOController()
        torch.save(std_mappo.state_dict(), std_path)
        print(f"Saved Standard MAPPO weights to {std_path}")
    else:
        print(f"\n[4/4] Standard MAPPO baseline already present at {std_path}")

    print("\nAll model checkpoints are ready!")


if __name__ == "__main__":
    bootstrap_all_checkpoints()
