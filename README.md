# Uncertainty-Aware Cooperative Multi-Agent Reinforcement Learning for Predictive Traffic Signal Optimization

An advanced smart-city traffic operations platform that orchestrates interconnected urban traffic signals using cooperative Multi-Agent Reinforcement Learning (MAPPO), Graph Attention Networks (GAT), Monte Carlo Dropout uncertainty estimation, and LSTM predictive queue forecasting with downstream spillback prevention.

---

## Key Features & Methodologies

1. **Multi-Agent Proximal Policy Optimization (MAPPO)**:
   - Centralized Training with Decentralized Execution (CTDE).
   - 4 intersection agents controlling a 2×2 arterial urban road network.
   - Centralized Critic evaluates global value functions $V(S)$, while decentralized Actors select phase holds or transitions based on local states and selective neighbor messages.
   - PPO clipped objective with Generalized Advantage Estimation (GAE).

2. **Graph Attention Network (GAT) Selective Communication**:
   - Intersections are modeled as nodes in a spatial road graph $G = (V, E)$.
   - Multi-head attention dynamically computes selective communication weights $\alpha_{ij}$ between neighboring agents.
   - Upstream agents pay high attention to downstream intersections experiencing bottleneck saturation.
   - Real-time attention weights $\alpha_{ij}$ are streamed and rendered visually on the control-room dashboard.

3. **Dual Uncertainty Estimation (Epistemic & Aleatoric)**:
   - **Epistemic Uncertainty**: Monte Carlo Dropout on the LSTM queue predictor ($T=15$ stochastic forward passes) yielding predictive variance $\sigma_{\text{model}}^2$ and 95% Confidence Interval bounds $[\mu - 1.96\sigma, \mu + 1.96\sigma]$.
   - **Aleatoric Uncertainty**: Real-time residual tracking of loop detector volatility and packet dropouts.
   - **Uncertainty-Guided Adaptation**: When uncertainty spikes due to sensor dropouts or road incidents, incoming messages are gated ($\alpha_{ij} \cdot (1 - \gamma U_j)$) and policy phase switches incorporate conservative green-extension safety buffers to prevent premature phase cuts.

4. **LSTM/GRU Short-Term Traffic Demand Predictor**:
   - Sequence-to-sequence temporal model anticipating queue growth and inflow pulses over $t+1 \dots t+5$ future horizons.
   - Feeds anticipated queue growth directly into the RL state vector for proactive green wave coordination.

5. **Downstream Capacity Constraints & Spillback Prevention**:
   - Arterial links have finite physical vehicle capacities ($C_{\text{link}}$).
   - Reward incorporates a quadratic spillback penalty:
     $$R_{\text{spillback}} = -\lambda \sum_{l \in \text{outbound}} \max(0, \rho_l - 0.75)^2$$
   - Agents learn to throttle upstream traffic when downstream links reach $\ge 85\%$ occupancy, eliminating gridlock spillback cascades.

6. **Simulation Engine & SUMO TraCI Support**:
   - Automatic hardware/PATH detection for Eclipse SUMO with TraCI.
   - Built-in high-fidelity Micro-Simulation engine with Intelligent Driver Model (IDM) car-following, discrete signal phases, multi-corridor routes, and dynamic perturbations.
   - Clearly labeled fallback indicator ensuring immediate zero-setup execution.

---

## 4 Control Policies Implemented & Compared

| Policy | Communication | Uncertainty-Aware | Spillback Gating | Coordination Type |
|---|---|---|---|---|
| **Fixed-Time Control** | None | No | No | Traditional Webster 68s cycle |
| **Independent RL (IPPO)** | None ($A = I$) | No | No | Decentralized independent PPO |
| **Standard MAPPO** | Mean-pooling | No | No | Centralized critic, uniform broadcast |
| **★ Uncertainty GAT-MAPPO (Proposed)** | **Learned Multi-Head GAT** | **Yes (MC Dropout + Residuals)** | **Yes (Quadratic capacity penalty)** | **Adaptive, proactive & risk-sensitive** |

---

## 7 Standard Evaluation Metrics

1. **Average Waiting Time ($s$)**: Mean duration active vehicles spend halted ($\text{speed} < 0.5 \text{ m/s}$).
2. **Travel Time ($s$)**: Total elapsed time from network entry to departure.
3. **Queue Length ($\text{veh}$)**: Mean and peak queued vehicles per intersection approach.
4. **Network Throughput ($\text{veh/min}$)**: Completed vehicle trip departures per minute.
5. **Spillback Frequency**: Total count of downstream links exceeding $90\%$ capacity saturation.
6. **Recovery Time ($s$)**: Seconds required to return to nominal delay after a surge or incident ends.
7. **Communication Overhead ($\text{KB}$)**: Total bits/message bandwidth exchanged per control step.

---

## Project Structure

```
aiml/
├── simulation/
│   ├── network.py             # 4-intersection 2x2 grid network topology & link geometry
│   ├── vehicle.py             # IDM car-following kinematics & signal adherence
│   ├── micro_engine.py        # Micro-simulation engine with queue dynamics & perturbations
│   ├── sumo_connector.py      # SUMO TraCI detector & connector with auto-fallback
│   └── environment.py         # MultiAgentTrafficEnv gym interface (19-dim obs, cooperative rewards)
├── models/
│   ├── gat_layer.py           # Multi-head Graph Attention Network with uncertainty gating
│   ├── predictor.py           # LSTM Demand Predictor with Monte Carlo Dropout 95% CI
│   ├── uncertainty.py         # Epistemic/aleatoric uncertainty quantification & safety overrides
│   ├── mappo.py               # Decentralized GAT-Actor & Centralized Critic
│   ├── baselines.py           # Fixed-Time, Independent RL (IPPO), Standard MAPPO
│   └── policy_manager.py      # Unified runtime policy switching manager
├── training/
│   ├── train_lstm.py          # Synthetic traffic sequence generation & LSTM training
│   ├── train_mappo.py         # MAPPO multi-agent reinforcement learning loop
│   └── pretrain_models.py     # Checkpoint bootstrapper ensuring zero-setup demo
├── evaluation/
│   ├── metrics.py             # 7 evaluation metrics computation
│   └── benchmark.py           # Automated head-to-head comparative benchmark trials
├── frontend/
│   ├── index.html             # Smart-city control-room dashboard
│   ├── styles.css             # Cyber dark-theme styling with glowing HUD panels
│   └── app.js                 # 2D Canvas simulation, GAT visualizer, Chart.js radar & forecasts
├── checkpoints/               # Trained neural network weights (.pt)
├── server.py                  # FastAPI + WebSocket backend streaming live state & benchmarks
├── demo.py                    # Standalone CLI runner and system verification script
├── test_system.py             # Comprehensive automated test suite
├── requirements.txt           # Project dependencies
└── README.md                  # System documentation
```

---

## Quickstart Instructions

### 1. Run Automated Test Suite
To verify all neural networks, simulation mechanics, and metrics calculations:
```bash
python test_system.py
```

### 2. Run Standalone CLI Demo
To run the end-to-end pipeline in your terminal (exercises GAT attention, MC Dropout forecast, perturbations, and 4-policy comparison):
```bash
python demo.py
```

### 3. Launch Interactive Smart-City Control Dashboard
Start the FastAPI server:
```bash
python server.py
```
Open your browser at:
**[http://127.0.0.1:8000](http://127.0.0.1:8000)**

### Dashboard Features:
- **Live 2x2 Micro-Simulation Canvas**: Real-time vehicle kinematics, stop lines, multi-phase traffic signals (Green/Yellow/Red), and heatmaps.
- **Dynamic GAT Attention Visualizer**: Displays learned $\alpha_{ij}$ attention weights with animated pulsing message particles.
- **Intersection Agent HUD**: Telemetry cards for Agents 0–3 with phase timers, approach queues, and uncertainty meters.
- **LSTM Demand Forecast Chart**: Historical demand + 5-step forecast with shaded 95% Confidence Interval band.
- **Downstream Spillback Monitor**: Real-time capacity utilization gauges and flashing critical alerts.
- **Stress Testing Controls**: One-click buttons to inject a **Traffic Surge (+150%)**, **Road Blockage (Link 0→1 Incident)**, or **Sensor Noise & Dropouts**.
- **Interactive Benchmark Modal**: Click *"Run 4-Policy Benchmark"* to view live Radar Charts and comparative tables across all 7 metrics!
