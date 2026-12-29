/* ==========================================================================
   SafeRoute – Community-Verified Safe Walk & Lighting Navigator
   Pure Frontend Application (Leaflet + OpenStreetMap + Web Audio + LocalStorage)
   ========================================================================== */

(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     Safe LocalStorage Helpers (every read/write wrapped in try-catch)
     ------------------------------------------------------------------------ */
  const STORAGE_KEYS = {
    USERS: 'saferoute_users',
    CURRENT_USER: 'saferoute_current_user',
    REPORTS: 'saferoute_reports',
    PINS: 'saferoute_pins',
    CONTACTS: 'saferoute_contacts'
  };

  function safeGetStorage(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null || raw === undefined) return fallback;
      const parsed = JSON.parse(raw);
      return parsed === null ? fallback : parsed;
    } catch (err) {
      console.warn(`LocalStorage read failed for "${key}":`, err);
      return fallback;
    }
  }

  function safeSetStorage(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      console.warn(`LocalStorage write failed for "${key}":`, err);
      return false;
    }
  }

  /* ------------------------------------------------------------------------
     Bhopal Landmarks & Initial Seed Data
     ------------------------------------------------------------------------ */
  const LANDMARKS = {
    'LNCT Campus': [23.2512, 77.5245],
    'Raisen Road': [23.2555, 77.4920],
    'Anand Nagar': [23.2570, 77.4785],
    'MP Nagar Zone-2': [23.2313, 77.4326],
    'Rani Kamlapati Station': [23.2290, 77.4385],
    'New Market': [23.2356, 77.4018]
  };

  const DEFAULT_REPORTS = [
    {
      id: 'rep-seed-1',
      location: 'Raisen Road',
      issueType: 'Broken Streetlight / Dark Zone',
      description:
        'Three consecutive streetlamp poles near the Piplani service lane turn are flickering after 9 PM; avoid inner shortcut.',
      author: 'Aarav Verma',
      confirmations: 3,
      fixed: false,
      createdAt: '2026-12-15T20:15:00.000Z'
    },
    {
      id: 'rep-seed-2',
      location: 'MP Nagar Zone-2',
      issueType: '24x7 Safe Shop / Guard',
      description:
        'Brightly lit medical stores, late-night tea stalls, and commercial building guards remain active past midnight.',
      author: 'Priya Tiwari',
      confirmations: 4,
      fixed: false,
      createdAt: '2026-12-15T21:40:00.000Z'
    },
    {
      id: 'rep-seed-3',
      location: 'Anand Nagar',
      issueType: 'Working Streetlight',
      description:
        'New high-output LED streetlights along the main Anand Nagar crossing provide clear pedestrian visibility.',
      author: 'Rohan Joshi',
      confirmations: 2,
      fixed: false,
      createdAt: '2026-12-16T18:10:00.000Z'
    },
    {
      id: 'rep-seed-4',
      location: 'Rani Kamlapati Station',
      issueType: '24x7 Safe Shop / Guard',
      description:
        'Platform-1 main exit has continuous RPF security presence, CCTV coverage, and active auto-rickshaw stand.',
      author: 'Sneha Tamrakar',
      confirmations: 2,
      fixed: false,
      createdAt: '2026-12-16T19:30:00.000Z'
    }
  ];

  /* ------------------------------------------------------------------------
     Application State
     ------------------------------------------------------------------------ */
  const state = {
    currentUser: null,
    reports: [],
    pins: [],
    contacts: [],
    selectedTime: 'Evening',
    feedFilter: 'all',
    liveGPS: null, // { lat, lng }
    activeRoutes: [],
    activeStartName: 'Rani Kamlapati Station',
    activeEndName: 'LNCT Campus',
    activeStartCoords: LANDMARKS['Rani Kamlapati Station'],
    activeEndCoords: LANDMARKS['LNCT Campus'],
    pendingPinCoords: null,
    map: null,
    routeLayerGroup: null,
    pinsLayerGroup: null,
    landmarkLayerGroup: null,
    gpsMarker: null,
    walkInterval: null,
    walkMarker: null,
    walkActive: false,
    timerPresetSeconds: 300,
    timerRemainingSeconds: 300,
    timerInterval: null,
    timerRunning: false
  };
 // --- Unified Custom Geocoding Search (Photon / OpenStreetMap) ---
  async function searchLocationWithPhoton(query) {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Search service unavailable');
    const data = await res.json();
    if (!data || data.length === 0) return null;

    const place = data[0];
    const shortName = place.display_name.split(',').slice(0, 2).join(',').trim();
    return {
      coords: [parseFloat(place.lat), parseFloat(place.lon)],
      name: shortName || query
    };
  } catch (err) {
    console.error('Location search failed:', err);
    return null;
  }
}

  async function searchCustomPlace(type) {
    const isStart = type === 'start';
    const input = document.getElementById(isStart ? 'customStartInput' : 'customDestInput');
    const btn = document.getElementById(isStart ? 'searchStartBtn' : 'searchDestBtn');
    const selectEl = document.getElementById(isStart ? 'start-select' : 'end-select');

    const query = input ? input.value.trim() : '';
    if (!query) {
      showToast(`Please type a ${isStart ? 'start' : 'destination'} location first.`, 'info');
      return;
    }

    const originalText = btn ? btn.textContent : 'Search';
    if (btn) {
      btn.textContent = '...';
      btn.disabled = true;
    }

    try {
      const result = await searchLocationWithPhoton(query);
      if (!result) {
        showToast('Location not found. Try adding the city name.', 'danger');
        return;
      }

      if (isStart) {
        state.activeStartCoords = result.coords;
        state.activeStartName = result.name;
      } else {
        state.activeEndCoords = result.coords;
        state.activeEndName = result.name;
      }

      // Sync dropdown so there is no confusion
      if (selectEl) selectEl.value = '';

      await renderRoutesOnMapAndCards();
      showToast(`${isStart ? 'Start' : 'Destination'} set to ${result.name}`, 'success');
    } catch (err) {
      console.error('Search error:', err);
      showToast('Search failed: ' + err.message, 'danger');
    } finally {
      if (btn) {
        btn.textContent = originalText;
        btn.disabled = false;
      }
    }
  }

  function setupCustomSearchBars() {
    const destBtn = document.getElementById('searchDestBtn');
    const destInput = document.getElementById('customDestInput');
    if (destBtn) destBtn.addEventListener('click', () => searchCustomPlace('end'));
    if (destInput) {
      destInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          searchCustomPlace('end');
        }
      });
    }

    const startBtn = document.getElementById('searchStartBtn');
    const startInput = document.getElementById('customStartInput');
    if (startBtn) startBtn.addEventListener('click', () => searchCustomPlace('start'));
    if (startInput) {
      startInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          searchCustomPlace('start');
        }
      });
    }
  }

  /* ------------------------------------------------------------------------
     DOM Helpers & Escape HTML
     ------------------------------------------------------------------------ */
  const $ = (id) => document.getElementById(id);

  function escapeHTML(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showInlineAlert(boxId, textId, message) {
    const box = $(boxId);
    const text = $(textId);
    if (!box || !text) return;
    text.textContent = message;
    box.classList.remove('hidden');
  }

  function hideInlineAlert(boxId) {
    const box = $(boxId);
    if (box) box.classList.add('hidden');
  }

  function showToast(message, variant = 'info') {
    const container = $('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${variant === 'success' ? 'toast-success' : variant === 'danger' ? 'toast-danger' : ''}`;

    const iconClass =
      variant === 'success'
        ? 'fa-circle-check text-emerald'
        : variant === 'danger'
        ? 'fa-triangle-exclamation text-red'
        : 'fa-circle-info text-cyan';

    toast.innerHTML = `<i class="fa-solid ${iconClass}"></i><span>${escapeHTML(message)}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'all 0.25s ease';
      setTimeout(() => toast.remove(), 260);
    }, 3600);
  }

  /* ------------------------------------------------------------------------
     Modal Management (Close button, Escape key, Backdrop click)
     ------------------------------------------------------------------------ */
  function openModal(modalId) {
    const modal = $(modalId);
    if (!modal) return;
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(modalId) {
    const modal = $(modalId);
    if (!modal) return;
    modal.classList.add('hidden');
    const anyOpen = document.querySelectorAll('.modal-backdrop:not(.hidden)').length > 0;
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((modal) => {
      modal.classList.add('hidden');
    });
    document.body.style.overflow = '';
  }

  function setupModalListeners() {
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeModal(btn.getAttribute('data-close-modal'));
      });
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          closeModal(backdrop.id);
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllModals();
      }
    });
  }

  /* ------------------------------------------------------------------------
     Authentication (LocalStorage + Quick Demo Login)
     ------------------------------------------------------------------------ */
  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function renderAuthUI() {
    const authArea = $('auth-area');
    const gate = $('report-login-gate');
    const reportForm = $('community-report-form');
    const badge = $('reporter-auth-badge');

    if (state.currentUser) {
      const firstName = state.currentUser.name.split(' ')[0] || 'User';
      authArea.innerHTML = `
        <span class="user-greeting" title="${escapeHTML(state.currentUser.name)}">
          <i class="fa-solid fa-circle-user"></i>
          <span>Hi, ${escapeHTML(firstName)}</span>
        </span>
        <button type="button" id="logout-btn" class="btn btn-outline btn-sm">
          <i class="fa-solid fa-arrow-right-from-bracket"></i>
          <span>Logout</span>
        </button>
      `;

      const logoutBtn = $('logout-btn');
      if (logoutBtn) {
        logoutBtn.addEventListener('click', handleLogout);
      }

      gate.classList.add('hidden');
      reportForm.classList.remove('hidden');
      badge.textContent = `Signed in as ${firstName}`;
      badge.style.color = '#a7f3d0';
    } else {
      authArea.innerHTML = `
        <button type="button" id="open-auth-btn" class="btn btn-outline btn-sm">
          <i class="fa-regular fa-user"></i>
          <span>Login / Sign Up</span>
        </button>
      `;
      const openBtn = $('open-auth-btn');
      if (openBtn) {
        openBtn.addEventListener('click', () => openModal('auth-modal'));
      }

      gate.classList.remove('hidden');
      reportForm.classList.add('hidden');
      badge.textContent = 'Login Required';
      badge.style.color = '#fde68a';
    }
  }

  function handleLogout() {
    state.currentUser = null;
    safeSetStorage(STORAGE_KEYS.CURRENT_USER, null);
    renderAuthUI();
    showToast('Logged out safely.', 'info');
  }

  function loginUser(userObj) {
    state.currentUser = userObj;
    safeSetStorage(STORAGE_KEYS.CURRENT_USER, userObj);
    renderAuthUI();
    closeModal('auth-modal');
    showToast(`Welcome, ${userObj.name}!`, 'success');
  }

  function setupAuth() {
    state.currentUser = safeGetStorage(STORAGE_KEYS.CURRENT_USER, null);
    renderAuthUI();

    const reportLoginTrigger = $('report-login-trigger');
    if (reportLoginTrigger) {
      reportLoginTrigger.addEventListener('click', () => openModal('auth-modal'));
    }

    // Tab switching
    const tabs = document.querySelectorAll('.auth-tab');
    const loginForm = $('login-form');
    const signupForm = $('signup-form');

    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        tabs.forEach((t) => {
          t.classList.remove('active');
          t.setAttribute('aria-selected', 'false');
        });
        tab.classList.add('active');
        tab.setAttribute('aria-selected', 'true');

        hideInlineAlert('login-error');
        hideInlineAlert('signup-error');

        if (tab.dataset.authTab === 'login') {
          loginForm.classList.remove('hidden');
          signupForm.classList.add('hidden');
        } else {
          signupForm.classList.remove('hidden');
          loginForm.classList.add('hidden');
        }
      });
    });

    // Quick Demo Login
    $('quick-demo-login-btn').addEventListener('click', () => {
      const demoUser = {
        id: 'demo-sneha',
        name: 'Sneha (Evaluator)',
        email: 'sneha.evaluator@saferoute.in'
      };
      loginUser(demoUser);
    });

    // Login Form Submit
    loginForm.addEventListener('submit', (e) => {
      e.preventDefault();
      hideInlineAlert('login-error');

      const email = $('login-email').value.trim().toLowerCase();
      const password = $('login-password').value;

      if (!EMAIL_REGEX.test(email)) {
        showInlineAlert('login-error', 'login-error-text', 'Please enter a valid email address.');
        return;
      }
      if (password.length < 6) {
        showInlineAlert(
          'login-error',
          'login-error-text',
          'Password must be at least 6 characters long.'
        );
        return;
      }

      const users = safeGetStorage(STORAGE_KEYS.USERS, []);
      const found = users.find((u) => u.email.toLowerCase() === email && u.password === password);
      if (!found) {
        showInlineAlert(
          'login-error',
          'login-error-text',
          'Invalid email or password. Try Sign Up or Quick Demo Login.'
        );
        return;
      }

      loginUser({ id: found.id, name: found.name, email: found.email });
    });

    // Sign Up Form Submit
    signupForm.addEventListener('submit', (e) => {
      e.preventDefault();
      hideInlineAlert('signup-error');

      const name = $('signup-name').value.trim();
      const email = $('signup-email').value.trim().toLowerCase();
      const password = $('signup-password').value;

      if (!name) {
        showInlineAlert('signup-error', 'signup-error-text', 'Full name cannot be empty.');
        return;
      }
      if (!EMAIL_REGEX.test(email)) {
        showInlineAlert('signup-error', 'signup-error-text', 'Please enter a valid email address.');
        return;
      }
      if (password.length < 6) {
        showInlineAlert(
          'signup-error',
          'signup-error-text',
          'Password must be at least 6 characters long.'
        );
        return;
      }

      const users = safeGetStorage(STORAGE_KEYS.USERS, []);
      if (users.some((u) => u.email.toLowerCase() === email)) {
        showInlineAlert(
          'signup-error',
          'signup-error-text',
          'An account with this email already exists. Please log in.'
        );
        return;
      }

      const newUser = {
        id: `usr-${Date.now()}`,
        name,
        email,
        password
      };
      users.push(newUser);
      safeSetStorage(STORAGE_KEYS.USERS, users);
      loginUser({ id: newUser.id, name: newUser.name, email: newUser.email });
      signupForm.reset();
    });
  }

  /* ------------------------------------------------------------------------
     Leaflet Map Initialization & Bhopal Landmarks
     ------------------------------------------------------------------------ */
  function initMap() {
    state.map = L.map('map', {
      center: [23.2425, 77.465],
      zoom: 13,
      zoomControl: true
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(state.map);

    state.landmarkLayerGroup = L.layerGroup().addTo(state.map);
    state.routeLayerGroup = L.layerGroup().addTo(state.map);
    state.pinsLayerGroup = L.layerGroup().addTo(state.map);

    // Plot the 6 Bhopal Landmarks
    Object.entries(LANDMARKS).forEach(([name, coords]) => {
      const marker = L.circleMarker(coords, {
        radius: 7,
        color: '#f8fafc',
        weight: 2,
        fillColor: '#38bdf8',
        fillOpacity: 0.9
      }).addTo(state.landmarkLayerGroup);

      marker.bindPopup(`
        <div class="popup-title">${escapeHTML(name)}</div>
        <div class="popup-meta">Bhopal Transit / Campus Hub<br/>${coords[0].toFixed(4)}, ${coords[1].toFixed(4)}</div>
      `);
    });

    // Click anywhere on map to drop custom safety pin
    state.map.on('click', (e) => {
      state.pendingPinCoords = {
        lat: Number(e.latlng.lat.toFixed(5)),
        lng: Number(e.latlng.lng.toFixed(5))
      };
      $('pin-coords-label').textContent = `Coordinates: ${state.pendingPinCoords.lat}, ${state.pendingPinCoords.lng}`;
      hideInlineAlert('pin-error');
      $('pin-form').reset();
      openModal('pin-modal');
    });

    // Guarantee crisp non-grey tiles on initial render and resize
    setTimeout(() => {
      if (state.map) state.map.invalidateSize();
    }, 220);

    window.addEventListener('resize', () => {
      if (state.map) state.map.invalidateSize();
    });
  }

  /* ------------------------------------------------------------------------
     Distance, Polylines & Dynamic Route Safety Scoring
     ------------------------------------------------------------------------ */
  function haversineKm(c1, c2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(c2[0] - c1[0]);
    const dLng = toRad(c2[1] - c1[1]);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(c1[0])) * Math.cos(toRad(c2[0])) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function buildCurvedWaypoints(start, end, offsetFactor, steps = 12) {
    const dLat = end[0] - start[0];
    const dLng = end[1] - start[1];
    const len = Math.hypot(dLat, dLng) || 0.001;
    // Perpendicular unit vector
    const perpLat = -dLng / len;
    const perpLng = dLat / len;
    const amplitude = Math.max(len * offsetFactor, 0.0022 * Math.sign(offsetFactor));

    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const arch = Math.sin(t * Math.PI) * amplitude;
      const microWave = Math.sin(t * Math.PI * 2) * (amplitude * 0.16);
      pts.push([
        start[0] + dLat * t + perpLat * (arch + microWave),
        start[1] + dLng * t + perpLng * (arch + microWave)
      ]);
    }
    return pts;
  }

  function getCorridorCommunityStats(startName, endName) {
    const relevantReports = state.reports.filter(
      (r) => r.location === startName || r.location === endName
    );
    const activeDarkReports = relevantReports.filter(
      (r) =>
        !r.fixed &&
        (r.issueType.includes('Broken Streetlight') || r.issueType.includes('Isolated'))
    );
    const positiveReports = relevantReports.filter(
      (r) =>
        r.fixed ||
        r.issueType.includes('Working Streetlight') ||
        r.issueType.includes('24x7 Safe Shop')
    );
    // Distance-aware pin check: sirf route ke 2.5 km ke andar wale pins count honge
    const midLat = (state.activeStartCoords[0] + state.activeEndCoords[0]) / 2;
    const midLng = (state.activeStartCoords[1] + state.activeEndCoords[1]) / 2;
    const nearbyPins = state.pins.filter(
      (p) => haversineKm([p.lat, p.lng], [midLat, midLng]) <= 2.5
    );

    const activeDarkPins = nearbyPins.filter(
      (p) => !p.fixed && p.category.includes('Broken Streetlight')
    );
    const positivePins = nearbyPins.filter(
      (p) => p.fixed || !p.category.includes('Broken Streetlight')
    );

    return {
      darkCount: activeDarkReports.length + Math.min(activeDarkPins.length, 2),
      positiveCount: positiveReports.length + Math.min(positivePins.length, 2),
      hasVerifiedReport: relevantReports.some((r) => r.confirmations >= 2),
      hasResolvedFix: relevantReports.some((r) => r.fixed) || nearbyPins.some((p) => p.fixed),
      hasGuardReport: relevantReports.some((r) => r.issueType.includes('Guard'))
    };
  }

  function computeRoutes(startName, endName, startCoords, endCoords) {
    const baseKm = Math.max(haversineKm(startCoords, endCoords), 0.8);
    const time = state.selectedTime;
    const community = getCorridorCommunityStats(startName, endName);

    const timePenalties = {
      Morning: { safest: 0.1, balanced: 0.4, risky: 0.8 },
      Evening: { safest: 0.4, balanced: 1.3, risky: 2.3 },
      'Late Night': { safest: 0.8, balanced: 2.8, risky: 4.5 }
    }[time];

    const reportRiskDrag = Math.min(community.darkCount * 0.25, 0.9);
    const reportPosBoost = Math.min(community.positiveCount * 0.18, 0.6);

    const clampScore = (val) => Math.max(1.2, Math.min(9.9, Number(val.toFixed(1))));

    // 1. Safest Well-Lit Route (Green)
    const greenLighting = clampScore(
      9.4 + reportPosBoost - reportRiskDrag * 0.45 - (time === 'Late Night' ? 0.4 : 0.1)
    );
    const greenCrowd = clampScore(time === 'Morning' ? 9.1 : time === 'Evening' ? 8.8 : 7.8);
    const greenShops = clampScore(9.2 + (community.hasGuardReport ? 0.4 : 0));
    const greenScore = clampScore(
      (greenLighting * 0.4 + greenCrowd * 0.25 + greenShops * 0.35) - timePenalties.safest * 0.6
    );

    const greenTags = [
      { label: 'Working Streetlights', tone: 'good', icon: 'fa-lightbulb' },
      { label: '24x7 Open Shops', tone: 'good', icon: 'fa-store' },
      { label: 'Guard Checkpoint', tone: 'good', icon: 'fa-shield-halved' }
    ];
    if (community.hasVerifiedReport) {
      greenTags.push({ label: 'Community Verified', tone: 'good', icon: 'fa-circle-check' });
    }
    if (community.hasResolvedFix) {
      greenTags.push({ label: 'Resolved & Safe', tone: 'good', icon: 'fa-wrench' });
    }

    // 2. Balanced Route (Amber)
    const yellowLighting = clampScore(7.5 + reportPosBoost * 0.6 - reportRiskDrag * 0.6 - (time === 'Late Night' ? 1.4 : time === 'Evening' ? 0.6 : 0.1));
    const yellowCrowd = clampScore(time === 'Morning' ? 8.2 : time === 'Evening' ? 7.0 : 4.9);
    const yellowShops = clampScore(time === 'Late Night' ? 5.2 : 7.4);
    const yellowScore = clampScore(
      (yellowLighting * 0.4 + yellowCrowd * 0.3 + yellowShops * 0.3) - timePenalties.balanced * 0.45
    );

    const yellowTags = [
      { label: 'Partial Streetlights', tone: 'warn', icon: 'fa-circle-half-stroke' },
      { label: time === 'Late Night' ? 'Few Open Shops' : 'Moderate Crowd', tone: 'warn', icon: 'fa-users' }
    ];
    if (community.darkCount > 0) {
      yellowTags.push({ label: 'Active Hazard Reports', tone: 'warn', icon: 'fa-triangle-exclamation' });
    }

    // 3. Fastest / Low-Light Shortcut (Red)
    const redLighting = clampScore(5.8 + reportPosBoost * 0.4 - reportRiskDrag - (time === 'Late Night' ? 2.6 : time === 'Evening' ? 1.2 : 0.2));
    const redCrowd = clampScore(time === 'Morning' ? 6.5 : time === 'Evening' ? 4.4 : 2.1);
    const redShops = clampScore(time === 'Late Night' ? 2.0 : 4.6);
    const redScore = clampScore(
      (redLighting * 0.45 + redCrowd * 0.3 + redShops * 0.25) - timePenalties.risky * 0.55
    );

    const redTags = [
      { label: 'Low Lighting', tone: 'risk', icon: 'fa-moon' },
      { label: 'Isolated Alley Stretch', tone: 'risk', icon: 'fa-triangle-exclamation' }
    ];
    if (community.darkCount > 0) {
      redTags.push({
        label: `${community.darkCount} Dark Spot Alert${community.darkCount > 1 ? 's' : ''}`,
        tone: 'risk',
        icon: 'fa-bolt'
      });
    }

    const formatWalkTime = (km) => `${Math.max(6, Math.round(km * 12))} mins`;

    const greenKm = Number((baseKm * 1.18).toFixed(2));
    const yellowKm = Number((baseKm * 1.07).toFixed(2));
    const redKm = Number((baseKm * 0.96).toFixed(2));

    return [
      {
        id: 'safest',
        tier: 'Recommended • Safest',
        name: 'Safest Well-Lit Corridor',
        color: '#10b981',
        cardClass: 'route-safest',
        textClass: 'text-emerald',
        distanceKm: greenKm,
        duration: formatWalkTime(greenKm),
        score: greenScore,
        tags: greenTags,
        coords: buildCurvedWaypoints(startCoords, endCoords, 0.24, 18),
        breakdown: {
          lighting: greenLighting,
          crowd: greenCrowd,
          shops: greenShops,
          timePenalty: timePenalties.safest,
          note: 'Prioritizes arterial roads with working LED poles, 24x7 medical kiosks, and security booths.'
        }
      },
      {
        id: 'balanced',
        tier: 'Moderate • Balanced',
        name: 'Balanced Main Road',
        color: '#f59e0b',
        cardClass: 'route-balanced',
        textClass: 'text-amber',
        distanceKm: yellowKm,
        duration: formatWalkTime(yellowKm),
        score: yellowScore,
        tags: yellowTags,
        coords: buildCurvedWaypoints(startCoords, endCoords, -0.05, 14),
        breakdown: {
          lighting: yellowLighting,
          crowd: yellowCrowd,
          shops: yellowShops,
          timePenalty: timePenalties.balanced,
          note: 'Balances walking time with main road visibility, though some stretches thin out late at night.'
        }
      },
      {
        id: 'risky',
        tier: 'Caution • Shortest Path',
        name: 'Fastest / Low-Light Shortcut',
        color: '#ef4444',
        cardClass: 'route-risky',
        textClass: 'text-red',
        distanceKm: redKm,
        duration: formatWalkTime(redKm),
        score: redScore,
        tags: redTags,
        coords: buildCurvedWaypoints(startCoords, endCoords, -0.25, 14),
        breakdown: {
          lighting: redLighting,
          crowd: redCrowd,
          shops: redShops,
          timePenalty: timePenalties.risky,
          note: 'Passes through poorly lit inner lanes and unmonitored stretches with high Late Night penalty.'
        }
      }
    ];
  }
  async function fetchOSRMWalkRoutes(startCoords, endCoords) {
    try {
      const url = `https://router.project-osrm.org/route/v1/foot/${startCoords[1]},${startCoords[0]};${endCoords[1]},${endCoords[0]}?overview=full&geometries=geojson&alternatives=true`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('OSRM response not ok');
      const data = await res.json();
      if (data.code !== 'Ok' || !data.routes || !data.routes.length) {
        throw new Error('No road route found');
      }
      // GeoJSON is [lng, lat], Leaflet needs [lat, lng]
      return data.routes.map((r) =>
        r.geometry.coordinates.map(([lng, lat]) => [lat, lng])
      );
    } catch (err) {
      console.warn('OSRM fallback used:', err.message);
      return [];
    }
  }
  async function fetchOSRMViaPoint(startCoords, midCoords, endCoords) {
    try {
      const url = `https://router.project-osrm.org/route/v1/foot/${startCoords[1]},${startCoords[0]};${midCoords[1]},${midCoords[0]};${endCoords[1]},${endCoords[0]}?overview=full&geometries=geojson`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('OSRM via-point failed');
      const data = await res.json();
      if (data.code !== 'Ok' || !data.routes || !data.routes.length) {
        throw new Error('No via-point route');
      }
      return data.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    } catch (err) {
      return null;
    }
  }

  async function renderRoutesOnMapAndCards() {
    stopWalkSimulation(false);
    state.routeLayerGroup.clearLayers();

    const start = state.activeStartCoords;
    const end = state.activeEndCoords;

    const routes = computeRoutes(
      state.activeStartName,
      state.activeEndName,
      start,
      end
    );
    state.activeRoutes = routes;

    const safestRoute = routes.find((r) => r.id === 'safest');
    const balancedRoute = routes.find((r) => r.id === 'balanced');
    const riskyRoute = routes.find((r) => r.id === 'risky' || r.id === 'fastest');

    // Fetch real road alternatives first (prevents dead-end / lake offsets)
    // Fetch primary real-road route + 2 distinct real-road alternatives via perpendicular midpoints
    const midLat = (start[0] + end[0]) / 2;
    const midLng = (start[1] + end[1]) / 2;
    const dLat = end[0] - start[0];
    const dLng = end[1] - start[1];
    const len = Math.hypot(dLat, dLng) || 0.001;
    const perpLat = -dLng / len;
    const perpLng = dLat / len;
    const offset = Math.min(Math.max(len * 0.18, 0.004), 0.015);

    const [osrmRoutes, altLeft, altRight] = await Promise.all([
      fetchOSRMWalkRoutes(start, end),
      fetchOSRMViaPoint(start, [midLat + perpLat * offset, midLng + perpLng * offset], end),
      fetchOSRMViaPoint(start, [midLat - perpLat * offset, midLng - perpLng * offset], end)
    ]);

    if (safestRoute && osrmRoutes[0]) {
      safestRoute.coords = osrmRoutes[0];
    }
    if (balancedRoute) {
      balancedRoute.coords = osrmRoutes[1] || altLeft || buildCurvedWaypoints(start, end, 0.22, 18);
    }
    if (riskyRoute) {
      riskyRoute.coords = osrmRoutes[2] || altRight || buildCurvedWaypoints(start, end, -0.22, 18);
    }

    // Ensure EVERY route starts exactly at Start pin and ends exactly at End pin
    routes.forEach((route) => {
      if (route.coords && route.coords.length >= 2) {
        route.coords[0] = start;
        route.coords[route.coords.length - 1] = end;
      }
    });

    // Draw polylines in reverse order so Safest Green stays crisp on top
    [...routes].reverse().forEach((route) => {
      const polyline = L.polyline(route.coords, {
        color: route.color,
        weight: route.id === 'safest' ? 6 : 4,
        opacity: route.id === 'safest' ? 1 : 0.9,
        dashArray : route.id === 'risky' ? '8,8' : route.id === 'balanced' ? '12,6' : null,
        lineJoin: 'round',
        lineCap: 'round'
      }).addTo(state.routeLayerGroup);

      polyline.bindPopup(`
        <div class="popup-title">${escapeHTML(route.name)}</div>
        <div class="popup-meta">${route.distanceKm} km &bull; ${route.duration} &bull; Safety: <strong>${route.score}/10</strong></div>
      `);
    });

    // Start & End custom badges
    const startIcon = L.divIcon({
      className: '',
      html: `<div class="endpoint-badge endpoint-start">Start: ${escapeHTML(state.activeStartName)}</div>`,
      iconSize: [160, 26],
      iconAnchor: [80, 32]
    });
    const endIcon = L.divIcon({
      className: '',
      html: `<div class="endpoint-badge endpoint-end">End: ${escapeHTML(state.activeEndName)}</div>`,
      iconSize: [160, 26],
      iconAnchor: [80, -6]
    });

    L.marker(start, { icon: startIcon }).addTo(state.routeLayerGroup);
    L.marker(end, { icon: endIcon }).addTo(state.routeLayerGroup);

    const bounds = L.latLngBounds(routes.flatMap((r) => r.coords));
    state.map.fitBounds(bounds, { padding: [45, 45] });

    renderRouteCards(routes);
    updateSummaryMetrics();
  }

  function renderRouteCards(routes) {
    const container = $('route-cards-container');
    container.innerHTML = routes
      .map(
        (route) => `
      <article class="glass-card route-card ${route.cardClass}">
        <div class="route-card-top">
          <div>
            <span class="route-tier ${route.textClass}">
              <i class="fa-solid fa-circle"></i> ${escapeHTML(route.tier)}
            </span>
            <h3 class="route-name">${escapeHTML(route.name)}</h3>
          </div>
          <button
            type="button"
            class="score-btn"
            data-score-route="${route.id}"
            title="Click to inspect transparent Safety Score breakdown"
          >
            <span class="score-val ${route.textClass}">${route.score}</span>
            <span class="score-cap">out of 10</span>
          </button>
        </div>

        <div class="route-stats">
          <span><i class="fa-solid fa-route text-cyan"></i> ${route.distanceKm} km</span>
          <span><i class="fa-regular fa-clock text-amber"></i> ${route.duration} walk</span>
          <span><i class="fa-regular fa-sun"></i> ${escapeHTML(state.selectedTime)}</span>
        </div>

        <div class="route-tags">
          ${route.tags
            .map(
              (tag) => `
            <span class="safety-tag tag-${tag.tone}">
              <i class="fa-solid ${tag.icon}"></i>
              ${escapeHTML(tag.label)}
            </span>`
            )
            .join('')}
        </div>

        <div class="route-card-foot">
          <span>Click score badge for breakdown</span>
          <i class="fa-solid fa-chevron-right"></i>
        </div>
      </article>
    `
      )
      .join('');

    container.querySelectorAll('[data-score-route]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const route = state.activeRoutes.find((r) => r.id === btn.dataset.scoreRoute);
        if (route) openScoreBreakdownModal(route);
      });
    });
  }

  function openScoreBreakdownModal(route) {
    $('score-modal-badge').textContent = `${route.tier} • ${state.selectedTime}`;
    $('score-modal-title').textContent = `${route.name} (${route.score}/10)`;
    $('score-modal-subtitle').textContent = route.breakdown.note;

    const penaltyPct = Math.min(100, Math.round((route.breakdown.timePenalty / 5) * 100));
    const items = [
      {
        label: 'Street Lighting Coverage',
        value: `${route.breakdown.lighting} / 10`,
        pct: route.breakdown.lighting * 10,
        color: '#10b981'
      },
      {
        label: 'Crowd Presence & Visibility',
        value: `${route.breakdown.crowd} / 10`,
        pct: route.breakdown.crowd * 10,
        color: '#38bdf8'
      },
      {
        label: 'Open Shops & Guard Booths',
        value: `${route.breakdown.shops} / 10`,
        pct: route.breakdown.shops * 10,
        color: '#f59e0b'
      },
      {
        label: `Time-of-Day Risk Penalty (${state.selectedTime})`,
        value: `-${route.breakdown.timePenalty.toFixed(1)} pts`,
        pct: penaltyPct,
        color: '#ef4444'
      }
    ];

    $('score-breakdown-body').innerHTML = items
      .map(
        (item) => `
      <div class="breakdown-item">
        <div class="breakdown-row">
          <span>${escapeHTML(item.label)}</span>
          <span>${escapeHTML(item.value)}</span>
        </div>
        <div class="breakdown-track">
          <div class="breakdown-fill" style="width:${item.pct}%; background:${item.color};"></div>
        </div>
      </div>
    `
      )
      .join('');

    openModal('score-modal');
  }

  function updateSummaryMetrics() {
    const safest = state.activeRoutes.find((r) => r.id === 'safest');
    const risky = state.activeRoutes.find((r) => r.id === 'risky');
    if (safest) $('hero-safe-score').textContent = `${safest.score} / 10`;
    if (risky) $('hero-risk-score').textContent = `${risky.score} / 10`;
    $('hero-pins-count').textContent = String(state.pins.length);
    $('stat-reports-count').textContent = String(state.reports.length);
    $('timer-route-caption').textContent = `Active Route: ${state.activeStartName} → ${state.activeEndName}`;
  }

  /* ------------------------------------------------------------------------
     Route Form, Time of Day Pills & Live GPS
     ------------------------------------------------------------------------ */
  function setupRouteControls() {
    const routeForm = $('route-form');
    const startSelect = $('start-select');
    const endSelect = $('end-select');
    startSelect.addEventListener('change', () => {
      const inp = $('customStartInput');
      if (inp) inp.value = '';
    });
    endSelect.addEventListener('change', () => {
      const inp = $('customDestInput');
      if (inp) inp.value = '';
    });

    // Time of Day toggle pills
    document.querySelectorAll('.pill-btn').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('.pill-btn').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        state.selectedTime = pill.dataset.time;

        if (state.activeStartName && state.activeEndName && state.activeStartName !== state.activeEndName) {
          renderRoutesOnMapAndCards();
        }
      });
    });

    // Smart Submit: Dropdown, Search Bar, Live GPS ya koi bhi mix!
 routeForm.addEventListener('submit', async (e) => {
   e.preventDefault();
   hideInlineAlert('route-error-alert');

   const startVal = startSelect.value;
   const endVal = endSelect.value;
   const customStartText = ($('customStartInput')?.value || '').trim();
   const customEndText = ($('customDestInput')?.value || '').trim();

   // 1. Start Location check (Search Bar PEHLE -> GPS -> Dropdown)
      if (customStartText) {
        const res = await searchLocationWithPhoton(customStartText);
        if (!res) {
          showInlineAlert('route-error-alert', 'route-error-text', 'Start location not found. Try adding city name.');
          return;
        }
        state.activeStartName = res.name;
        state.activeStartCoords = res.coords;
        if (startSelect) startSelect.value = '';
      } else if (startVal === '__LIVE_GPS__' && state.liveGPS) {
        state.activeStartName = 'Your Live GPS';
        state.activeStartCoords = [state.liveGPS.lat, state.liveGPS.lng];
      } else if (startVal && LANDMARKS[startVal]) {
        state.activeStartName = startVal;
        state.activeStartCoords = LANDMARKS[startVal];
      } else {
        showInlineAlert('route-error-alert', 'route-error-text', 'Please select or search a Start Location.');
        return;
      }

      // 2. Destination check (Search Bar PEHLE -> Dropdown)
      if (customEndText) {
        const res = await searchLocationWithPhoton(customEndText);
        if (!res) {
          showInlineAlert('route-error-alert', 'route-error-text', 'Destination not found. Try adding city name.');
          return;
        }
        state.activeEndName = res.name;
        state.activeEndCoords = res.coords;
        if (endSelect) endSelect.value = '';
      } else if (endVal && LANDMARKS[endVal]) {
        state.activeEndName = endVal;
        state.activeEndCoords = LANDMARKS[endVal];
      } else {
        showInlineAlert('route-error-alert', 'route-error-text', 'Please select or search a Destination.');
        return;
      }

   // 3. Same location check
   if (state.activeStartName === state.activeEndName) {
     showInlineAlert(
       'route-error-alert',
       'route-error-text',
       'Start Location and Destination cannot be identical. Please choose two different points.'
     );
     return;
   }

   await renderRoutesOnMapAndCards();
   showToast(`Routes updated for ${state.selectedTime}.`, 'success');
 });

    // Live GPS Location Button
    $('gps-btn').addEventListener('click', () => {
      hideInlineAlert('gps-fallback-alert');
      hideInlineAlert('route-error-alert');

      if (!navigator.geolocation) {
        showInlineAlert(
          'gps-fallback-alert',
          'gps-fallback-text',
          'Geolocation is not supported by your browser. Continuing with Bhopal landmark routing.'
        );
        return;
      }

      const btn = $('gps-btn');
      btn.disabled = true;
      btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i><span>Locating GPS...</span>`;

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          btn.disabled = false;
          btn.innerHTML = `<i class="fa-solid fa-crosshairs"></i><span>Use My Live GPS Location</span>`;

          const lat = Number(pos.coords.latitude.toFixed(5));
          const lng = Number(pos.coords.longitude.toFixed(5));
          state.liveGPS = { lat, lng };

          if (state.gpsMarker) {
            state.map.removeLayer(state.gpsMarker);
          }

          const gpsIcon = L.divIcon({
            className: '',
            html: `<div class="gps-pulse-marker" title="You Are Here"></div>`,
            iconSize: [18, 18],
            iconAnchor: [9, 9]
          });

          state.gpsMarker = L.marker([lat, lng], { icon: gpsIcon })
            .addTo(state.map)
            .bindPopup(
              `<div class="popup-title">You Are Here (Live GPS)</div><div class="popup-meta">${lat}, ${lng}</div>`
            )
            .openPopup();

          // Insert or update Live GPS option in Start Select
          let gpsOption = startSelect.querySelector('option[value="__LIVE_GPS__"]');
          if (!gpsOption) {
            gpsOption = document.createElement('option');
            gpsOption.value = '__LIVE_GPS__';
            gpsOption.textContent = 'My Live GPS Location';
            startSelect.insertBefore(gpsOption, startSelect.options[1]);
          }
          startSelect.value = '__LIVE_GPS__';

          if (!endSelect.value) {
            endSelect.value = 'LNCT Campus';
          }

          const distFromBhopal = haversineKm([lat, lng], LANDMARKS['LNCT Campus']);

          if (distFromBhopal > 30) {
            state.activeStartName = 'Your Live GPS';
            state.activeStartCoords = [lat, lng];
            state.map.setView([lat, lng], 14);
            showToast('Live GPS detected! Tap anywhere on the map to pin your safety spot or route nearby.', 'success');
            return;
          }
          state.activeStartName = 'Your Live GPS';
        state.activeStartCoords = [lat, lng];
        const customVal = document.getElementById('customDestInput')?.value.trim();
        if (!customVal) {
          state.activeEndName = endSelect.value;
          state.activeEndCoords = LANDMARKS[endSelect.value] || LANDMARKS['LNCT Campus'];
        }

          renderRoutesOnMapAndCards();
          showToast('Live GPS lock acquired! Routing from your current location.', 'success');
        },
        (err) => {
          btn.disabled = false;
          btn.innerHTML = `<i class="fa-solid fa-crosshairs"></i><span>Use My Live GPS Location</span>`;

          const reason =
            err.code === 1
              ? 'Browser location permission is turned off.'
              : 'Live GPS signal is unavailable right now.';
          showInlineAlert(
            'gps-fallback-alert',
            'gps-fallback-text',
            `${reason} Please allow Location in your browser settings, or continue with our demo city landmarks.`
          );
          showToast('Location off — allow browser GPS or use city landmarks.', 'info');
        },
        { enableHighAccuracy: true, timeout: 9000, maximumAge: 10000 }
      );
    });
  }

  /* ------------------------------------------------------------------------
     Live Safe Walk Simulation
     ------------------------------------------------------------------------ */
  function stopWalkSimulation(notify = true) {
    if (state.walkInterval) {
      clearInterval(state.walkInterval);
      state.walkInterval = null;
    }
    if (state.walkMarker && state.map) {
      state.map.removeLayer(state.walkMarker);
      state.walkMarker = null;
    }
    state.walkActive = false;

    const btn = $('simulate-walk-btn');
    const badge = $('walk-status-badge');
    if (btn) {
      btn.classList.remove('active');
      btn.innerHTML = `<i class="fa-solid fa-person-walking"></i><span>Simulate Safe Walk</span>`;
    }
    if (badge) badge.classList.add('hidden');
    if (notify) showToast('Safe Walk simulation stopped.', 'info');
  }

  function startWalkSimulation() {
    const safest = state.activeRoutes.find((r) => r.id === 'safest');
    if (!safest || safest.coords.length < 2) {
      showToast('Please analyze a valid route first.', 'danger');
      return;
    }

    stopWalkSimulation(false);
    state.walkActive = true;

    const btn = $('simulate-walk-btn');
    const badge = $('walk-status-badge');
    const statusText = $('walk-status-text');

    btn.classList.add('active');
    btn.innerHTML = `<i class="fa-solid fa-stop"></i><span>Stop Simulation</span>`;
    badge.classList.remove('hidden');
    statusText.textContent = 'Starting walk on Safest Well-Lit Corridor...';

    const walkerIcon = L.divIcon({
      className: '',
      html: `<div class="walker-marker"><i class="fa-solid fa-person-walking"></i></div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17]
    });

    const pts = safest.coords;
    state.walkMarker = L.marker(pts[0], { icon: walkerIcon, zIndexOffset: 900 }).addTo(state.map);

    const totalFrames = 180; // ~9 seconds smooth animation
    let frame = 0;
    const triggeredCheckpoints = new Set();

    state.walkInterval = setInterval(() => {
      frame += 1;
      const progress = Math.min(1, frame / totalFrames);
      const exactIdx = progress * (pts.length - 1);
      const idx = Math.min(Math.floor(exactIdx), pts.length - 2);
      const segFrac = exactIdx - idx;

      const lat = pts[idx][0] + (pts[idx + 1][0] - pts[idx][0]) * segFrac;
      const lng = pts[idx][1] + (pts[idx + 1][1] - pts[idx][1]) * segFrac;
      state.walkMarker.setLatLng([lat, lng]);

      if (progress >= 0.25 && !triggeredCheckpoints.has(25)) {
        triggeredCheckpoints.add(25);
        const msg = 'Checkpoint 1/3: Well-lit LED Corridor Passed';
        statusText.textContent = msg;
        showToast(msg, 'success');
      } else if (progress >= 0.55 && !triggeredCheckpoints.has(55)) {
        triggeredCheckpoints.add(55);
        const msg = 'Checkpoint 2/3: 24x7 Open Shop & Guard Booth Passed';
        statusText.textContent = msg;
        showToast(msg, 'success');
      } else if (progress >= 0.85 && !triggeredCheckpoints.has(85)) {
        triggeredCheckpoints.add(85);
        const msg = 'Checkpoint 3/3: Approaching Destination Safely';
        statusText.textContent = msg;
        showToast(msg, 'info');
      }

      if (progress >= 1) {
        clearInterval(state.walkInterval);
        state.walkInterval = null;
        statusText.textContent = `Arrived Safely at ${state.activeEndName}!`;
        showToast(`Safe Walk complete: Arrived at ${state.activeEndName}.`, 'success');
        setTimeout(() => {
          if (state.walkActive) stopWalkSimulation(false);
        }, 2500);
      }
    }, 50);
  }

  function setupWalkSimulationButton() {
    $('simulate-walk-btn').addEventListener('click', () => {
      if (state.walkActive) {
        stopWalkSimulation(true);
      } else {
        startWalkSimulation();
      }
    });
  }

  /* ------------------------------------------------------------------------
     Click-on-Map Custom Pins (LocalStorage + Popup Voting/Delete)
     ------------------------------------------------------------------------ */
  function getPinVisualConfig(pin) {
    if (pin.fixed || pin.category === 'Working Streetlight') {
      return { color: '#10b981', icon: 'fa-lightbulb', label: pin.fixed ? 'Resolved & Safe' : 'Working Streetlight' };
    }
    if (pin.category === 'Broken Streetlight / Dark Zone') {
      return { color: '#ef4444', icon: 'fa-triangle-exclamation', label: 'Broken Streetlight / Dark Zone' };
    }
    return { color: '#38bdf8', icon: 'fa-store', label: '24x7 Safe Shop / Guard' };
  }

  function renderMapPins() {
    state.pinsLayerGroup.clearLayers();

    state.pins.forEach((pin) => {
      const visual = getPinVisualConfig(pin);
      const pinIcon = L.divIcon({
        className: '',
        html: `<div class="custom-pin-dot" style="background:${visual.color};"><i class="fa-solid ${visual.icon}"></i></div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12]
      });

      const marker = L.marker([pin.lat, pin.lng], { icon: pinIcon }).addTo(state.pinsLayerGroup);

      const verifiedBadge =
        pin.confirmations >= 2
          ? `<div style="color:#6ee7b7;font-weight:700;margin-bottom:4px;"><i class="fa-solid fa-circle-check"></i> Community Verified (${pin.confirmations})</div>`
          : `<div style="color:#94a3b8;margin-bottom:4px;">Confirmations: ${pin.confirmations}</div>`;

      const fixedStatus = pin.fixed
        ? `<div style="color:#10b981;font-weight:700;margin-bottom:4px;">Status: Resolved &amp; Safe</div>`
        : '';

      const popupEl = document.createElement('div');
      popupEl.innerHTML = `
        <div class="popup-title">${escapeHTML(pin.title)}</div>
        <div class="popup-meta">${escapeHTML(visual.label)}</div>
        ${verifiedBadge}
        ${fixedStatus}
        <div class="popup-note">${escapeHTML(pin.note)}</div>
        <div class="popup-actions">
          <button type="button" class="popup-btn" data-pin-action="confirm">Confirm Issue (+1)</button>
          <button type="button" class="popup-btn popup-btn-green" data-pin-action="fix">${
            pin.fixed ? 'Fixed ✓' : 'Mark as Fixed'
          }</button>
          <button type="button" class="popup-btn popup-btn-danger" data-pin-action="delete">Delete Pin</button>
        </div>
      `;

      popupEl.querySelector('[data-pin-action="confirm"]').addEventListener('click', () => {
        pin.confirmations += 1;
        safeSetStorage(STORAGE_KEYS.PINS, state.pins);
        renderMapPins();
        renderRoutesOnMapAndCards();
        showToast('Pin confirmation added (+1).', 'success');
      });

      popupEl.querySelector('[data-pin-action="fix"]').addEventListener('click', () => {
        pin.fixed = true;
        safeSetStorage(STORAGE_KEYS.PINS, state.pins);
        renderMapPins();
        renderRoutesOnMapAndCards();
        showToast('Pin marked as Resolved & Safe!', 'success');
      });

      popupEl.querySelector('[data-pin-action="delete"]').addEventListener('click', () => {
        state.pins = state.pins.filter((p) => p.id !== pin.id);
        safeSetStorage(STORAGE_KEYS.PINS, state.pins);
        renderMapPins();
        renderRoutesOnMapAndCards();
        showToast('Custom safety pin deleted.', 'info');
      });

      marker.bindPopup(popupEl);
    });

    updateSummaryMetrics();
  }

  function setupPinModal() {
    $('pin-form').addEventListener('submit', (e) => {
      e.preventDefault();
      hideInlineAlert('pin-error');

      const title = $('pin-title').value.trim();
      const category = $('pin-category').value;
      const note = $('pin-note').value.trim();

      if (!title || !category || !note) {
        showInlineAlert(
          'pin-error',
          'pin-error-text',
          'Please fill in Title, Category, and Safety Note before saving the pin.'
        );
        return;
      }

      if (!state.pendingPinCoords) {
        showInlineAlert('pin-error', 'pin-error-text', 'No map coordinate selected.');
        return;
      }

      const newPin = {
        id: `pin-${Date.now()}`,
        lat: state.pendingPinCoords.lat,
        lng: state.pendingPinCoords.lng,
        title,
        category,
        note,
        confirmations: 1,
        fixed: false,
        createdAt: new Date().toISOString()
      };

      state.pins.unshift(newPin);
      safeSetStorage(STORAGE_KEYS.PINS, state.pins);
      renderMapPins();
      renderRoutesOnMapAndCards();
      closeModal('pin-modal');
      showToast(`Pinned "${title}" onto Bhopal safety map.`, 'success');
    });
  }

  /* ------------------------------------------------------------------------
     Community Spot Reporter, Feed, Voting & JSON Export/Import
     ------------------------------------------------------------------------ */
  function renderCommunityFeed() {
    const feedEl = $('community-feed-list');
    const summaryEl = $('feed-summary-text');

    const filtered = state.reports.filter((rep) => {
      if (state.feedFilter === 'verified') return rep.confirmations >= 2;
      if (state.feedFilter === 'fixed') return rep.fixed;
      return true;
    });

    summaryEl.textContent = `Showing ${filtered.length} of ${state.reports.length} Bhopal community reports`;

    if (filtered.length === 0) {
      feedEl.innerHTML = `
        <div class="glass-card panel-card" style="grid-column: 1 / -1; text-align:center;">
          <p style="color:var(--text-secondary);">No community reports match the selected filter yet.</p>
        </div>
      `;
      return;
    }

    feedEl.innerHTML = filtered
      .map((rep) => {
        const isDanger =
          !rep.fixed &&
          (rep.issueType.includes('Broken') || rep.issueType.includes('Isolated'));
        const issueBadgeClass = rep.fixed
          ? 'tag-good'
          : isDanger
          ? 'tag-risk'
          : 'tag-good';

        const verifiedBadge =
          rep.confirmations >= 2
            ? `<span class="safety-tag tag-good"><i class="fa-solid fa-circle-check"></i> Community Verified</span>`
            : '';

        const fixedBadge = rep.fixed
          ? `<span class="safety-tag tag-good"><i class="fa-solid fa-shield-check"></i> Resolved &amp; Safe</span>`
          : '';

        const dateLabel = new Date(rep.createdAt).toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short'
        });

        return `
        <article class="glass-card report-card ${rep.fixed ? 'is-fixed' : ''}">
          <div class="report-top">
            <div>
              <h4 class="report-location">
                <i class="fa-solid fa-location-dot text-cyan"></i> ${escapeHTML(rep.location)}
              </h4>
            </div>
            <span class="safety-tag ${issueBadgeClass}">${escapeHTML(rep.issueType)}</span>
          </div>

          <div class="report-badges">
            ${verifiedBadge}
            ${fixedBadge}
          </div>

          <p class="report-desc">${escapeHTML(rep.description)}</p>

          <div class="report-meta">
            <span>Reported by <strong>${escapeHTML(rep.author)}</strong></span>
            <span>${escapeHTML(dateLabel)} &bull; ${rep.confirmations} confirmation${
          rep.confirmations === 1 ? '' : 's'
        }</span>
          </div>

          <div class="report-actions">
            <button type="button" class="report-btn" data-confirm-report="${rep.id}">
              <i class="fa-solid fa-thumbs-up"></i>
              <span>Confirm Issue (+1)</span>
            </button>
            <button type="button" class="report-btn btn-resolve ${rep.fixed ? 'done' : ''}" data-fix-report="${
          rep.id
        }" ${rep.fixed ? 'disabled' : ''}>
              <i class="fa-solid fa-check-double"></i>
              <span>${rep.fixed ? 'Resolved & Safe' : 'Mark as Fixed'}</span>
            </button>
          </div>
        </article>
      `;
      })
      .join('');

    feedEl.querySelectorAll('[data-confirm-report]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rep = state.reports.find((r) => r.id === btn.dataset.confirmReport);
        if (!rep) return;
        rep.confirmations += 1;
        safeSetStorage(STORAGE_KEYS.REPORTS, state.reports);
        renderCommunityFeed();
        renderRoutesOnMapAndCards();
        showToast(
          rep.confirmations >= 2
            ? `Confirmed! "${rep.location}" is now Community Verified.`
            : 'Confirmation recorded (+1).',
          'success'
        );
      });
    });

    feedEl.querySelectorAll('[data-fix-report]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rep = state.reports.find((r) => r.id === btn.dataset.fixReport);
        if (!rep || rep.fixed) return;
        rep.fixed = true;
        safeSetStorage(STORAGE_KEYS.REPORTS, state.reports);
        renderCommunityFeed();
        renderRoutesOnMapAndCards();
        showToast(`"${rep.location}" marked as Resolved & Safe!`, 'success');
      });
    });

    updateSummaryMetrics();
  }

  function setupCommunitySection() {
    // Filter pills
    document.querySelectorAll('.filter-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('.filter-pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        state.feedFilter = pill.dataset.filter;
        renderCommunityFeed();
      });
    });

    // Submit new report
    $('community-report-form').addEventListener('submit', (e) => {
      e.preventDefault();
      hideInlineAlert('report-form-error');

      if (!state.currentUser) {
        openModal('auth-modal');
        return;
      }

      const location = $('report-location').value;
      const issueType = $('report-issue-type').value;
      const description = $('report-description').value.trim();

      if (!location || !issueType || description.length < 8) {
        showInlineAlert(
          'report-form-error',
          'report-form-error-text',
          'Please select a Location, Issue Type, and enter at least 8 characters of description.'
        );
        return;
      }

      const newReport = {
        id: `rep-${Date.now()}`,
        location,
        issueType,
        description,
        author: state.currentUser.name,
        confirmations: 1,
        fixed: false,
        createdAt: new Date().toISOString()
      };

      state.reports.unshift(newReport);
      safeSetStorage(STORAGE_KEYS.REPORTS, state.reports);

      $('community-report-form').reset();
      renderCommunityFeed();
      renderRoutesOnMapAndCards();
      showToast('Community spot report published & route tags updated!', 'success');
    });

    // Export Safety Data (JSON)
    $('export-json-btn').addEventListener('click', () => {
      const payload = {
        app: 'SafeRoute Bhopal',
        exportedAt: new Date().toISOString(),
        reports: state.reports,
        pins: state.pins,
        contacts: state.contacts
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `saferoute-safety-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      showInlineAlert(
        'sync-status',
        'sync-status-text',
        `Exported ${state.reports.length} reports, ${state.pins.length} map pins, and ${state.contacts.length} contacts.`
      );
      showToast('Safety data JSON exported.', 'success');
    });

    // Import Safety Data (JSON)
    const fileInput = $('import-json-input');
    $('import-json-btn').addEventListener('click', () => {
      fileInput.click();
    });

    fileInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed || !Array.isArray(parsed.reports)) {
            throw new Error('Invalid SafeRoute backup format.');
          }

          state.reports = parsed.reports;
          state.pins = Array.isArray(parsed.pins) ? parsed.pins : [];
          state.contacts = Array.isArray(parsed.contacts) ? parsed.contacts : state.contacts;

          safeSetStorage(STORAGE_KEYS.REPORTS, state.reports);
          safeSetStorage(STORAGE_KEYS.PINS, state.pins);
          safeSetStorage(STORAGE_KEYS.CONTACTS, state.contacts);

          renderCommunityFeed();
          renderMapPins();
          renderContacts();
          renderRoutesOnMapAndCards();

          showInlineAlert(
            'sync-status',
            'sync-status-text',
            `Restored ${state.reports.length} reports and ${state.pins.length} map pins from JSON.`
          );
          showToast('Safety data imported successfully!', 'success');
        } catch (err) {
          showToast('Import failed: Invalid JSON safety file.', 'danger');
        } finally {
          fileInput.value = '';
        }
      };
      reader.readAsText(file);
    });
  }

  /* ------------------------------------------------------------------------
     Trusted Contacts, Safe Walk Timer, Web Audio SOS & Trip Safety Pass
     ------------------------------------------------------------------------ */
  const INDIAN_PHONE_REGEX = /^[6-9]\d{9}$/;

  function renderContacts() {
    const list = $('trusted-contacts-list');
    const countBadge = $('contacts-count-badge');
    countBadge.textContent = `${state.contacts.length} Saved`;

    if (state.contacts.length === 0) {
      list.innerHTML = `
        <li class="contact-item" style="justify-content:center;color:var(--text-secondary);font-size:0.84rem;">
          No trusted contacts saved yet. Add a 10-digit Indian mobile number above.
        </li>
      `;
      return;
    }

    list.innerHTML = state.contacts
      .map(
        (c) => `
      <li class="contact-item">
        <div class="contact-info">
          <span class="contact-name">${escapeHTML(c.name)}</span>
          <span class="contact-phone">+91 ${escapeHTML(c.phone)}</span>
        </div>
        <button type="button" class="icon-delete-btn" data-delete-contact="${c.id}" aria-label="Delete ${escapeHTML(
          c.name
        )}">
          <i class="fa-solid fa-trash"></i>
        </button>
      </li>
    `
      )
      .join('');

    list.querySelectorAll('[data-delete-contact]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.contacts = state.contacts.filter((c) => c.id !== btn.dataset.deleteContact);
        safeSetStorage(STORAGE_KEYS.CONTACTS, state.contacts);
        renderContacts();
        showToast('Trusted contact removed.', 'info');
      });
    });
  }

  function playEmergencyAlertChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const notes = [880, 660, 880, 1046.5];
      const now = ctx.currentTime;

      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.16);
        gain.gain.setValueAtTime(0.001, now + idx * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.22, now + idx * 0.16 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.14);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.16);
        osc.stop(now + idx * 0.16 + 0.15);
      });

      setTimeout(() => {
        if (ctx.state !== 'closed') ctx.close().catch(() => {});
      }, 1000);
    } catch (err) {
      console.warn('Web Audio alert chime skipped:', err);
    }
  }

  function formatMMSS(totalSec) {
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function updateTimerDisplay() {
    $('timer-display').textContent = formatMMSS(state.timerRemainingSeconds);
    const pct =
      state.timerPresetSeconds > 0
        ? (state.timerRemainingSeconds / state.timerPresetSeconds) * 100
        : 0;
    $('timer-progress-bar').style.width = `${Math.max(0, Math.min(100, pct))}%`;
  }

  function stopCountdownTimer(resetToPreset = true) {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
    state.timerRunning = false;
    $('timer-state-pill').textContent = 'Standby';
    $('timer-state-pill').style.color = '#cbd5e1';
    if (resetToPreset) {
      state.timerRemainingSeconds = state.timerPresetSeconds;
      updateTimerDisplay();
    }
  }

  function buildSOSPayload() {
    const usingLive = Boolean(state.liveGPS);
    const coords = usingLive
      ? [state.liveGPS.lat, state.liveGPS.lng]
      : state.activeStartCoords || [23.2290, 77.4385];
    const lat = Number(coords[0]).toFixed(5);
    const lng = Number(coords[1]).toFixed(5);
    const mapsLink = `https://maps.google.com/?q=${lat},${lng}`;
    const pinLabel = usingLive ? 'Live Location Pin' : 'Planned Start Point Pin';

    const safest = state.activeRoutes.find((r) => r.id === 'safest');
    const scoreText = safest ? `${safest.score}/10` : '8.8/10';
    const traveler = state.currentUser ? state.currentUser.name : 'SafeRoute Traveler';

    const text = [
      `SOS ALERT from ${traveler} via SafeRoute!`,
      `Route: ${state.activeStartName} -> ${state.activeEndName} (${state.selectedTime})`,
      `Safest Route Score: ${scoreText}`,
      `${pinLabel}: ${mapsLink}`,
      `Please check on me immediately.`
    ].join('\n');

    return { text, mapsLink };
  }
  function updateSOSDispatchLinks(messageText) {
    const select = $('sos-target-contact');
    const phone = select ? select.value : '';
    const encoded = encodeURIComponent(messageText);

    const waBtn = $('sos-whatsapp-btn');
    const smsBtn = $('sos-sms-btn');

    if (phone) {
      waBtn.href = `https://wa.me/91${phone}?text=${encoded}`;
      smsBtn.href = `sms:+91${phone}?body=${encoded}`;
    } else {
      waBtn.href = `https://wa.me/?text=${encoded}`;
      smsBtn.href = `sms:?body=${encoded}`;
    }
  }

  function triggerSOS(reasonText = 'Manual Instant SOS Triggered') {
    playEmergencyAlertChime();

    const { text, mapsLink } = buildSOSPayload();
    $('sos-trigger-reason').textContent = reasonText;
    $('sos-message-preview').value = text;

    const mapLinkEl = $('sos-maps-link');
    mapLinkEl.href = mapsLink;
    mapLinkEl.innerHTML = `${escapeHTML(mapsLink)} <i class="fa-solid fa-arrow-up-right-from-square"></i>`;

    const select = $('sos-target-contact');
    const noContactNote = $('sos-no-contact-note');
    select.innerHTML = '';

    if (state.contacts.length > 0) {
      noContactNote.classList.add('hidden');
      state.contacts.forEach((c) => {
        const opt = document.createElement('option');
        opt.value = c.phone;
        opt.textContent = `${c.name} (+91 ${c.phone})`;
        select.appendChild(opt);
      });
    } else {
      noContactNote.classList.remove('hidden');
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Any Recipient (Open WhatsApp / SMS Composer)';
      select.appendChild(opt);
    }

    updateSOSDispatchLinks(text);
    select.onchange = () => updateSOSDispatchLinks(text);

    openModal('sos-modal');
    showToast('Emergency SOS alert prepared!', 'danger');
  }

  function downloadTripSafetyPass() {
    const traveler = state.currentUser ? state.currentUser.name : 'Guest Commuter';
    const safest = state.activeRoutes.find((r) => r.id === 'safest');
    const score = safest ? `${safest.score} / 10` : '8.8 / 10';
    const distance = safest ? `${safest.distanceKm} km (${safest.duration})` : 'Verified Corridor';
    const timestamp = new Date().toLocaleString('en-IN');

    const htmlDoc = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>SafeRoute Trip Safety Pass</title>
  <style>
    body { font-family: 'Segoe UI', Arial, sans-serif; background: #0b1120; color: #f8fafc; margin: 0; padding: 36px 18px; display: flex; justify-content: center; }
    .pass { max-width: 560px; width: 100%; background: #1e293b; border: 1px solid #334155; border-radius: 18px; padding: 28px; box-shadow: 0 20px 45px rgba(0,0,0,0.45); }
    .badge { display: inline-block; background: rgba(16,185,129,0.2); color: #6ee7b7; border: 1px solid #10b981; padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; }
    h1 { margin: 12px 0 6px; font-size: 24px; }
    .sub { color: #94a3b8; font-size: 14px; margin-bottom: 20px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 20px; }
    .cell { background: #0f172a; padding: 12px 14px; border-radius: 10px; border: 1px solid #1e293b; }
    .label { font-size: 11px; text-transform: uppercase; color: #94a3b8; letter-spacing: 0.05em; }
    .val { font-size: 15px; font-weight: 700; margin-top: 4px; color: #f8fafc; }
    .score { color: #10b981; font-size: 18px; }
    .foot { border-top: 1px solid #334155; padding-top: 14px; font-size: 12px; color: #94a3b8; display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    @media print {
    .no-print { display: none !important; }
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
  </style>
</head>
<body>
  <div class="pass">
    <span class="badge">SAFEROUTE VERIFIED TRIP PASS</span>
    <h1>Safe Walk Corridor Pass</h1>
    <p class="sub">Bhopal Community-Verified Safe Walk &amp; Lighting Navigator</p>
    <div class="grid">
      <div class="cell"><div class="label">Traveler</div><div class="val">${escapeHTML(traveler)}</div></div>
      <div class="cell"><div class="label">Safety Score</div><div class="val score">${escapeHTML(score)}</div></div>
      <div class="cell"><div class="label">Start Point</div><div class="val">${escapeHTML(state.activeStartName)}</div></div>
      <div class="cell"><div class="label">Destination</div><div class="val">${escapeHTML(state.activeEndName)}</div></div>
      <div class="cell"><div class="label">Time Window</div><div class="val">${escapeHTML(state.selectedTime)}</div></div>
      <div class="cell"><div class="label">Estimated Walk</div><div class="val">${escapeHTML(distance)}</div></div>
    </div>
    <div class="foot">
      <span>Generated: ${escapeHTML(timestamp)}</span>
      <span>Helplines: 112 (Emergency) &bull; 1090 (Women)</span>
    </div>
    <div class="no-print" style="margin-top: 20px; text-align: right;">
      <button onclick="window.print()" style="background: #10b981; color: #0b1120; border: none; padding: 10px 18px; border-radius: 8px; font-weight: 600; cursor: pointer;">
        Print / Save as PDF
      </button>
    </div>
  </div>
</body>
</html>`;

    const blob = new Blob([htmlDoc], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SafeRoute-Trip-Pass-${Date.now()}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Trip Safety Pass downloaded!', 'success');
  }

  function setupSOSSection() {
    // Contact Form
    $('contact-form').addEventListener('submit', (e) => {
      e.preventDefault();
      hideInlineAlert('contact-error');

      const name = $('contact-name').value.trim();
      const phone = $('contact-phone').value.trim();

      if (!name) {
        showInlineAlert('contact-error', 'contact-error-text', 'Please enter a Contact Name.');
        return;
      }

      if (!INDIAN_PHONE_REGEX.test(phone)) {
        showInlineAlert(
          'contact-error',
          'contact-error-text',
          'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.'
        );
        return;
      }

      if (state.contacts.some((c) => c.phone === phone)) {
        showInlineAlert(
          'contact-error',
          'contact-error-text',
          'This mobile number is already saved in your Trusted Contacts.'
        );
        return;
      }

      state.contacts.push({
        id: `cnt-${Date.now()}`,
        name,
        phone
      });
      safeSetStorage(STORAGE_KEYS.CONTACTS, state.contacts);
      $('contact-form').reset();
      renderContacts();
      showToast(`Saved ${name} as a Trusted Contact.`, 'success');
    });

    // Timer Presets
    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.timerPresetSeconds = Number(btn.dataset.seconds);
        stopCountdownTimer(true);
      });
    });

    // Start Timer
    $('start-timer-btn').addEventListener('click', () => {
      if (state.timerRunning) return;
      if (state.timerRemainingSeconds <= 0) {
        state.timerRemainingSeconds = state.timerPresetSeconds;
      }

      state.timerRunning = true;
      $('timer-state-pill').textContent = 'Armed • Active';
      $('timer-state-pill').style.color = '#38bdf8';
      showToast(`Safe Walk timer armed (${formatMMSS(state.timerRemainingSeconds)}).`, 'info');

      state.timerInterval = setInterval(() => {
        state.timerRemainingSeconds -= 1;
        updateTimerDisplay();

        if (state.timerRemainingSeconds <= 0) {
          stopCountdownTimer(false);
          $('timer-state-pill').textContent = 'SOS Triggered!';
          $('timer-state-pill').style.color = '#ef4444';
          triggerSOS('Safe Walk timer reached 00:00 without check-in!');
        }
      }, 1000);
    });

    // Check-In Safe
    $('checkin-safe-btn').addEventListener('click', () => {
      stopCountdownTimer(true);
      showToast("Checked in safely! Timer reset.", 'success');
    });

    // Trigger Instant SOS
    $('trigger-sos-btn').addEventListener('click', () => {
      triggerSOS('Instant SOS button pressed by user.');
    });

    // Download Trip Safety Pass
    $('download-pass-btn').addEventListener('click', downloadTripSafetyPass);

    updateTimerDisplay();
  }

  /* ------------------------------------------------------------------------
     Responsive Mobile Navbar & Active Link Highlight
     ------------------------------------------------------------------------ */
  function setupNavbar() {
    const menuBtn = $('mobile-menu-btn');
    const navLinks = $('nav-links');

    menuBtn.addEventListener('click', () => {
      const isOpen = navLinks.classList.toggle('open');
      menuBtn.setAttribute('aria-expanded', String(isOpen));
      menuBtn.innerHTML = isOpen
        ? '<i class="fa-solid fa-xmark"></i>'
        : '<i class="fa-solid fa-bars"></i>';
    });

    navLinks.querySelectorAll('.nav-link').forEach((link) => {
      link.addEventListener('click', () => {
        navLinks.querySelectorAll('.nav-link').forEach((l) => l.classList.remove('active'));
        link.classList.add('active');
        navLinks.classList.remove('open');
        menuBtn.setAttribute('aria-expanded', 'false');
        menuBtn.innerHTML = '<i class="fa-solid fa-bars"></i>';
      });
    });
  }

  /* ------------------------------------------------------------------------
     Bootstrap & Instant Non-Empty Dashboard Initialization
     ------------------------------------------------------------------------ */
  function seedAndLoadData() {
    const storedReports = safeGetStorage(STORAGE_KEYS.REPORTS, null);
    if (!Array.isArray(storedReports) || storedReports.length === 0) {
      state.reports = DEFAULT_REPORTS.map((r) => ({ ...r }));
      safeSetStorage(STORAGE_KEYS.REPORTS, state.reports);
    } else {
      state.reports = storedReports;
    }

    const storedPins = safeGetStorage(STORAGE_KEYS.PINS, []);
    state.pins = Array.isArray(storedPins) ? storedPins : [];

    const storedContacts = safeGetStorage(STORAGE_KEYS.CONTACTS, []);
    state.contacts = Array.isArray(storedContacts) ? storedContacts : [];
  }

  document.addEventListener('DOMContentLoaded', () => {
    seedAndLoadData();
    setupModalListeners();
    setupNavbar();
    setupAuth();
    initMap();
    setupRouteControls();
    setupCustomSearchBars();
    setupWalkSimulationButton();
    setupPinModal();
    setupCommunitySection();
    setupSOSSection();

    // Instant non-empty dashboard: render default Bhopal route + reports + pins + contacts
    renderMapPins();
    renderCommunityFeed();
    renderContacts();
    renderRoutesOnMapAndCards();
  });
})();
// ===== Light / Dark Theme Toggle =====
(function () {
  const toggleBtn = document.getElementById('theme-toggle');
  if (!toggleBtn) return;

  const iconEl = toggleBtn.querySelector('.theme-icon');
  const labelEl = toggleBtn.querySelector('.theme-label');

  function applyThemeUI(isLight) {
    if (iconEl && labelEl) {
      iconEl.textContent = isLight ? '🌤' : '🌔';
      labelEl.textContent = isLight ? 'Light' : 'Dark';
    }
  }

  const savedTheme = localStorage.getItem('saferoute_theme');
  const startLight = savedTheme === 'light';
  document.body.classList.toggle('light-theme', startLight);
  applyThemeUI(startLight);

  toggleBtn.addEventListener('click', () => {
    const isLight = document.body.classList.toggle('light-theme');
    applyThemeUI(isLight);
    localStorage.setItem('saferoute_theme', isLight ? 'light' : 'dark');
  });
})();
/* ===== SafeRoute Quick Wow-Factor: Audio Chime, Voice Alert & Tab Flash ===== */
(() => {
  const originalTitle = document.title;
  let tabFlashInterval = null;

  function playTone(freq, duration, type = "sine") {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.value = 0.15;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(() => {
        osc.stop();
        ctx.close();
      }, duration);
    } catch (e) {}
  }

  function speak(text) {
    try {
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        const msg = new SpeechSynthesisUtterance(text);
        msg.rate = 1.0;
        msg.pitch = 1.0;
        window.speechSynthesis.speak(msg);
      }
    } catch (e) {}
  }

  // 1. Trigger Instant SOS -> Siren Beep + Voice + Tab Flash
  const sosBtn = document.getElementById("trigger-sos-btn");
  if (sosBtn) {
    sosBtn.addEventListener("click", () => {
      playTone(880, 220, "square");
      setTimeout(() => playTone(660, 220, "square"), 260);
      speak("Emergency alert activated. Preparing your live location SOS message.");

      clearInterval(tabFlashInterval);
      let toggle = false;
      tabFlashInterval = setInterval(() => {
        document.title = toggle ? "SOS ALERT! - SafeRoute" : originalTitle;
        toggle = !toggle;
      }, 700);
    });
  }

  // 2. I'm Safe - Check In -> Soft Chime + Calm Voice + Stop Tab Flash
  const safeBtn = document.getElementById("checkin-safe-btn");
  if (safeBtn) {
    safeBtn.addEventListener("click", () => {
      clearInterval(tabFlashInterval);
      document.title = originalTitle;
      playTone(523.25, 180, "sine");
      setTimeout(() => playTone(659.25, 220, "sine"), 180);
      speak("Check-in confirmed. Glad you reached safely.");
    });
  }

  // 3. Start Safe Walk Timer -> Quick Start Beep
  const startBtn = document.getElementById("start-timer-btn");
  if (startBtn) {
    startBtn.addEventListener("click", () => {
      playTone(587.33, 140, "sine");
      speak("Safe Walk timer started.");
    });
  }
})();
/* ===== SafeRoute Mini Wow-Factor: Scroll Bar + Alt+S Shortcut + SOS Edge Glow ===== */
(() => {
  // 1. Top Scroll Progress Bar
  const bar = document.createElement("div");
  bar.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    height: 3px;
    width: 0%;
    background: linear-gradient(90deg, #10b981, #0ea5e9);
    z-index: 99999;
    pointer-events: none;
    transition: width 0.1s linear;
  `;
  document.body.appendChild(bar);

  window.addEventListener("scroll", () => {
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    const progress = docHeight > 0 ? (window.scrollY / docHeight) * 100 : 0;
    bar.style.width = `${progress}%`;
  });

  // 2. Red Screen-Edge Glow on SOS, Clear on Safe Check-In
  const sosBtn = document.getElementById("trigger-sos-btn");
  const safeBtn = document.getElementById("checkin-safe-btn");

  const glowOverlay = document.createElement("div");
glowOverlay.style.cssText = `
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 99998;
  opacity: 0;
  transition: opacity 0.25s ease;
  box-shadow: inset 0 0 0 6px rgba(220, 38, 38, 0.9), inset 0 0 45px rgba(220, 38, 38, 0.45);
`;
document.body.appendChild(glowOverlay);

const setEmergencyGlow = (active) => {
  document.body.style.boxShadow = "none";
  glowOverlay.style.opacity = active ? "1" : "0";
};

  if (sosBtn) {
    sosBtn.addEventListener("click", () => setEmergencyGlow(true));
  }
  if (safeBtn) {
    safeBtn.addEventListener("click", () => setEmergencyGlow(false));
  }

  // 3. Keyboard Shortcut: Alt + S -> Instant SOS
  document.addEventListener("keydown", (e) => {
    if (e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (sosBtn) sosBtn.click();
    }
  });
})();
