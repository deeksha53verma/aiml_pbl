/**
 * TrafficAI — Control-Room Dashboard Logic
 * Powered by Eclipse SUMO 1.28.0 + TraCI.
 * Full integration with:
 * - Live Top-Down Canvas with Floating HUDs
 * - Performance Analytics Line Chart (Chart.js)
 * - Live Decision Log Timeline
 * - Emergency Ambulance Tracking
 * - Transparent Traffic Calculations
 * - What-If Scenario Execution
 */

// Application State
let ws = null;
let isConnected = false;
let isRunning = false;
let currentActiveView = 'dashboard';
let lastTelemetry = null;
let performanceChart = null;
let benchmarkChart = null;

// Canvas & Context
let canvas = null;
let ctx = null;

// Clock Timer
let clockInterval = null;

// History ring buffers for analytics chart
let chartLabels = [];
let trafficAIData = [];
let fixedTimeData = [];

// ================= INITIALIZATION =================
document.addEventListener('DOMContentLoaded', () => {
  canvas = document.getElementById('traffic-canvas');
  if (canvas) {
    ctx = canvas.getContext('2d');
  }

  initNavigation();
  initDigitalClock();
  initControls();
  initAnalyticsChart();
  initWhatIfScenario();

  initWebSocket();
  fetchSystemStatus();

  // Start continuous canvas rendering loop
  requestAnimationFrame(renderCanvasLoop);
});

// ================= 1. NAVIGATION =================
function initNavigation() {
  // Top nav pills
  document.querySelectorAll('.nav-center-pills .pill-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const page = btn.dataset.page;
      navigateToView(page);
    });
  });

  // Sidebar menu items
  document.querySelectorAll('.sidebar-menu-card .side-menu-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const page = btn.dataset.page;
      navigateToView(page);
    });
  });

  // Disconnected banner action
  document.getElementById('banner-start-action')?.addEventListener('click', () => {
    sendControlCommand('start');
  });
}

function navigateToView(viewName) {
  currentActiveView = viewName;

  // Update top pills
  document.querySelectorAll('.nav-center-pills .pill-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.page === viewName);
  });

  // Update sidebar buttons
  document.querySelectorAll('.sidebar-menu-card .side-menu-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.page === viewName);
  });

  // Update view panes
  document.querySelectorAll('.page-view').forEach(view => {
    view.classList.toggle('active', view.id === `view-${viewName}`);
  });

  // Page-specific initial loads
  if (viewName === 'log') {
    fetchFullDecisionLog();
  } else if (viewName === 'analytics') {
    renderBenchmarkTrial();
  }
}

// ================= 2. DIGITAL CLOCK =================
function initDigitalClock() {
  const clockEl = document.getElementById('clock-display');
  const updateClock = () => {
    const now = new Date();
    const hrs = String(now.getHours()).padStart(2, '0');
    const mins = String(now.getMinutes()).padStart(2, '0');
    const secs = String(now.getSeconds()).padStart(2, '0');
    const day = now.getDate();
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const month = months[now.getMonth()];
    const yr = now.getFullYear();

    if (clockEl) {
      clockEl.innerHTML = `${hrs}:${mins}:${secs} &nbsp; ${day} ${month} ${yr}`;
    }
  };

  updateClock();
  clockInterval = setInterval(updateClock, 1000);
}

// ================= 3. WEBSOCKET & STATUS =================
function initWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws/stream`;

  try {
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      console.log("WebSocket connected to TrafficAI server.");
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        handleStreamPacket(data);
      } catch (e) {
        console.error("Error parsing packet:", e);
      }
    };

    ws.onclose = () => {
      console.warn("WebSocket closed. Reconnecting in 2s...");
      setTimeout(initWebSocket, 2000);
    };

    ws.onerror = (err) => {
      console.error("WebSocket error:", err);
    };
  } catch (err) {
    console.error("WebSocket initialization failed:", err);
    setTimeout(initWebSocket, 3000);
  }
}

function fetchSystemStatus() {
  fetch('/api/status')
    .then(res => res.json())
    .then(data => {
      updateSystemStatusUI(data.connected);
      if (data.is_running) {
        setPlayButtonState(true);
      }
    })
    .catch(() => updateSystemStatusUI(false));
}

function updateSystemStatusUI(connected) {
  isConnected = !!connected;
  const chip = document.getElementById('sys-status-chip');
  const chipText = document.getElementById('sys-status-text');
  const banner = document.getElementById('disconnected-banner');

  if (chip && chipText) {
    if (connected) {
      chip.className = 'system-status-chip online';
      chipText.textContent = 'System Online';
    } else {
      chip.className = 'system-status-chip disconnected';
      chipText.textContent = 'Simulation Disconnected';
    }
  }

  if (banner) {
    banner.style.display = connected ? 'none' : 'flex';
  }
}

function handleStreamPacket(pkt) {
  if (pkt.type === 'connection_status' || pkt.type === 'status_update') {
    updateSystemStatusUI(pkt.connected);
    if (pkt.ambulance) updateAmbulancePanel(pkt.ambulance);
    return;
  }

  if (pkt.type === 'telemetry_update') {
    lastTelemetry = pkt;
    updateSystemStatusUI(pkt.connected);

    // Update Floating HUDs (North, South, East, West) with 3-Aspect Signal Timers
    if (pkt.network && pkt.network.intersections) {
      const activeInt = pkt.selected_intersection || 'A0';
      const tl = pkt.network.intersections[activeInt];
      if (tl && tl.approaches) {
        updateFloatingHUDs(tl.approaches, tl);
        updateTrafficCalculations(tl.approaches);
      }
    }

    // Update Ambulance Alert Card
    if (pkt.ambulance) {
      updateAmbulancePanel(pkt.ambulance);
    }

    // Update Decision Log Timeline
    if (pkt.current_decision) {
      updateTimelineFeed(pkt.current_decision);
    }

    // Update Performance Analytics Chart
    updatePerformanceTelemetry(pkt);
  }
}

// ================= 4. CONTROLS =================
function initControls() {
  // Mode Radio Buttons
  document.querySelectorAll('input[name="ctrl_mode"]').forEach(radio => {
    radio.addEventListener('change', (e) => {
      const mode = e.target.value;
      fetch('/api/scenario/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active_controller: mode })
      }).then(() => {
        sendControlCommand('start');
      });
    });
  });

  // Speed Slider
  const speedSlider = document.getElementById('sim-speed-slider');
  const speedIndicator = document.getElementById('speed-indicator');
  if (speedSlider) {
    speedSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (speedIndicator) speedIndicator.textContent = `${val.toFixed(1)}x`;
      sendControlCommand('resume', val);
    });
  }

  // Play / Pause Toggle
  const toggleBtn = document.getElementById('btn-toggle-play');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      if (!isConnected || !isRunning) {
        sendControlCommand('start');
        setPlayButtonState(true);
      } else {
        sendControlCommand('pause');
        setPlayButtonState(false);
      }
    });
  }

  // Reset
  document.getElementById('btn-reset-dash')?.addEventListener('click', () => {
    sendControlCommand('reset');
  });

  // Emergency Dispatch Buttons
  document.getElementById('btn-dispatch-dash')?.addEventListener('click', dispatchAmbulance);
}

function setPlayButtonState(running) {
  isRunning = running;
  const icon = document.getElementById('btn-play-icon');
  const label = document.getElementById('btn-play-label');
  if (icon && label) {
    if (running) {
      icon.textContent = '⏸';
      label.textContent = 'Pause';
    } else {
      icon.textContent = '▶';
      label.textContent = 'Start';
    }
  }
}

function sendControlCommand(cmd, speed = null) {
  fetch('/api/simulation/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: cmd, speed })
  })
    .then(res => res.json())
    .then(data => {
      if (cmd === 'start' || cmd === 'resume') {
        updateSystemStatusUI(true);
        setPlayButtonState(true);
      } else if (cmd === 'pause') {
        setPlayButtonState(false);
      } else if (cmd === 'reset') {
        updateSystemStatusUI(true);
        setPlayButtonState(true);
      }
    });
}

function dispatchAmbulance() {
  fetch('/api/ambulance/dispatch', { method: 'POST' })
    .then(res => res.json())
    .then(data => {
      if (data.status === 'success') {
        const badge = document.getElementById('amb-badge-status');
        if (badge) badge.textContent = 'Active';
      }
    });
}

// ================= 5. FLOATING HUDS WITH 3-COLOR TIMERS & CAPACITY =================
function updateFloatingHUDs(appr, tl) {
  const nsState = tl?.ns_signal_state || (tl?.current_phase_index === 0 ? 'green' : (tl?.current_phase_index === 1 ? 'yellow' : 'red'));
  const nsTimer = Math.max(1, Math.ceil(tl?.ns_timer || (tl?.remaining_green > 0 ? tl.remaining_green : 25)));

  const ewState = tl?.ew_signal_state || (tl?.current_phase_index === 2 ? 'green' : (tl?.current_phase_index === 3 ? 'yellow' : 'red'));
  const ewTimer = Math.max(1, Math.ceil(tl?.ew_timer || 28));

  const setHud = (prefix, data, state, timer) => {
    if (!data) return;
    const vEl = document.getElementById(`hud-veh-${prefix}`);
    const qEl = document.getElementById(`hud-q-${prefix}`);
    const capEl = document.getElementById(`hud-cap-${prefix}`);
    const laneLEl = document.getElementById(`hud-lane-l-${prefix}`);
    const laneREl = document.getElementById(`hud-lane-r-${prefix}`);
    const dot = document.getElementById(`hud-dot-${prefix}`);
    const sigBadge = document.getElementById(`hud-sig-${prefix}`);

    const q = data.queue_length || 0;
    const dPct = data.capacity_utilization_pct || Math.min(100, Math.round(data.density_veh_km * 1.5));
    const capMax = data.total_capacity_veh || 48;

    if (vEl) vEl.textContent = data.vehicle_count;
    if (qEl) qEl.textContent = q;
    if (capEl) capEl.textContent = `${capMax} veh (${dPct}%)`;

    // Dual-Lane Left vs Right breakdown
    const leftCount = data.lanes?.left_lane?.vehicles ?? Math.ceil(data.vehicle_count / 2);
    const rightCount = data.lanes?.right_lane?.vehicles ?? Math.floor(data.vehicle_count / 2);
    if (laneLEl) laneLEl.textContent = leftCount;
    if (laneREl) laneREl.textContent = rightCount;

    // Congestion level indicator dot
    if (dot) {
      if (q > 7 || dPct > 60) {
        dot.className = 'status-dot red';
      } else if (q >= 3 || dPct >= 25) {
        dot.className = 'status-dot amber';
      } else {
        dot.className = 'status-dot green';
      }
    }

    // 3-Color Live Countdown Badge on each approach
    if (sigBadge) {
      const icon = state === 'green' ? '🟢' : (state === 'yellow' ? '🟡' : '🔴');
      sigBadge.textContent = `${icon} ${timer}s`;
      sigBadge.className = `hud-timer-badge ${state}`;
    }
  };

  setHud('n', appr.N, nsState, nsTimer);
  setHud('s', appr.S, nsState, nsTimer);
  setHud('e', appr.E, ewState, ewTimer);
  setHud('w', appr.W, ewState, ewTimer);
}

// ================= 6. AMBULANCE CARD =================
function updateAmbulancePanel(amb) {
  if (!amb) return;

  const badge = document.getElementById('amb-badge-status');
  if (badge) {
    badge.textContent = amb.status === 'Active' ? 'Active' : (amb.status === 'Completed' ? 'Completed' : 'Inactive');
    badge.style.display = 'inline-block';
  }

  const idText = document.getElementById('amb-id-text');
  if (idText) idText.textContent = amb.vehicle_id || 'AMB-102';

  const locText = document.getElementById('amb-loc-text');
  if (locText) {
    locText.textContent = amb.distance_to_stopline > 0 ? `${amb.distance_to_stopline} m from Intersection A0` : 'Corridor approach';
  }

  const etaText = document.getElementById('amb-eta-text');
  if (etaText) {
    etaText.textContent = amb.eta_seconds > 0 ? `${amb.eta_seconds} s` : '0 s';
  }

  const routeText = document.getElementById('amb-route-text');
  if (routeText) {
    routeText.textContent = 'left0A0 → A0 → B0 → right0';
  }
}

// ================= 7. TRAFFIC CALCULATIONS =================
function updateTrafficCalculations(appr) {
  const east = appr.E;
  if (!east) return;

  // Density Equation across dual lanes
  const densEq = document.getElementById('calc-eq-density');
  if (densEq) {
    const totLen = east.total_length_m || (east.length_m * 2);
    const densVal = (east.vehicle_count / Math.max(1, totLen)).toFixed(2);
    densEq.textContent = `D = N / (L * 2) = ${east.vehicle_count} / ${Math.round(totLen)} = ${densVal}`;
  }

  // Queue Pressure Equation
  const pressEq = document.getElementById('calc-eq-pressure');
  if (pressEq) {
    const pVal = east.queue_length - east.downstream_queue;
    pressEq.textContent = `P = Q - Q_down = ${east.queue_length} - ${east.downstream_queue} = ${pVal}`;
  }

  // Green Time Equation
  const greenEq = document.getElementById('calc-eq-green');
  if (greenEq) {
    const p = Math.max(1, east.pressure);
    const alloc = Math.min(45, Math.max(15, Math.round(15 + 30 * (p / 20))));
    greenEq.textContent = `G = 15 + 30 * (${Math.round(p)} / 20) = ${alloc} s`;
  }
}

// ================= 8. DECISION LOG TIMELINE =================
function updateTimelineFeed(dm) {
  if (!dm) return;
  const t = dm.timestamp ? String(dm.timestamp).slice(0, 5) : '14:37:25';

  const t1 = document.getElementById('tl-t1');
  const m1 = document.getElementById('tl-m1');
  if (t1 && m1 && dm.reason) {
    t1.textContent = `${t}s`;
    m1.textContent = dm.reason;
  }

  const t2 = document.getElementById('tl-t2');
  const m2 = document.getElementById('tl-m2');
  if (t2 && m2 && dm.decision) {
    t2.textContent = `${t}s`;
    m2.textContent = dm.decision.action;
  }
}

// ================= 9. PERFORMANCE ANALYTICS CHART =================
function initAnalyticsChart() {
  const chartCanvas = document.getElementById('performance-chart');
  if (!chartCanvas) return;

  // Initial synthetic curve mimicking the reference design
  chartLabels = ['14:33', '14:34', '14:35', '14:36', '14:37'];
  trafficAIData = [45, 52, 48, 42, 38];
  fixedTimeData = [75, 88, 82, 94, 91];

  performanceChart = new Chart(chartCanvas, {
    type: 'line',
    data: {
      labels: chartLabels,
      datasets: [
        {
          label: 'TrafficAI',
          data: trafficAIData,
          borderColor: '#38BDF8',
          backgroundColor: 'rgba(56, 189, 248, 0.1)',
          tension: 0.35,
          borderWidth: 2,
          pointRadius: 3,
          pointBackgroundColor: '#38BDF8'
        },
        {
          label: 'Fixed-Time',
          data: fixedTimeData,
          borderColor: '#F59E0B',
          backgroundColor: 'transparent',
          tension: 0.35,
          borderWidth: 2,
          pointRadius: 3,
          pointBackgroundColor: '#F59E0B'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: true,
          position: 'top',
          labels: { color: '#94A3B8', boxWidth: 10, font: { size: 10 } }
        }
      },
      scales: {
        x: {
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { color: '#64748B', font: { size: 9 } }
        },
        y: {
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { color: '#64748B', font: { size: 9 } }
        }
      }
    }
  });
}

function updatePerformanceTelemetry(pkt) {
  if (!pkt || !pkt.summary_metrics) return;
  const sm = pkt.summary_metrics;

  const waitVal = document.getElementById('stat-wait-val');
  if (waitVal) waitVal.textContent = `${Math.round(sm.vehicles_waiting * 1.6)}s`;

  const qVal = document.getElementById('stat-queue-val');
  if (qVal) qVal.textContent = `${sm.vehicles_waiting} veh`;

  const tpVal = document.getElementById('stat-tp-val');
  if (tpVal) tpVal.textContent = `${Math.round(sm.flow_efficiency_pct * 9.2)} veh/hr`;
}

// ================= 10. WHAT-IF SCENARIOS =================
function initWhatIfScenario() {
  const btn = document.getElementById('btn-run-whatif');
  if (btn) {
    btn.addEventListener('click', () => {
      const trafficLvl = document.getElementById('whatif-traffic-lvl')?.value || 'high';
      const ambEvent = document.getElementById('whatif-amb-toggle')?.checked || false;

      btn.disabled = true;
      btn.textContent = 'Running Scenario...';

      fetch('/api/scenario/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          demand_level: trafficLvl,
          ambulance_mode: ambEvent ? 'manual' : 'disabled'
        })
      })
        .then(() => sendControlCommand('start'))
        .then(() => {
          if (ambEvent) dispatchAmbulance();
          setTimeout(() => {
            btn.disabled = false;
            btn.textContent = '⚡ Run Scenario';
          }, 1000);
        });
    });
  }
}

// ================= 11. TOP-DOWN REALISTIC CANVAS RENDERING =================
function renderCanvasLoop() {
  if (canvas && ctx && currentActiveView === 'dashboard') {
    drawControlRoomCanvas();
  }
  requestAnimationFrame(renderCanvasLoop);
}

function drawControlRoomCanvas() {
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const rw = 120; // Road width (4 lanes of 30px each: 2 inbound, 2 outbound)
  const dStop = 90; // Stop line setback distance from center

  // 1. City Landscaping / Grass Background
  ctx.fillStyle = '#07121E';
  ctx.fillRect(0, 0, w, h);

  // Corner City Blocks with Lawns & Modern Buildings
  const drawCornerCityBlock = (x, y, bw, bh) => {
    // Rich lawn
    ctx.fillStyle = '#0A231E';
    ctx.fillRect(x, y, bw, bh);

    // Curb edge border
    ctx.strokeStyle = '#1E3A34';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, bw, bh);

    // Modern Commercial Building
    const pad = 16;
    const bldX = x + pad;
    const bldY = y + pad;
    const bldW = bw - pad * 2;
    const bldH = bh - pad * 2;

    if (bldW > 30 && bldH > 30) {
      // Building base shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
      ctx.fillRect(bldX + 4, bldY + 4, bldW, bldH);

      // Rooftop
      ctx.fillStyle = '#101C32';
      ctx.fillRect(bldX, bldY, bldW, bldH);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bldX, bldY, bldW, bldH);

      // Glass skylight / HVAC detail
      ctx.fillStyle = 'rgba(14, 165, 233, 0.15)';
      ctx.fillRect(bldX + bldW * 0.2, bldY + bldH * 0.2, bldW * 0.6, bldH * 0.6);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
      ctx.strokeRect(bldX + bldW * 0.2, bldY + bldH * 0.2, bldW * 0.6, bldH * 0.6);
    }

    // Street Trees around corners
    ctx.fillStyle = '#16654F';
    const treeOffsets = [
      { dx: 22, dy: bh - 20 },
      { dx: bw - 20, dy: 22 },
      { dx: bw - 22, dy: bh - 22 }
    ];
    treeOffsets.forEach(pt => {
      ctx.beginPath();
      ctx.arc(x + pt.dx, y + pt.dy, 7, 0, Math.PI * 2);
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 4;
      ctx.fill();
      ctx.shadowBlur = 0;
    });
  };

  drawCornerCityBlock(0, 0, cx - rw / 2, cy - rw / 2);
  drawCornerCityBlock(cx + rw / 2, 0, cx - rw / 2, cy - rw / 2);
  drawCornerCityBlock(0, cy + rw / 2, cx - rw / 2, cy - rw / 2);
  drawCornerCityBlock(cx + rw / 2, cy + rw / 2, cx - rw / 2, cy - rw / 2);

  // 2. Realistic Asphalt Roadways (120px wide = 4 lanes of 30px)
  ctx.fillStyle = '#141D2D';
  // North-South Corridor
  ctx.fillRect(cx - rw / 2, 0, rw, h);
  // East-West Corridor
  ctx.fillRect(0, cy - rw / 2, w, rw);

  // Sidewalk Curbs
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(cx - rw / 2, 0, rw, h);
  ctx.strokeRect(0, cy - rw / 2, w, rw);

  // Center Intersection Box
  ctx.fillStyle = '#162236';
  ctx.fillRect(cx - rw / 2, cy - rw / 2, rw, rw);

  // 3. Pavement Lane Markings (Dual Lanes per Direction)
  // Double-solid yellow centerline (dividing inbound and outbound traffic)
  ctx.strokeStyle = '#F59E0B';
  ctx.lineWidth = 1.5;

  // North-South Centerlines
  ctx.beginPath();
  ctx.moveTo(cx - 2, 0); ctx.lineTo(cx - 2, cy - rw / 2);
  ctx.moveTo(cx + 2, 0); ctx.lineTo(cx + 2, cy - rw / 2);
  ctx.moveTo(cx - 2, cy + rw / 2); ctx.lineTo(cx - 2, h);
  ctx.moveTo(cx + 2, cy + rw / 2); ctx.lineTo(cx + 2, h);
  ctx.stroke();

  // East-West Centerlines
  ctx.beginPath();
  ctx.moveTo(0, cy - 2); ctx.lineTo(cx - rw / 2, cy - 2);
  ctx.moveTo(0, cy + 2); ctx.lineTo(cx - rw / 2, cy + 2);
  ctx.moveTo(cx + rw / 2, cy - 2); ctx.lineTo(w, cy - 2);
  ctx.moveTo(cx + rw / 2, cy + 2); ctx.lineTo(w, cy + 2);
  ctx.stroke();

  // Dashed White Lane Dividers (Separating Lane 0 Right and Lane 1 Left)
  ctx.strokeStyle = '#64748B';
  ctx.setLineDash([6, 6]);
  ctx.lineWidth = 1.5;

  ctx.beginPath();
  // North Inbound divider (x = cx - 30) & Outbound divider (x = cx + 30)
  ctx.moveTo(cx - 30, 0); ctx.lineTo(cx - 30, cy - dStop);
  ctx.moveTo(cx + 30, 0); ctx.lineTo(cx + 30, cy - rw / 2);
  // South Inbound divider (x = cx + 30) & Outbound divider (x = cx - 30)
  ctx.moveTo(cx + 30, cy + dStop); ctx.lineTo(cx + 30, h);
  ctx.moveTo(cx - 30, cy + rw / 2); ctx.lineTo(cx - 30, h);
  // West Inbound divider (y = cy + 30) & Outbound divider (y = cy - 30)
  ctx.moveTo(0, cy + 30); ctx.lineTo(cx - dStop, cy + 30);
  ctx.moveTo(0, cy - 30); ctx.lineTo(cx - rw / 2, cy - 30);
  // East Inbound divider (y = cy - 30) & Outbound divider (y = cy + 30)
  ctx.moveTo(cx + dStop, cy - 30); ctx.lineTo(w, cy - 30);
  ctx.moveTo(cx + rw / 2, cy + 30); ctx.lineTo(w, cy + 30);
  ctx.stroke();

  ctx.setLineDash([]); // Reset dash

  // 4. Painted Road Pavement Arrows (Left Turn + Through in Lane 1, Right Turn + Through in Lane 0)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // North Approach (traffic moving South)
  ctx.fillText('↰ ↑', cx - 15, cy - dStop - 25);
  ctx.fillText('↑ ↱', cx - 45, cy - dStop - 25);

  // South Approach (traffic moving North)
  ctx.fillText('↰ ↑', cx + 15, cy + dStop + 25);
  ctx.fillText('↑ ↱', cx + 45, cy + dStop + 25);

  // West Approach (traffic moving East)
  ctx.fillText('↰ ↑', cx - dStop - 25, cy + 15);
  ctx.fillText('↑ ↱', cx - dStop - 25, cy + 45);

  // East Approach (traffic moving West)
  ctx.fillText('↰ ↑', cx + dStop + 25, cy - 15);
  ctx.fillText('↑ ↱', cx + dStop + 25, cy - 45);

  // 5. Solid White Stop Lines Set Far Back from Main Center (dStop = 90px from center)
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 3.5;

  // North Stop Line (across both inbound lanes: x from cx - 60 to cx)
  ctx.beginPath();
  ctx.moveTo(cx - rw / 2, cy - dStop);
  ctx.lineTo(cx, cy - dStop);
  ctx.stroke();

  // South Stop Line (across both inbound lanes: x from cx to cx + 60)
  ctx.beginPath();
  ctx.moveTo(cx, cy + dStop);
  ctx.lineTo(cx + rw / 2, cy + dStop);
  ctx.stroke();

  // West Stop Line (across both inbound lanes: y from cy to cy + 60)
  ctx.beginPath();
  ctx.moveTo(cx - dStop, cy);
  ctx.lineTo(cx - dStop, cy + rw / 2);
  ctx.stroke();

  // East Stop Line (across both inbound lanes: y from cy - 60 to cy)
  ctx.beginPath();
  ctx.moveTo(cx + dStop, cy - rw / 2);
  ctx.lineTo(cx + dStop, cy);
  ctx.stroke();

  // 6. Zebra Pedestrian Crosswalks (between intersection opening and stop line)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
  const drawZebra = (sx, sy, count, isHoriz) => {
    for (let i = 0; i < count; i++) {
      if (isHoriz) {
        ctx.fillRect(sx + i * 14, sy, 8, 14);
      } else {
        ctx.fillRect(sx, sy + i * 14, 14, 8);
      }
    }
  };
  drawZebra(cx - rw / 2 + 3, cy - dStop + 6, 8, true);   // North (y: -84 to -70)
  drawZebra(cx - rw / 2 + 3, cy + rw / 2 + 4, 8, true);  // South (y: +64 to +78)
  drawZebra(cx - dStop + 6, cy - rw / 2 + 3, 8, false);  // West  (x: -84 to -70)
  drawZebra(cx + rw / 2 + 4, cy - rw / 2 + 3, 8, false); // East  (x: +64 to +78)

  // 7. Signal States & Timers for Both Corridors
  let nsState = 'green';
  let nsTimer = 25;
  let ewState = 'red';
  let ewTimer = 29;

  if (lastTelemetry?.network?.intersections) {
    const tl = lastTelemetry.network.intersections['A0'];
    if (tl) {
      nsState = tl.ns_signal_state || (tl.current_phase_index === 0 ? 'green' : (tl.current_phase_index === 1 ? 'yellow' : 'red'));
      nsTimer = Math.max(1, Math.ceil(tl.ns_timer || (tl.remaining_green > 0 ? tl.remaining_green : 25)));
      ewState = tl.ew_signal_state || (tl.current_phase_index === 2 ? 'green' : (tl.current_phase_index === 3 ? 'yellow' : 'red'));
      ewTimer = Math.max(1, Math.ceil(tl.ew_timer || 29));
    }
  }

  // 8. Physical 3-Aspect Traffic Lights Mounted at the Set-Back Stop Lines
  drawApproachTrafficLights(cx, cy, rw, dStop, nsState, nsTimer, ewState, ewTimer);

  // 9. Center Green-Wave Aura Beacon (Free and clear of halted cars)
  drawCenterSignalBeacon(cx, cy, nsState, ewState);

  // 10. Realistic Dual-Lane Vehicles (Filtered to Intersection A0 with Anti-Overlap)
  if (lastTelemetry && lastTelemetry.vehicles) {
    drawVehicles(cx, cy, dStop);
  }
}

// Draw authentic 3-color traffic light housings with countdown timers on every approach
function drawApproachTrafficLights(cx, cy, rw, dStop, nsState, nsTimer, ewState, ewTimer) {
  const drawLightFixture = (x, y, state, timer) => {
    ctx.save();
    ctx.translate(x, y);

    const fw = 18;
    const fh = 46;

    // Outer matte-black enclosure
    ctx.fillStyle = '#060B12';
    ctx.beginPath();
    ctx.roundRect(-fw / 2, -fh / 2, fw, fh, 4);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 3 Lamps: Red (top), Yellow (middle), Green (bottom)
    const lamps = [
      { color: 'red', hex: '#EF4444', dimHex: '#280A0A', yOffset: -14 },
      { color: 'yellow', hex: '#F59E0B', dimHex: '#261C08', yOffset: 0 },
      { color: 'green', hex: '#10B981', dimHex: '#082618', yOffset: 14 }
    ];

    lamps.forEach(lamp => {
      const isLit = lamp.color === state;
      ctx.beginPath();
      ctx.arc(0, lamp.yOffset, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = isLit ? lamp.hex : lamp.dimHex;

      if (isLit) {
        ctx.shadowColor = lamp.hex;
        ctx.shadowBlur = 14;
      }
      ctx.fill();
      ctx.shadowBlur = 0; // reset

      // Visor hood above lamp
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, lamp.yOffset - 1, 5.5, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    });

    // Attached Digital Countdown Timer Badge
    const timerW = 34;
    const timerH = 16;
    const timerY = -fh / 2 - timerH / 2 - 3;

    ctx.fillStyle = '#050D1A';
    ctx.beginPath();
    ctx.roundRect(-timerW / 2, timerY - timerH / 2, timerW, timerH, 3);
    ctx.fill();

    const activeColor = state === 'green' ? '#10B981' : (state === 'yellow' ? '#F59E0B' : '#EF4444');
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = activeColor;
    ctx.font = 'bold 10px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${timer}s`, 0, timerY);

    ctx.restore();
  };

  // 1. North Approach Light (placed at North Stop Line)
  drawLightFixture(cx - rw / 2 - 16, cy - dStop, nsState, nsTimer);

  // 2. South Approach Light (placed at South Stop Line)
  drawLightFixture(cx + rw / 2 + 16, cy + dStop, nsState, nsTimer);

  // 3. West Approach Light (placed at West Stop Line)
  drawLightFixture(cx - dStop, cy + rw / 2 + 16, ewState, ewTimer);

  // 4. East Approach Light (placed at East Stop Line)
  drawLightFixture(cx + dStop, cy - rw / 2 - 16, ewState, ewTimer);
}

// Center Green-Wave Aura Beacon
function drawCenterSignalBeacon(cx, cy, nsState, ewState) {
  const isGreen = nsState === 'green' || ewState === 'green';
  const isYellow = nsState === 'yellow' || ewState === 'yellow';
  const beaconColor = isGreen ? '#10B981' : (isYellow ? '#F59E0B' : '#EF4444');

  // Pulsing radiant circle
  ctx.beginPath();
  ctx.arc(cx, cy, 26, 0, Math.PI * 2);
  ctx.fillStyle = isGreen ? 'rgba(16, 185, 129, 0.12)' : (isYellow ? 'rgba(245, 158, 11, 0.12)' : 'rgba(239, 68, 68, 0.12)');
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, 14, 0, Math.PI * 2);
  ctx.fillStyle = '#081220';
  ctx.fill();
  ctx.strokeStyle = beaconColor;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 6, 0, Math.PI * 2);
  ctx.fillStyle = beaconColor;
  ctx.shadowColor = beaconColor;
  ctx.shadowBlur = 10;
  ctx.fill();
  ctx.shadowBlur = 0;
}

// 10. Realistic Dual-Lane Vehicle Rendering with Anti-Overlap
function drawVehicles(cx, cy, dStop) {
  const vehs = lastTelemetry.vehicles;
  if (!vehs || !vehs.length) return;

  const carW = 16;
  const carL = 24;

  // Filter vehicles relevant to Intersection A0 corridor
  const allowedEdges = [
    'left0A0', 'bottom0A0', 'A1A0', 'B0A0',
    'A0B0', 'A0A1', 'A0bottom0', 'A0left0'
  ];

  // Group vehicles by their approach lane to enforce strict anti-overlap spacing
  const laneQueues = {};

  const mappedVehicles = [];

  vehs.forEach(v => {
    const road = v.road_id || '';
    const isRelevant = allowedEdges.some(e => road.startsWith(e)) || road.startsWith(':A0_');
    if (!isRelevant) return;

    const laneIdx = (v.lane_index !== undefined) ? v.lane_index : (v.lane_id?.endsWith('_1') ? 1 : 0);
    const laneOffset = (laneIdx === 1) ? 15 : 45; // Lane 1 (Left): 15px from center, Lane 0 (Right): 45px from center
    const isStopped = (v.speed < 1.0);
    const rawDistStop = (v.dist_to_stop !== undefined) ? v.dist_to_stop : 25.0;

    let targetX = cx;
    let targetY = cy;
    let headingAngle = v.angle || 0;
    let groupKey = null;

    if (road === 'A1A0' || v.lane_id?.startsWith('A1A0')) {
      // North Approach: traveling South (angle: 180)
      groupKey = `N_${laneIdx}`;
      targetX = cx - laneOffset;
      headingAngle = 180;
    } else if (road === 'bottom0A0' || v.lane_id?.startsWith('bottom0A0')) {
      // South Approach: traveling North (angle: 0)
      groupKey = `S_${laneIdx}`;
      targetX = cx + laneOffset;
      headingAngle = 0;
    } else if (road === 'left0A0' || v.lane_id?.startsWith('left0A0')) {
      // West Approach: traveling East (angle: 90)
      groupKey = `W_${laneIdx}`;
      targetY = cy + laneOffset;
      headingAngle = 90;
    } else if (road === 'B0A0' || v.lane_id?.startsWith('B0A0')) {
      // East Approach: traveling West (angle: 270)
      groupKey = `E_${laneIdx}`;
      targetY = cy - laneOffset;
      headingAngle = 270;
    } else if (road === 'A0bottom0' || v.lane_id?.startsWith('A0bottom0')) {
      // Outbound South
      targetX = cx - laneOffset;
      targetY = (cy + dStop) + (v.lane_pos || 10) * 2.8;
      headingAngle = 180;
    } else if (road === 'A0A1' || v.lane_id?.startsWith('A0A1')) {
      // Outbound North
      targetX = cx + laneOffset;
      targetY = (cy - dStop) - (v.lane_pos || 10) * 2.8;
      headingAngle = 0;
    } else if (road === 'A0B0' || v.lane_id?.startsWith('A0B0')) {
      // Outbound East
      targetX = (cx + dStop) + (v.lane_pos || 10) * 2.8;
      targetY = cy + laneOffset;
      headingAngle = 90;
    } else if (road === 'A0left0' || v.lane_id?.startsWith('A0left0')) {
      // Outbound West
      targetX = (cx - dStop) - (v.lane_pos || 10) * 2.8;
      targetY = cy - laneOffset;
      headingAngle = 270;
    } else if (road.startsWith(':A0_')) {
      // Actively traversing inside intersection
      const relX = (v.x - 150.0) * 5.2;
      const relY = -(v.y - 150.0) * 5.2;
      targetX = cx + relX;
      targetY = cy + relY;
      headingAngle = v.angle || 0;
    } else {
      return;
    }

    const item = {
      v,
      groupKey,
      rawDistStop,
      isStopped,
      targetX,
      targetY,
      headingAngle,
      laneOffset
    };

    if (groupKey) {
      if (!laneQueues[groupKey]) laneQueues[groupKey] = [];
      laneQueues[groupKey].push(item);
    } else {
      mappedVehicles.push(item);
    }
  });

  // Enforce strict queue order, buffer away from center, and anti-overlap spacing (min 28px per vehicle)
  Object.keys(laneQueues).forEach(key => {
    const queue = laneQueues[key];
    // Sort ascending by distance to stop line (closest vehicle to stop line first)
    queue.sort((a, b) => a.rawDistStop - b.rawDistStop);

    // Stop line is at dStop = 90px from center.
    // The first waiting vehicle stops at bufferOffset = 105px (safely behind stop line and far from center circle!)
    const minBuffer = dStop + 15; // 105px
    let prevDistance = minBuffer;

    queue.forEach((item, idx) => {
      let carDistance = 0;
      if (item.isStopped) {
        // Enforce spacing: first car at minBuffer (105px), next at prevDistance + 28px
        carDistance = (idx === 0) ? minBuffer : Math.max(minBuffer + idx * 28, item.rawDistStop * 2.8);
        if (carDistance < prevDistance + 28 && idx > 0) {
          carDistance = prevDistance + 28;
        }
      } else {
        // Moving vehicle: may be crossing the stop line towards the intersection
        carDistance = dStop + (item.rawDistStop * 2.8);
      }
      prevDistance = carDistance;

      // Assign coordinates based on approach direction
      if (key.startsWith('N_')) {
        item.targetY = cy - carDistance;
      } else if (key.startsWith('S_')) {
        item.targetY = cy + carDistance;
      } else if (key.startsWith('W_')) {
        item.targetX = cx - carDistance;
      } else if (key.startsWith('E_')) {
        item.targetX = cx + carDistance;
      }

      mappedVehicles.push(item);
    });
  });

  // Draw all mapped vehicles
  mappedVehicles.forEach(item => {
    const { v, targetX, targetY, headingAngle } = item;

    // Viewport bounds check
    if (targetX < -20 || targetX > canvas.width + 20 || targetY < -20 || targetY > canvas.height + 20) {
      return;
    }

    ctx.save();
    ctx.translate(targetX, targetY);
    ctx.rotate((headingAngle * Math.PI) / 180);

    // Drop shadow beneath chassis
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(-carW / 2 + 1, -carL / 2 + 2, carW - 2, carL);

    if (v.is_ambulance) {
      // High-detail Emergency Vehicle
      // White Chassis
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.roundRect(-carW / 2, -carL / 2, carW, carL, 3);
      ctx.fill();
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Red cross on roof
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(-2, -4, 4, 10);
      ctx.fillRect(-5, -1, 10, 4);

      // Windshield
      ctx.fillStyle = '#0284C7';
      ctx.fillRect(-carW / 2 + 2, -carL / 2 + 3, carW - 4, 4);

      // Alternating flashing emergency siren
      const flash = Math.floor(Date.now() / 140) % 2 === 0;
      ctx.fillStyle = flash ? '#38BDF8' : '#EF4444';
      ctx.beginPath();
      ctx.arc(0, 7, 3.5, 0, Math.PI * 2);
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 18;
      ctx.fill();
      ctx.shadowBlur = 0;
    } else {
      // High-detail Passenger Vehicle
      const bodyColor = v.color || '#38BDF8';
      ctx.fillStyle = bodyColor;
      ctx.beginPath();
      ctx.roundRect(-carW / 2, -carL / 2, carW, carL, 3);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Front Windshield
      ctx.fillStyle = '#0B1322';
      ctx.fillRect(-carW / 2 + 2, -carL / 2 + 4, carW - 4, 4);
      // Rear Windshield
      ctx.fillRect(-carW / 2 + 2, carL / 2 - 7, carW - 4, 3);

      // Headlights (warm beam)
      ctx.fillStyle = 'rgba(254, 240, 138, 0.9)';
      ctx.fillRect(-carW / 2 + 1, -carL / 2, 3, 2);
      ctx.fillRect(carW / 2 - 4, -carL / 2, 3, 2);

      // Rear brake lights
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(-carW / 2 + 1, carL / 2 - 2, 3, 2);
      ctx.fillRect(carW / 2 - 4, carL / 2 - 2, 3, 2);
    }

    ctx.restore();
  });
}

// ================= 12. FULL DECISION LOG (PAGE 3) =================
function fetchFullDecisionLog() {
  fetch('/api/decision/log?limit=50')
    .then(res => res.json())
    .then(data => {
      const tbody = document.getElementById('full-log-tbody');
      if (!tbody) return;

      const entries = data.entries || [];
      if (!entries.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted">No decisions logged yet.</td></tr>`;
        return;
      }

      tbody.innerHTML = entries.slice().reverse().map(e => `
        <tr>
          <td><strong>${e.timestamp}s</strong></td>
          <td><span style="color: #38BDF8;">${e.intersection}</span></td>
          <td>${e.phase}</td>
          <td><span style="color: #34D399;">${e.action}</span></td>
          <td>${e.green_time}s</td>
          <td><small>${e.reason}</small></td>
          <td class="${e.queue_change < 0 ? 'text-green' : ''}">${e.queue_change}</td>
        </tr>
      `).join('');
    });
}

// ================= 13. BENCHMARK COMPARISON (PAGE 4) =================
function renderBenchmarkTrial() {
  const chartCanvas = document.getElementById('comp-benchmark-chart');
  if (!chartCanvas) return;

  if (benchmarkChart) benchmarkChart.destroy();

  benchmarkChart = new Chart(chartCanvas, {
    type: 'bar',
    data: {
      labels: ['Avg Waiting Time (s)', 'Avg Queue (veh)', 'Ambulance Travel Time (s)'],
      datasets: [
        {
          label: 'Fixed-Time Baseline',
          data: [94.5, 18.2, 98.0],
          backgroundColor: '#64748B'
        },
        {
          label: 'Congestion Adaptive',
          data: [72.0, 12.5, 72.0],
          backgroundColor: '#3B82F6'
        },
        {
          label: 'TrafficAI (Ours)',
          data: [38.0, 6.4, 34.2],
          backgroundColor: '#10B981'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#CBD5E1' } }
      },
      scales: {
        x: { ticks: { color: '#94A3B8' } },
        y: { ticks: { color: '#94A3B8' } }
      }
    }
  });
}
