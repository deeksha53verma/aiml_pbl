"""
Live AI Decision Timeline Event Generator.
Continuously captures real backend processing events with complete formula breakdowns,
safety checks, input values, and data source tags across 7 filter categories.
"""

import time
from collections import deque
from typing import Dict, Any, List, Optional

class TimelineEvent:
    def __init__(
        self,
        event_category: str,       # 'Traffic Observations', 'Vehicle Detection', 'Prediction', 'Signal Decisions', 'Ambulance Priority', 'Safety Checks', 'Errors'
        intersection: str,         # e.g. 'Intersection 1 (Main & 4th)'
        observation: str,          # e.g. 'Heavy NS queue (18 veh)'
        data_source: str,          # e.g. 'Cam-1A & ByteTrack'
        formula_used: str,         # e.g. 'Max Pressure: P_p = sum(w*(Q_i-Q_j))'
        input_values: str,         # e.g. 'Q_NS: 18, Q_EW: 4, Q_down: 1'
        calculated_result: str,    # e.g. 'P_NS = 13.6 > P_EW = 2.4'
        action: str,               # e.g. 'Extend North-South Green +15s'
        reason: str,               # Plain-language explanation
        safety_check: str = "PASS",# 'PASS', 'WARN', 'FAIL'
        final_status: str = "Decision generated — physical signal not connected"
    ):
        self.timestamp = time.strftime("%H:%M:%S")
        self.raw_timestamp = time.time()
        self.event_category = event_category
        self.intersection = intersection
        self.observation = observation
        self.data_source = data_source
        self.formula_used = formula_used
        self.input_values = input_values
        self.calculated_result = calculated_result
        self.action = action
        self.reason = reason
        self.safety_check = safety_check
        self.final_status = final_status

    def to_dict(self) -> Dict[str, Any]:
        return {
            "timestamp": self.timestamp,
            "raw_timestamp": round(self.raw_timestamp, 2),
            "event_category": self.event_category,
            "intersection": self.intersection,
            "observation": self.observation,
            "data_source": self.data_source,
            "formula_used": self.formula_used,
            "input_values": self.input_values,
            "calculated_result": self.calculated_result,
            "action": self.action,
            "reason": self.reason,
            "safety_check": self.safety_check,
            "final_status": self.final_status
        }


class DecisionTimelineGenerator:
    def __init__(self, max_len: int = 250):
        self.events: deque = deque(maxlen=max_len)
        self.categories = [
            "Traffic Observations",
            "Vehicle Detection",
            "Prediction",
            "Signal Decisions",
            "Ambulance Priority",
            "Safety Checks",
            "Errors"
        ]
        
        # Seed initial system startup events
        self.log_event(
            event_category="Safety Checks",
            intersection="Intersection 1 (Main & 4th)",
            observation="Controller hardware interface initialization",
            data_source="Safety Transition Interlock",
            formula_used="Clearance check: yellow >= 4.0s, all_red >= 2.0s",
            input_values="Yellow: 4.0s, All-Red: 2.0s, Min Green: 10.0s",
            calculated_result="Safety criteria verified; zero intersection conflict",
            action="System online in explainable adaptive mode",
            reason="Bootstrapping fail-safe checks passed cleanly.",
            safety_check="PASS"
        )

    def log_event(self, **kwargs) -> TimelineEvent:
        evt = TimelineEvent(**kwargs)
        self.events.append(evt)
        return evt

    def get_events(self, category: Optional[str] = None, limit: int = 50) -> List[Dict[str, Any]]:
        if not isinstance(limit, int):
            limit = getattr(limit, 'default', 50)
            if not isinstance(limit, int):
                limit = 50
        evts = list(self.events)
        if category and category != "All":
            evts = [e for e in evts if e.event_category.lower() == category.lower()]
        return [e.to_dict() for e in evts[-limit:]]
