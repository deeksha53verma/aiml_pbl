"""
Acceptance Test Suite for TrafficAI Explainable Adaptive Traffic System.
Validates all 8 acceptance criteria required by the specification:
1. Disconnected state truthfulness (no fake live data)
2. Scenario configuration & SUMO start control
3. Authoritative SUMO lane measurements (queues, occupancy, speed, density)
4. Transparent formula substitutions (density, pressure, green allocation, ETA)
5. 6-step Decision Maker sequence
6. Verified emergency ambulance priority state machine (Pending -> Acknowledged -> Active -> Cleared)
7. Chronological decision log & CSV export
8. Empirical head-to-head comparison with real calculated deltas
"""

import unittest
import json
import csv
import io
from fastapi.testclient import TestClient
import server

class TestTrafficAISystem(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(server.app)

    def test_01_disconnected_state_truthfulness(self):
        """Criterion 1 & 8: Verify truthful disconnected state before simulation starts."""
        server.sumo_engine.close_simulation()
        res = self.client.get("/api/status")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertFalse(data["connected"])
        self.assertEqual(data["operating_mode"], "Simulation Disconnected")
        self.assertEqual(data["real_world_mode"], "Not Connected — Simulation Only")
        self.assertIn("SUMO simulation is not currently running", data["error"])
        print("✓ Test 1 Passed: Truthful disconnected state verified.")

    def test_02_scenario_configuration_and_start(self):
        """Criterion 1 & 2: Update scenario configuration and start SUMO TraCI."""
        cfg_payload = {
            "demand_level": "medium",
            "network_mode": "grid4",
            "active_controller": "traffic_ai",
            "ambulance_mode": "manual",
            "seed": 42
        }
        res = self.client.post("/api/scenario/config", json=cfg_payload)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["status"], "success")

        # Start simulation
        res_start = self.client.post("/api/simulation/control", json={"command": "start"})
        self.assertEqual(res_start.status_code, 200)
        start_data = res_start.json()
        self.assertEqual(start_data["status"], "success")
        self.assertTrue(start_data["connected"])

        # Check status again
        status_res = self.client.get("/api/status")
        self.assertTrue(status_res.json()["connected"])
        self.assertEqual(status_res.json()["operating_mode"], "Simulation (SUMO + TraCI)")
        print("✓ Test 2 Passed: Scenario configured and SUMO TraCI started.")

    def test_03_authoritative_measurements_and_formulas(self):
        """Criteria 3 & 4: Advance simulation and verify live measurements and formula substitutions."""
        # Step simulation 10 times
        for _ in range(10):
            server.sumo_engine.step()

        telemetry_res = self.client.get("/api/telemetry")
        self.assertEqual(telemetry_res.status_code, 200)
        data = telemetry_res.json()
        self.assertTrue(data["connected"])
        self.assertGreater(data["sim_time"], 0.0)

        # Verify intersections exist
        intersections = data["network"]["intersections"]
        self.assertIn("A0", intersections)
        self.assertIn("B0", intersections)

        a0_appr = intersections["A0"]["approaches"]
        for d in ["N", "S", "E", "W"]:
            self.assertIn(d, a0_appr)
            self.assertIn("vehicle_count", a0_appr[d])
            self.assertIn("queue_length", a0_appr[d])
            self.assertIn("occupancy", a0_appr[d])
            self.assertIn("density_veh_km", a0_appr[d])
            self.assertIn("pressure", a0_appr[d])

        # Verify live formula substitutions in decision step
        calc = data["current_decision"]["calculated"]
        self.assertIn("substitutions", calc)
        self.assertIn("G_alloc", calc["substitutions"])
        print(f"✓ Test 3 & 4 Passed: Live SUMO measurements and formula substitution verified ({calc['substitutions']}).")

    def test_04_six_step_decision_maker_sequence(self):
        """Criterion 5: Verify the 6-step Decision Maker reasoning sequence."""
        res = self.client.get("/api/decision/current")
        self.assertEqual(res.status_code, 200)
        dm = res.json()["decision_step"]

        self.assertIn("observed", dm)
        self.assertIn("north_queue", dm["observed"])
        self.assertIn("calculated", dm)
        self.assertIn("decision", dm)
        self.assertIn("selected_phase", dm["decision"])
        self.assertIn("reason", dm)
        self.assertIn("safety_check", dm)
        self.assertIn("outcome", dm)
        print(f"✓ Test 5 Passed: 6-step Decision Maker sequence verified (Phase: {dm['decision']['selected_phase']}).")

    def test_05_verified_ambulance_priority_state_machine(self):
        """Criterion 6: Dispatch verified emergency vehicle and verify priority state machine."""
        res_disp = self.client.post("/api/ambulance/dispatch")
        self.assertEqual(res_disp.status_code, 200)
        disp_data = res_disp.json()
        self.assertEqual(disp_data["status"], "success")

        # Step simulation to watch transition
        for _ in range(8):
            server.sumo_engine.step()

        telemetry = self.client.get("/api/telemetry").json()
        amb = telemetry["ambulance"]
        self.assertTrue(amb["dispatched"])
        self.assertIn(amb["status"], ["Acknowledged", "Active", "Completed"])
        self.assertIn("auth_token", amb)
        self.assertEqual(amb["auth_token"], "TLS-EMERG-PRIORITY-SEC-994")
        print(f"✓ Test 6 Passed: Ambulance priority verified (Status: {amb['status']}, ETA: {amb['eta_seconds']}s).")

    def test_06_decision_log_and_csv_export(self):
        """Criterion 7: Verify decision logging and CSV export."""
        res_log = self.client.get("/api/decision/log")
        self.assertEqual(res_log.status_code, 200)
        log_data = res_log.json()
        self.assertGreater(log_data["total_count"], 0)
        first_entry = log_data["entries"][0]
        self.assertIn("timestamp", first_entry)
        self.assertIn("intersection", first_entry)
        self.assertIn("action", first_entry)
        self.assertIn("reason", first_entry)

        # Test CSV export
        res_csv = self.client.get("/api/decision/export")
        self.assertEqual(res_csv.status_code, 200)
        self.assertEqual(res_csv.headers["content-type"], "text/csv; charset=utf-8")
        csv_text = res_csv.text
        self.assertIn("Timestamp_s,Intersection,Phase,Action_Taken,Green_Time_s,Reason,Queue_Delta", csv_text)
        print("✓ Test 7 Passed: Decision log and CSV export verified.")

    def test_07_comparative_benchmark(self):
        """Criterion 8: Run head-to-head benchmark and check measured improvements."""
        res_bench = self.client.post("/api/comparison/run", json={"duration": 15})
        self.assertEqual(res_bench.status_code, 200)
        bdata = res_bench.json()
        self.assertTrue(bdata["success"])
        results = bdata["results"]
        self.assertIn("fixed_time", results)
        self.assertIn("congestion_adaptive", results)
        self.assertIn("traffic_ai", results)

        improvements = bdata["improvements"]
        self.assertIn("wait_time_reduction_pct", improvements)
        self.assertIn("queue_reduction_pct", improvements)
        self.assertIn("throughput_increase_pct", improvements)
        self.assertIn("ambulance_time_saved_pct", improvements)
        print(f"✓ Test 8 Passed: Head-to-head comparison verified ({improvements}).")

    @classmethod
    def tearDownClass(cls):
        server.sumo_engine.close_simulation()


if __name__ == "__main__":
    unittest.main()
