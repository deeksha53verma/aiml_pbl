"""
Vehicle dynamics and kinematics with Intelligent Driver Model (IDM) car-following,
intersection signal adherence, and spillback avoidance behavior.
"""

from typing import List, Optional
import math
import numpy as np


class Vehicle:
    def __init__(
        self,
        veh_id: str,
        route: List[str],
        depart_time: float,
        veh_type: str = "car",
        desired_speed: float = 13.89,  # ~50 km/h
        length: float = 5.0,
        color: str = "#3b82f6"
    ):
        self.veh_id = veh_id
        self.route = route              # List of link_ids to traverse
        self.route_index = 0
        self.depart_time = depart_time
        self.veh_type = veh_type
        self.is_ambulance = (veh_type == "ambulance")
        
        # Ambulances have higher target speed and distinct livery
        if self.is_ambulance:
            self.desired_speed = 22.2  # ~80 km/h emergency transit
            self.length = 6.0
            self.color = "#FFFFFF"
            self.siren_active = True
            self.beacon_phase = 0.0
        else:
            self.desired_speed = desired_speed
            self.length = length
            self.color = color
            self.siren_active = False
            self.beacon_phase = 0.0

        # Spatial dynamics
        self.current_link: str = route[0] if route else ""
        self.position: float = 0.0      # meters along current link
        self.speed: float = self.desired_speed * (0.8 if self.is_ambulance else 0.7)
        self.acceleration: float = 0.0
        self.lane: int = 0 if self.is_ambulance else np.random.choice([0, 1])

        # IDM parameters
        self.a_max: float = 3.5 if self.is_ambulance else 2.0  # higher acceleration
        self.b_comf: float = 3.5 if self.is_ambulance else 2.5
        self.s_0: float = 2.0 if self.is_ambulance else 2.5
        self.time_headway: float = 0.9 if self.is_ambulance else 1.2

        # Performance & metric tracking
        self.waiting_time: float = 0.0   # seconds spent waiting (speed < 0.5 m/s)
        self.total_travel_time: float = 0.0
        self.ambulance_delay: float = 0.0  # accumulated delay below free-flow
        self.completed: bool = False
        self.is_spillback_victim: bool = False

    @property
    def is_waiting(self) -> bool:
        return self.speed < 0.5

    def step_idm(
        self,
        dt: float,
        lead_distance: Optional[float],
        lead_speed: Optional[float],
        traffic_light_red: bool,
        distance_to_stopline: float,
        downstream_blocked: bool
    ):
        """
        Calculates acceleration using Intelligent Driver Model (IDM)
        considering leading vehicle, stop line, and downstream link clearance.
        """
        self.total_travel_time += dt
        if self.is_waiting:
            self.waiting_time += dt

        v = max(0.0, self.speed)
        v0 = self.desired_speed

        if self.is_ambulance:
            self.beacon_phase = (self.beacon_phase + dt * 8.0) % (2.0 * math.pi)
            if v < v0 * 0.8:
                self.ambulance_delay += dt * (1.0 - (v / v0))

        # Virtual obstacle distance:
        # If signal is red, or downstream is jammed (spillback protection), treat stopline as obstacle
        effective_gap = 999.0
        delta_v = 0.0

        # Physical lead vehicle
        if lead_distance is not None:
            effective_gap = max(0.01, lead_distance - self.length)
            delta_v = v - lead_speed if lead_speed is not None else 0.0

        # Red/Yellow light or downstream congestion stop requirement
        must_stop = traffic_light_red or downstream_blocked
        if must_stop and distance_to_stopline >= 0:
            if distance_to_stopline < effective_gap:
                effective_gap = max(0.1, distance_to_stopline)
                delta_v = v - 0.0  # obstacle is stationary

        # IDM Acceleration formula
        # s*(v, dv) = s0 + max(0, v * T + (v * dv) / (2 * sqrt(a * b)))
        term = (v * delta_v) / (2.0 * math.sqrt(max(0.1, self.a_max * self.b_comf)))
        s_star = self.s_0 + max(0.0, (v * self.time_headway) + term)

        free_road_ratio = (v / max(0.1, v0)) ** 4
        interaction_ratio = (s_star / max(0.1, effective_gap)) ** 2

        raw_acc = self.a_max * (1.0 - free_road_ratio - interaction_ratio)
        self.acceleration = max(-6.0, min(self.a_max, raw_acc))

        # Update kinematic state
        self.speed = max(0.0, self.speed + self.acceleration * dt)
        self.position += self.speed * dt
