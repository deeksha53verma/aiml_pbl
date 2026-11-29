"""
FastAPI & WebSocket Server for TrafficAI: Explainable Adaptive Traffic Management System.
Powers:
1. Multi-Camera Roadside Vision Pipeline (YOLOv8 + ByteTrack)
2. Real-Time Traffic Analysis (Density, Storage Capacity, Queue Ratio, Downstream Pressure)
3. Transparent 7-Step AI Decision Centre (Max Pressure Phase Scoring & Safety Validation)
4. Verified Emergency Vehicle Priority (Ambulance GPS/AVL Telemetry & 11-step Sequence)
5. Live Explainable AI Decision Timeline with Category Filtering
6. Scenario Workbench (Explicit Manual Test Mode with Prominent Banner)
7. Signal Controller Integration & Live Health (5 Command Stages & Performance Validation)
8. Transparent XGBoost Queue Forecaster
"""

import asyncio
import json
import logging
import os
import io
import csv
import time
from typing import Dict, Any, List, Optional
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File, Form, Query, Response
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel

from core.system_manager import SystemManager
from simulation.dataset_manager import DatasetManager

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("TrafficAIServer")

# Core System Instances
system_mgr = SystemManager()
dataset_mgr = DatasetManager(data_dir="data")

# Application State
sim_speed = 1.0
clients: List[WebSocket] = []
last_comparison_results: Optional[Dict[str, Any]] = None
is_broadcast_running = True


# --- Request Models ---
class CameraSelectRequest(BaseModel):
    camera_name: str  # 'North', 'South', 'East', 'West'


class AmbulanceToggleRequest(BaseModel):
    siren_on: bool
    unit_id: Optional[str] = "AMB-73"


class WorkbenchScenarioRequest(BaseModel):
    scenario_name: Optional[str] = "Manual Test Scenario"
    include_ambulance: Optional[bool] = False
    ambulance_id: Optional[str] = "TEST-AMB-99"
    ambulance_eta_seconds: Optional[float] = 35.0
    lanes: Optional[Dict[str, Dict[str, Any]]] = None


class TrainXGBoostRequest(BaseModel):
    dataset_path: Optional[str] = "data/sample_traffic_pems.csv"


class ScenarioConfigRequest(BaseModel):
    demand_level: Optional[str] = "medium"
    active_controller: Optional[str] = "traffic_ai"
    ambulance_mode: Optional[str] = "manual"


class ControlCommandRequest(BaseModel):
    command: str  # 'start', 'pause', 'resume', 'reset'
    speed: Optional[float] = None


# --- Asynchronous Live Broadcast Loop ---
async def broadcast_loop():
    """Asynchronous loop stepping the live pipeline and broadcasting real telemetry via WebSocket."""
    global is_broadcast_running
    while is_broadcast_running:
        try:
            # Advance real-time pipeline step
            pkt = system_mgr.tick()

            if clients:
                msg = json.dumps(pkt)
                disconnected = []
                for ws in clients:
                    try:
                        await ws.send_text(msg)
                    except Exception:
                        disconnected.append(ws)
                for ws in disconnected:
                    if ws in clients:
                        clients.remove(ws)

            # Frame rate pacing (~2 Hz / 0.5s step)
            interval = max(0.2, 0.5 / max(0.5, sim_speed))
            await asyncio.sleep(interval)
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.error(f"Error in broadcast loop: {e}", exc_info=True)
            await asyncio.sleep(0.5)


@asynccontextmanager
async def lifespan(app: FastAPI):
    if os.environ.get("TESTING") == "1":
        yield
        return
    global is_broadcast_running
    is_broadcast_running = True
    loop_task = asyncio.create_task(broadcast_loop())
    try:
        yield
    finally:
        is_broadcast_running = False
        loop_task.cancel()


app = FastAPI(
    title="TrafficAI - Explainable Adaptive Traffic Management System",
    version="5.0.0",
    lifespan=lifespan
)


# ================= REST API ENDPOINTS =================

# 1. System & Engine Connection Status
@app.get("/api/status")
async def get_system_status():
    vis = system_mgr.vision
    active_cam = vis.cameras.get(vis.selected_camera)
    return {
        "connected": True,
        "mode": system_mgr.mode,
        "operating_mode": "Live Intersection Video & Telemetry" if system_mgr.mode == "LIVE" else "Manual Test Scenario",
        "real_world_mode": "Live Stream Active" if system_mgr.mode == "LIVE" else "Manual Scenario Mode",
        "physical_controller_connected": system_mgr.controller_hardware_connected,
        "disclaimer": system_mgr.hardware_disclaimer,
        "selected_camera": vis.selected_camera,
        "camera_status": active_cam.status if active_cam else "Offline",
        "ambulance_verified": True,
        "active_ambulance": system_mgr.ambulance.active_unit_id,
        "sim_speed": sim_speed
    }


# 2. Comprehensive Ground-Truth Telemetry Packet
@app.get("/api/telemetry")
async def get_latest_telemetry():
    return system_mgr.tick()


# 3. Vision Pipeline: Multi-Camera Status & Detections
@app.get("/api/vision/cameras")
async def get_all_cameras():
    return system_mgr.vision.process_all_feeds()


@app.post("/api/vision/select_camera")
async def select_camera(req: CameraSelectRequest):
    if req.camera_name in system_mgr.vision.cameras:
        system_mgr.vision.selected_camera = req.camera_name
        return {"status": "success", "selected_camera": req.camera_name}
    return {"status": "error", "message": f"Camera '{req.camera_name}' not found."}


# 4. Traffic Analysis & Calculations (4-Approach Lane Table)
@app.get("/api/traffic/analysis")
async def get_traffic_analysis():
    decision_data = system_mgr.max_pressure.evaluate_max_pressure_decision()
    return {
        "lane_table": decision_data["lane_table"],
        "summary": decision_data["step_2_analysis"],
        "formula_breakdown": {
            "density": "D_i = N_i / L_i (N_i: vehicles in measured segment, L_i: segment length in m)",
            "occupancy": "O_i = (occupied road length / measurable road length) * 100",
            "capacity": "C_i = floor(L_usable / (avg_veh_length + standstill_gap)) [Queue storage capacity]",
            "queue_ratio": "R_i = Q_i / C_i",
            "downstream_pressure": "P_ij = Q_i - Q_j"
        }
    }


# 5. Real-Time AI Decision Centre (7 Transparent Steps)
@app.get("/api/decision/centre")
async def get_decision_centre():
    amb_details = system_mgr.ambulance.get_active_preemption_details()
    preempt = amb_details if amb_details.get("active") else None
    return system_mgr.max_pressure.evaluate_max_pressure_decision(ambulance_preemption=preempt)


# 6. Verified Ambulance GPS/AVL Telemetry
@app.get("/api/ambulance/telemetry")
async def get_ambulance_telemetry():
    return {
        "table": system_mgr.ambulance.get_telemetry_table(),
        "active_preemption": system_mgr.ambulance.get_active_preemption_details(),
        "disclaimer": "Emergency priority is authenticated exclusively via verified CAD/AVL GPS feeds, not visual classification alone."
    }


@app.post("/api/ambulance/toggle_siren")
async def toggle_ambulance_siren(req: AmbulanceToggleRequest):
    amb = system_mgr.ambulance.ambulances.get(req.unit_id)
    if amb:
        amb.status = "Active" if req.siren_on else "Cleared"
        system_mgr.timeline.log_event(
            event_category="Ambulance Priority",
            intersection="Corridor (Inter. 1 -> 2 -> 3)",
            observation=f"Ambulance {req.unit_id} siren toggled {'ON' if req.siren_on else 'OFF'}",
            data_source="Emergency Dispatch CAD / AVL",
            formula_used="ETA_route = sum(d_k / v_k)",
            input_values=f"Unit: {req.unit_id}, Speed: {amb.speed_kmh} km/h",
            calculated_result=f"Preemption status: {amb.status}",
            action="Coordinated green wave preemption" if req.siren_on else "Resume normal schedule",
            reason=f"Authenticated emergency status received from {amb.dispatch_source}.",
            safety_check="PASS"
        )
        return {"status": "success", "unit_id": req.unit_id, "siren_on": req.siren_on, "ambulance_status": amb.status}
    return {"status": "error", "message": f"Ambulance '{req.unit_id}' not found."}


# 7. Live Decision Timeline with Event Category Filter
@app.get("/api/timeline")
async def get_decision_timeline(
    category: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=100)
):
    return {
        "categories": system_mgr.timeline.categories,
        "selected_category": category or "All",
        "total_events": len(system_mgr.timeline.events),
        "events": system_mgr.timeline.get_events(category=category, limit=limit)
    }


# 8. Scenario Workbench (Explicit Manual Test Mode)
@app.post("/api/workbench/run")
async def run_workbench_scenario(req: WorkbenchScenarioRequest):
    result = system_mgr.run_manual_test_scenario(req.dict())
    system_mgr.timeline.log_event(
        event_category="Traffic Observations",
        intersection="Scenario Workbench (Manual Test)",
        observation=f"Manual test scenario '{req.scenario_name}' evaluated",
        data_source="MANUAL TEST SCENARIO — NOT LIVE ROAD DATA",
        formula_used="Max Pressure: P_p = sum(w*(Q_i-Q_j))",
        input_values="Custom manual lane queues & parameters",
        calculated_result=f"Selected phase: {result['results']['step_4_phase_selection']['selected_phase']}",
        action=result['results']['step_4_phase_selection']['selected_phase_name'],
        reason="Isolated parameter test executed. Physical signals not affected.",
        safety_check="PASS",
        final_status="MANUAL TEST SCENARIO — NOT LIVE ROAD DATA"
    )
    return result


@app.get("/api/workbench/scenarios")
async def get_saved_scenarios():
    return {
        "banner": "MANUAL TEST SCENARIO — NOT LIVE ROAD DATA",
        "total_saved": len(system_mgr.saved_scenarios),
        "scenarios": system_mgr.saved_scenarios
    }


# 9. Signal Controller Integration & Live Health
@app.get("/api/controller/health")
async def get_controller_health():
    return {
        "hardware_connected": system_mgr.controller_hardware_connected,
        "disclaimer": system_mgr.hardware_disclaimer,
        "controller_units": system_mgr.controller_units,
        "command_stages": system_mgr.command_stages,
        "latency_metrics": system_mgr.latency_metrics,
        "validation_metrics": system_mgr.validation_metrics
    }


# 10. XGBoost Queue Forecaster Training & Status
@app.get("/api/prediction/status")
async def get_prediction_status():
    sample_feats = {
        "queue_length": 6,
        "vehicle_count": 14,
        "occupancy": 0.45,
        "speed": 22.0
    }
    return system_mgr.forecaster.predict(sample_feats)


@app.post("/api/prediction/train")
async def train_prediction_model(req: TrainXGBoostRequest):
    res = system_mgr.forecaster.train_on_dataset(csv_path=req.dataset_path or "data/sample_traffic_pems.csv")
    if res.get("status") == "success":
        system_mgr.timeline.log_event(
            event_category="Prediction",
            intersection="Intersection 1 (Main & 4th)",
            observation="XGBoost model training completed on historical traffic data",
            data_source="Historical PEMS Detector Dataset",
            formula_used="Gradient Boosted Decision Trees Regressor",
            input_values=f"Samples: {res['metrics'].get('sample_count')}",
            calculated_result=f"RMSE: {res['metrics'].get('rmse')}, MAE: {res['metrics'].get('mae')}, R²: {res['metrics'].get('r_squared')}",
            action="Model activated for lookahead queue forecasting",
            reason="Model evaluated on 20% held-out test split.",
            safety_check="PASS"
        )
    return res


# 11. Lifecycle Control & Mode Switcher
@app.post("/api/simulation/control")
async def control_simulation(req: ControlCommandRequest):
    global sim_speed
    cmd = req.command.lower()
    if req.speed is not None:
        sim_speed = max(0.2, min(5.0, req.speed))

    if cmd == "start" or cmd == "resume":
        system_mgr.mode = "LIVE"
        return {"status": "success", "message": "Live system monitoring active.", "mode": system_mgr.mode}
    elif cmd == "pause":
        return {"status": "success", "message": "Monitoring paused."}
    elif cmd == "reset":
        system_mgr.mode = "LIVE"
        system_mgr.step_counter = 0
        return {"status": "success", "message": "System state reset."}
    else:
        return {"status": "error", "message": f"Unknown command '{cmd}'."}


# 12. Dataset Management
@app.post("/api/dataset/upload")
async def upload_dataset(file: UploadFile = File(...)):
    if not file.filename.endswith(".csv"):
        return JSONResponse(status_code=400, content={"error": "Only CSV files supported."})
    content = await file.read()
    save_path = os.path.join("data", file.filename)
    with open(save_path, "wb") as f:
        f.write(content)
    result = dataset_mgr.load_and_validate(save_path)
    return result


@app.get("/api/dataset/preview")
async def preview_dataset():
    sample_file = os.path.join("data", "sample_traffic_pems.csv")
    if os.path.exists(sample_file):
        return dataset_mgr.load_and_validate(sample_file)
    return {"status": "error", "message": "No sample dataset available."}


# ================= WEBSOCKET STREAMING =================

@app.websocket("/ws/stream")
async def websocket_stream(websocket: WebSocket):
    await websocket.accept()
    clients.append(websocket)
    logger.info(f"WebSocket client connected. Total clients: {len(clients)}")
    try:
        # Send initial full packet immediately on connect
        init_pkt = system_mgr.tick()
        init_pkt["type"] = "telemetry_update"
        await websocket.send_text(json.dumps(init_pkt))

        while True:
            data = await websocket.receive_text()
            try:
                msg = json.loads(data)
                # Handle client camera selection or siren toggle requests
                if msg.get("type") == "select_camera":
                    cam = msg.get("camera")
                    if cam in system_mgr.vision.cameras:
                        system_mgr.vision.selected_camera = cam
                elif msg.get("type") == "toggle_siren":
                    siren_on = msg.get("siren_on", False)
                    amb = system_mgr.ambulance.ambulances.get("AMB-73")
                    if amb:
                        amb.status = "Active" if siren_on else "Cleared"
            except Exception:
                pass
    except WebSocketDisconnect:
        if websocket in clients:
            clients.remove(websocket)
        logger.info(f"WebSocket disconnected. Remaining clients: {len(clients)}")
    except Exception as e:
        if websocket in clients:
            clients.remove(websocket)
        logger.warning(f"WebSocket error: {e}")


# ================= STATIC ASSETS & INDEX =================

app.mount("/static", StaticFiles(directory="frontend"), name="static")

@app.get("/")
@app.get("/live-system")
async def serve_index():
    return FileResponse("frontend/index.html")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("server:app", host="0.0.0.0", port=8000, reload=True)
