"""
Multi-Agent Traffic Signal Control Environment.
Gymnasium-compatible multi-agent environment providing decentralized observations,
downstream capacity constraints, cooperative reward structures, and perturbation hooks.
"""

from typing import Dict, Tuple, List, Any, Optional
import numpy as np
from simulation.micro_engine import MicroTrafficSim


class MultiAgentTrafficEnv:
    def __init__(self, dt: float = 1.0, seed: int = 42):
        self.dt = dt
        self.num_agents = 4
        self.sim = MicroTrafficSim(dt=dt, seed=seed)
        
        # Observation dimension: 19 features per intersection agent
        self.obs_dim = 19
        # Discrete action space: 0 = Keep phase, 1 = Switch phase
        self.action_dim = 2

        # Reward weights
        self.w_queue = 1.0
        self.w_wait = 0.15
        self.w_spillback = 40.0
        self.w_switch = 1.0
        self.w_uncertainty = 5.0

        # Epistemic / detector uncertainty tracking per agent
        self.agent_uncertainties = np.zeros(self.num_agents, dtype=np.float32)
        # Predicted queue growths (from LSTM)
        self.predicted_queue_growths = np.zeros((self.num_agents, 2), dtype=np.float32)

    def reset(self, seed: Optional[int] = None) -> np.ndarray:
        """Resets the environment and returns observations for all agents (4, 19)."""
        self.sim.reset(seed=seed)
        self.agent_uncertainties.fill(0.0)
        self.predicted_queue_growths.fill(0.0)
        return self._get_all_observations()

    def set_uncertainty_estimates(self, uncertainties: np.ndarray):
        """Allows uncertainty module / MC Dropout to feed uncertainty into agent observation."""
        self.agent_uncertainties = np.clip(uncertainties, 0.0, 1.0)

    def set_predicted_growths(self, growths: np.ndarray):
        """Allows LSTM predictor to feed anticipated queue growth into observations."""
        self.predicted_queue_growths = np.clip(growths, -10.0, 10.0)

    def _get_agent_observation(self, node_id: int) -> np.ndarray:
        """
        Builds 19-dimensional feature vector for intersection node_id:
        - 4 dims: Inbound Queues (N, S, E, W) normalized by link capacity
        - 4 dims: Mean Waiting Times (N, S, E, W) normalized
        - 4 dims: Current Phase one-hot (0: NS_G, 1: NS_Y, 2: EW_G, 3: EW_Y)
        - 1 dim: Phase elapsed time / 60.0
        - 2 dims: Downstream Link Occupancy ratios (internal outbound links)
        - 1 dim: Intersection Pressure (inflow queue sum - outflow queue sum)
        - 1 dim: Local Uncertainty metric
        - 2 dims: Predicted short-term queue growth (NS corridor, EW corridor)
        """
        obs = np.zeros(self.obs_dim, dtype=np.float32)

        # 1. Inbound Queues
        queues = self.sim.get_noisy_queues(node_id)
        obs[0] = queues['N'] / 25.0
        obs[1] = queues['S'] / 25.0
        obs[2] = queues['E'] / 25.0
        obs[3] = queues['W'] / 25.0

        # 2. Mean Waiting Times
        inbound_links = self.sim.network.nodes[node_id].inbound_links
        for idx, dir_key in enumerate(['N', 'S', 'E', 'W']):
            link_id = inbound_links[dir_key]
            vehs = [v for v in self.sim.vehicles.values() if v.current_link == link_id]
            wait_val = np.mean([v.waiting_time for v in vehs]) if vehs else 0.0
            obs[4 + idx] = min(1.0, wait_val / 60.0)

        # 3. Phase One-Hot
        current_phase = self.sim.phases[node_id]
        obs[8 + current_phase] = 1.0

        # 4. Phase elapsed duration
        obs[12] = min(1.0, self.sim.phase_times[node_id] / 60.0)

        # 5. Downstream Occupancies (critical for spillback prevention)
        outbound_links = self.sim.network.nodes[node_id].outbound_links
        occupancies = self.sim.get_link_occupancies()
        # Horizontal and Vertical internal exits
        horiz_key = 'E' if node_id in [0, 2] else 'W'
        vert_key = 'S' if node_id in [0, 1] else 'N'
        h_link = outbound_links.get(horiz_key, '')
        v_link = outbound_links.get(vert_key, '')

        obs[13] = occupancies.get(h_link, 0.0)
        obs[14] = occupancies.get(v_link, 0.0)

        # 6. Intersection Pressure (Total Inflow queue minus downstream occupancies)
        in_sum = sum(queues.values())
        out_sum = (obs[13] + obs[14]) * 28.0
        obs[15] = np.clip((in_sum - out_sum) / 30.0, -1.0, 1.0)

        # 7. Local Uncertainty
        obs[16] = float(self.agent_uncertainties[node_id])

        # 8. Predicted queue growths
        obs[17] = float(self.predicted_queue_growths[node_id, 0])
        obs[18] = float(self.predicted_queue_growths[node_id, 1])

        return obs

    def _get_all_observations(self) -> np.ndarray:
        obs_list = [self._get_agent_observation(i) for i in range(self.num_agents)]
        return np.array(obs_list, dtype=np.float32)

    def _compute_rewards(self, actions: Dict[int, int]) -> Tuple[np.ndarray, float]:
        """
        Calculates local and cooperative multi-agent rewards with downstream capacity penalty:
        R_i = - [ Queue_i + 0.15*Wait_i + SpillbackPenalty_i + SwitchCost + UncertaintyRisk ]
        """
        rewards = np.zeros(self.num_agents, dtype=np.float32)
        occupancies = self.sim.get_link_occupancies()

        for i in range(self.num_agents):
            q_dict = self.sim.get_intersection_queues(i)
            tot_q = sum(q_dict.values())

            # Mean wait time around intersection
            inbound = self.sim.network.nodes[i].inbound_links
            waits = []
            for lid in inbound.values():
                vehs = [v for v in self.sim.vehicles.values() if v.current_link == lid]
                waits.extend([v.waiting_time for v in vehs])
            mean_wait = np.mean(waits) if waits else 0.0

            # Downstream Spillback Penalty: Quadratic penalty when downstream occupancy > 75%
            spillback_pen = 0.0
            outbound = self.sim.network.nodes[i].outbound_links
            for lid in outbound.values():
                link = self.sim.network.links.get(lid)
                if link and link.is_internal:
                    occ = occupancies.get(lid, 0.0)
                    if occ > 0.75:
                        spillback_pen += (occ - 0.75) ** 2

            # Switching penalty to discourage rapid oscillation
            switch_pen = self.w_switch if actions.get(i, 0) == 1 else 0.0

            # Uncertainty-awareness risk penalty: Penalize risky phase transitions under high uncertainty
            unc_pen = self.w_uncertainty * self.agent_uncertainties[i] if actions.get(i, 0) == 1 else 0.0

            # Ambulance Delay penalty: Heavy weight (10x) to enforce emergency priority
            amb_delay = 0.0
            for lid in inbound.values():
                for v in self.sim.vehicles.values():
                    if v.current_link == lid and v.is_ambulance:
                        amb_delay += v.ambulance_delay

            local_r = -(
                self.w_queue * tot_q +
                self.w_wait * mean_wait +
                10.0 * amb_delay +
                self.w_spillback * spillback_pen +
                switch_pen +
                unc_pen
            )
            rewards[i] = local_r

        # Cooperative mixing: 60% local, 40% team global
        global_r = float(np.mean(rewards))
        mixed_rewards = 0.6 * rewards + 0.4 * global_r
        return mixed_rewards, global_r

    def step(self, actions: Dict[int, int]) -> Tuple[np.ndarray, np.ndarray, bool, Dict[str, Any]]:
        """
        Applies discrete actions across all 4 intersections, advances simulation,
        and returns (observations, rewards, done, info).
        """
        self.sim.step(actions)
        obs = self._get_all_observations()
        rewards, global_r = self._compute_rewards(actions)
        done = False  # Continuous traffic control task

        info = {
            'sim_time': self.sim.sim_time,
            'global_reward': global_r,
            'spillback_count': self.sim.spillback_events_count,
            'active_vehicles': len(self.sim.vehicles),
            'completed_vehicles': len(self.sim.completed_vehicles),
            'avg_wait_time': np.mean([v.waiting_time for v in self.sim.vehicles.values()]) if self.sim.vehicles else 0.0
        }

        return obs, rewards, done, info
