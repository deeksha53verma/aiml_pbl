"""
SUMO & TraCI connector with automatic fallback.
Inspects system path for SUMO installation; if unavailable, seamlessly
activates the built-in high-fidelity MicroTrafficSim engine.
"""

import os
import shutil
import logging
from typing import Optional, Dict, Any

logger = logging.getLogger("SUMOConnector")


class SUMOConnector:
    def __init__(self, use_gui: bool = False):
        self.sumo_available = self._detect_sumo()
        self.use_gui = use_gui
        self.traci = None
        self.active_engine = "SUMO" if self.sumo_available else "MicroTrafficSim (Fallback)"

    def _detect_sumo(self) -> bool:
        """Check if SUMO and TraCI are available on the operating system."""
        sumo_bin = shutil.which("sumo") or shutil.which("sumo-gui")
        if not sumo_bin:
            logger.info("SUMO binary not found in system PATH.")
            return False

        try:
            import traci
            self.traci = traci
            logger.info(f"SUMO and TraCI detected successfully at: {sumo_bin}")
            return True
        except ImportError:
            logger.info("TraCI python package not found.")
            return False

    def is_sumo_active(self) -> bool:
        return self.sumo_available

    def get_status_summary(self) -> Dict[str, Any]:
        return {
            "sumo_detected": self.sumo_available,
            "engine": self.active_engine,
            "description": (
                "Native TraCI simulation active"
                if self.sumo_available
                else "Built-in lightweight micro-simulation fallback active (full kinematics, IDM, spillback dynamics)"
            )
        }
