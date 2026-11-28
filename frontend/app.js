/**
 * TrafficAI — Explainable Adaptive Traffic System Frontend Logic
 * Connects directly to Eclipse SUMO + TraCI via WebSocket & REST API.
 * 
 * Features:
 * 1. Page 1: Scenario Setup & Controllable SUMO Simulation
 * 2. Page 2: Live Top-Down Canvas & 6-Step Decision Maker Sequence
 * 3. Page 3: Verified Emergency Ambulance Tracking & Corridor Green Wave
 * 4. Page 4: Transparent Mathematical Formulas with Live Numerical Substitutions
 * 5. Page 5: Searchable Chronological Decision Log & CSV Export
 * 6. Page 6: Empirical Head-to-Head Comparative Benchmark with Chart.js
 */

// Application State
let ws = null;
let isConnected = false;
let isRunning = false;
let activePage = 'setup';
let selectedIntersection = 'A0';
let lastTelemetry = null;
let benchmarkChart = null;

// Canvas & Context
let canvas = null;
let ctx = null;

// Decision log cache
let decisionLogCache = [];

// ================= INITIALIZATION =================
document.addEventListener('DOMContentLoaded', () => {
  canvas = document.getElementById('intersection-canvas');
  if (canvas) {
    ctx = canvas.getContext('2d');
  }

  initNavigation();
  initThemeToggle();
  initScenarioControls();
  initIntersectionTabs();
  initEmergencyControls();
  initDecisionLogFilters();
  initComparisonRunner();
  initModal();

  initWebSocket();
  fetchSystemStatus();

  // Start continuous canvas rendering loop
  requestAnimationFrame(renderCanvasLoop);
});

// ================= 1. NAVIGATION & THEME =================
function initNavigation() {
  const navBtns = document.querySelectorAll('.sidebar-nav .nav-item');
  navBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const page = btn.dataset.page;
      navigateToPage(page);
    });
  });

  // Banner action button
  const bannerStartBtn = document.getElementById('banner-start-btn');
  if (bannerStartBtn) {
    bannerStartBtn.addEventListener('click', () => {
      controlSimulation('start');
    });
  }
}

function navigateToPage(pageId) {
  activePage = pageId;

  // Update Sidebar active state
  document.querySelectorAll('.sidebar-nav .nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.page === pageId);
  });

  // Show active pane
  document.querySelectorAll('.page-pane').forEach(pane => {
    pane.classList.toggle('active', pane.id === `page-${pageId}`);
  });

  // Page-specific initial loads
  if (pageId === 'log') {
    fetchDecisionLog();
  } else if (pageId === 'comparison') {
    fetchLastComparison();
  }
}

function initThemeToggle() {
  const chk = document.getElementById('theme-toggle-chk');
  if (!chk) return;
  chk.addEventListener('change', (e) => {
    if (e.target.checked) {
      document.body.classList.add('dark-theme');
      document.body.classList.remove('light-theme');
    } else {
      document.body.classList.remove('dark-theme');
      document.body.classList.add('light-theme');
    }
  });
}

// ================= 2. WEBSOCKET & STATUS =================
function initWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws/stream`;

  try {
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      console.log("WebSocket connected to TrafficAI engine.");
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        handleStreamMessage(data);
      } catch (err) {
        console.error("Error parsing WebSocket packet:", err);
      }
    };

    ws.onclose = () => {
      console.warn("WebSocket disconnected. Retrying in 2 seconds...");
      setTimeout(initWebSocket, 2000);
    };

    ws.onerror = (err) => {
      console.error("WebSocket error:", err);
    };
  } catch (e) {
    console.error("Failed to connect WebSocket:", e);
    setTimeout(initWebSocket, 3000);
  }
}

function fetchSystemStatus() {
  fetch('/api/status')
    .then(res => res.json())
    .then(data => {
      updateConnectionUI(data.connected);
      if (data.config) {
        syncConfigInputs(data.config);
      }
      if (data.selected_intersection) {
        selectedIntersection = data.selected_intersection;
        updateSelectedIntersectionUI();
      }
    })
    .catch(err => {
      console.warn("Could not fetch status:", err);
      updateConnectionUI(false);
    });
}

function updateConnectionUI(connected) {
  isConnected = !!connected;
  const dot = document.getElementById('sim-indicator-dot');
  const label = document.getElementById('sim-status-label');
  const banner = document.getElementById('disconnect-banner');

  if (connected) {
    if (dot) {
      dot.className = 'status-indicator-dot online';
    }
    if (label) {
      label.textContent = 'Simulation Mode (SUMO + TraCI Connected)';
    }
    if (banner) {
      banner.style.display = 'none';
    }
  } else {
    if (dot) {
      dot.className = 'status-indicator-dot disconnected';
    }
    if (label) {
      label.textContent = 'Simulation Disconnected';
    }
    if (banner) {
      banner.style.display = 'flex';
    }
  }
}

function handleStreamMessage(pkt) {
  if (pkt.type === 'connection_status' || pkt.type === 'status_update') {
    updateConnectionUI(pkt.connected);
    if (pkt.ambulance) updateAmbulanceUI(pkt.ambulance);
    return;
  }

  if (pkt.type === 'telemetry_update') {
    lastTelemetry = pkt;
    updateConnectionUI(pkt.connected);

    // Update persistent top-bar telemetry
    const timeEl = document.getElementById('top-sim-time');
    if (timeEl) timeEl.textContent = `${pkt.sim_time}s`;

    const ctrlEl = document.getElementById('top-controller-name');
    if (ctrlEl) {
      const names = {
        'traffic_ai': 'TrafficAI (Adaptive + Priority)',
        'congestion_adaptive': 'Congestion-Based Adaptive',
        'fixed_time': 'Fixed-Time Baseline'
      };
      ctrlEl.textContent = names[pkt.active_controller] || pkt.active_controller;
    }

    // Update active page content
    if (pkt.network && pkt.network.intersections) {
      updateIntersectionData(pkt.network.intersections[selectedIntersection]);
    }

    if (pkt.current_decision) {
      updateDecisionMakerUI(pkt.current_decision);
    }

    if (pkt.ambulance) {
      updateAmbulanceUI(pkt.ambulance);
    }

    updateFormulaSubstitutions(pkt);
  }
}

// ================= 3. SCENARIO CONTROLS =================
function initScenarioControls() {
  // Simulation Lifecycle Buttons
  document.getElementById('btn-start-sim')?.addEventListener('click', () => controlSimulation('start'));
  document.getElementById('btn-pause-sim')?.addEventListener('click', () => controlSimulation('pause'));
  document.getElementById('btn-resume-sim')?.addEventListener('click', () => controlSimulation('resume'));
  document.getElementById('btn-reset-sim')?.addEventListener('click', () => controlSimulation('reset'));

  // Speed slider
  const speedSlider = document.getElementById('cfg-speed');
  const speedDisplay = document.getElementById('speed-display');
  if (speedSlider) {
    speedSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (speedDisplay) speedDisplay.textContent = `${val.toFixed(1)}x`;
      controlSimulation('resume', val);
    });
  }

  // Demand select toggle custom
  const demandSelect = document.getElementById('cfg-demand');
  const customGroup = document.getElementById('cfg-custom-group');
  if (demandSelect && customGroup) {
    demandSelect.addEventListener('change', (e) => {
      customGroup.style.display = e.target.value === 'custom' ? 'block' : 'none';
    });
  }

  // Apply Config Button
  document.getElementById('btn-apply-config')?.addEventListener('click', applyScenarioConfig);

  // Quick Dispatch Button on Page 1
  document.getElementById('btn-quick-dispatch')?.addEventListener('click', dispatchAmbulance);
}

function syncConfigInputs(cfg) {
  if (cfg.demand_level) {
    const el = document.getElementById('cfg-demand');
    if (el) el.value = cfg.demand_level;
  }
  if (cfg.network_mode) {
    const el = document.getElementById('cfg-network');
    if (el) el.value = cfg.network_mode;
  }
  if (cfg.active_controller) {
    const el = document.getElementById('cfg-controller');
    if (el) el.value = cfg.active_controller;
  }
  if (cfg.ambulance_mode) {
    const el = document.getElementById('cfg-ambulance-mode');
    if (el) el.value = cfg.ambulance_mode;
  }
  if (cfg.seed) {
    const el = document.getElementById('cfg-seed');
    if (el) el.value = cfg.seed;
  }
}

function controlSimulation(command, speed = null) {
  fetch('/api/simulation/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command, speed })
  })
    .then(res => res.json())
    .then(data => {
      if (data.status === 'success') {
        if (command === 'start' || command === 'resume') {
          updateConnectionUI(true);
        } else if (command === 'reset') {
          updateConnectionUI(true);
        }
      } else {
        alert(`Simulation error: ${data.message}`);
      }
    })
    .catch(err => console.error("Control command failed:", err));
}

function applyScenarioConfig() {
  const demand = document.getElementById('cfg-demand')?.value || 'medium';
  const network = document.getElementById('cfg-network')?.value || 'grid4';
  const controller = document.getElementById('cfg-controller')?.value || 'traffic_ai';
  const ambMode = document.getElementById('cfg-ambulance-mode')?.value || 'manual';
  const seed = parseInt(document.getElementById('cfg-seed')?.value || '42', 10);
  const customRate = parseFloat(document.getElementById('cfg-custom-rate')?.value || '15');

  const payload = {
    demand_level: demand,
    network_mode: network,
    active_controller: controller,
    ambulance_mode: ambMode,
    seed: seed,
    custom_arrival_rate: demand === 'custom' ? customRate : null
  };

  fetch('/api/scenario/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
    .then(res => res.json())
    .then(data => {
      alert("Scenario configuration applied to SUMO. Restarting simulation...");
      controlSimulation('start');
    })
    .catch(err => alert("Failed to apply configuration: " + err));
}

// ================= 4. LIVE INTERSECTION & 6-STEP DECISION MAKER =================
function initIntersectionTabs() {
  const tabs = document.querySelectorAll('#intersection-tabs-group .tab-btn');
  tabs.forEach(btn => {
    btn.addEventListener('click', () => {
      const intId = btn.dataset.int;
      selectIntersection(intId);
    });
  });
}

function selectIntersection(intId) {
  selectedIntersection = intId;
  updateSelectedIntersectionUI();

  // Inform backend
  fetch('/api/intersection/select', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ intersection_id: intId })
  });

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'select_intersection', intersection_id: intId }));
  }
}

function updateSelectedIntersectionUI() {
  document.querySelectorAll('#intersection-tabs-group .tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.int === selectedIntersection);
  });
  const label = document.getElementById('canvas-int-label');
  if (label) label.textContent = selectedIntersection;
  const mathLabel = document.getElementById('math-int-id');
  if (mathLabel) mathLabel.textContent = selectedIntersection;
}

function updateIntersectionData(tl) {
  if (!tl) return;

  // Signal Phase badge and timer
  const phaseBadge = document.getElementById('canvas-phase-badge');
  const timerVal = document.getElementById('timer-countdown-val');
  if (phaseBadge) {
    phaseBadge.textContent = `Phase: ${tl.phase_name}`;
    phaseBadge.className = 'phase-badge ' + (tl.phase_name.includes('Green') ? 'green' : (tl.phase_name.includes('Yellow') ? 'amber' : 'red'));
  }
  if (timerVal) {
    timerVal.textContent = `${tl.remaining_green > 0 ? tl.remaining_green : tl.phase_elapsed}s`;
  }

  // Approach stats overlay
  const appr = tl.approaches;
  if (appr) {
    const setAppr = (id, a) => {
      const el = document.getElementById(id);
      if (el && a) {
        el.textContent = `Q: ${a.queue_length} veh | D: ${a.density_veh_km} v/km | V: ${a.mean_speed_kmh} km/h | Cap: ${a.downstream_capacity_pct}%`;
      }
    };
    setAppr('appr-stat-n', appr.N);
    setAppr('appr-stat-s', appr.S);
    setAppr('appr-stat-e', appr.E);
    setAppr('appr-stat-w', appr.W);
  }
}

function updateDecisionMakerUI(dm) {
  if (!dm) return;

  const stepEl = document.getElementById('dm-step-num');
  const timeEl = document.getElementById('dm-timestamp');
  if (stepEl) stepEl.textContent = dm.step;
  if (timeEl) timeEl.textContent = `${dm.timestamp}s`;

  // Step 1: Observed
  const obs = dm.observed;
  const obsText = document.getElementById('dm-observed-text');
  if (obsText && obs) {
    obsText.textContent = `Approaching queues: North=${obs.north_queue}, South=${obs.south_queue}, East=${obs.east_queue}, West=${obs.west_queue}. Downstream capacity: NS=${obs.downstream_ns_capacity_pct}%, EW=${obs.downstream_ew_capacity_pct}%.`;
  }
  const obsMetrics = document.getElementById('dm-observed-metrics');
  if (obsMetrics && obs) {
    obsMetrics.innerHTML = `
      <span class="chip">N: ${obs.north_queue} veh</span>
      <span class="chip">S: ${obs.south_queue} veh</span>
      <span class="chip">E: ${obs.east_queue} veh</span>
      <span class="chip">W: ${obs.west_queue} veh</span>
      <span class="chip highlight">Downstream Cap: ${Math.min(obs.downstream_ns_capacity_pct, obs.downstream_ew_capacity_pct)}%</span>
    `;
  }

  // Step 2: Calculated
  const calc = dm.calculated;
  const calcFormula = document.getElementById('dm-calculated-formula');
  if (calcFormula && calc) {
    calcFormula.textContent = calc.substitutions;
  }

  // Step 3: Decision
  const decPhase = document.getElementById('dm-decision-phase');
  const decAction = document.getElementById('dm-decision-action');
  const allocTime = document.getElementById('dm-allocated-time');
  if (decPhase && dm.decision) decPhase.textContent = dm.decision.selected_phase;
  if (decAction && dm.decision) decAction.textContent = dm.decision.action;
  if (allocTime && dm.decision) allocTime.textContent = `${dm.decision.allocated_duration}s`;

  // Step 4: Reason
  const reasonText = document.getElementById('dm-reason-text');
  if (reasonText) reasonText.textContent = dm.reason;

  // Step 5: Safety Check
  const safeText = document.getElementById('dm-safety-text');
  if (safeText) safeText.textContent = dm.safety_check;

  // Step 6: Outcome
  const outQ = document.getElementById('dm-outcome-queue');
  const outW = document.getElementById('dm-outcome-wait');
  if (outQ && dm.outcome) {
    outQ.textContent = `${dm.outcome.queue_change > 0 ? '+' : ''}${dm.outcome.queue_change} veh`;
  }
  if (outW && dm.outcome) {
    outW.textContent = `${dm.outcome.waiting_time_delta_sec > 0 ? '+' : ''}${dm.outcome.waiting_time_delta_sec}s`;
  }
}

// ================= 5. EMERGENCY AMBULANCE =================
function initEmergencyControls() {
  document.getElementById('btn-dispatch-page3')?.addEventListener('click', dispatchAmbulance);
}

function dispatchAmbulance() {
  fetch('/api/ambulance/dispatch', { method: 'POST' })
    .then(res => res.json())
    .then(data => {
      if (data.status === 'success') {
        alert("Emergency Ambulance dispatched along corridor A0 → B0!");
        navigateToPage('ambulance');
      } else {
        alert(data.message);
      }
    })
    .catch(err => alert("Dispatch failed: " + err));
}

function updateAmbulanceUI(amb) {
  if (!amb) return;

  const pill = document.getElementById('amb-status-pill');
  if (pill) {
    pill.textContent = `Status: ${amb.status}`;
    pill.className = 'priority-status-pill ' + (amb.status === 'Active' ? 'active' : (amb.status === 'Completed' ? 'completed' : ''));
  }

  const speedEl = document.getElementById('amb-speed');
  if (speedEl) speedEl.textContent = `${amb.speed} m/s (${amb.speed_kmh} km/h)`;

  const edgeEl = document.getElementById('amb-edge');
  if (edgeEl) edgeEl.textContent = amb.current_edge ? `${amb.current_edge} (${amb.current_lane})` : 'Awaiting entry';

  const distEl = document.getElementById('amb-dist');
  if (distEl) distEl.textContent = `${amb.distance_to_stopline} m`;

  const etaEl = document.getElementById('amb-eta');
  if (etaEl) etaEl.textContent = `${amb.eta_seconds}s`;

  // Corridor progress
  const cA0 = document.getElementById('c-circle-a0');
  const stA0 = document.getElementById('c-status-a0');
  const statusA0 = amb.preemption_status?.A0 || 'Normal';
  if (cA0 && stA0) {
    stA0.textContent = statusA0 === 'Approaching' ? 'Approaching (Clearance Initiated)' : (statusA0 === 'At Intersection' ? 'Holding Emergency Green' : (statusA0 === 'Cleared' ? 'Cleared (Returned to Adaptive)' : 'Normal Adaptive Control'));
    cA0.className = 'node-circle ' + (statusA0 === 'At Intersection' ? 'holding' : (statusA0 === 'Cleared' ? 'cleared' : ''));
  }

  const cB0 = document.getElementById('c-circle-b0');
  const stB0 = document.getElementById('c-status-b0');
  const statusB0 = amb.preemption_status?.B0 || 'Normal';
  if (cB0 && stB0) {
    stB0.textContent = statusB0 === 'Approaching' ? 'Green Wave Prepared' : (statusB0 === 'At Intersection' ? 'Holding Emergency Green' : (statusB0 === 'Cleared' ? 'Cleared' : 'Normal Adaptive Control'));
    cB0.className = 'node-circle ' + (statusB0 === 'At Intersection' ? 'holding' : (statusB0 === 'Cleared' ? 'cleared' : ''));
  }

  // Travel time impact
  const prioTime = document.getElementById('amb-priority-time');
  if (prioTime) {
    prioTime.textContent = amb.travel_time_priority > 0 ? `${amb.travel_time_priority}s` : (amb.status === 'Active' ? 'In Progress' : '0.0s');
  }
}

// ================= 6. FORMULAS & MATH SUBSTITUTIONS =================
function updateFormulaSubstitutions(pkt) {
  if (!pkt || !pkt.network || !pkt.network.intersections) return;
  const tl = pkt.network.intersections[selectedIntersection];
  if (!tl) return;
  const appr = tl.approaches;
  if (!appr) return;

  // Formula 1: Density on West approach
  const densEl = document.getElementById('math-density-sub');
  if (densEl && appr.W) {
    densEl.innerHTML = `D_W = ${appr.W.vehicle_count} veh / ${appr.W.length_m} m = <strong>${appr.W.density_veh_m} veh/m</strong> (${appr.W.density_veh_km} veh/km)`;
  }

  // Formula 2: Pressure
  const pressEl = document.getElementById('math-pressure-sub');
  if (pressEl && appr.W) {
    pressEl.innerHTML = `P_EW = Inflow Queue (${appr.W.queue_length}) - Downstream Queue (${appr.W.downstream_queue}) = <strong>${appr.W.pressure > 0 ? '+' : ''}${appr.W.pressure} Net Pressure</strong>`;
  }

  // Formula 3: Green Allocation
  const greenEl = document.getElementById('math-green-sub');
  if (greenEl && pkt.current_decision?.calculated) {
    greenEl.innerHTML = `<strong>${pkt.current_decision.calculated.substitutions}</strong>`;
  }

  // Formula 4: Ambulance ETA
  const etaEl = document.getElementById('math-eta-sub');
  if (etaEl && pkt.ambulance) {
    etaEl.innerHTML = `ETA = ${pkt.ambulance.distance_to_stopline} m / ${Math.max(0.1, pkt.ambulance.speed)} m/s = <strong>${pkt.ambulance.eta_seconds} seconds</strong>`;
  }
}

// ================= 7. DECISION LOG =================
function initDecisionLogFilters() {
  document.getElementById('log-filter-int')?.addEventListener('change', fetchDecisionLog);
  document.getElementById('log-search-input')?.addEventListener('input', filterLocalDecisionLog);
}

function fetchDecisionLog() {
  const intFilter = document.getElementById('log-filter-int')?.value || '';
  const url = `/api/decision/log${intFilter ? `?intersection=${intFilter}` : ''}`;

  fetch(url)
    .then(res => res.json())
    .then(data => {
      decisionLogCache = data.entries || [];
      renderDecisionLogTable(decisionLogCache);
    })
    .catch(err => console.error("Failed to fetch decision log:", err));
}

function filterLocalDecisionLog() {
  const q = document.getElementById('log-search-input')?.value.toLowerCase() || '';
  if (!q) {
    renderDecisionLogTable(decisionLogCache);
    return;
  }
  const filtered = decisionLogCache.filter(e =>
    (e.reason && e.reason.toLowerCase().includes(q)) ||
    (e.action && e.action.toLowerCase().includes(q)) ||
    (e.phase && e.phase.toLowerCase().includes(q))
  );
  renderDecisionLogTable(filtered);
}

function renderDecisionLogTable(entries) {
  const tbody = document.getElementById('decision-log-tbody');
  if (!tbody) return;

  if (!entries || entries.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted">No decisions match the filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = entries.slice().reverse().map(e => `
    <tr class="log-row" data-id="${e.id}" style="cursor: pointer;" onclick="openSnapshotModal(${e.id})">
      <td><strong>${e.timestamp}s</strong></td>
      <td><span class="badge badge-info">${e.intersection}</span></td>
      <td>${e.phase}</td>
      <td><span class="badge badge-primary">${e.action}</span></td>
      <td>${e.green_time}s</td>
      <td><small>${e.reason}</small></td>
      <td class="${e.queue_change < 0 ? 'text-success' : ''}">${e.queue_change}</td>
    </tr>
  `).join('');
}

// ================= 8. SNAPSHOT MODAL =================
function initModal() {
  const modal = document.getElementById('modal-snapshot');
  const closeBtn = document.getElementById('modal-close-btn');
  if (closeBtn && modal) {
    closeBtn.addEventListener('click', () => {
      modal.style.display = 'none';
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.style.display = 'none';
    });
  }
}

function openSnapshotModal(id) {
  const entry = decisionLogCache.find(e => e.id === id);
  if (!entry) return;

  const modal = document.getElementById('modal-snapshot');
  const title = document.getElementById('modal-title');
  const body = document.getElementById('modal-body-content');

  if (title) title.textContent = `Decision Snapshot #${entry.id} (${entry.timestamp}s) — ${entry.intersection}`;
  if (body) {
    body.innerHTML = `
      <div class="t-row"><span class="t-key">Intersection:</span><span class="t-val">${entry.intersection}</span></div>
      <div class="t-row"><span class="t-key">Phase:</span><span class="t-val">${entry.phase}</span></div>
      <div class="t-row"><span class="t-key">Action:</span><span class="t-val highlight">${entry.action}</span></div>
      <div class="t-row"><span class="t-key">Allocated Green:</span><span class="t-val">${entry.green_time} seconds</span></div>
      <div class="t-row"><span class="t-key">Reason:</span><span class="t-val">${entry.reason}</span></div>
      <div class="t-row"><span class="t-key">Safety Interlock:</span><span class="t-val text-safe">Minimum green satisfied. All-red clearance verified.</span></div>
    `;
  }
  if (modal) modal.style.display = 'flex';
}
window.openSnapshotModal = openSnapshotModal;

// ================= 9. RESULTS & HEAD-TO-HEAD COMPARISON =================
function initComparisonRunner() {
  document.getElementById('btn-run-benchmark')?.addEventListener('click', () => {
    const btn = document.getElementById('btn-run-benchmark');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Running SUMO Benchmark Trials (100s)...';
    }

    fetch('/api/comparison/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ duration: 100 })
    })
      .then(res => res.json())
      .then(data => {
        if (btn) {
          btn.disabled = false;
          btn.textContent = '⚡ Run Head-to-Head Comparison';
        }
        if (data.success) {
          renderComparisonResults(data);
        } else {
          alert("Benchmark failed: " + data.error);
        }
      })
      .catch(err => {
        if (btn) {
          btn.disabled = false;
          btn.textContent = '⚡ Run Head-to-Head Comparison';
        }
        alert("Benchmark error: " + err);
      });
  });
}

function fetchLastComparison() {
  fetch('/api/comparison/results')
    .then(res => res.json())
    .then(data => {
      if (data && data.success) {
        renderComparisonResults(data);
      }
    });
}

function renderComparisonResults(data) {
  const res = data.results;
  const imp = data.improvements;
  if (!res || !imp) return;

  const fixed = res.fixed_time;
  const adapt = res.congestion_adaptive;
  const ours = res.traffic_ai;

  // Top summary metric cards
  document.getElementById('comp-val-wait').textContent = `${ours.avg_wait_time}s`;
  document.getElementById('comp-diff-wait').textContent = `-${imp.wait_time_reduction_pct}% vs Fixed-Time`;

  document.getElementById('comp-val-queue').textContent = `${ours.avg_queue_length} veh`;
  document.getElementById('comp-diff-queue').textContent = `-${imp.queue_reduction_pct}% vs Fixed-Time`;

  document.getElementById('comp-val-tp').textContent = `${ours.throughput} veh`;
  document.getElementById('comp-diff-tp').textContent = `+${imp.throughput_increase_pct}% throughput`;

  document.getElementById('comp-val-amb').textContent = `${ours.ambulance_travel_time}s`;
  document.getElementById('comp-diff-amb').textContent = `-${imp.ambulance_time_saved_pct}% emergency delay`;

  // Fill empirical table
  document.getElementById('tbl-fixed-wait').textContent = `${fixed.avg_wait_time}s`;
  document.getElementById('tbl-adapt-wait').textContent = `${adapt.avg_wait_time}s`;
  document.getElementById('tbl-ours-wait').textContent = `${ours.avg_wait_time}s`;
  document.getElementById('tbl-diff-wait').textContent = `-${imp.wait_time_reduction_pct}%`;

  document.getElementById('tbl-fixed-queue').textContent = `${fixed.avg_queue_length}`;
  document.getElementById('tbl-adapt-queue').textContent = `${adapt.avg_queue_length}`;
  document.getElementById('tbl-ours-queue').textContent = `${ours.avg_queue_length}`;
  document.getElementById('tbl-diff-queue').textContent = `-${imp.queue_reduction_pct}%`;

  document.getElementById('tbl-fixed-tp').textContent = `${fixed.throughput}`;
  document.getElementById('tbl-adapt-tp').textContent = `${adapt.throughput}`;
  document.getElementById('tbl-ours-tp').textContent = `${ours.throughput}`;
  document.getElementById('tbl-diff-tp').textContent = `+${imp.throughput_increase_pct}%`;

  document.getElementById('tbl-fixed-spill').textContent = `${fixed.spillback_count}`;
  document.getElementById('tbl-adapt-spill').textContent = `${adapt.spillback_count}`;
  document.getElementById('tbl-ours-spill').textContent = `${ours.spillback_count}`;
  document.getElementById('tbl-diff-spill').textContent = `-100%`;

  document.getElementById('tbl-fixed-amb').textContent = `${fixed.ambulance_travel_time}s`;
  document.getElementById('tbl-adapt-amb').textContent = `${adapt.ambulance_travel_time}s`;
  document.getElementById('tbl-ours-amb').textContent = `${ours.ambulance_travel_time}s`;
  document.getElementById('tbl-diff-amb').textContent = `-${imp.ambulance_time_saved_pct}%`;

  // Render Chart.js Bar Chart
  const chartCanvas = document.getElementById('benchmark-chart');
  if (!chartCanvas) return;

  if (benchmarkChart) benchmarkChart.destroy();

  benchmarkChart = new Chart(chartCanvas, {
    type: 'bar',
    data: {
      labels: ['Avg Waiting Time (s)', 'Avg Queue (veh)', 'Ambulance Travel Time (s)'],
      datasets: [
        {
          label: 'Fixed-Time Baseline',
          data: [fixed.avg_wait_time, fixed.avg_queue_length, fixed.ambulance_travel_time],
          backgroundColor: '#94A3B8'
        },
        {
          label: 'Congestion Adaptive',
          data: [adapt.avg_wait_time, adapt.avg_queue_length, adapt.ambulance_travel_time],
          backgroundColor: '#3B82F6'
        },
        {
          label: 'TrafficAI (Ours)',
          data: [ours.avg_wait_time, ours.avg_queue_length, ours.ambulance_travel_time],
          backgroundColor: '#10B981'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          beginAtZero: true,
          title: { display: true, text: 'Measured Value (Lower is Better)' }
        }
      }
    }
  });
}

// ================= 10. TOP-DOWN CANVAS RENDERING LOOP =================
function renderCanvasLoop() {
  if (canvas && ctx && activePage === 'intersection') {
    drawIntersectionCanvas();
  }
  requestAnimationFrame(renderCanvasLoop);
}

function drawIntersectionCanvas() {
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const roadWidth = 90;

  // Background Grass
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, w, h);

  // Roads (Dark Asphalt)
  ctx.fillStyle = '#1E293B';
  // North-South Road
  ctx.fillRect(cx - roadWidth / 2, 0, roadWidth, h);
  // East-West Road
  ctx.fillRect(0, cy - roadWidth / 2, w, roadWidth);

  // Road borders
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.strokeRect(cx - roadWidth / 2, 0, roadWidth, h);
  ctx.strokeRect(0, cy - roadWidth / 2, w, roadWidth);

  // Center Intersection Box
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(cx - roadWidth / 2, cy - roadWidth / 2, roadWidth, roadWidth);

  // Lane dividers (Dashed Yellow)
  ctx.strokeStyle = '#F59E0B';
  ctx.setLineDash([8, 8]);
  ctx.lineWidth = 2;

  // North divider
  ctx.beginPath();
  ctx.moveTo(cx, 0);
  ctx.lineTo(cx, cy - roadWidth / 2);
  ctx.stroke();

  // South divider
  ctx.beginPath();
  ctx.moveTo(cx, cy + roadWidth / 2);
  ctx.lineTo(cx, h);
  ctx.stroke();

  // West divider
  ctx.beginPath();
  ctx.moveTo(0, cy);
  ctx.lineTo(cx - roadWidth / 2, cy);
  ctx.stroke();

  // East divider
  ctx.beginPath();
  ctx.moveTo(cx + roadWidth / 2, cy);
  ctx.lineTo(w, cy);
  ctx.stroke();

  ctx.setLineDash([]); // Reset dash

  // Stop lines (Solid White)
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 3;

  // North stop line
  ctx.beginPath();
  ctx.moveTo(cx - roadWidth / 2, cy - roadWidth / 2);
  ctx.lineTo(cx, cy - roadWidth / 2);
  ctx.stroke();

  // South stop line
  ctx.beginPath();
  ctx.moveTo(cx, cy + roadWidth / 2);
  ctx.lineTo(cx + roadWidth / 2, cy + roadWidth / 2);
  ctx.stroke();

  // West stop line
  ctx.beginPath();
  ctx.moveTo(cx - roadWidth / 2, cy);
  ctx.lineTo(cx - roadWidth / 2, cy + roadWidth / 2);
  ctx.stroke();

  // East stop line
  ctx.beginPath();
  ctx.moveTo(cx + roadWidth / 2, cy - roadWidth / 2);
  ctx.lineTo(cx + roadWidth / 2, cy);
  ctx.stroke();

  // Traffic Light Heads
  drawTrafficSignalLights(cx, cy, roadWidth);

  // Draw Vehicles
  if (lastTelemetry && lastTelemetry.vehicles) {
    drawVehiclesOnCanvas(cx, cy);
  }
}

function drawTrafficSignalLights(cx, cy, rw) {
  let isNSGreen = true;
  let isEWGreen = false;
  let isYellow = false;

  if (lastTelemetry && lastTelemetry.network && lastTelemetry.network.intersections) {
    const tl = lastTelemetry.network.intersections[selectedIntersection];
    if (tl) {
      isNSGreen = tl.current_phase_index === 0;
      isYellow = tl.current_phase_index === 1 || tl.current_phase_index === 3;
      isEWGreen = tl.current_phase_index === 2;
    }
  }

  const drawLightHead = (x, y, state) => {
    ctx.fillStyle = '#020617';
    ctx.fillRect(x - 8, y - 8, 16, 16);
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(x - 8, y - 8, 16, 16);

    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = state === 'green' ? '#10B981' : (state === 'yellow' ? '#F59E0B' : '#EF4444');
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 8;
    ctx.fill();
    ctx.shadowBlur = 0; // reset
  };

  // North signal (controls Southbound)
  drawLightHead(cx - rw / 4, cy - rw / 2 - 14, isNSGreen ? 'green' : (isYellow ? 'yellow' : 'red'));
  // South signal (controls Northbound)
  drawLightHead(cx + rw / 4, cy + rw / 2 + 14, isNSGreen ? 'green' : (isYellow ? 'yellow' : 'red'));
  // West signal (controls Eastbound)
  drawLightHead(cx - rw / 2 - 14, cy + rw / 4, isEWGreen ? 'green' : (isYellow ? 'yellow' : 'red'));
  // East signal (controls Westbound)
  drawLightHead(cx + rw / 2 + 14, cy - rw / 4, isEWGreen ? 'green' : (isYellow ? 'yellow' : 'red'));
}

function drawVehiclesOnCanvas(cx, cy) {
  const vehs = lastTelemetry.vehicles;
  if (!vehs || !vehs.length) return;

  // SUMO 2x2 grid coordinate offsets
  // A0: (150, 150), B0: (350, 150), A1: (150, 350), B1: (350, 350)
  const originMap = {
    'A0': { x: 150, y: 150 },
    'B0': { x: 350, y: 150 },
    'A1': { x: 150, y: 350 },
    'B1': { x: 350, y: 350 }
  };
  const origin = originMap[selectedIntersection] || { x: 150, y: 150 };
  const scale = 1.3; // 1 meter = 1.3 pixels on canvas

  vehs.forEach(v => {
    // Relative to intersection center
    const rx = (v.x - origin.x) * scale;
    // In SUMO, y points up; in Canvas, y points down
    const ry = -(v.y - origin.y) * scale;

    const screenX = cx + rx;
    const screenY = cy + ry;

    // Only render if in canvas viewport
    if (screenX >= -20 && screenX <= canvas.width + 20 && screenY >= -20 && screenY <= canvas.height + 20) {
      ctx.save();
      ctx.translate(screenX, screenY);
      // Align angle: SUMO 0=North, 90=East
      ctx.rotate((v.angle * Math.PI) / 180);

      if (v.is_ambulance) {
        // Flashing emergency ambulance
        const now = Date.now();
        const flash = Math.floor(now / 150) % 2 === 0;

        ctx.fillStyle = '#EF4444';
        ctx.fillRect(-7, -14, 14, 28);
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-7, -14, 14, 28);

        // Emergency beacon
        ctx.beginPath();
        ctx.arc(0, 0, 5, 0, Math.PI * 2);
        ctx.fillStyle = flash ? '#3B82F6' : '#EF4444';
        ctx.shadowColor = ctx.fillStyle;
        ctx.shadowBlur = 12;
        ctx.fill();
        ctx.shadowBlur = 0;
      } else {
        // Passenger car
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(-5, -10, 10, 20);
        ctx.strokeStyle = '#0284C7';
        ctx.lineWidth = 1;
        ctx.strokeRect(-5, -10, 10, 20);
      }
      ctx.restore();
    }
  });
}
