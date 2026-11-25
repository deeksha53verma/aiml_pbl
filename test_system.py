"""
Comprehensive Automated Test Suite for
Uncertainty-Aware Cooperative MARL Traffic Optimization.
Validates simulation physics, neural architectures (GAT, LSTM, MAPPO),
uncertainty estimation, baselines, metrics, and API endpoints.
"""

import unittest
import numpy as np
import torch

from simulation.network import TrafficNetwork
from simulation.vehicle import Vehicle
from simulation.micro_engine import MicroTrafficSim
from simulation.sumo_connector import SUMOConnector
from simulation.environment import MultiAgentTrafficEnv
from models.gat_layer import GraphAttentionLayer
from models.predictor import TrafficPredictor
from models.uncertainty import UncertaintyEstimator
from models.mappo import GATActor, CentralizedCritic, MAPPOPolicy
from models.baselines import FixedTimeController, IndependentRLController, StandardMAPPOController
from models.policy_manager import PolicyManager
from evaluation.metrics import MetricsTracker
from evaluation.benchmark import run_benchmark_trial


class TestTrafficNetwork(unittest.TestCase):
    def setUp(self):
        self.net = TrafficNetwork()

    def test_nodes_and_topology(self):
        self.assertEqual(len(self.net.nodes), 4)
        self.assertEqual(self.net.adj_matrix.shape, (4, 4))
        # Self-loops should be 1.0
        for i in range(4):
            self.assertEqual(self.net.adj_matrix[i, i], 1.0)
        # Check node coordinates
        self.assertEqual(self.net.nodes[0].x, 250.0)
        self.assertEqual(self.net.nodes[3].y, 650.0)

    def test_internal_and_boundary_links(self):
        internal_count = sum(1 for l in self.net.links.values() if l.is_internal)
        boundary_count = sum(1 for l in self.net.links.values() if not l.is_internal)
        self.assertEqual(internal_count, 8)
        self.assertEqual(boundary_count, 16)


class TestMicroSimulation(unittest.TestCase):
    def setUp(self):
        self.sim = MicroTrafficSim(dt=0.5, seed=42)

    def test_reset_and_step(self):
        self.sim.reset(seed=42)
        self.assertEqual(self.sim.sim_time, 0.0)
        self.sim.step()
        self.assertGreater(self.sim.sim_time, 0.0)
        self.assertGreaterEqual(len(self.sim.vehicles), 0)

    def test_perturbations(self):
        # Traffic surge
        self.sim.set_traffic_surge(True, factor=2.0)
        self.assertTrue(self.sim.surge_active)
        self.sim.set_traffic_surge(False)
        self.assertFalse(self.sim.surge_active)

        # Road blockage
        self.sim.set_road_blockage(True, link_id="link_0_to_1", blockage_factor=0.1)
        self.assertTrue(self.sim.blockage_active)
        self.assertTrue(self.sim.network.links["link_0_to_1"].is_blocked)
        self.sim.set_road_blockage(False, link_id="link_0_to_1")
        self.assertFalse(self.sim.network.links["link_0_to_1"].is_blocked)

        # Sensor noise
        self.sim.set_sensor_noise(True, std=3.0)
        self.assertTrue(self.sim.sensor_noise_active)
        noisy_q = self.sim.get_noisy_queues(0)
        self.assertIn("N", noisy_q)

    def test_frontend_state_payload(self):
        self.sim.step()
        state = self.sim.get_frontend_state()
        self.assertIn("sim_time", state)
        self.assertIn("nodes", state)
        self.assertIn("link_occupancies", state)
        self.assertIn("avg_wait_time", state)
        self.assertIn("throughput_rpm", state)


class TestMultiAgentEnvironment(unittest.TestCase):
    def setUp(self):
        self.env = MultiAgentTrafficEnv(dt=1.0, seed=42)

    def test_env_dimensions_and_step(self):
        obs = self.env.reset(seed=42)
        self.assertEqual(obs.shape, (4, 19))

        actions = {0: 0, 1: 1, 2: 0, 3: 0}
        next_obs, rewards, done, info = self.env.step(actions)
        self.assertEqual(next_obs.shape, (4, 19))
        self.assertEqual(rewards.shape, (4,))
        self.assertFalse(done)
        self.assertIn("global_reward", info)


class TestGATAndNeuralModels(unittest.TestCase):
    def test_gat_layer(self):
        gat = GraphAttentionLayer(in_features=19, out_features=16, num_heads=2)
        h = torch.randn(4, 19)
        adj = torch.eye(4)
        u = torch.tensor([0.1, 0.2, 0.1, 0.3])

        h_prime, attn = gat(h, adj, uncertainties=u)
        self.assertEqual(h_prime.shape, (4, 32))  # 16 * 2 heads
        self.assertEqual(attn.shape, (4, 4))
        # Softmax rows should sum approximately to 1
        row_sums = attn.sum(dim=-1).numpy()
        np.testing.assert_allclose(row_sums, [1.0, 1.0, 1.0, 1.0], atol=1e-3)

    def test_lstm_predictor_mc_dropout(self):
        predictor = TrafficPredictor(input_dim=8, hidden_dim=32, forecast_horizon=5)
        x = torch.randn(2, 10, 8)
        pred = predictor(x)
        self.assertEqual(pred.shape, (2, 5))

        mc_res = predictor.predict_with_mc_dropout(x, num_samples=10)
        self.assertEqual(mc_res["mean"].shape, (2, 5))
        self.assertEqual(mc_res["std"].shape, (2, 5))
        self.assertTrue(np.all(mc_res["ci_upper"] >= mc_res["ci_lower"]))

    def test_uncertainty_estimator(self):
        estimator = UncertaintyEstimator(history_len=8)
        for q in [5, 6, 5, 25, 3, 28, 4]:  # volatile queue readings
            estimator.record_queues(0, float(q))
        u = estimator.combine_uncertainties(0, lstm_uncertainty_std=2.5, policy_entropy=0.6)
        self.assertGreater(u, 0.2)
        self.assertLessEqual(u, 1.0)

        # Conservative override test
        adapted_act, overridden = estimator.get_conservative_action_override(
            node_id=0,
            nominal_action=1,
            uncertainty=0.8,
            phase_time=6.0
        )
        self.assertEqual(adapted_act, 0)
        self.assertTrue(overridden)

    def test_mappo_policy(self):
        policy = MAPPOPolicy(obs_dim=19, action_dim=2, num_agents=4)
        obs = torch.randn(4, 19)
        adj = torch.eye(4)
        u = torch.tensor([0.1, 0.1, 0.1, 0.1])

        actions, log_probs, entropies, attn = policy.act(obs, adj, uncertainties=u)
        self.assertEqual(actions.shape, (4,))
        self.assertEqual(log_probs.shape, (4,))
        self.assertEqual(entropies.shape, (4,))
        self.assertEqual(attn.shape, (4, 4))


class TestFourControllersComparison(unittest.TestCase):
    def setUp(self):
        self.env = MultiAgentTrafficEnv(dt=1.0, seed=42)
        self.policy_mgr = PolicyManager()

    def test_all_controllers_produce_valid_actions(self):
        obs = self.env.reset()
        adj = self.env.sim.network.adj_matrix
        policies = [
            "Fixed-Time Control",
            "Independent RL (IPPO)",
            "Standard MAPPO",
            "Uncertainty-Aware GAT-MAPPO"
        ]

        for p in policies:
            self.policy_mgr.set_active_policy(p)
            actions, attn, meta = self.policy_mgr.compute_step_actions(
                obs=obs,
                adj=adj,
                env_sim=self.env.sim
            )
            self.assertEqual(len(actions), 4)
            for nid in range(4):
                self.assertIn(actions[nid], [0, 1])
            self.assertEqual(attn.shape, (4, 4))

    def test_benchmark_metrics_calculation(self):
        summary = run_benchmark_trial("Fixed-Time Control", scenario="nominal", sim_steps=10)
        self.assertIn("avg_waiting_time_s", summary)
        self.assertIn("avg_travel_time_s", summary)
        self.assertIn("mean_queue_length", summary)
        self.assertIn("throughput_veh_per_min", summary)
        self.assertIn("spillback_frequency", summary)
        self.assertIn("recovery_time_s", summary)
        self.assertIn("communication_overhead_kb", summary)


class TestDatasetManager(unittest.TestCase):
    def setUp(self):
        from simulation.dataset_manager import DatasetManager
        self.mgr = DatasetManager(data_dir="data")

    def test_load_sample_dataset(self):
        self.assertTrue(self.mgr.dataset_loaded)
        preview = self.mgr.get_preview(num_rows=5)
        self.assertTrue(preview["dataset_loaded"])
        self.assertGreater(preview["total_rows"], 100)
        self.assertIn("columns", preview)

    def test_missing_value_cleaning(self):
        res = self.mgr.handle_missing_values(strategy="forward_fill")
        self.assertEqual(res["status"], "success")
        self.assertEqual(res["remaining_missing"], 0)

    def test_train_test_split(self):
        self.mgr.handle_missing_values(strategy="forward_fill")
        res = self.mgr.perform_train_test_split(train_ratio=0.75)
        self.assertEqual(res["status"], "success")
        self.assertGreater(res["train_samples"], 0)
        self.assertGreater(res["test_samples"], 0)

    def test_statistics(self):
        self.mgr.handle_missing_values(strategy="forward_fill")
        stats = self.mgr.get_statistics()
        self.assertEqual(stats["status"], "success")
        self.assertIn("column_statistics", stats)
        self.assertIn("flow_rate_vph", stats["column_statistics"])


if __name__ == "__main__":
    unittest.main()
