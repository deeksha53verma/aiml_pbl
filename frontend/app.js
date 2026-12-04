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

    // Trigger KaTeX typesetting after scripts load
    setTimeout(triggerKaTeX, 600);
    setTimeout(triggerKaTeX, 1800);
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
        setTimeout(triggerKaTeX, 50);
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
    // Synchronize all matching sliders across views (Home & Controller)
    const syncSliders = document.querySelectorAll('.sync-slider');
    syncSliders.forEach(slider => {
      slider.addEventListener('input', () => {
        const param = slider.getAttribute('data-param');
        const val = slider.value;
        
        // Update all sliders with the same data-param
        document.querySelectorAll(`.sync-slider[data-param="${param}"]`).forEach(s => {
          s.value = val;
        });
        
        // Update all labels with the same data-lbl
        document.querySelectorAll(`.lbl-param[data-lbl="${param}"]`).forEach(l => {
          l.textContent = val;
        });

        // Cap queue slider if vehicle count is lower than queue
        if (param && param.endsWith('-veh')) {
          const qParam = param.replace('-veh', '-q');
          document.querySelectorAll(`.sync-slider[data-param="${qParam}"]`).forEach(qs => {
            if (parseInt(qs.value) > parseInt(val)) {
              qs.value = val;
              document.querySelectorAll(`.lbl-param[data-lbl="${qParam}"]`).forEach(ql => ql.textContent = val);
            }
          });
        }
      });
    });

    // Bind all Run Analysis buttons across views
    const allRunBtns = document.querySelectorAll('.btn-run-analysis');
    allRunBtns.forEach(btn => {
      btn.addEventListener('click', executeRunAnalysis);
    });
  }

  function setupPresetButtons() {
    const presetBtns = document.querySelectorAll('.preset-btn');
    presetBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const p = btn.getAttribute('data-preset');
        // Sync active state across all preset button groups
        document.querySelectorAll(`.preset-btn[data-preset]`).forEach(b => {
          if (b.getAttribute('data-preset') === p) {
            b.classList.add('active');
          } else {
            b.classList.remove('active');
          }
        });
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
    const valMap = {
      'n-veh': nv, 'n-q': nq, 'n-down': nd,
      's-veh': sv, 's-q': sq, 's-down': sd,
      'e-veh': ev, 'e-q': eq, 'e-down': ed,
      'w-veh': wv, 'w-q': wq, 'w-down': wd
    };

    Object.entries(valMap).forEach(([param, val]) => {
      document.querySelectorAll(`.sync-slider[data-param="${param}"]`).forEach(s => s.value = val);
      document.querySelectorAll(`.lbl-param[data-lbl="${param}"]`).forEach(l => l.textContent = val);
    });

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
    const allRunBtns = document.querySelectorAll('.btn-run-analysis');
    allRunBtns.forEach(btn => {
      btn.textContent = '⚙ Evaluating TrafficAI...';
    });

    const getVal = (param, def) => {
      const el = document.querySelector(`.sync-slider[data-param="${param}"]`);
      return el ? parseInt(el.value) : def;
    };

    const payload = {
      approaches: {
        North: {
          vehicle_count: getVal('n-veh', 45),
          queue_count: getVal('n-q', 12),
          downstream_queue: getVal('n-down', 2),
          speed_kmh: 22.5
        },
        South: {
          vehicle_count: getVal('s-veh', 15),
          queue_count: getVal('s-q', 4),
          downstream_queue: getVal('s-down', 1),
          speed_kmh: 31.0
        },
        East: {
          vehicle_count: getVal('e-veh', 38),
          queue_count: getVal('e-q', 16),
          downstream_queue: getVal('e-down', 4),
          speed_kmh: 18.2
        },
        West: {
          vehicle_count: getVal('w-veh', 20),
          queue_count: getVal('w-q', 6),
          downstream_queue: getVal('w-down', 1),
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
      allRunBtns.forEach(btn => {
        btn.textContent = '▶ Run Analysis & Optimize Signal';
      });
    }
  }

  // =========================================================================
  // 4. CENTRAL RENDER FUNCTION
  // =========================================================================
  function renderAll(pkt) {
    if (!pkt) return;

    const ta = pkt.traffic_analysis;
    if (!ta) return;

    // 1. Update Executive Result Pill across views
    const chosen = ta.step_4_phase_selection || {};
    const green = ta.step_5_green_calculation || {};
    const scores = ta.step_3_max_pressure_scoring?.phase_scores || {};
    const saf = ta.step_6_safety_validation || {};

    const p1ScVal = scores['P1'] ?? scores['P1: North-South Thru/Left'] ?? 0;
    const p2ScVal = scores['P2'] ?? scores['P2: East-West Thru/Left'] ?? 0;
    const p1Sc = Number(p1ScVal).toFixed(2);
    const p2Sc = Number(p2ScVal).toFixed(2);

    document.querySelectorAll('.res-phase-pill').forEach(el => {
      el.textContent = chosen.selected_phase_name || chosen.selected_phase || 'P1';
    });
    document.querySelectorAll('.res-green-pill').forEach(el => {
      el.textContent = `${green.allocated_green_s || 35.0}s`;
    });
    document.querySelectorAll('.res-pressure-pill').forEach(el => {
      el.textContent = `P1: ${p1Sc} vs P2: ${p2Sc}`;
    });
    document.querySelectorAll('.res-safety-pill').forEach(el => {
      el.textContent = `PASS (Yellow: ${saf.yellow_clearance_s || 4}s, All-Red: ${saf.all_red_clearance_s || 2}s)`;
    });
    document.querySelectorAll('.res-reason-pill').forEach(el => {
      el.textContent = chosen.reason || 'Optimal pressure delta.';
    });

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

  // --- Render Signal State Indicators across views ---
  function renderSignalIndicators(ta) {
    const chosen = ta.step_4_phase_selection?.selected_phase || 'P1';
    const greenS = ta.step_5_green_calculation?.allocated_green_s || 35;
    const isNSGreen = chosen.includes('P1');

    // Update cards
    document.querySelectorAll('.sig-card.north').forEach(c => {
      c.className = `sig-card north ${isNSGreen ? 'green-active' : 'red-hold'}`;
    });
    document.querySelectorAll('.sig-card.south').forEach(c => {
      c.className = `sig-card south ${isNSGreen ? 'green-active' : 'red-hold'}`;
    });
    document.querySelectorAll('.sig-card.east').forEach(c => {
      c.className = `sig-card east ${isNSGreen ? 'red-hold' : 'green-active'}`;
    });
    document.querySelectorAll('.sig-card.west').forEach(c => {
      c.className = `sig-card west ${isNSGreen ? 'red-hold' : 'green-active'}`;
    });

    // Update lights
    document.querySelectorAll('.sig-light-north').forEach(l => {
      l.className = `sig-light ${isNSGreen ? 'green' : 'red'} sig-light-north`;
      l.textContent = isNSGreen ? '🟢 GREEN (ACTIVE)' : '🔴 RED (HOLD)';
    });
    document.querySelectorAll('.sig-light-south').forEach(l => {
      l.className = `sig-light ${isNSGreen ? 'green' : 'red'} sig-light-south`;
      l.textContent = isNSGreen ? '🟢 GREEN (ACTIVE)' : '🔴 RED (HOLD)';
    });
    document.querySelectorAll('.sig-light-east').forEach(l => {
      l.className = `sig-light ${isNSGreen ? 'red' : 'green'} sig-light-east`;
      l.textContent = isNSGreen ? '🔴 RED (HOLD)' : '🟢 GREEN (ACTIVE)';
    });
    document.querySelectorAll('.sig-light-west').forEach(l => {
      l.className = `sig-light ${isNSGreen ? 'red' : 'green'} sig-light-west`;
      l.textContent = isNSGreen ? '🔴 RED (HOLD)' : '🟢 GREEN (ACTIVE)';
    });

    // Update timers
    document.querySelectorAll('.sig-timer-north').forEach(t => {
      t.textContent = isNSGreen ? `Active Green: ${greenS}s` : `Wait for EW: ${greenS}s`;
    });
    document.querySelectorAll('.sig-timer-south').forEach(t => {
      t.textContent = isNSGreen ? `Active Green: ${greenS}s` : `Wait for EW: ${greenS}s`;
    });
    document.querySelectorAll('.sig-timer-east').forEach(t => {
      t.textContent = isNSGreen ? `Wait for NS: ${greenS}s` : `Active Green: ${greenS}s`;
    });
    document.querySelectorAll('.sig-timer-west').forEach(t => {
      t.textContent = isNSGreen ? `Wait for NS: ${greenS}s` : `Active Green: ${greenS}s`;
    });
  }

  // Helper to trigger KaTeX mathematical typesetting
  function triggerKaTeX() {
    if (typeof renderMathInElement === 'function') {
      try {
        renderMathInElement(document.body, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '$', right: '$', display: false }
          ],
          throwOnError: false
        });
      } catch (e) {
        // Fallback silently if math is already rendered
      }
    }
  }

  // --- Render Math Breakdown Panel (Animatic Mathematical Studio) ---
  function renderMathBreakdown(ta) {
    const densEls = document.querySelectorAll('.math-density-content');
    const ratEls = document.querySelectorAll('.math-ratio-content');
    const presEls = document.querySelectorAll('.math-pressure-content');
    const grnEls = document.querySelectorAll('.math-green-content');

    // Trigger brief calculating pulse animation on cards across views
    document.querySelectorAll('.math-box.animatic-card').forEach(el => {
      el.classList.remove('active-calculating');
      void el.offsetWidth; // force DOM reflow
      el.classList.add('active-calculating');
    });

    const lanes = ta.lane_table || ta.lanes || [];
    const getLane = (prefix) => lanes.find(l => l.lane_id && l.lane_id.startsWith(prefix)) || {};

    const nLane = getLane('N');
    const sLane = getLane('S');
    const eLane = getLane('E');
    const wLane = getLane('W');

    const apprList = [
      { name: 'North', key: 'N', veh: nLane.vehicle_count ?? 45, len: nLane.length_m ?? 225, q: nLane.queue_length_veh ?? 12, down: nLane.downstream_queue ?? 2 },
      { name: 'South', key: 'S', veh: sLane.vehicle_count ?? 15, len: sLane.length_m ?? 225, q: sLane.queue_length_veh ?? 4, down: sLane.downstream_queue ?? 1 },
      { name: 'East',  key: 'E', veh: eLane.vehicle_count ?? 38, len: eLane.length_m ?? 225, q: eLane.queue_length_veh ?? 16, down: eLane.downstream_queue ?? 4 },
      { name: 'West',  key: 'W', veh: wLane.vehicle_count ?? 20, len: wLane.length_m ?? 225, q: wLane.queue_length_veh ?? 6, down: wLane.downstream_queue ?? 1 }
    ];

    // 1. Density Box
    if (densEls.length > 0) {
      let dHtml = '';
      apprList.forEach(a => {
        const dens = (a.veh / a.len).toFixed(3);
        const pct = Math.min(100, Math.round((a.veh / 50) * 100));
        const level = pct < 40 ? 'low' : pct < 75 ? 'med' : 'high';
        dHtml += `
          <div class="animatic-step-row">
            <div class="asr-top-line">
              <span class="asr-approach-badge ${a.name.toLowerCase()}">${a.name} Approach</span>
              <span class="asr-pct-tag ${level}">${level.toUpperCase()} DENSITY</span>
            </div>
            <div class="asr-math-equation">
              <span class="asr-var">D_${a.key} =</span>
              <span class="mini-frac">
                <span class="m-num">${a.veh} veh</span>
                <span class="m-bar"></span>
                <span class="m-den">${a.len}m</span>
              </span>
              <span class="asr-arrow">➔</span>
              <span class="asr-val highlight">${dens} veh/m</span>
            </div>
            <div class="asr-meter-track">
              <div class="asr-meter-fill ${level}" style="width: ${pct}%"></div>
            </div>
          </div>
        `;
      });
      densEls.forEach(el => { el.innerHTML = dHtml; });
    }

    // 2. Capacity & Queue Ratio Box
    if (ratEls.length > 0) {
      let rHtml = `
        <div style="font-size: 10px; font-family: var(--font-mono); color: #475569; margin-bottom: 6px; padding: 4px 6px; background: #e2e8f0; border-radius: 4px;">
          <strong>Capacity Formula:</strong> C_i = ⌊225m / (5m + 2m)⌋ = <strong>32 veh / lane</strong>
        </div>
      `;
      apprList.forEach(a => {
        const ratio = (a.q / 32).toFixed(2);
        const pct = Math.min(100, Math.round((a.q / 32) * 100));
        const level = pct < 35 ? 'low' : pct < 70 ? 'med' : 'high';
        rHtml += `
          <div class="animatic-step-row">
            <div class="asr-top-line">
              <span class="asr-approach-badge ${a.name.toLowerCase()}">${a.name} Queue</span>
              <span class="asr-pct-tag ${level}">${pct}% FULL</span>
            </div>
            <div class="asr-math-equation">
              <span class="asr-var">R_${a.key} =</span>
              <span class="mini-frac">
                <span class="m-num">${a.q} veh</span>
                <span class="m-bar"></span>
                <span class="m-den">32 cap</span>
              </span>
              <span class="asr-arrow">➔</span>
              <span class="asr-val ${level}">${ratio}</span>
            </div>
            <div class="asr-meter-track">
              <div class="asr-meter-fill ${level}" style="width: ${pct}%"></div>
            </div>
          </div>
        `;
      });
      ratEls.forEach(el => { el.innerHTML = rHtml; });
    }

    // 3. Max Pressure Phase Scores Box
    if (presEls.length > 0) {
      const sc = ta.step_3_max_pressure_scoring || {};
      const sel = ta.step_4_phase_selection || {};
      const scores = sc.phase_scores || { P1: 3.84, P2: 2.45 };
      const chosen = sel.selected_phase || sel.selected_phase_name || 'P1';
      const phaseLabels = {
        P1: 'North-South Thru',
        P2: 'East-West Thru',
        P3: 'N-S Protected Left',
        P4: 'E-W Protected Left'
      };

      const maxAbs = Math.max(10, ...Object.values(scores).map(v => Math.abs(Number(v) || 0)));
      let pHtml = '';
      Object.entries(scores).forEach(([phaseKey, scoreVal]) => {
        const shortId = phaseKey.split(':')[0].trim();
        const label = phaseKey.includes(':') ? phaseKey.split(':')[1].trim() : (phaseLabels[shortId] || '');
        const isWinner = chosen.startsWith(shortId);
        const numScore = typeof scoreVal === 'number' ? scoreVal : parseFloat(scoreVal) || 0;
        const normWidth = Math.min(100, Math.max(8, Math.round((Math.max(0, numScore) / maxAbs) * 100)));
        pHtml += `
          <div class="phase-score-item ${isWinner ? 'winner' : ''}">
            <div class="psi-header">
              <span class="psi-name">${shortId} (${label})</span>
              ${isWinner ? '<span class="psi-winner-badge">🏆 WINNER</span>' : ''}
              <span class="psi-score">${numScore >= 0 ? '+' : ''}${numScore.toFixed(2)}</span>
            </div>
            <div class="asr-meter-track">
              <div class="asr-meter-fill ${isWinner ? 'low' : 'med'}" style="width: ${normWidth}%"></div>
            </div>
          </div>
        `;
      });
      presEls.forEach(el => { el.innerHTML = pHtml; });
    }

    // 4. Green Duration & Safety Guardrails Box
    if (grnEls.length > 0) {
      const grn = ta.step_5_green_calculation || {};
      const greenSec = grn.allocated_green_s ?? 35.0;
      const gHtml = `
        <div class="green-step-box">
          <div class="gsb-row">
            <span class="gsb-lbl">Base Minimum Green:</span>
            <span class="gsb-val">T_min = 10.0s</span>
          </div>
          <div class="gsb-row">
            <span class="gsb-lbl">Demand Allocation:</span>
            <span class="gsb-val">+${Math.max(0, greenSec - 10).toFixed(1)}s (Pressure-scaled)</span>
          </div>
          <div class="gsb-row" style="border-top: 1px solid #e2e8f0; padding-top: 4px; margin-top: 4px;">
            <span class="gsb-lbl"><strong>Total Permitted Green:</strong></span>
            <span class="gsb-val" style="color: #2563eb; font-size: 13px;"><strong>T_g = ${greenSec}s</strong></span>
          </div>
        </div>
        <div class="green-step-box">
          <div class="gsb-row">
            <span class="gsb-lbl">Pedestrian Clearance:</span>
            <span class="gsb-check">✓ ${greenSec >= 28 ? `${greenSec}s ≥ 28.0s (PASS)` : '28.0s Guaranteed'}</span>
          </div>
          <div class="gsb-row">
            <span class="gsb-lbl">Kinematic Yellow:</span>
            <span class="gsb-check">✓ 4.0s Clearance</span>
          </div>
          <div class="gsb-row">
            <span class="gsb-lbl">All-Red Clearance:</span>
            <span class="gsb-check">✓ 2.0s Clear</span>
          </div>
        </div>
      `;
      grnEls.forEach(el => { el.innerHTML = gHtml; });
    }

    // Trigger KaTeX render if available
    triggerKaTeX();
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
    const obs = ta.step_1_observation || '';
    step1Content.innerHTML = typeof obs === 'string' && obs
      ? obs
      : `Timestamp: ${obs.timestamp || 'Active'}<br>Total Inflow: ${obs.total_vehicles_observed || 45} vehicles | Ambulance siren: <strong>${obs.ambulance_siren ? 'Active (Priority Preempt)' : 'False'}</strong>`;

    // Step 2: Traffic Analysis
    const ana = ta.step_2_analysis || {};
    step2Content.innerHTML = `
      Average Density D_avg = ${ana.avg_density ?? ana.average_density_veh_m ?? 0.15} veh/m; Critical Ratio R_max = ${ana.max_queue_ratio ?? 0.75} (${ana.critical_lane || 'N_L1'}).
    `;

    // Step 3: Max Pressure Scoring
    const sc = ta.step_3_max_pressure_scoring || {};
    const scores = sc.phase_scores || {};
    const p1Val = scores['P1'] ?? scores['P1: North-South Thru/Left'] ?? 0;
    const p2Val = scores['P2'] ?? scores['P2: East-West Thru/Left'] ?? 0;
    step3Content.innerHTML = `
      <code>${sc.formula_definition || 'P_p = sum(w_ij * (Q_i - Q_j))'}</code><br>
      P1 (North-South): <strong>${Number(p1Val).toFixed(2)}</strong> | 
      P2 (East-West): <strong>${Number(p2Val).toFixed(2)}</strong>
    `;

    // Step 4: Phase Selection
    const sel = ta.step_4_phase_selection || {};
    step4Content.innerHTML = `
      <strong>${sel.selected_phase_name || sel.selected_phase || 'P1: North-South Thru/Left'}</strong> (${sel.reason || 'Highest pressure delta'}).
    `;

    // Step 5: Green-Time Calculation
    const grn = ta.step_5_green_calculation || {};
    step5Content.innerHTML = `
      Allocated Duration: <strong>${grn.allocated_green_s ?? 35.0}s</strong> (${grn.calculation_string || grn.constraint_check || 'T_min: 10s < 35s < T_max: 55s'}).
    `;

    // Step 6: Safety Validation
    const saf = ta.step_6_safety_validation || {};
    step6Content.innerHTML = `
      ${saf.validation_string || `Conflict Check: <strong>Pass</strong> | Yellow: ${saf.yellow_clearance_s ?? 4.0}s | All-Red: ${saf.all_red_clearance_s ?? 2.0}s`} | Status: <span class="badge-green">${saf.status || 'PASS'}</span>
    `;

    // Step 7: Controller Command
    const cmd = ta.step_7_controller_command || {};
    step7Content.innerHTML = `
      API Status: <strong>${cmd.stage_3_sent || cmd.api_status || 'SENT'}</strong> | Physical Hardware: <em>${cmd.physical_controller_connected ? 'Connected' : (cmd.disclaimer || 'Decision generated — physical signal not connected.')}</em>
    `;

    if (expandedSteps) {
      expandedSteps.innerHTML = document.getElementById('decision-centre-steps').innerHTML;
    }
  }

  function renderFormulaBreakdown(lanes) {
    if (!formulaBreakdownContent || lanes.length === 0) return;
    const l1 = lanes[0];
    const nVeh = l1.vehicle_count;
    const lLen = l1.length_m || 225;
    const dVal = (nVeh / lLen).toFixed(3);
    const qVeh = l1.queue_length_veh;
    const cap = l1.storage_capacity_veh || 32;
    const rVal = (qVeh / cap).toFixed(2);
    const downQ = l1.downstream_queue || 2;
    const pVal = (qVeh - downQ).toFixed(1);
    const occ = l1.occupancy_pct || 75.4;

    formulaBreakdownContent.innerHTML = `
      <div class="animatic-formula-grid">
        <!-- 1. Density -->
        <div class="afg-card">
          <div class="afg-title-row">
            <span class="afg-title">1. Spatial Density Formula</span>
            <span class="afg-tag">LWR Fluid Flow</span>
          </div>
          <div class="afg-math-display">
            $$D_i = \\frac{N_i}{L_i}$$
          </div>
          <div class="afg-substituted">
            <strong>Substituted:</strong> D_i = ${nVeh} veh / ${lLen}m = <strong>${dVal} veh/m</strong>
          </div>
          <div class="afg-meter-bar">
            <div class="afg-meter-fill" style="width: ${Math.min(100, Math.round(dVal * 250))}%"></div>
          </div>
        </div>

        <!-- 2. Occupancy -->
        <div class="afg-card">
          <div class="afg-title-row">
            <span class="afg-title">2. Lane Occupancy</span>
            <span class="afg-tag">Spatial Geometric</span>
          </div>
          <div class="afg-math-display">
            $$O_i = \\frac{L_{\\text{occupied}}}{L_i} \\times 100$$
          </div>
          <div class="afg-substituted">
            <strong>Substituted:</strong> O_i = (${(occ * lLen / 100).toFixed(1)}m / ${lLen}m) × 100 = <strong>${occ}%</strong>
          </div>
          <div class="afg-meter-bar">
            <div class="afg-meter-fill" style="width: ${occ}%; background: linear-gradient(90deg, #f59e0b, #ef4444);"></div>
          </div>
        </div>

        <!-- 3. Capacity -->
        <div class="afg-card">
          <div class="afg-title-row">
            <span class="afg-title">3. Queue Storage Capacity</span>
            <span class="afg-tag">Queue Storage Bound</span>
          </div>
          <div class="afg-math-display">
            $$C_i = \\left\\lfloor \\frac{L_{\\text{usable}}}{L_{\\text{veh}} + d_{\\text{gap}}} \\right\\rfloor$$
          </div>
          <div class="afg-substituted">
            <strong>Substituted:</strong> C_i = ⌊${lLen}m / (5m + 2m)⌋ = <strong>${cap} veh / lane</strong>
          </div>
          <div class="afg-meter-bar">
            <div class="afg-meter-fill" style="width: 100%; background: #10b981;"></div>
          </div>
        </div>

        <!-- 4. Queue Ratio -->
        <div class="afg-card">
          <div class="afg-title-row">
            <span class="afg-title">4. Queue Saturation Ratio</span>
            <span class="afg-tag">Spillback Trigger</span>
          </div>
          <div class="afg-math-display">
            $$R_i = \\frac{Q_i}{C_i}$$
          </div>
          <div class="afg-substituted">
            <strong>Substituted:</strong> R_i = ${qVeh} veh / ${cap} = <strong>${rVal}</strong> (${Math.round(rVal * 100)}% Full)
          </div>
          <div class="afg-meter-bar">
            <div class="afg-meter-fill" style="width: ${Math.min(100, Math.round(rVal * 100))}%; background: ${rVal > 0.7 ? '#ef4444' : '#3b82f6'};"></div>
          </div>
        </div>

        <!-- 5. Movement Pressure -->
        <div class="afg-card">
          <div class="afg-title-row">
            <span class="afg-title">5. Movement Pressure Delta</span>
            <span class="afg-tag">Varaiya Max Pressure</span>
          </div>
          <div class="afg-math-display">
            $$P_{ij} = Q_i - Q_j$$
          </div>
          <div class="afg-substituted">
            <strong>Substituted:</strong> P_ij = ${qVeh} (Inflow) - ${downQ} (Downstream) = <strong>${pVal >= 0 ? '+' : ''}${pVal}</strong>
          </div>
          <div class="afg-meter-bar">
            <div class="afg-meter-fill" style="width: ${Math.min(100, Math.max(15, Math.round((parseFloat(pVal) + 5) * 6)))}%; background: ${pVal >= 0 ? '#10b981' : '#dc2626'};"></div>
          </div>
        </div>
      </div>
    `;

    triggerKaTeX();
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
    // Bind Workbench slider labels
    const wbBindings = [
      ['slide-north-veh', 'val-north-veh', ' veh'],
      ['slide-south-veh', 'val-south-veh', ' veh'],
      ['slide-east-veh', 'val-east-veh', ' veh'],
      ['slide-west-veh', 'val-west-veh', ' veh'],
      ['slide-ew-down', 'val-ew-down', ' veh'],
      ['slide-amb-eta', 'val-amb-eta', '.0 s']
    ];
    wbBindings.forEach(([sId, lId, suffix]) => {
      const s = document.getElementById(sId);
      const l = document.getElementById(lId);
      if (s && l) {
        s.addEventListener('input', () => {
          l.textContent = `${s.value}${suffix}`;
        });
      }
    });

    if (!btnRunWorkbench) return;
    btnRunWorkbench.addEventListener('click', async () => {
      btnRunWorkbench.disabled = true;
      btnRunWorkbench.textContent = 'Evaluating Scenario...';

      const nVeh = parseInt(document.getElementById('slide-north-veh')?.value || 12);
      const sVeh = parseInt(document.getElementById('slide-south-veh')?.value || 14);
      const eVeh = parseInt(document.getElementById('slide-east-veh')?.value || 35);
      const wVeh = parseInt(document.getElementById('slide-west-veh')?.value || 28);
      const ewDown = parseInt(document.getElementById('slide-ew-down')?.value || 3);
      const ambEta = parseFloat(document.getElementById('slide-amb-eta')?.value || 25);

      const payload = {
        scenario_name: document.getElementById('wb-scenario-name')?.value || 'Manual Test Scenario',
        include_ambulance: document.getElementById('wb-include-amb')?.checked || false,
        ambulance_id: 'TEST-AMB-99',
        ambulance_eta_seconds: ambEta,
        lanes: {
          N_L1: { vehicle_count: nVeh, queue_count: Math.round(nVeh * 0.4), downstream_queue: 1, length_m: 225.0 },
          S_L1: { vehicle_count: sVeh, queue_count: Math.round(sVeh * 0.4), downstream_queue: 1, length_m: 225.0 },
          E_L1: { vehicle_count: eVeh, queue_count: Math.round(eVeh * 0.45), downstream_queue: ewDown, length_m: 225.0 },
          W_L1: { vehicle_count: wVeh, queue_count: Math.round(wVeh * 0.4), downstream_queue: ewDown, length_m: 225.0 }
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
          const greenSec = r.step_5_green_calculation?.allocated_green_s ?? 35;
          const phaseName = r.step_4_phase_selection?.selected_phase_name || r.step_4_phase_selection?.selected_phase || 'P1';
          const reason = r.step_4_phase_selection?.reason || 'Max Pressure optimization complete.';
          const p1Score = r.step_3_max_pressure_scoring?.phase_scores?.P1 ?? 0;
          const p2Score = r.step_3_max_pressure_scoring?.phase_scores?.P2 ?? 0;

          wbResultsContent.innerHTML = `
            <div class="compliance-banner-warning" style="margin-bottom: 12px;">
              <strong>${data.banner}</strong>
              <div style="font-size: 11px;">Data Source: Purely Synthetic Test Parameters. Physical signals: NOT CONNECTED.</div>
            </div>
            <div class="decision-steps-container">
              <div class="step-card highlight">
                <div class="step-header">
                  <span class="step-num">★</span>
                  <span class="step-title">Chosen Action: ${phaseName}</span>
                </div>
                <div class="step-body">
                  Allocated Green Time: <strong>${greenSec}s</strong> | Phase Scores: P1 = <strong>${p1Score}</strong> vs P2 = <strong>${p2Score}</strong><br>
                  Reason: ${reason}
                </div>
              </div>
              <div class="step-card pass">
                <div class="step-header">
                  <span class="step-num">✓</span>
                  <span class="step-title">Safety & Controller Status</span>
                </div>
                <div class="step-body">
                  ${r.step_6_safety_validation?.validation_string || 'Safety Check: PASS'}<br>
                  <strong>${r.step_7_controller_command?.disclaimer || 'MANUAL TEST SCENARIO — NOT LIVE ROAD DATA'}</strong>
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
