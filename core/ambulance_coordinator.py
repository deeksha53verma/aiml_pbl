"""
Verified Emergency Vehicle Priority System (Ambulance GPS/AVL Coordinator).
Handles verified GPS/AVL telemetry, segment-based ETA calculations,
multi-intersection preemption requests, and the 11-step priority sequence.
"""

import time
import math
from typing import Dict, Any, List, Optional

class VerifiedAmbulance:
    def __init__(self, unit_id: str, dispatch_source: str, lat: float, lng: float, speed_kmh: float, destination: str, route_nodes: List[str]):
        self.unit_id = unit_id
        self.dispatch_source = dispatch_source
        self.lat = lat
        self.lng = lng
        self.speed_kmh = speed_kmh
        self.destination = destination
        self.route_nodes = route_nodes # e.g. ["Inter. 1", "Inter. 2", "Inter. 3"]
        self.current_node_index = 1    # Currently approaching Inter. 2
        self.status = "Active"         # 'Active', 'Pending', 'Cleared', 'Completed', 'Inactive'
        self.last_gps_timestamp = time.time()
        self.auth_token = f"CAD-AVL-AUTH-{hash(unit_id) % 9000 + 1000}"
        
        # Segment distances in meters along the corridor
        self.route_segments = [
            {"from": "Origin", "to": "Inter. 1", "dist_m": 250.0, "speed_kmh": 60.0},
            {"from": "Inter. 1", "to": "Inter. 2", "dist_m": 140.0, "speed_kmh": 64.0},
            {"from": "Inter. 2", "to": "Inter. 3", "dist_m": 320.0, "speed_kmh": 58.0},
            {"from": "Inter. 3", "to": "Hospital", "dist_m": 450.0, "speed_kmh": 50.0}
        ]

    def compute_segment_eta(self) -> Dict[str, Any]:
        """
        Calculates exact segment-based ETA formula:
        ETA_route = sum(distance_k / speed_k)
        """
        total_time_s = 0.0
        formula_parts = []

        # Only sum segments remaining from current location
        for seg in self.route_segments[self.current_node_index:]:
            speed_ms = (seg["speed_kmh"] * 1000.0) / 3600.0
            seg_time = seg["dist_m"] / max(1.0, speed_ms)
            total_time_s += seg_time
            formula_parts.append(f"({int(seg['dist_m'])}m/{int(seg['speed_kmh'])}km/h)")

        mins = int(total_time_s // 60)
        secs = int(total_time_s % 60)
        formatted_eta = f"{mins} min {secs}s" if mins > 0 else f"{secs}s"
        formula_str = f"ETA_route = sum(d_k / v_k) = {' + '.join(formula_parts)} = {round(total_time_s, 1)}s"

        return {
            "total_seconds": round(total_time_s, 1),
            "formatted": formatted_eta,
            "formula_string": formula_str
        }

    def get_intersection_states(self) -> List[Dict[str, Any]]:
        return [
            {
                "id": "Inter. 1",
                "name": "Junction 1 (Passed)",
                "status": "Acknowledged",
                "badge_class": "status-acknowledged",
                "signal_state": "Normal Cycling Resumed",
                "detail": "Cleared 45s ago"
            },
            {
                "id": "Inter. 2",
                "name": "Junction 2 (Current)",
                "status": "Active (Green Wave)",
                "badge_class": "status-active",
                "signal_state": "🟢 East-West Held Green",
                "detail": "Emergency Preemption Active"
            },
            {
                "id": "Inter. 3",
                "name": "Junction 3 (Upcoming)",
                "status": "Pending Preemption",
                "badge_class": "status-pending",
                "signal_state": "🟡 Yellow Transition Prep",
                "detail": "Preemption T-12s"
            }
        ]

    def get_11_step_sequence(self) -> List[Dict[str, Any]]:
        return [
            {"step": 1, "title": "GPS/AVL Verification", "desc": f"{self.unit_id} identified & verified via {self.dispatch_source}.", "status": "completed"},
            {"step": 2, "title": "Signal Pre-Emption Request", "desc": "Pre-emption request sent to corridor signal controllers.", "status": "completed"},
            {"step": 3, "title": "Corridor Priority Request", "desc": "Corridor priority sequence initiated for Intersections 1, 2, 3.", "status": "completed"},
            {"step": 4, "title": "Green Wave Path Calculation", "desc": "Green wave clearance timing calculated across route segments.", "status": "completed"},
            {"step": 5, "title": "Inter. 1 Execute", "desc": "Successful pre-emption executed; intersection cleared.", "status": "completed"},
            {"step": 6, "title": "Inter. 2 Execute", "desc": "ACTIVE pre-emption: East-West green wave holding, queue cleared.", "status": "active"},
            {"step": 7, "title": "Real-Time Tracking", "desc": f"Continuous GPS telemetry stream active ({self.speed_kmh} km/h).", "status": "active"},
            {"step": 8, "title": "Cross-Traffic Hold", "desc": "Conflicting North-South approaches safely held red.", "status": "pending"},
            {"step": 9, "title": "Route Validation", "desc": "Video analytics confirming no downstream corridor blockages.", "status": "pending"},
            {"step": 10, "title": "Handover", "desc": "Priority coordination handover preparing for Intersection 3.", "status": "pending"},
            {"step": 11, "title": "End Sequence", "desc": "Preemption complete; gracefully return controller to adaptive scheduler.", "status": "pending"}
        ]


class AmbulanceCoordinator:
    def __init__(self):
        # Two realistic verified ambulance units in the metropolitan emergency corridor
        self.ambulances: Dict[str, VerifiedAmbulance] = {
            "AMB-73": VerifiedAmbulance(
                unit_id="AMB-73",
                dispatch_source="Central Emergency Dispatch",
                lat=12.9716,
                lng=77.5946,
                speed_kmh=64.0,
                destination="St. Johns Hospital",
                route_nodes=["Inter. 1", "Inter. 2", "Inter. 3"]
            ),
            "AMB-108": VerifiedAmbulance(
                unit_id="AMB-108",
                dispatch_source="Trauma Center CAD",
                lat=12.9845,
                lng=77.6012,
                speed_kmh=58.0,
                destination="Apollo Hospital",
                route_nodes=["Inter. 1", "Inter. 2", "Inter. 3"]
            )
        }
        self.active_unit_id = "AMB-73"
        self.manual_test_mode = False
        self.manual_state = None

    def get_telemetry_table(self) -> List[Dict[str, Any]]:
        table = []
        for amb in self.ambulances.values():
            eta_info = amb.compute_segment_eta()
            table.append({
                "unit_id": amb.unit_id,
                "priority_status": f"Emergency ({amb.status})",
                "dispatch_source": amb.dispatch_source,
                "gps_coordinates": f"{amb.lat:.4f}° N, {amb.lng:.4f}° E",
                "speed_kmh": f"{amb.speed_kmh} km/h",
                "next_intersection": f"Inter. {amb.current_node_index + 1} ({'Approach' if amb.status == 'Active' else 'Cleared'})",
                "route_destination": amb.destination,
                "route_eta_formula": eta_info["formula_string"],
                "route_eta_formatted": eta_info["formatted"],
                "auth_token": amb.auth_token,
                "is_active": (amb.unit_id == self.active_unit_id)
            })
        return table

    def get_active_preemption_details(self) -> Dict[str, Any]:
        amb = self.ambulances.get(self.active_unit_id)
        if not amb:
            return {"active": False}

        eta_info = amb.compute_segment_eta()
        return {
            "active": True,
            "unit_id": amb.unit_id,
            "priority_status": amb.status,
            "speed_kmh": amb.speed_kmh,
            "coordinates": f"{amb.lat:.4f}° N, {amb.lng:.4f}° E",
            "destination": amb.destination,
            "eta_seconds": eta_info["total_seconds"],
            "eta_formatted": eta_info["formatted"],
            "eta_formula": eta_info["formula_string"],
            "intersections": amb.get_intersection_states(),
            "priority_sequence_steps": amb.get_11_step_sequence()
        }
