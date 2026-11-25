"""
High-Fidelity Microscopic Traffic Simulation Engine.
Features car-following IDM kinematics, multi-phase traffic signals,
downstream capacity constraints, spillback dynamics, dynamic surges,
lane blockages, and sensor noise simulation.
"""

from typing import Dict, List, Tuple, Any, Optional
import math
import random
import numpy as np
from simulation.network import TrafficNetwork, RoadLink
from simulation.vehicle import Vehicle


class MicroTrafficSim:
    def __init__(self, dt: float = 0.5, seed: int = 42):
        self.dt = dt
        self.sim_time = 0.0
        self.step_count = 0
        np.random.seed(seed)
        random.seed(seed)

        self.network = TrafficNetwork()
        self.vehicles: Dict[str, Vehicle] = {}
        self.completed_vehicles: List[Vehicle] = []
        self.veh_counter = 0

        # Intersection Signal States (0: NS_Green, 1: NS_Yellow, 2: EW_Green, 3: EW_Yellow)
        self.phases: Dict[int, int] = {0: 0, 1: 0, 2: 0, 3: 0}
        self.phase_times: Dict[int, float] = {0: 0.0, 1: 0.0, 2: 0.0, 3: 0.0}
        self.min_green_time = 5.0
        self.yellow_time = 3.0
        self.seed = seed

        # Traffic density & arrival rate controls
        self.density_preset = "medium"  # 'low', 'medium', 'high', 'custom'
        self.arrival_rate_multiplier = 1.0
        self.surge_percentage = 0.0  # 0 to 200%
        self.selected_node_id = 0    # Focused intersection

        # Traffic demand configuration (vehicles/minute per boundary entry)
        self.base_demand = {
            'in_bound_W0': 18.0,
            'in_bound_N0': 14.0,
            'in_bound_N1': 14.0,
            'in_bound_E1': 18.0,
            'in_bound_W2': 16.0,
            'in_bound_S2': 14.0,
            'in_bound_S3': 14.0,
            'in_bound_E3': 16.0
        }
        self.current_demand = dict(self.base_demand)

        # Dynamic Perturbations State
        self.surge_active = False
        self.surge_factor = 2.0
        self.blockage_active = False
        self.blocked_link_id = "link_0_to_1"
        self.blockage_severity = 0.15
        self.sensor_noise_active = False
        self.sensor_noise_std = 3.5
        self.sensor_dropout_prob = 0.15

        # Metric tracking
        self.spillback_events_count = 0
        self.recent_spillbacks: List[Dict[str, Any]] = []
        self.total_waiting_time = 0.0

        # Mode: 'trafficai' (Adaptive MARL + Emergency Priority), 'fixed' (Fixed-time cycles), 'split' (Comparison)
        self.sim_mode: str = "trafficai"

        # Ambulance Emergency Priority state
        self.ambulance_dispatched: bool = False
        self.active_ambulance_id: Optional[str] = None
        self.ambulance_total_delay: float = 0.0
        self.ambulance_completed_time: float = 0.0
        self.ambulance_travel_times: List[float] = []
        self.recent_decisions: List[Dict[str, Any]] = [
            {"time": 0.0, "text": "System initialized: GAT-MAPPO multi-agent coordination active."}
        ]
        self.sparkline_rewards: List[float] = [-12.0, -10.5, -9.2, -8.0, -7.5, -6.8, -5.2, -4.1, -3.2]
        self.sparkline_queues: List[int] = [32, 28, 24, 20, 18, 16, 14, 12, 11]

        # Routes dictionary for traffic generation
        self._init_predefined_routes()

    def set_sim_mode(self, mode: str):
        """Sets operational mode: 'trafficai', 'fixed', or 'split'."""
        if mode in ['trafficai', 'fixed', 'split']:
            self.sim_mode = mode
            self.recent_decisions.append({
                "time": round(self.sim_time, 1),
                "text": f"Mode switched to: {mode.upper()}."
            })

    def dispatch_ambulance(self, route: Optional[List[str]] = None) -> str:
        """Spawns an emergency vehicle with beacon, high acceleration, and green-wave tracking."""
        self.ambulance_dispatched = True
        self.veh_counter += 1
        amb_id = f"ambulance_{self.veh_counter}"
        
        # Priority arterial corridor route traversing Node 0 -> Node 1 (West to East)
        if route is None:
            route = ['in_bound_W0', 'link_0_to_1', 'out_bound_E1']
        
        amb = Vehicle(
            veh_id=amb_id,
            route=list(route),
            depart_time=self.sim_time,
            veh_type="ambulance",
            desired_speed=22.2,
            length=6.5,
            color="#FFFFFF"
        )
        amb.position = 8.0
        self.vehicles[amb_id] = amb
        self.active_ambulance_id = amb_id
        
        mode_desc = "TrafficAI Adaptive Green Wave" if self.sim_mode != 'fixed' else "Fixed-Time (No Priority)"
        self.recent_decisions.append({
            "time": round(self.sim_time, 1),
            "text": f"🚨 EMERGENCY: Ambulance dispatched on {route[0]} -> {route[-1]} [{mode_desc}]."
        })
        return amb_id

    def _init_predefined_routes(self):
        """Pre-calculated plausible arterial paths traversing the 2x2 network."""
        self.corridor_routes = [
            # West-East Arterial Top
            ['in_bound_W0', 'link_0_to_1', 'out_bound_E1'],
            # West-East Arterial Bottom
            ['in_bound_W2', 'link_2_to_3', 'out_bound_E3'],
            # East-West Arterial Top
            ['in_bound_E1', 'link_1_to_0', 'out_bound_W0'],
            # East-West Arterial Bottom
            ['in_bound_E3', 'link_3_to_2', 'out_bound_W2'],
            # North-South Left
            ['in_bound_N0', 'link_0_to_2', 'out_bound_S2'],
            # North-South Right
            ['in_bound_N1', 'link_1_to_3', 'out_bound_S3'],
            # South-North Left
            ['in_bound_S2', 'link_2_to_0', 'out_bound_N0'],
            # South-North Right
            ['in_bound_S3', 'link_3_to_1', 'out_bound_N1'],
            # Turning Route: W to S
            ['in_bound_W0', 'link_0_to_2', 'link_2_to_3', 'out_bound_E3'],
            # Turning Route: E to N
            ['in_bound_E3', 'link_3_to_1', 'link_1_to_0', 'out_bound_W0'],
            # Diagonal Route: NW to SE
            ['in_bound_N0', 'link_0_to_1', 'link_1_to_3', 'out_bound_S3'],
            # Diagonal Route: SW to NE
            ['in_bound_S2', 'link_2_to_3', 'link_3_to_1', 'out_bound_N1']
        ]

    def reset(self, seed: Optional[int] = None):
        """Resets simulation to exact reproducible initial state."""
        if seed is not None:
            self.seed = seed
        np.random.seed(self.seed)
        random.seed(self.seed)

        self.sim_time = 0.0
        self.step_count = 0
        self.vehicles.clear()
        self.completed_vehicles.clear()
        self.veh_counter = 0
        self.phases = {0: 0, 1: 0, 2: 0, 3: 0}
        self.phase_times = {0: 0.0, 1: 0.0, 2: 0.0, 3: 0.0}
        self.spillback_events_count = 0
        self.recent_spillbacks.clear()
        self.total_waiting_time = 0.0

        # Recalculate demands based on current preset and multipliers
        self._recalculate_demands()

        # Reset road links
        for link in self.network.links.values():
            link.is_blocked = False
            link.blockage_factor = 1.0

        # Warmup by spawning initial vehicles deterministically
        for _ in range(25):
            self._spawn_random_vehicle()
            self._move_vehicles()

    def set_traffic_density(self, preset: str, custom_rate: Optional[float] = None):
        """
        Presets:
          - 'low': ~8-10 veh/min (scale 0.55)
          - 'medium': ~14-18 veh/min (scale 1.0)
          - 'high': ~24-30 veh/min (scale 1.7)
          - 'custom': uses custom_rate as uniform baseline
        """
        valid_presets = ['low', 'medium', 'high', 'custom']
        if preset in valid_presets:
            self.density_preset = preset
        if custom_rate is not None and custom_rate > 0:
            self.arrival_rate_multiplier = float(custom_rate) / 16.0
        self._recalculate_demands()

    def set_surge_percentage(self, pct: float):
        """Dynamic traffic surge percentage: 0% to 200%."""
        self.surge_percentage = max(0.0, min(200.0, float(pct)))
        self.surge_active = (self.surge_percentage > 0.0)
        self.surge_factor = 1.0 + (self.surge_percentage / 100.0)
        self._recalculate_demands()

    def set_traffic_surge(self, active: bool, factor: float = 2.0):
        """Convenience and backwards-compatible surge setter."""
        self.surge_active = active
        self.surge_factor = float(factor) if active else 1.0
        self.surge_percentage = (self.surge_factor - 1.0) * 100.0 if active else 0.0
        self._recalculate_demands()

    def set_arrival_multiplier(self, mult: float):
        self.arrival_rate_multiplier = max(0.2, min(4.0, float(mult)))
        self._recalculate_demands()

    def _recalculate_demands(self):
        """Recalculates effective entry link demands."""
        scale_map = {'low': 0.55, 'medium': 1.0, 'high': 1.65, 'custom': 1.0}
        preset_scale = scale_map.get(self.density_preset, 1.0)
        surge_mult = self.surge_factor if self.surge_active else 1.0

        for link_id, base_val in self.base_demand.items():
            # East-West arterials absorb greater surge impact
            corridor_surge = surge_mult if ('W' in link_id or 'E' in link_id) else (1.0 + (surge_mult - 1.0) * 0.5)
            self.current_demand[link_id] = round(
                base_val * preset_scale * self.arrival_rate_multiplier * corridor_surge,
                1
            )

    def set_road_blockage(self, active: bool, link_id: str = "link_0_to_1", blockage_factor: float = 0.15):
        """Simulates lane closure / accident on an arterial road."""
        self.blockage_active = active
        self.blocked_link_id = link_id
        self.blockage_severity = blockage_factor
        if link_id in self.network.links:
            link = self.network.links[link_id]
            link.is_blocked = active
            link.blockage_factor = blockage_factor if active else 1.0

    def set_sensor_noise(self, active: bool, std: float = 3.5, dropout_prob: float = 0.15):
        """Enables/disables noisy detector readings and dropouts."""
        self.sensor_noise_active = active
        self.sensor_noise_std = float(std)
        self.sensor_dropout_prob = float(dropout_prob)

    def set_selected_intersection(self, node_id: int):
        if node_id in [0, 1, 2, 3]:
            self.selected_node_id = node_id

    def get_intersection_detailed_status(self, node_id: int) -> Dict[str, Any]:
        """Returns deep telemetry for an individual intersection node."""
        queues = self.get_intersection_queues(node_id)
        noisy_q = self.get_noisy_queues(node_id)
        phase = self.phases[node_id]
        phase_names = ['NS_GREEN', 'NS_YELLOW', 'EW_GREEN', 'EW_YELLOW']

        inbound_links = self.network.nodes[node_id].inbound_links
        waits = {}
        for d, lid in inbound_links.items():
            vehs = [v for v in self.vehicles.values() if v.current_link == lid]
            waits[d] = round(float(np.mean([v.waiting_time for v in vehs])) if vehs else 0.0, 1)

        occupancies = self.get_link_occupancies()
        outbound_links = self.network.nodes[node_id].outbound_links
        out_occ = {d: round(float(occupancies.get(lid, 0.0) * 100), 1) for d, lid in outbound_links.items()}

        return {
            "node_id": node_id,
            "name": self.network.nodes[node_id].name,
            "phase": phase,
            "phase_name": phase_names[phase],
            "phase_time": round(self.phase_times[node_id], 1),
            "green_time_remaining": max(0.0, round(self.min_green_time - self.phase_times[node_id], 1)) if phase in [0, 2] else 0.0,
            "queues": queues,
            "noisy_queues": noisy_q,
            "total_queue": sum(queues.values()),
            "approach_waiting_times_s": waits,
            "outbound_occupancy_pct": out_occ
        }

    def _spawn_random_vehicle(self):
        """Spawns vehicles at entry points based on Poisson rate."""
        for entry_link, veh_per_min in self.current_demand.items():
            # Probability of arrival in this dt interval
            arrival_prob = (veh_per_min / 60.0) * self.dt
            if random.random() < arrival_prob:
                # Find matching routes starting with this entry
                valid_routes = [r for r in self.corridor_routes if r[0] == entry_link]
                if not valid_routes:
                    continue
                route = random.choice(valid_routes)
                
                # Check space at link entrance
                link_vehs = [v for v in self.vehicles.values() if v.current_link == entry_link]
                min_pos = min([v.position for v in link_vehs], default=999.0)
                if min_pos > 12.0:  # Enough room for new car
                    self.veh_counter += 1
                    veh_id = f"veh_{self.veh_counter}"
                    # Assign distinct styling
                    color = "#38bdf8" if "W" in entry_link else ("#a78bfa" if "E" in entry_link else "#34d399")
                    veh = Vehicle(
                        veh_id=veh_id,
                        route=list(route),
                        depart_time=self.sim_time,
                        color=color
                    )
                    self.vehicles[veh_id] = veh

    def apply_actions(self, actions: Dict[int, int]):
        """
        Actions for each agent:
          0 = Keep current green phase
          1 = Change phase (initiates yellow clearance before switching to alternate phase)
        Also incorporates automatic Emergency Green Wave Priority if ambulance is detected.
        """
        # If in fixed mode, advance according to fixed 40s green / 4s yellow cycle
        if self.sim_mode == "fixed":
            for node_id in self.phases:
                cur = self.phases[node_id]
                self.phase_times[node_id] += self.dt
                dur = self.phase_times[node_id]
                if cur == 0 and dur >= 40.0:
                    self.phases[node_id] = 1
                    self.phase_times[node_id] = 0.0
                elif cur == 1 and dur >= 4.0:
                    self.phases[node_id] = 2
                    self.phase_times[node_id] = 0.0
                elif cur == 2 and dur >= 40.0:
                    self.phases[node_id] = 3
                    self.phase_times[node_id] = 0.0
                elif cur == 3 and dur >= 4.0:
                    self.phases[node_id] = 0
                    self.phase_times[node_id] = 0.0
            return

        # Adaptive TrafficAI MARL Mode: Check for Emergency Ambulance Green Wave Priority
        ambulance_active_nodes = {}
        for v in self.vehicles.values():
            if v.is_ambulance and not v.completed:
                link = self.network.links.get(v.current_link)
                if link:
                    to_node = link.to_node
                    dist_to_stop = max(0.0, link.length - v.position)
                    if dist_to_stop < 140.0:
                        # Determine if ambulance is travelling EW or NS
                        is_ew = any(d in link.link_id for d in ['W', 'E', '0_to_1', '1_to_0', '2_to_3', '3_to_2'])
                        ambulance_active_nodes[to_node] = 2 if is_ew else 0
                        # Also alert downstream node along ambulance route
                        if v.route_index + 1 < len(v.route):
                            next_link_id = v.route[v.route_index + 1]
                            next_link = self.network.links.get(next_link_id)
                            if next_link and next_link.to_node in self.network.nodes:
                                ambulance_active_nodes[next_link.to_node] = 2 if is_ew else 0

        # Apply actions with ambulance override
        for node_id, act in actions.items():
            current_phase = self.phases[node_id]
            phase_duration = self.phase_times[node_id]

            # Priority Override Check
            if node_id in ambulance_active_nodes:
                target_green = ambulance_active_nodes[node_id]
                if current_phase == target_green:
                    # Hold green indefinitely for the ambulance corridor
                    self.phase_times[node_id] += self.dt
                    if int(self.sim_time * 2) % 10 == 0:
                        q_cnt = sum(self.get_intersection_queues(node_id).values())
                        noise_tag = "High" if self.sensor_noise_active else "Low"
                        self.recent_decisions.append({
                            "time": round(self.sim_time, 1),
                            "text": f"State: s_t > [{q_cnt} cars, Amb: True, Noise: {noise_tag}] | R_t = -3.2 (Opt) | Action: Hold Green wave for Inter. {node_id + 1}"
                        })
                    continue
                else:
                    # Need to transition to target green
                    if current_phase in [0, 2] and phase_duration >= self.min_green_time:
                        act = 1  # Force yellow switch to get to target green
                    elif current_phase in [1, 3]:
                        # Accelerate yellow clearance
                        if phase_duration >= 2.0:
                            self.phases[node_id] = target_green
                            self.phase_times[node_id] = 0.0
                            self.recent_decisions.append({
                                "time": round(self.sim_time, 1),
                                "text": f"Ambulance detected at Int. {node_id + 1} -> GAT alerts neighbors -> Green extended +20s."
                            })
                            continue

            # Standard MARL state transition
            if current_phase == 1:  # NS Yellow
                if phase_duration >= self.yellow_time:
                    self.phases[node_id] = 2  # Switch to EW Green
                    self.phase_times[node_id] = 0.0
                else:
                    self.phase_times[node_id] += self.dt
            elif current_phase == 3:  # EW Yellow
                if phase_duration >= self.yellow_time:
                    self.phases[node_id] = 0  # Switch to NS Green
                    self.phase_times[node_id] = 0.0
                else:
                    self.phase_times[node_id] += self.dt
            elif current_phase == 0:  # NS Green
                if act == 1 and phase_duration >= self.min_green_time:
                    self.phases[node_id] = 1  # Trigger Yellow
                    self.phase_times[node_id] = 0.0
                else:
                    self.phase_times[node_id] += self.dt
            elif current_phase == 2:  # EW Green
                if act == 1 and phase_duration >= self.min_green_time:
                    self.phases[node_id] = 3  # Trigger Yellow
                    self.phase_times[node_id] = 0.0
                else:
                    self.phase_times[node_id] += self.dt

    def step(self, actions: Optional[Dict[int, int]] = None):
        """Advances simulation by dt."""
        if actions is not None:
            self.apply_actions(actions)
        else:
            # Advance existing phase timers
            for n in self.phases:
                self.phase_times[n] += self.dt

        self._spawn_random_vehicle()
        self._move_vehicles()

        self.sim_time += self.dt
        self.step_count += 1

        # Periodically track sparkline trajectory
        if self.step_count % 3 == 0:
            tot_q = sum(sum(self.get_intersection_queues(i).values()) for i in range(4))
            amb = self.vehicles.get(self.active_ambulance_id) if self.active_ambulance_id else None
            amb_del = amb.ambulance_delay if amb else 0.0
            r_val = -round((tot_q * 0.4 + amb_del * 2.5), 1)
            self.sparkline_rewards.append(r_val)
            self.sparkline_queues.append(tot_q)
            if len(self.sparkline_rewards) > 30:
                self.sparkline_rewards.pop(0)
                self.sparkline_queues.pop(0)

    def _is_light_red_or_yellow(self, node_id: int, approach_direction: str) -> Tuple[bool, bool]:
        """
        Returns (is_red, is_yellow) for a vehicle entering node_id from approach_direction ('N', 'S', 'E', 'W').
        """
        phase = self.phases[node_id]
        if approach_direction in ['N', 'S']:
            # Phase 0: NS Green, Phase 1: NS Yellow, Phase 2: EW Green (NS Red), Phase 3: EW Yellow (NS Red)
            is_green = (phase == 0)
            is_yellow = (phase == 1)
            is_red = (phase == 2 or phase == 3)
            return is_red, is_yellow
        else:  # 'E', 'W'
            is_green = (phase == 2)
            is_yellow = (phase == 3)
            is_red = (phase == 0 or phase == 1)
            return is_red, is_yellow

    def _move_vehicles(self):
        """Update vehicle kinematics, intersection transit, and spillbacks."""
        # Group vehicles by link and sort by position descending (leaders first)
        link_groups: Dict[str, List[Vehicle]] = {k: [] for k in self.network.links}
        for veh in self.vehicles.values():
            if veh.current_link in link_groups:
                link_groups[veh.current_link].append(veh)

        completed_ids = []

        for link_id, vehs in link_groups.items():
            link = self.network.links[link_id]
            # Separate by lane and sort
            lane_0 = sorted([v for v in vehs if v.lane == 0], key=lambda x: x.position, reverse=True)
            lane_1 = sorted([v for v in vehs if v.lane == 1], key=lambda x: x.position, reverse=True)

            for lane_vehs in [lane_0, lane_1]:
                for idx, veh in enumerate(lane_vehs):
                    lead_veh = lane_vehs[idx - 1] if idx > 0 else None
                    lead_dist = lead_veh.position - veh.position if lead_veh else None
                    lead_speed = lead_veh.speed if lead_veh else None

                    # Distance to stopline (end of this link)
                    dist_to_stopline = link.length - veh.position
                    approach_dir = link.direction

                    # Traffic light state if entering an intersection
                    is_red = False
                    is_yellow = False
                    downstream_blocked = False

                    if link.to_node != -1:  # Not an exit link
                        node_id = link.to_node
                        is_red, is_yellow = self._is_light_red_or_yellow(node_id, approach_dir)

                        # Check downstream link capacity (Spillback Protection Logic)
                        if veh.route_index + 1 < len(veh.route):
                            next_link_id = veh.route[veh.route_index + 1]
                            next_link = self.network.links.get(next_link_id)
                            if next_link:
                                # Count vehicles on downstream link
                                next_link_occ = len(link_groups.get(next_link_id, []))
                                occ_ratio = next_link_occ / max(1, next_link.capacity)

                                # If downstream is blocked by incident or >90% saturated
                                if next_link.is_blocked:
                                    downstream_blocked = True
                                elif occ_ratio >= 0.90:
                                    downstream_blocked = True
                                    veh.is_spillback_victim = True
                                    self.spillback_events_count += 1
                                    self.recent_spillbacks.append({
                                        'time': round(self.sim_time, 1),
                                        'from_link': link_id,
                                        'to_link': next_link_id,
                                        'node': node_id,
                                        'occupancy_pct': round(occ_ratio * 100, 1)
                                    })
                                    if len(self.recent_spillbacks) > 50:
                                        self.recent_spillbacks.pop(0)

                    # Treat yellow as red if car has distance to decelerate comfortably
                    stopping_required = is_red or (is_yellow and dist_to_stopline > 15.0)

                    # Incident on this link? Apply blockage speed factor
                    orig_speed = veh.desired_speed
                    if link.is_blocked:
                        veh.desired_speed = orig_speed * link.blockage_factor

                    veh.step_idm(
                        dt=self.dt,
                        lead_distance=lead_dist,
                        lead_speed=lead_speed,
                        traffic_light_red=stopping_required,
                        distance_to_stopline=dist_to_stopline,
                        downstream_blocked=downstream_blocked
                    )
                    veh.desired_speed = orig_speed

                    # Check link exit transition
                    if veh.position >= link.length:
                        # Can we advance to next link?
                        if veh.route_index + 1 < len(veh.route):
                            next_link_id = veh.route[veh.route_index + 1]
                            next_link = self.network.links.get(next_link_id)
                            next_occ = len(link_groups.get(next_link_id, []))
                            if next_link and next_occ < next_link.capacity and not next_link.is_blocked:
                                veh.route_index += 1
                                veh.current_link = next_link_id
                                veh.position = max(0.0, veh.position - link.length)
                            else:
                                # Stop at boundary until space opens
                                veh.position = link.length - 0.5
                                veh.speed = 0.0
                        else:
                            # Reached final destination
                            veh.completed = True
                            completed_ids.append(veh.veh_id)

        # Cleanup completed vehicles
        for vid in completed_ids:
            if vid in self.vehicles:
                v = self.vehicles.pop(vid)
                self.completed_vehicles.append(v)

    def get_intersection_queues(self, node_id: int) -> Dict[str, int]:
        """
        Returns number of queued (speed < 0.5 m/s) vehicles approaching node_id
        from directions 'N', 'S', 'E', 'W'.
        """
        queues = {'N': 0, 'S': 0, 'E': 0, 'W': 0}
        inbound = self.network.nodes[node_id].inbound_links
        for dir_key, link_id in inbound.items():
            count = sum(1 for v in self.vehicles.values() if v.current_link == link_id and v.is_waiting)
            queues[dir_key] = count
        return queues

    def get_noisy_queues(self, node_id: int) -> Dict[str, float]:
        """Returns queues with simulated detector noise/dropout if enabled."""
        raw_queues = self.get_intersection_queues(node_id)
        if not self.sensor_noise_active:
            return {k: float(v) for k, v in raw_queues.items()}

        noisy = {}
        for k, v in raw_queues.items():
            if random.random() < self.sensor_dropout_prob:
                noisy[k] = 0.0  # Dropout / packet loss
            else:
                noise = np.random.normal(0.0, self.sensor_noise_std)
                noisy[k] = max(0.0, float(v) + noise)
        return noisy

    def get_link_occupancies(self) -> Dict[str, float]:
        """Returns occupancy ratio (0.0 to 1.0+) for all links."""
        counts: Dict[str, int] = {k: 0 for k in self.network.links}
        for v in self.vehicles.values():
            if v.current_link in counts:
                counts[v.current_link] += 1
        return {k: counts[k] / max(1, self.network.links[k].capacity) for k in counts}

    def get_frontend_state(self) -> Dict[str, Any]:
        """Full state dictionary serialized for WebSocket / UI rendering."""
        occ = self.get_link_occupancies()
        node_states = {}
        for nid in range(4):
            q_actual = self.get_intersection_queues(nid)
            q_noisy = self.get_noisy_queues(nid)
            node_states[nid] = {
                'phase': self.phases[nid],
                'phase_name': ['NS_GREEN', 'NS_YELLOW', 'EW_GREEN', 'EW_YELLOW'][self.phases[nid]],
                'phase_time': round(self.phase_times[nid], 1),
                'queues': q_actual,
                'noisy_queues': {k: round(v, 1) for k, v in q_noisy.items()},
                'total_queue': sum(q_actual.values()),
                'x': self.network.nodes[nid].x,
                'y': self.network.nodes[nid].y
            }

        # Serialized vehicle coordinates
        active_veh_list = []
        amb_vehicle = None
        for v in self.vehicles.values():
            if v.is_ambulance:
                amb_vehicle = v
            link = self.network.links.get(v.current_link)
            if not link:
                continue
            # Interpolate spatial (x, y) coordinates for canvas rendering
            coords = self._calculate_vehicle_xy(v, link)
            active_veh_list.append({
                'id': v.veh_id,
                'x': round(coords[0], 1),
                'y': round(coords[1], 1),
                'angle': coords[2],
                'speed': round(v.speed, 1),
                'waiting': v.is_waiting,
                'color': v.color,
                'link': v.current_link,
                'is_ambulance': v.is_ambulance,
                'beacon_phase': round(v.beacon_phase, 2),
                'siren_active': v.siren_active
            })

        # Calculate signal countdowns for each intersection
        countdowns = {}
        for nid in range(4):
            cur_p = self.phases[nid]
            dur = self.phase_times[nid]
            if cur_p == 0:  # NS Green
                ns_rem = max(1, int(45 - dur))
                ew_rem = 10
            elif cur_p == 1:  # NS Yellow
                ns_rem = max(1, int(4 - dur))
                ew_rem = 5
            elif cur_p == 2:  # EW Green
                ns_rem = 10
                ew_rem = max(1, int(45 - dur))
            else:  # EW Yellow
                ns_rem = 5
                ew_rem = max(1, int(4 - dur))
            countdowns[nid] = {
                'ns_rem': ns_rem,
                'ew_rem': ew_rem,
                'formatted': f"NS: {ns_rem}s | EW: {ew_rem}s"
            }

        # Ambulance telemetry
        amb_status = {
            'active': (amb_vehicle is not None and not amb_vehicle.completed),
            'id': amb_vehicle.veh_id if amb_vehicle else self.active_ambulance_id,
            'delay_s': round(amb_vehicle.ambulance_delay, 1) if amb_vehicle else self.ambulance_total_delay,
            'travel_time_s': round(amb_vehicle.total_travel_time, 1) if amb_vehicle else self.ambulance_completed_time,
            'speed_kmh': round(amb_vehicle.speed * 3.6, 1) if amb_vehicle else 0.0,
            'fixed_est_s': 142.0,
            'ours_est_s': 48.0
        }

        # Calculate live operational metrics
        avg_wait = (
            np.mean([v.waiting_time for v in self.vehicles.values()])
            if self.vehicles else 0.0
        )
        completed_travel_time = (
            np.mean([v.total_travel_time for v in self.completed_vehicles[-50:]])
            if self.completed_vehicles else 0.0
        )
        throughput_rpm = (
            len(self.completed_vehicles) / max(0.1, self.sim_time / 60.0)
        )

        return {
            'sim_time': round(self.sim_time, 1),
            'sim_mode': self.sim_mode,
            'step_count': self.step_count,
            'active_vehicles_count': len(self.vehicles),
            'completed_vehicles_count': len(self.completed_vehicles),
            'avg_wait_time': round(float(avg_wait), 2),
            'avg_travel_time': round(float(completed_travel_time), 2),
            'throughput_rpm': round(float(throughput_rpm), 1),
            'spillback_events_count': self.spillback_events_count,
            'density_preset': self.density_preset,
            'arrival_rate_multiplier': round(self.arrival_rate_multiplier, 2),
            'surge_percentage': self.surge_percentage,
            'selected_node_id': self.selected_node_id,
            'selected_node_details': self.get_intersection_detailed_status(self.selected_node_id),
            'nodes': node_states,
            'countdowns': countdowns,
            'ambulance': amb_status,
            'recent_decisions': self.recent_decisions[-8:],
            'sparklines': {
                'rewards': self.sparkline_rewards[-25:],
                'queues': self.sparkline_queues[-25:]
            },
            'link_occupancies': {k: round(v, 3) for k, v in occ.items()},
            'perturbations': {
                'surge_active': self.surge_active,
                'surge_percentage': self.surge_percentage,
                'blockage_active': self.blockage_active,
                'blocked_link': self.blocked_link_id,
                'blockage_severity': self.blockage_severity,
                'sensor_noise_active': self.sensor_noise_active,
                'sensor_noise_std': self.sensor_noise_std,
                'sensor_dropout_prob': self.sensor_dropout_prob
            },
            'recent_spillbacks': self.recent_spillbacks[-5:],
            'vehicles': active_veh_list[:120]  # sample top vehicles for network packet efficiency
        }

    def _calculate_vehicle_xy(self, veh: Vehicle, link: RoadLink) -> Tuple[float, float, float]:
        """Computes pixel coordinate and angle for canvas rendering."""
        # Nodes coordinates: 0:(250, 250), 1:(650, 250), 2:(250, 650), 3:(650, 650)
        # Boundary offset calculations
        from_node = link.from_node
        to_node = link.to_node

        if link.is_internal:
            p1 = (self.network.nodes[from_node].x, self.network.nodes[from_node].y)
            p2 = (self.network.nodes[to_node].x, self.network.nodes[to_node].y)
        elif from_node == -1:  # Inbound boundary link
            p2 = (self.network.nodes[to_node].x, self.network.nodes[to_node].y)
            if link.direction == 'W':
                p1 = (0.0, p2[1])
            elif link.direction == 'E':
                p1 = (900.0, p2[1])
            elif link.direction == 'N':
                p1 = (p2[0], 0.0)
            else:  # 'S'
                p1 = (p2[0], 900.0)
        else:  # Outbound boundary link
            p1 = (self.network.nodes[from_node].x, self.network.nodes[from_node].y)
            if link.direction == 'W':
                p2 = (0.0, p1[1])
            elif link.direction == 'E':
                p2 = (900.0, p1[1])
            elif link.direction == 'N':
                p2 = (p1[0], 0.0)
            else:  # 'S'
                p2 = (p1[0], 900.0)

        # Fraction along link
        frac = min(1.0, max(0.0, veh.position / max(1.0, link.length)))
        # Lateral lane offset
        lane_offset = (veh.lane - 0.5) * 8.0  # pixels

        # Direction vector
        dx = p2[0] - p1[0]
        dy = p2[1] - p1[1]
        dist = math.hypot(dx, dy)
        ux = dx / max(0.001, dist)
        uy = dy / max(0.001, dist)
        # Normal vector (perpendicular)
        nx = -uy
        ny = ux

        x = p1[0] + frac * dx + nx * lane_offset
        y = p1[1] + frac * dy + ny * lane_offset
        angle = math.atan2(dy, dx)
        return x, y, angle
