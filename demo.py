"""
Standalone Demonstration Runner for
"Uncertainty-Aware Cooperative Multi-Agent Reinforcement Learning
for Predictive Traffic Signal Optimization"

Demonstrates:
1. 4-Intersection Network & Micro-Simulation Engine Initialization
2. Neural GAT Attention Communication Matrix Extraction
3. LSTM Traffic Demand Forecasting with Monte Carlo Dropout 95% Confidence Intervals
4. Dynamic Perturbations (Traffic Surge, Road Blockage, Sensor Noise)
5. Head-to-Head Comparative Benchmark of all 4 Controllers across all 7 Metrics
"""

import sys
import time
import numpy as np
import torch

from simulation.environment import MultiAgentTrafficEnv
from simulation.sumo_connector import SUMOConnector
from models.policy_manager import PolicyManager
from evaluation.benchmark import run_benchmark_trial, POLICIES
from training.pretrain_models import bootstrap_all_checkpoints


def run_demo():
    print("=" * 80)
    print(" UNCERTAINTY-AWARE COOPERATIVE MARL FOR PREDICTIVE TRAFFIC SIGNAL OPTIMIZATION")
    print("=" * 80)

    # 1. System & Engine Detection
    print("\n[Step 1] Inspecting Simulation Engine...")
    sumo_conn = SUMOConnector()
    status = sumo_conn.get_status_summary()
    print(f"  • Engine Active: {status['engine']}")
    print(f"  • Description:   {status['description']}")

    # 2. Bootstrap Checkpoints
    print("\n[Step 2] Ensuring Neural Model Checkpoints are Ready...")
    bootstrap_all_checkpoints()

    # 3. Initialize Environment & Policy Manager
    print("\n[Step 3] Initializing Multi-Agent Environment (4 Intersections, 2x2 Arterial Grid)...")
    env = MultiAgentTrafficEnv(dt=1.0, seed=42)
    policy_mgr = PolicyManager()
    obs = env.reset(seed=42)
    adj = env.sim.network.adj_matrix

    print(f"  • Observation Space: 4 agents × {env.obs_dim} features")
    print(f"  • Action Space:      4 agents × Discrete(2) [Keep Phase / Switch]")
    print(f"  • Network Topology:   4 Nodes (NW, NE, SW, SE), 8 Internal Arterials, 8 Boundary Links")

    # 4. Neural Predictor & Monte Carlo Dropout Demonstration
    print("\n[Step 4] Running LSTM Traffic Predictor with Monte Carlo Dropout (15 Stochastic Passes)...")
    pred_meta = policy_mgr.get_predictions_and_uncertainty()
    print(f"  • Mean Predicted Queue Growth (t+1 .. t+5): {pred_meta['mean_forecast']}")
    print(f"  • Epistemic Uncertainty (Std Dev):         {pred_meta['std_forecast']}")
    print(f"  • 95% Confidence Interval Lower Bounds:     {pred_meta['ci_lower']}")
    print(f"  • 95% Confidence Interval Upper Bounds:     {pred_meta['ci_upper']}")
    print(f"  • Fused Agent Uncertainties (U_0 .. U_3):   {pred_meta['agent_uncertainties']}")

    # 5. Graph Attention Network (GAT) Communication Extraction
    print("\n[Step 5] Extracting Graph Attention (GAT) Inter-Agent Communication Weights...")
    policy_mgr.set_active_policy("Uncertainty-Aware GAT-MAPPO")
    actions, attn_matrix, telemetry = policy_mgr.compute_step_actions(
        obs=obs,
        adj=adj,
        env_sim=env.sim,
        deterministic=True
    )
    print("  Learned Attention Matrix Alpha (α_ij):")
    print("       To:  Int 0    Int 1    Int 2    Int 3")
    for i in range(4):
        row_str = " ".join(f"{attn_matrix[i, j]:8.3f}" for j in range(4))
        print(f"  From Int {i}: {row_str}")

    print("\n  Agent Selected Actions:")
    for nid, act in actions.items():
        act_desc = "SWITCH TO YELLOW/NEXT" if act == 1 else "HOLD GREEN PHASE"
        override = " [OVERRIDDEN BY UNCERTAINTY SAFETY BUFFER]" if telemetry["overrides"].get(nid) else ""
        print(f"  • Agent {nid} ({['NW', 'NE', 'SW', 'SE'][nid]}): {act_desc}{override}")

    # 6. Perturbation Demonstration: Spillback Mitigation
    print("\n[Step 6] Testing Stress Scenarios: Sudden Traffic Surge & Road Blockage...")
    print("  • Injecting +150% East-West Arterial Surge...")
    env.sim.set_traffic_surge(True, factor=2.5)
    print("  • Injecting Accident/Lane Closure on Link 0->1...")
    env.sim.set_road_blockage(True, link_id="link_0_to_1", blockage_factor=0.15)
    print("  • Injecting Loop Detector Noise & Packet Dropouts...")
    env.sim.set_sensor_noise(True, std=4.0, dropout_prob=0.2)

    # Step simulation under stress
    for s in range(15):
        actions, _, _ = policy_mgr.compute_step_actions(obs, adj, env.sim)
        obs, rewards, done, info = env.step(actions)

    occ = env.sim.get_link_occupancies()
    print(f"  Current Link 0->1 Occupancy: {occ.get('link_0_to_1', 0.0) * 100:.1f}%")
    print(f"  Total Spillback Events Logged: {env.sim.spillback_events_count}")
    print(f"  Active Vehicles in Grid:      {len(env.sim.vehicles)}")

    # 7. Head-to-Head Comparative Benchmark of all 4 Policies
    print("\n[Step 7] Running Comparative Benchmark Across All 4 Controllers...")
    print("-" * 80)
    print(f"{'Controller Policy':<28} | {'Wait (s)':<8} | {'Travel':<7} | {'Queue':<6} | {'Throughput':<10} | {'Spillbacks':<10} | {'Comm (KB)':<9}")
    print("-" * 80)

    for pol in POLICIES:
        summary = run_benchmark_trial(pol, scenario="surge", sim_steps=60, policy_manager=policy_mgr)
        print(
            f"{pol:<28} | "
            f"{summary['avg_waiting_time_s']:<8.1f} | "
            f"{summary['avg_travel_time_s']:<7.1f} | "
            f"{summary['mean_queue_length']:<6.1f} | "
            f"{summary['throughput_veh_per_min']:<10.1f} | "
            f"{summary['spillback_frequency']:<10} | "
            f"{summary['communication_overhead_kb']:<9.2f}"
        )
    print("-" * 80)

    print("\n[Demo Complete] The interactive dashboard can be launched via:")
    print("  python server.py")
    print("  Then open: http://127.0.0.1:8000 in your browser.")
    print("=" * 80)


if __name__ == "__main__":
    run_demo()
