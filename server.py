"""
FastAPI & WebSocket Server for TrafficAI: Explainable Adaptive Traffic System.
Powered by Eclipse SUMO + TraCI.
Provides REST and WebSocket APIs for:
1. Scenario Configuration (Demand, Duration, Seed, Controller, Ambulance Mode)
2. Native SUMO TraCI Lifecycle (Start, Pause, Resume, Reset, Close)
3. Live Intersection & Approach Telemetry (Queues, Speed, Occupancy, Density, Pressure)
4. Transparent 6-step Decision Maker Sequence & Live Formula Substitutions
5. Verified Emergency Vehicle Priority State Machine
6. Chronological Decision Logging & CSV Export
7. Reproducible Head-to-Head Comparative Benchmark (Fixed-Time vs Adaptive vs TrafficAI)
"""

import asyncio
import json
import logging
import os
import io
import csv
from typing import Dict, Any, List, Optional
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File, Form, Query, Response
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel
import numpy as np

from simulation.sumo_engine import SUMOEngine
from simulation.dataset_manager import DatasetManager

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("TrafficAIServer")

# Core Engine Instance
sumo_engine = SUMOEngine()
dataset_mgr = DatasetManager(data_dir="data")

# Application State
sim_speed = 1.0  # Speed multiplier
clients: List[WebSocket] = []
last_comparison_results: Optional[Dict[str, Any]] = None


# --- Request Models ---
class ScenarioConfigRequest(BaseModel):
    demand_level: Optional[str] = "medium"      # 'low', 'medium', 'high', 'custom'
    custom_arrival_rate: Optional[float] = None
    duration: Optional[int] = 3600
    seed: Optional[int] = 42
    network_mode: Optional[str] = "grid4"       # 'grid4' or 'single'
    active_controller: Optional[str] = "traffic_ai" # 'fixed_time', 'congestion_adaptive', 'traffic_ai'
    ambulance_mode: Optional[str] = "manual"    # 'disabled', 'scheduled', 'manual'
    ambulance_schedule_time: Optional[float] = 25.0


class ControlCommandRequest(BaseModel):
    command: str  # 'start', 'pause', 'resume', 'reset'
    speed: Optional[float] = None
    seed: Optional[int] = None


class IntersectionSelectRequest(BaseModel):
    intersection_id: str  # 'A0', 'B0', 'A1', 'B1'


class BenchmarkRunRequest(BaseModel):
    duration: Optional[int] = 100


# --- Background Simulation Loop ---
async def simulation_loop():
    """Async background task that steps SUMO at controlled FPS and broadcasts telemetry."""
    while True:
        try:
            if sumo_engine.connected and sumo_engine.is_running:
                # Step the native SUMO engine
                pkt = sumo_engine.step()

                if pkt and clients:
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
            elif clients:
                # If disconnected or paused, broadcast status occasionally
                status_pkt = {
                    "type": "status_update",
                    **sumo_engine.get_connection_status(),
                    "selected_intersection": sumo_engine.selected_intersection,
                    "ambulance": sumo_engine.ambulance_state
                }
                msg = json.dumps(status_pkt)
                disconnected = []
                for ws in clients:
                    try:
                        await ws.send_text(msg)
                    except Exception:
                        disconnected.append(ws)
                for ws in disconnected:
                    if ws in clients:
                        clients.remove(ws)

            # Frame rate pacing
            interval = max(0.04, 0.1 / max(0.2, sim_speed))
            await asyncio.sleep(interval)
        except asyncio.CancelledError:
            logger.info("Simulation loop cancelled.")
            break
        except Exception as e:
            logger.error(f"Error in simulation loop: {e}", exc_info=True)
            await asyncio.sleep(0.5)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Auto-start background loop
    loop_task = asyncio.create_task(simulation_loop())
    try:
        yield
    finally:
        loop_task.cancel()
        sumo_engine.close_simulation()
        try:
            await loop_task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="TrafficAI - Explainable Adaptive Traffic System",
    version="4.0.0",
    lifespan=lifespan
)


# ================= REST API ENDPOINTS =================

# 1. System & Engine Connection Status
@app.get("/api/status")
async def get_system_status():
    status = sumo_engine.get_connection_status()
    status["config"] = sumo_engine.config
    status["selected_intersection"] = sumo_engine.selected_intersection
    status["sim_speed"] = sim_speed
    return status


# 2. Scenario Configuration
@app.post("/api/scenario/config")
async def set_scenario_config(req: ScenarioConfigRequest):
    sumo_engine.config["demand_level"] = req.demand_level
    if req.custom_arrival_rate is not None:
        sumo_engine.config["custom_arrival_rate"] = req.custom_arrival_rate
    if req.duration is not None:
        sumo_engine.config["duration"] = req.duration
    if req.seed is not None:
        sumo_engine.config["seed"] = req.seed
    if req.network_mode is not None:
        sumo_engine.config["network_mode"] = req.network_mode
    if req.active_controller is not None:
        sumo_engine.config["active_controller"] = req.active_controller
    if req.ambulance_mode is not None:
        sumo_engine.config["ambulance_mode"] = req.ambulance_mode
    if req.ambulance_schedule_time is not None:
        sumo_engine.config["ambulance_schedule_time"] = req.ambulance_schedule_time

    return {
        "status": "success",
        "message": "Scenario configuration updated.",
        "config": sumo_engine.config
    }


# 3. Simulation Lifecycle Controls
@app.post("/api/simulation/control")
async def control_simulation(req: ControlCommandRequest):
    global sim_speed
    cmd = req.command.lower()

    if req.speed is not None:
        sim_speed = max(0.2, min(5.0, req.speed))

    if cmd == "start":
        ok, msg = sumo_engine.start_simulation()
        return {"status": "success" if ok else "error", "message": msg, "connected": sumo_engine.connected}
    elif cmd == "pause":
        sumo_engine.pause_simulation()
        return {"status": "success", "message": "Simulation paused."}
    elif cmd == "resume":
        sumo_engine.resume_simulation()
        return {"status": "success", "message": "Simulation resumed."}
    elif cmd == "reset":
        ok, msg = sumo_engine.reset_simulation(seed=req.seed)
        return {"status": "success" if ok else "error", "message": msg, "connected": sumo_engine.connected}
    else:
        return {"status": "error", "message": f"Unknown command '{cmd}'."}


# 4. Verified Emergency Vehicle Dispatch
@app.post("/api/ambulance/dispatch")
async def dispatch_ambulance_vehicle():
    ok, msg = sumo_engine.dispatch_ambulance()
    return {
        "status": "success" if ok else "error",
        "message": msg,
        "ambulance": sumo_engine.ambulance_state
    }


# 5. Intersection Focus Selection
@app.post("/api/intersection/select")
async def select_intersection(req: IntersectionSelectRequest):
    if req.intersection_id in sumo_engine.intersection_ids:
        sumo_engine.selected_intersection = req.intersection_id
        return {
            "status": "success",
            "selected_intersection": req.intersection_id
        }
    return {"status": "error", "message": f"Invalid intersection ID '{req.intersection_id}'"}


# 6. Step-by-Step Decision Maker (Current Step)
@app.get("/api/decision/current")
async def get_current_decision():
    return {
        "connected": sumo_engine.connected,
        "selected_intersection": sumo_engine.selected_intersection,
        "decision_step": sumo_engine.current_decision_step
    }


# 7. Chronological Decision Log
@app.get("/api/decision/log")
async def get_decision_log(
    intersection: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=200)
):
    entries = list(sumo_engine.decision_log)
    if intersection:
        entries = [e for e in entries if e["intersection"] == intersection]
    return {
        "total_count": len(entries),
        "entries": entries[-limit:]
    }


# 8. Download Decision Log as CSV
@app.get("/api/decision/export")
async def export_decision_log_csv():
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Timestamp_s",
        "Intersection",
        "Phase",
        "Action_Taken",
        "Green_Time_s",
        "Reason",
        "Queue_Delta"
    ])
    for e in sumo_engine.decision_log:
        writer.writerow([
            e.get("timestamp"),
            e.get("intersection"),
            e.get("phase"),
            e.get("action"),
            e.get("green_time"),
            e.get("reason"),
            e.get("queue_change")
        ])
    output.seek(0)
    return StreamingResponse(
        io.BytesIO(output.getvalue().encode("utf-8")),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=trafficai_decision_log.csv"}
    )


# 9. Latest Ground-Truth Telemetry
@app.get("/api/telemetry")
async def get_latest_telemetry():
    if not sumo_engine.connected:
        return {
            "connected": False,
            "error": "Simulation not connected",
            **sumo_engine.get_connection_status()
        }
    return sumo_engine._build_telemetry_packet(sumo_engine._read_sumo_telemetry())


# 10. Head-to-Head Comparative Benchmark
@app.post("/api/comparison/run")
async def run_benchmark(req: BenchmarkRunRequest):
    global last_comparison_results
    duration = req.duration or 100
    res = sumo_engine.run_comparative_benchmark(duration=duration)
    last_comparison_results = res
    return res


@app.get("/api/comparison/results")
async def get_last_comparison():
    return last_comparison_results or {
        "success": False,
        "message": "No comparison run completed yet. Click 'Run Head-to-Head Comparison' on Page 6."
    }


# 11. Dataset Management Endpoints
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
        # Send initial status immediately on connect
        init_pkt = {
            "type": "connection_status",
            **sumo_engine.get_connection_status(),
            "selected_intersection": sumo_engine.selected_intersection,
            "ambulance": sumo_engine.ambulance_state
        }
        await websocket.send_text(json.dumps(init_pkt))

        while True:
            # Keep socket alive and receive any client messages
            data = await websocket.receive_text()
            try:
                msg = json.loads(data)
                if msg.get("type") == "select_intersection":
                    sel = msg.get("intersection_id")
                    if sel in sumo_engine.intersection_ids:
                        sumo_engine.selected_intersection = sel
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
async def serve_index():
    return FileResponse("frontend/index.html")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("server:app", host="0.0.0.0", port=8000, reload=True)
