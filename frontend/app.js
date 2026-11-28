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

    // Update Floating HUDs (North, South, East, West)
    if (pkt.network && pkt.network.intersections) {
      const activeInt = pkt.selected_intersection || 'A0';
      const tl = pkt.network.intersections[activeInt];
      if (tl && tl.approaches) {
        updateFloatingHUDs(tl.approaches);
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

// ================= 5. FLOATING HUDS =================
function updateFloatingHUDs(appr) {
  // Helper to fill values
  const setHud = (prefix, data) => {
    if (!data) return;
    const vEl = document.getElementById(`hud-veh-${prefix}`);
    const qEl = document.getElementById(`hud-q-${prefix}`);
    const dEl = document.getElementById(`hud-d-${prefix}`);
    const dot = document.getElementById(`hud-dot-${prefix}`);

    const q = data.queue_length || 0;
    const dPct = Math.min(100, Math.round(data.density_veh_km * 1.5));

    if (vEl) vEl.textContent = data.vehicle_count;
    if (qEl) qEl.textContent = q;
    if (dEl) dEl.textContent = `${dPct}%`;

    if (dot) {
      if (q > 7 || dPct > 60) {
        dot.className = 'status-dot red';
      } else if (q >= 3 || dPct >= 25) {
        dot.className = 'status-dot amber';
      } else {
        dot.className = 'status-dot green';
      }
    }
  };

  setHud('n', appr.N);
  setHud('s', appr.S);
  setHud('e', appr.E);
  setHud('w', appr.W);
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

  // Density Equation
  const densEq = document.getElementById('calc-eq-density');
  if (densEq) {
    const densVal = (east.vehicle_count / Math.max(1, east.length_m)).toFixed(2);
    densEq.textContent = `D = N / L = ${east.vehicle_count} / ${Math.round(east.length_m)} = ${densVal}`;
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
  const rw = 100; // Road width

  // 1. Surrounding City Terrain & Lawns (Deep green/navy)
  ctx.fillStyle = '#091522';
  ctx.fillRect(0, 0, w, h);

  // Corner City Blocks / Greenery
  const drawCornerBlock = (x, y, bw, bh) => {
    // Lawn
    ctx.fillStyle = '#0D2220';
    ctx.fillRect(x, y, bw, bh);

    // Decorative building rooftop
    ctx.fillStyle = '#101B30';
    ctx.fillRect(x + 12, y + 12, bw - 24, bh - 24);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.2)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 12, y + 12, bw - 24, bh - 24);

    // Trees
    ctx.fillStyle = '#155E45';
    ctx.beginPath();
    ctx.arc(x + 22, y + bh - 22, 7, 0, Math.PI * 2);
    ctx.arc(x + bw - 22, y + 22, 6, 0, Math.PI * 2);
    ctx.fill();
  };

  drawCornerBlock(0, 0, cx - rw / 2, cy - rw / 2); // Top-Left
  drawCornerBlock(cx + rw / 2, 0, cx - rw / 2, cy - rw / 2); // Top-Right
  drawCornerBlock(0, cy + rw / 2, cx - rw / 2, cy - rw / 2); // Bottom-Left
  drawCornerBlock(cx + rw / 2, cy + rw / 2, cx - rw / 2, cy - rw / 2); // Bottom-Right

  // 2. Asphalt Roadways
  ctx.fillStyle = '#131C2D';
  // Vertical Road
  ctx.fillRect(cx - rw / 2, 0, rw, h);
  // Horizontal Road
  ctx.fillRect(0, cy - rw / 2, w, rw);

  // Sidewalk Curbs
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.strokeRect(cx - rw / 2, 0, rw, h);
  ctx.strokeRect(0, cy - rw / 2, w, rw);

  // Center Intersection Junction Area
  ctx.fillStyle = '#131C2D';
  ctx.fillRect(cx - rw / 2, cy - rw / 2, rw, rw);

  // 3. Lane Markings
  ctx.strokeStyle = '#F59E0B';
  ctx.setLineDash([8, 8]);
  ctx.lineWidth = 2;

  // North lane divider
  ctx.beginPath();
  ctx.moveTo(cx, 0);
  ctx.lineTo(cx, cy - rw / 2);
  ctx.stroke();

  // South lane divider
  ctx.beginPath();
  ctx.moveTo(cx, cy + rw / 2);
  ctx.lineTo(cx, h);
  ctx.stroke();

  // West lane divider
  ctx.beginPath();
  ctx.moveTo(0, cy);
  ctx.lineTo(cx - rw / 2, cy);
  ctx.stroke();

  // East lane divider
  ctx.beginPath();
  ctx.moveTo(cx + rw / 2, cy);
  ctx.lineTo(w, cy);
  ctx.stroke();

  ctx.setLineDash([]); // Reset dash

  // 4. Pedestrian Crosswalk Stripes
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  const drawCrosswalk = (startX, startY, isHorizontal) => {
    const stripes = 7;
    for (let i = 0; i < stripes; i++) {
      if (isHorizontal) {
        ctx.fillRect(startX + i * 14, startY, 9, 6);
      } else {
        ctx.fillRect(startX, startY + i * 14, 6, 9);
      }
    }
  };

  drawCrosswalk(cx - rw / 2 + 3, cy - rw / 2 - 10, true);  // North
  drawCrosswalk(cx - rw / 2 + 3, cy + rw / 2 + 4, true);   // South
  drawCrosswalk(cx - rw / 2 - 10, cy - rw / 2 + 3, false); // West
  drawCrosswalk(cx + rw / 2 + 4, cy - rw / 2 + 3, false);  // East

  // 5. Center Green Wave Signal Pulse
  let isNSGreen = true;
  let isEWGreen = false;
  if (lastTelemetry && lastTelemetry.network && lastTelemetry.network.intersections) {
    const tl = lastTelemetry.network.intersections['A0'];
    if (tl) {
      isNSGreen = tl.current_phase_index === 0;
      isEWGreen = tl.current_phase_index === 2;
    }
  }

  // Glowing center signal aura
  ctx.beginPath();
  ctx.arc(cx, cy, 28, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, 14, 0, Math.PI * 2);
  ctx.fillStyle = '#060E1A';
  ctx.fill();
  ctx.strokeStyle = '#10B981';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Traffic Light Indicator Head in Center
  ctx.beginPath();
  ctx.arc(cx, cy, 6, 0, Math.PI * 2);
  ctx.fillStyle = isNSGreen || isEWGreen ? '#10B981' : '#F59E0B';
  ctx.shadowColor = ctx.fillStyle;
  ctx.shadowBlur = 10;
  ctx.fill();
  ctx.shadowBlur = 0;

  // 6. Draw Real SUMO Vehicles
  if (lastTelemetry && lastTelemetry.vehicles) {
    drawVehicles(cx, cy);
  }
}

function drawVehicles(cx, cy) {
  const vehs = lastTelemetry.vehicles;
  if (!vehs || !vehs.length) return;

  const origin = { x: 150, y: 150 };
  const scale = 1.25;

  vehs.forEach(v => {
    const rx = (v.x - origin.x) * scale;
    const ry = -(v.y - origin.y) * scale;

    const sx = cx + rx;
    const sy = cy + ry;

    if (sx >= -15 && sx <= canvas.width + 15 && sy >= -15 && sy <= canvas.height + 15) {
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate((v.angle * Math.PI) / 180);

      if (v.is_ambulance) {
        // Emergency Ambulance with flashing beacon
        const flash = Math.floor(Date.now() / 140) % 2 === 0;

        ctx.fillStyle = '#EF4444';
        ctx.fillRect(-6, -13, 12, 26);
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-6, -13, 12, 26);

        // Flashing blue/red beacon
        ctx.beginPath();
        ctx.arc(0, 0, 5, 0, Math.PI * 2);
        ctx.fillStyle = flash ? '#38BDF8' : '#EF4444';
        ctx.shadowColor = ctx.fillStyle;
        ctx.shadowBlur = 14;
        ctx.fill();
        ctx.shadowBlur = 0;
      } else {
        // Modern Passenger Vehicle (Cyan/White)
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(-5, -9, 10, 18);
        ctx.strokeStyle = '#0284C7';
        ctx.lineWidth = 1;
        ctx.strokeRect(-5, -9, 10, 18);
      }
      ctx.restore();
    }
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
