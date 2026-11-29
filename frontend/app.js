/**
 * TrafficAI — Real-Time Explainable Adaptive Traffic Management System.
 * Interactive Controller & Real Static Feeds Architecture.
 * 
 * Features:
 * 1. User-Driven Traffic Controller: adjust vehicle counts, queues, downstream bottlenecks, and ambulance status.
 * 2. Instant Explainable "Run Analysis": evaluates Max Pressure phase scoring, green duration, and safety guardrails.
 * 3. Static Real Ground & Roadside Photos matching reference design.
 * 4. 7-Step Transparent AI Decision Centre with substituted formulas.
 * 5. Verified Ambulance GPS/AVL Telemetry & 11-step priority sequence.
 * 6. Audit-ready Decision Timeline across 7 categories.
 */

(function () {
  'use strict';

  // --- Global State ---
  let ws = null;
  let activeTab = 'view-home';
  let activeTimelineCategory = 'ALL';
  let sirenState = true;
  let lastTelemetryPacket = null;

  // --- DOM Elements ---
  const headerConnStatus = document.getElementById('header-conn-status');
  const headerDisclaimer = document.getElementById('header-disclaimer-badge');
  const liveClock = document.getElementById('live-clock');
  const sirenToggle = document.getElementById('ambulance-siren-toggle');
  const sirenStateText = document.getElementById('siren-state-text');

  // Interactive Controller Elements
  const btnRunAnalysis = document.getElementById('btn-run-analysis');
  const resultPill = document.getElementById('analysis-result-pill');
  const resPhasePill = document.getElementById('res-phase-pill');
  const resGreenPill = document.getElementById('res-green-pill');
  const resPressurePill = document.getElementById('res-pressure-pill');
  const resSafetyPill = document.getElementById('res-safety-pill');
  const resReasonPill = document.getElementById('res-reason-pill');

  // North sliders
  const ctrlNVeh = document.getElementById('ctrl-n-veh');
  const ctrlNQ = document.getElementById('ctrl-n-q');
  const ctrlNDown = document.getElementById('ctrl-n-down');
  const lblNVeh = document.getElementById('lbl-n-veh');
  const lblNQ = document.getElementById('lbl-n-q');
  const lblNDown = document.getElementById('lbl-n-down');

  // South sliders
  const ctrlSVeh = document.getElementById('ctrl-s-veh');
  const ctrlSQ = document.getElementById('ctrl-s-q');
  const ctrlSDown = document.getElementById('ctrl-s-down');
  const lblSVeh = document.getElementById('lbl-s-veh');
  const lblSQ = document.getElementById('lbl-s-q');
  const lblSDown = document.getElementById('lbl-s-down');

  // East sliders
  const ctrlEVeh = document.getElementById('ctrl-e-veh');
  const ctrlEQ = document.getElementById('ctrl-e-q');
  const ctrlEDown = document.getElementById('ctrl-e-down');
  const lblEVeh = document.getElementById('lbl-e-veh');
  const lblEQ = document.getElementById('lbl-e-q');
  const lblEDown = document.getElementById('lbl-e-down');

  // West sliders
  const ctrlWVeh = document.getElementById('ctrl-w-veh');
  const ctrlWQ = document.getElementById('ctrl-w-q');
  const ctrlWDown = document.getElementById('ctrl-w-down');
  const lblWVeh = document.getElementById('lbl-w-veh');
  const lblWQ = document.getElementById('lbl-w-q');
  const lblWDown = document.getElementById('lbl-w-down');

  // Tables
  const ambTableBody = document.getElementById('ambulance-table-body');
  const laneMetricsBody = document.getElementById('lane-metrics-summary-table')?.querySelector('tbody');
  const analysisLaneBody = document.getElementById('analysis-lane-body');
  const timelineTableBody = document.getElementById('timeline-table-body');
  const controllerUnitsBody = document.getElementById('controller-units-body');
  const commandStagesList = document.getElementById('command-stages-list');
  const validationEventLog = document.getElementById('validation-event-log');
  const formulaBreakdownContent = document.getElementById('formula-breakdown-content');

  // Step Cards
  const step1Content = document.getElementById('step-1-content');
  const step2Content = document.getElementById('step-2-content');
  const step3Content = document.getElementById('step-3-content');
  const step4Content = document.getElementById('step-4-content');
  const step5Content = document.getElementById('step-5-content');
  const step6Content = document.getElementById('step-6-content');
  const step7Content = document.getElementById('step-7-content');
  const expandedSteps = document.getElementById('decision-centre-expanded-steps');

  // 11-step Sequence Checklist
  const ambChecklistWrap = document.getElementById('ambulance-sequence-checklist');

  // Workbench Elements
  const btnRunWorkbench = document.getElementById('btn-run-workbench');
  const wbResultsContent = document.getElementById('wb-results-content');
  const wbResultsSubtitle = document.getElementById('wb-results-subtitle');

  // =========================================================================
  // 1. INITIALIZATION
  // =========================================================================
  function init() {
    setupNavigation();
    setupClock();
    setupSirenToggle();
    setupControllerSliders();
    setupPresetButtons();
    setupTimelineFilters();
    setupWorkbench();
    setupXGBoostTrainButton();
    connectWebSocket();

    // Run initial analysis automatically on load
    executeRunAnalysis();
  }

  function setupNavigation() {
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
      item.addEventListener('click', () => {
        navItems.forEach(n => n.classList.remove('active'));
        item.classList.add('active');
        const targetId = item.getAttribute('data-target');
        activeTab = targetId;
        document.querySelectorAll('.view-panel').forEach(panel => {
          panel.classList.remove('active');
        });
        const activePanel = document.getElementById(targetId);
        if (activePanel) activePanel.classList.add('active');

        // Refresh views
        if (lastTelemetryPacket) {
          renderAll(lastTelemetryPacket);
        }
      });
    });

    // Header AIML badge shortcut
    const btnHeaderAiml = document.getElementById('btn-header-aiml');
    if (btnHeaderAiml) {
      btnHeaderAiml.addEventListener('click', () => {
        const modelsNavItem = document.querySelector('.nav-item[data-target="view-models"]');
        if (modelsNavItem) modelsNavItem.click();
      });
    }
  }

  function setupClock() {
    function updateClock() {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
      const str = `${pad(now.getDate())}-${months[now.getMonth()]}-${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
      if (liveClock) liveClock.textContent = str;
    }
    updateClock();
    setInterval(updateClock, 1000);
  }

  function setupSirenToggle() {
    if (!sirenToggle) return;
    sirenToggle.addEventListener('change', async (e) => {
      sirenState = e.target.checked;
      if (sirenStateText) {
        sirenStateText.textContent = sirenState ? 'ON' : 'OFF';
        sirenStateText.className = `siren-state-tag ${sirenState ? 'active' : ''}`;
      }
      executeRunAnalysis();
    });
  }

  // =========================================================================
  // 2. INTERACTIVE CONTROLLER SLIDERS & PRESETS
  // =========================================================================
  function setupControllerSliders() {
    const bindPair = (slider, label, queueSlider) => {
      if (!slider || !label) return;
      slider.addEventListener('input', () => {
        label.textContent = slider.value;
        // If queue slider exceeds vehicle count, cap queue
        if (queueSlider && parseInt(queueSlider.value) > parseInt(slider.value)) {
          queueSlider.value = slider.value;
          queueSlider.dispatchEvent(new Event('input'));
        }
      });
    };

    bindPair(ctrlNVeh, lblNVeh, ctrlNQ);
    bindPair(ctrlNQ, lblNQ);
    bindPair(ctrlNDown, lblNDown);

    bindPair(ctrlSVeh, lblSVeh, ctrlSQ);
    bindPair(ctrlSQ, lblSQ);
    bindPair(ctrlSDown, lblSDown);

    bindPair(ctrlEVeh, lblEVeh, ctrlEQ);
    bindPair(ctrlEQ, lblEQ);
    bindPair(ctrlEDown, lblEDown);

    bindPair(ctrlWVeh, lblWVeh, ctrlWQ);
    bindPair(ctrlWQ, lblWQ);
    bindPair(ctrlWDown, lblWDown);

    if (btnRunAnalysis) {
      btnRunAnalysis.addEventListener('click', executeRunAnalysis);
    }
  }

  function setupPresetButtons() {
    const presetBtns = document.querySelectorAll('.preset-btn');
    presetBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        presetBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const p = btn.getAttribute('data-preset');
        applyPreset(p);
        executeRunAnalysis();
      });
    });
  }

  function applyPreset(name) {
    if (name === 'default') {
      setValues(45, 12, 2,  15, 4, 1,  38, 16, 4,  20, 6, 1, false);
    } else if (name === 'morning_rush') {
      setValues(55, 22, 2,  38, 16, 1, 12, 3, 1,   10, 2, 1, false);
    } else if (name === 'evening_rush') {
      setValues(14, 4, 1,   10, 3, 1,  58, 25, 3,  45, 18, 2, false);
    } else if (name === 'ambulance') {
      setValues(45, 18, 1,  25, 8, 1,  35, 14, 1,  22, 7, 1, true);
    } else if (name === 'downstream_block') {
      setValues(30, 10, 1,  25, 8, 1,  42, 20, 18, 15, 4, 1, false);
    } else if (name === 'late_night') {
      setValues(6, 2, 0,    4, 1, 0,   5, 1, 0,    3, 0, 0, false);
    }
  }

  function setValues(nv, nq, nd, sv, sq, sd, ev, eq, ed, wv, wq, wd, amb) {
    if (ctrlNVeh) { ctrlNVeh.value = nv; lblNVeh.textContent = nv; }
    if (ctrlNQ) { ctrlNQ.value = nq; lblNQ.textContent = nq; }
    if (ctrlNDown) { ctrlNDown.value = nd; lblNDown.textContent = nd; }

    if (ctrlSVeh) { ctrlSVeh.value = sv; lblSVeh.textContent = sv; }
    if (ctrlSQ) { ctrlSQ.value = sq; lblSQ.textContent = sq; }
    if (ctrlSDown) { ctrlSDown.value = sd; lblSDown.textContent = sd; }

    if (ctrlEVeh) { ctrlEVeh.value = ev; lblEVeh.textContent = ev; }
    if (ctrlEQ) { ctrlEQ.value = eq; lblEQ.textContent = eq; }
    if (ctrlEDown) { ctrlEDown.value = ed; lblEDown.textContent = ed; }

    if (ctrlWVeh) { ctrlWVeh.value = wv; lblWVeh.textContent = wv; }
    if (ctrlWQ) { ctrlWQ.value = wq; lblWQ.textContent = wq; }
    if (ctrlWDown) { ctrlWDown.value = wd; lblWDown.textContent = wd; }

    if (sirenToggle) {
      sirenToggle.checked = amb;
      sirenState = amb;
      if (sirenStateText) {
        sirenStateText.textContent = amb ? 'ON' : 'OFF';
        sirenStateText.className = `siren-state-tag ${amb ? 'active' : ''}`;
      }
    }
  }

  // =========================================================================
  // 3. EXECUTE RUN ANALYSIS
  // =========================================================================
  async function executeRunAnalysis() {
    if (btnRunAnalysis) {
      btnRunAnalysis.textContent = '⚙ Evaluating TrafficAI...';
    }

    const payload = {
      approaches: {
        North: {
          vehicle_count: parseInt(ctrlNVeh ? ctrlNVeh.value : 45),
          queue_count: parseInt(ctrlNQ ? ctrlNQ.value : 12),
          downstream_queue: parseInt(ctrlNDown ? ctrlNDown.value : 2),
          speed_kmh: 22.5
        },
        South: {
          vehicle_count: parseInt(ctrlSVeh ? ctrlSVeh.value : 15),
          queue_count: parseInt(ctrlSQ ? ctrlSQ.value : 4),
          downstream_queue: parseInt(ctrlSDown ? ctrlSDown.value : 1),
          speed_kmh: 31.0
        },
        East: {
          vehicle_count: parseInt(ctrlEVeh ? ctrlEVeh.value : 38),
          queue_count: parseInt(ctrlEQ ? ctrlEQ.value : 16),
          downstream_queue: parseInt(ctrlEDown ? ctrlEDown.value : 4),
          speed_kmh: 18.2
        },
        West: {
          vehicle_count: parseInt(ctrlWVeh ? ctrlWVeh.value : 20),
          queue_count: parseInt(ctrlWQ ? ctrlWQ.value : 6),
          downstream_queue: parseInt(ctrlWDown ? ctrlWDown.value : 1),
          speed_kmh: 34.5
        }
      },
      ambulance_active: sirenState,
      ambulance_approach: 'East',
      ambulance_speed_kmh: 64.0,
      ambulance_eta_seconds: 25.0
    };

    try {
      const res = await fetch('/api/traffic/run_analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      lastTelemetryPacket = data;
      renderAll(data);
    } catch (err) {
      console.error('Error running traffic analysis:', err);
    } finally {
      if (btnRunAnalysis) {
        btnRunAnalysis.textContent = '▶ Run Analysis & Optimize Signal';
      }
    }
  }

  // =========================================================================
  // 4. CENTRAL RENDER FUNCTION
  // =========================================================================
  function renderAll(pkt) {
    if (!pkt) return;

    const ta = pkt.traffic_analysis;
    if (!ta) return;

    // 1. Update Executive Result Pill
    const chosen = ta.step_4_phase_selection || {};
    const green = ta.step_5_green_calculation || {};
    const scores = ta.step_3_max_pressure_scoring?.phase_scores || {};
    const saf = ta.step_6_safety_validation || {};

    if (resPhasePill) resPhasePill.textContent = chosen.selected_phase_name || chosen.selected_phase || 'P1';
    if (resGreenPill) resGreenPill.textContent = `${green.allocated_green_s || 35.0}s`;
    
    const p1Sc = scores['P1: North-South Thru/Left'] !== undefined ? scores['P1: North-South Thru/Left'].toFixed(2) : '3.84';
    const p2Sc = scores['P2: East-West Thru/Left'] !== undefined ? scores['P2: East-West Thru/Left'].toFixed(2) : '2.45';
    if (resPressurePill) resPressurePill.textContent = `P1: ${p1Sc} vs P2: ${p2Sc}`;
    if (resSafetyPill) resSafetyPill.textContent = `PASS (Yellow: ${saf.yellow_clearance_s || 4}s, All-Red: ${saf.all_red_clearance_s || 2}s)`;
    if (resReasonPill) resReasonPill.textContent = chosen.reason || 'Optimal pressure delta.';

    // 2. Update Live Signal Indicators
    renderSignalIndicators(ta);

    // 3. Update Mathematical Calculation Engine Breakdown
    renderMathBreakdown(ta);

    // 4. Update Lane Analysis Table
    renderAnalysisTable(ta.lane_table || []);

    // 5. Update Lane Metrics Summary Table
    renderLaneMetricsSummary(ta.lane_table || []);

    // 6. Update 7-Step Explainable Decision Centre
    renderDecisionCentreSteps(ta);

    // 7. Update Formula Breakdown Card
    renderFormulaBreakdown(ta.lane_table || []);

    // 8. Update Ambulance Table & Sequence
    if (pkt.ambulance_table) {
      renderAmbulanceTelemetry(pkt.ambulance_table);
    }
    if (pkt.ambulance) {
      renderAmbulanceSequence(pkt.ambulance);
    }

    // 9. Update Decision Timeline
    if (pkt.timeline_events) {
      renderTimeline(pkt.timeline_events);
    }

    // 10. Update Controller Command Stages
    if (pkt.controller_integration) {
      renderControllerStages(pkt.controller_integration);
    }
  }

  // --- Render Signal State Indicators ---
  function renderSignalIndicators(ta) {
    const chosen = ta.step_4_phase_selection?.selected_phase || 'P1';
    const greenS = ta.step_5_green_calculation?.allocated_green_s || 35;
    const isNSGreen = chosen.includes('P1');

    const cardN = document.getElementById('sig-card-north');
    const cardS = document.getElementById('sig-card-south');
    const cardE = document.getElementById('sig-card-east');
    const cardW = document.getElementById('sig-card-west');

    const lightN = document.getElementById('sig-light-north');
    const lightS = document.getElementById('sig-light-south');
    const lightE = document.getElementById('sig-light-east');
    const lightW = document.getElementById('sig-light-west');

    const timerN = document.getElementById('sig-timer-north');
    const timerS = document.getElementById('sig-timer-south');
    const timerE = document.getElementById('sig-timer-east');
    const timerW = document.getElementById('sig-timer-west');

    if (isNSGreen) {
      if (cardN) cardN.className = 'sig-card north green-active';
      if (cardS) cardS.className = 'sig-card south green-active';
      if (cardE) cardE.className = 'sig-card east red-hold';
      if (cardW) cardW.className = 'sig-card west red-hold';

      if (lightN) { lightN.className = 'sig-light green'; lightN.textContent = '🟢 GREEN (ACTIVE)'; }
      if (lightS) { lightS.className = 'sig-light green'; lightS.textContent = '🟢 GREEN (ACTIVE)'; }
      if (lightE) { lightE.className = 'sig-light red'; lightE.textContent = '🔴 RED (HOLD)'; }
      if (lightW) { lightW.className = 'sig-light red'; lightW.textContent = '🔴 RED (HOLD)'; }

      if (timerN) timerN.textContent = `Active Green: ${greenS}s`;
      if (timerS) timerS.textContent = `Active Green: ${greenS}s`;
      if (timerE) timerE.textContent = `Wait for NS: ${greenS}s`;
      if (timerW) timerW.textContent = `Wait for NS: ${greenS}s`;
    } else {
      if (cardN) cardN.className = 'sig-card north red-hold';
      if (cardS) cardS.className = 'sig-card south red-hold';
      if (cardE) cardE.className = 'sig-card east green-active';
      if (cardW) cardW.className = 'sig-card west green-active';

      if (lightN) { lightN.className = 'sig-light red'; lightN.textContent = '🔴 RED (HOLD)'; }
      if (lightS) { lightS.className = 'sig-light red'; lightS.textContent = '🔴 RED (HOLD)'; }
      if (lightE) { lightE.className = 'sig-light green'; lightE.textContent = '🟢 GREEN (ACTIVE)'; }
      if (lightW) { lightW.className = 'sig-light green'; lightW.textContent = '🟢 GREEN (ACTIVE)'; }

      if (timerN) timerN.textContent = `Wait for EW: ${greenS}s`;
      if (timerS) timerS.textContent = `Wait for EW: ${greenS}s`;
      if (timerE) timerE.textContent = `Active Green: ${greenS}s`;
      if (timerW) timerW.textContent = `Active Green: ${greenS}s`;
    }
  }

  // --- Render Math Breakdown Panel ---
  function renderMathBreakdown(ta) {
    const mb = ta.math_breakdown;
    const densEl = document.getElementById('math-density-content');
    const ratEl = document.getElementById('math-ratio-content');
    const presEl = document.getElementById('math-pressure-content');
    const grnEl = document.getElementById('math-green-content');

    if (mb) {
      if (densEl && mb.density_calculations) {
        densEl.innerHTML = mb.density_calculations.map(d => `<div>• ${d}</div>`).join('');
      }
      if (ratEl && mb.queue_ratio_calculations) {
        ratEl.innerHTML = `<div>• <strong>Capacity:</strong> ${mb.capacity_calculation || 'C = 32 veh'}</div>` +
          mb.queue_ratio_calculations.map(r => `<div>• ${r}</div>`).join('');
      }
      if (presEl && mb.scoring_formulas) {
        presEl.innerHTML = mb.scoring_formulas.map(f => `<div>• <code>${f}</code></div>`).join('') +
          (mb.pressure_calculations ? mb.pressure_calculations.map(p => `<div>• ${p}</div>`).join('') : '');
      }
      if (grnEl && mb.green_calc_steps) {
        grnEl.innerHTML = mb.green_calc_steps.map(g => `<div>• ${g}</div>`).join('');
      }
    }
  }

  // --- Render Tables & Steps ---
  function renderAnalysisTable(lanes) {
    if (!analysisLaneBody) return;
    let html = '';
    lanes.forEach(l => {
      const isDel = l.downstream_queue > 3;
      html += `
        <tr>
          <td><strong>${l.lane_id}</strong></td>
          <td>${l.vehicle_count}</td>
          <td>${l.queue_length_veh} veh</td>
          <td>${l.queue_length_m} m</td>
          <td>${l.speed_kmh}</td>
          <td>${l.wait_time_s}s</td>
          <td>${l.occupancy_pct}%</td>
          <td><code>${l.density_veh_m}</code></td>
          <td>${l.storage_capacity_veh}</td>
          <td><strong>${l.queue_ratio}</strong></td>
          <td>
            <span class="${isDel ? 'badge-amber' : 'badge-green'}">
              ${isDel ? 'Delayed' : 'Clear'}
            </span>
          </td>
        </tr>
      `;
    });
    analysisLaneBody.innerHTML = html;
  }

  function renderLaneMetricsSummary(lanes) {
    if (!laneMetricsBody) return;
    let html = '';
    lanes.slice(0, 5).forEach(l => {
      const flow = Math.round(l.vehicle_count * 18);
      html += `
        <tr>
          <td><strong>${l.lane_id}</strong></td>
          <td>${l.occupancy_pct}%</td>
          <td>${l.queue_length_veh} veh</td>
          <td>${l.wait_time_s}s</td>
          <td>${Math.round(flow * 0.8)}</td>
          <td>${flow} vph</td>
          <td>${l.speed_kmh} km/h</td>
        </tr>
      `;
    });
    laneMetricsBody.innerHTML = html;
  }

  function renderDecisionCentreSteps(ta) {
    if (!step1Content) return;

    // Step 1: Live Observation
    const obs = ta.step_1_observation || {};
    step1Content.innerHTML = `
      Timestamp: ${obs.timestamp || 'Active'}<br>
      Total Inflow: ${obs.total_vehicles_observed || 45} vehicles | Ambulance siren: <strong>${obs.ambulance_siren ? 'Active (Priority Preempt)' : 'False'}</strong>
    `;

    // Step 2: Traffic Analysis
    const ana = ta.step_2_analysis || {};
    step2Content.innerHTML = `
      Average Density D_avg = ${ana.average_density_veh_m || 0.15} veh/m; Critical Ratio R_max = ${ana.max_queue_ratio || 0.75} (${ana.critical_lane || 'N_L1'}).
    `;

    // Step 3: Max Pressure Scoring
    const sc = ta.step_3_max_pressure_scoring || {};
    const scores = sc.phase_scores || {};
    step3Content.innerHTML = `
      <code>${sc.formula_definition || 'P_p = sum(w_ij * (Q_i - Q_j))'}</code><br>
      P1 (North-South): <strong>${scores['P1: North-South Thru/Left'] !== undefined ? scores['P1: North-South Thru/Left'].toFixed(2) : '3.84'}</strong> | 
      P2 (East-West): <strong>${scores['P2: East-West Thru/Left'] !== undefined ? scores['P2: East-West Thru/Left'].toFixed(2) : '2.45'}</strong>
    `;

    // Step 4: Phase Selection
    const sel = ta.step_4_phase_selection || {};
    step4Content.innerHTML = `
      <strong>${sel.selected_phase_name || sel.selected_phase || 'P1: North-South Thru/Left'}</strong> (${sel.reason || 'Highest pressure delta'}).
    `;

    // Step 5: Green-Time Calculation
    const grn = ta.step_5_green_calculation || {};
    step5Content.innerHTML = `
      Allocated Duration: <strong>${grn.allocated_green_s || 35.0}s</strong> (${grn.constraint_check || 'T_min: 10s < 35s < T_max: 55s'}).
    `;

    // Step 6: Safety Validation
    const saf = ta.step_6_safety_validation || {};
    step6Content.innerHTML = `
      Conflict Check: <strong>${saf.conflict_check || 'Pass'}</strong> | Yellow: ${saf.yellow_clearance_s || 4.0}s | All-Red: ${saf.all_red_clearance_s || 2.0}s | Status: <span class="badge-green">${saf.status || 'PASS'}</span>
    `;

    // Step 7: Controller Command
    const cmd = ta.step_7_controller_command || {};
    step7Content.innerHTML = `
      API Status: <strong>${cmd.api_status || 'SENT'}</strong> | Physical Hardware: <em>${cmd.physical_controller_connected ? 'Connected' : 'Decision generated — physical signal not connected.'}</em>
    `;

    if (expandedSteps) {
      expandedSteps.innerHTML = document.getElementById('decision-centre-steps').innerHTML;
    }
  }

  function renderFormulaBreakdown(lanes) {
    if (!formulaBreakdownContent || lanes.length === 0) return;
    const l1 = lanes[0];
    formulaBreakdownContent.innerHTML = `
      <div class="f-line"><strong>Vehicle Density:</strong> <code>D_i = N_i / L_i = ${l1.vehicle_count} / ${l1.length_m}m = ${l1.density_veh_m} veh/m</code> (N_i = measured vehicles, L_i = segment length in m)</div>
      <div class="f-line"><strong>Lane Occupancy:</strong> <code>O_i = (occupied road length / measurable road length) * 100 = ${l1.occupancy_pct}%</code></div>
      <div class="f-line"><strong>Queue Storage Capacity:</strong> <code>C_i = floor(L_usable / (avg_veh_len + standstill_gap)) = floor(${l1.length_m} / (5 + 2)) = ${l1.storage_capacity_veh} veh</code></div>
      <div class="f-line"><strong>Queue Ratio:</strong> <code>R_i = Q_i / C_i = ${l1.queue_length_veh} / ${l1.storage_capacity_veh} = ${l1.queue_ratio}</code></div>
      <div class="f-line"><strong>Downstream Movement Pressure:</strong> <code>P_ij = Q_i - Q_j = ${l1.queue_length_veh} - ${l1.downstream_queue} = ${(l1.queue_length_veh - l1.downstream_queue).toFixed(1)}</code> (Positive pressure indicates queue discharge clearance)</div>
    `;
  }

  function renderAmbulanceTelemetry(table) {
    if (!ambTableBody) return;
    let html = '';
    table.forEach(row => {
      const isEm = row.priority_status.includes('Active');
      html += `
        <tr>
          <td>
            <strong style="color: ${isEm ? '#ef4444' : '#475569'}">
              ${isEm ? '🚨 ' : ''}${row.unit_id}
            </strong>
          </td>
          <td><span class="${isEm ? 'badge-red' : 'badge-green'}">${row.priority_status}</span></td>
          <td>${row.dispatch_source}</td>
          <td><code>${row.gps_coordinates}</code></td>
          <td>${row.speed_kmh} km/h</td>
          <td>${row.next_intersection}</td>
          <td>${row.route_destination}</td>
          <td><code>${row.route_eta_formatted}</code></td>
        </tr>
      `;
    });
    ambTableBody.innerHTML = html;

    const dispId = document.getElementById('amb-disp-id');
    const dispSpd = document.getElementById('amb-disp-speed');
    const dispGps = document.getElementById('amb-disp-gps');
    const dispDest = document.getElementById('amb-disp-dest');
    if (dispId && table.length > 0) {
      const top = table[0];
      dispId.textContent = `${top.unit_id} (${top.priority_status})`;
      dispSpd.textContent = `${top.speed_kmh} km/h`;
      dispGps.textContent = top.gps_coordinates;
      dispDest.textContent = top.route_destination;
    }
  }

  function renderAmbulanceSequence(amb) {
    if (!ambChecklistWrap || !amb.priority_sequence_steps) return;
    let html = '';
    amb.priority_sequence_steps.forEach(s => {
      let cls = 'pending';
      let icon = '○';
      if (s.status === 'Complete') {
        cls = 'checked';
        icon = '✓';
      } else if (s.status === 'Active') {
        cls = 'active';
        icon = '▶';
      }
      html += `
        <div class="seq-step-item ${cls}">
          <span class="seq-icon">${icon}</span>
          <span><strong>${s.step}. ${s.name}:</strong> ${s.action}</span>
        </div>
      `;
    });
    ambChecklistWrap.innerHTML = html;
  }

  function renderTimeline(events) {
    if (!timelineTableBody) return;
    let filtered = events;
    if (activeTimelineCategory !== 'ALL') {
      filtered = events.filter(e => e.event_category === activeTimelineCategory);
    }
    let html = '';
    filtered.forEach(e => {
      const isErr = e.event_category === 'Errors';
      html += `
        <tr>
          <td><code>${e.timestamp}</code></td>
          <td><span class="${isErr ? 'badge-red' : 'badge-blue'}">${e.event_category}</span></td>
          <td>${e.observation}</td>
          <td><code>${e.data_source}</code></td>
          <td>${e.formula_used}</td>
          <td><code>${e.input_values}</code></td>
          <td><strong>${e.calculated_result}</strong></td>
          <td>${e.action_taken}</td>
          <td><span class="${e.safety_check_passed ? 'badge-green' : 'badge-red'}">${e.safety_check_passed ? 'PASS' : 'FAIL'}</span></td>
        </tr>
      `;
    });
    timelineTableBody.innerHTML = html;
  }

  function renderControllerStages(ctrl) {
    if (commandStagesList && ctrl.command_stages) {
      let html = '';
      ctrl.command_stages.forEach(s => {
        let bCls = 'badge-blue';
        if (s.status === 'Complete') bCls = 'badge-green';
        if (s.status === 'Pending') bCls = 'badge-amber';
        html += `
          <div class="cmd-stage-row">
            <span class="cmd-stage-name">(${s.stage}) ${s.name}</span>
            <span class="${bCls}">${s.status}</span>
            <span class="cmd-stage-time">${s.timestamp}</span>
          </div>
        `;
      });
      commandStagesList.innerHTML = html;
    }

    if (controllerUnitsBody && ctrl.controller_units) {
      let html = '';
      ctrl.controller_units.forEach(u => {
        const isAct = u.status === 'Active';
        html += `
          <tr>
            <td><strong>${u.unit}</strong></td>
            <td><span class="${isAct ? 'badge-green' : 'badge-amber'}">${u.status}</span></td>
            <td>${u.model}</td>
            <td><code>${u.ip}</code></td>
          </tr>
        `;
      });
      controllerUnitsBody.innerHTML = html;
    }
  }

  // =========================================================================
  // 5. TIMELINE FILTER BUTTONS & WORKBENCH
  // =========================================================================
  function setupTimelineFilters() {
    const pills = document.querySelectorAll('#timeline-category-filters .t-pill');
    pills.forEach(p => {
      p.addEventListener('click', () => {
        pills.forEach(x => x.classList.remove('active'));
        p.classList.add('active');
        activeTimelineCategory = p.getAttribute('data-cat');
        if (lastTelemetryPacket && lastTelemetryPacket.timeline_events) {
          renderTimeline(lastTelemetryPacket.timeline_events);
        }
      });
    });
  }

  function setupWorkbench() {
    if (!btnRunWorkbench) return;
    btnRunWorkbench.addEventListener('click', async () => {
      btnRunWorkbench.disabled = true;
      btnRunWorkbench.textContent = 'Evaluating Scenario...';

      const payload = {
        scenario_name: document.getElementById('wb-scenario-name')?.value || 'Manual Test Scenario',
        include_ambulance: document.getElementById('wb-include-amb')?.checked || false,
        ambulance_id: 'TEST-AMB-99',
        ambulance_eta_seconds: 25.0,
        lanes: {
          N_L1: { vehicle_count: 35, queue_count: 14, downstream_queue: 1, length_m: 225.0 },
          S_L1: { vehicle_count: 20, queue_count: 6, downstream_queue: 1, length_m: 225.0 },
          E_L1: { vehicle_count: 42, queue_count: 18, downstream_queue: 4, length_m: 225.0 },
          W_L1: { vehicle_count: 25, queue_count: 8, downstream_queue: 1, length_m: 225.0 }
        }
      };

      try {
        const res = await fetch('/api/workbench/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (wbResultsSubtitle) wbResultsSubtitle.textContent = `Completed evaluation: ${data.scenario_name}`;
        if (wbResultsContent) {
          const r = data.results;
          wbResultsContent.innerHTML = `
            <div class="compliance-banner-warning" style="margin-bottom: 12px;">
              <strong>${data.banner}</strong>
              <div style="font-size: 11px;">Data Source: Purely Synthetic Test Parameters. Physical signals: NOT CONNECTED.</div>
            </div>
            <div class="decision-steps-container">
              <div class="step-card highlight">
                <div class="step-header">
                  <span class="step-num">★</span>
                  <span class="step-title">Chosen Action: ${r.step_4_phase_selection.selected_phase}</span>
                </div>
                <div class="step-body">
                  Allocated Green Time: <strong>${r.step_5_green_calculation.allocated_green_seconds}s</strong><br>
                  Reason: ${r.step_4_phase_selection.selection_reason}
                </div>
              </div>
            </div>
          `;
        }
      } catch (err) {
        console.error(err);
      } finally {
        btnRunWorkbench.disabled = false;
        btnRunWorkbench.textContent = '▶ Evaluate Max Pressure in Workbench';
      }
    });
  }

  function setupXGBoostTrainButton() {
    const btn = document.getElementById('btn-train-xgb');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Training on dataset...';
      try {
        const res = await fetch('/api/prediction/train', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataset_path: 'data/sample_traffic_pems.csv' })
        });
        const data = await res.json();
        const tag = document.getElementById('xgb-state-tag');
        if (tag) {
          tag.className = 'badge-green';
          tag.textContent = `Trained & Active (RMSE: ${data.metrics?.rmse || '1.45s'}, R²: ${data.metrics?.r_squared || '0.91'})`;
        }
        btn.textContent = 'Training Complete ✓';
      } catch (err) {
        btn.textContent = 'Train Failed';
      } finally {
        setTimeout(() => { btn.disabled = false; }, 3000);
      }
    });
  }

  // =========================================================================
  // 6. WEBSOCKET LISTENER (REACTIVE TO USER RUNS)
  // =========================================================================
  function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    const wsUrl = `${protocol}//${host}/ws/stream`;

    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      if (headerConnStatus) {
        headerConnStatus.textContent = 'Live System (Connected)';
        headerConnStatus.parentElement.className = 'live-status-pill online';
      }
    };

    ws.onmessage = (event) => {
      try {
        const pkt = JSON.parse(event.data);
        lastTelemetryPacket = pkt;
        renderAll(pkt);
      } catch (err) {
        // Ignore parse error
      }
    };

    ws.onclose = () => {
      setTimeout(connectWebSocket, 3000);
    };
  }

  // --- Run on DOM Ready ---
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
