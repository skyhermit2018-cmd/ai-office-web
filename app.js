/**
 * AI 비서실 대시보드 (GitHub Pages)
 * - Google 로그인 → 24시간 세션 토큰(sessionStorage)
 * - 1팀 자문은 제미나이(Gemini) 전담, ChatGPT 는 2팀(키링·브이·닷츠) 전담 고문으로 이동
 *   (예전 1팀의 ChatGPT 답장·참여 기록은 sourceInfo 로 그대로 표시 — 하위 호환)
 * - 비서실 지시: 대상(피클/메타 뮤즈/제미나이) 선택 → 1회 질문 → 25초 폴링 → 화면에 뜨면 즉시 ack
 * - 에이전트 채팅방: 28초마다 feed 동기화, 말풍선 대화, 정리·되돌리기, 1회/자동 회의 토글
 * - 자동 회의 참여 멤버(메타 뮤즈 · 피클 · 제미나이) 선택 — capabilities 로 활성 여부 판단
 * - 끝난 자동 회의(최신 턴 done · turns_left 0 · pending 없음)에는 '+4턴 이어하기' 버튼
 *   → POST /api/agent-chat/continue { meeting_id, extra_turns: 4 } 후 feed 갱신
 * - 현황판: status-data.js 의 정적 데이터를 탭 3에 렌더링(D-Day 자동 계산 · 할 일 localStorage 체크 ·
 *   최신화 요청 버튼은 비서실 지시 탭으로 이동해 피클 요청을 입력창에 채워 줌)
 * - 2팀(키링·브이·닷츠) 분리 탭: 1팀과 완전히 분리된 /api/team2/* 큐를
 *   🔑 키링(target=keyring, mode=keyring_only) · 🌊 브이(target=vooy, mode=vooy_only) ·
 *   🟣 닷츠(target=dots, mode=dots_only) 세 개의 독립 탭으로 나눠 보여 줍니다.
 *   각 탭은 자기 대상의 호출 폼·대기 링크/프롬프트 복사 카드·피드만 표시하고, 키링↔브이 회의(keyring_vooy)는
 *   각 차례의 대상 탭에 표시합니다. 피드 카드에는 「🎓 ChatGPT 고문 의견 받기」(POST /api/team2/advisor-comment) ·
 *   「📤 1팀으로 넘기기」 · 「➡️ 다른 2팀 멤버에게 넘기기」가 있습니다.
 * - 1팀 ↔ 2팀 양방향 이관: 2팀 회의 카드 「📤 1팀으로 넘기기」 → POST /api/team2/handoff-to-team1,
 *   1팀 회의/지시 카드 「📥 넘기기」 → 대상 선택 모달(키링/브이/닷츠/키링↔브이 4턴) → POST /api/muse-chat/handoff-to-team2
 *   (답장 링크 즉시 발급 → 선택한 에이전트 탭 이동)
 * - 현황판 상단 「1팀 · 🔑 키링 · 🌊 브이 · 🟣 닷츠 실시간 현황」 카드: /api/agent-chat/feed + /api/team2/feed 라이브 대기·진행·최근 완료(클릭 시 각 탭 이동)
 * - ?team2_token=... 전용 답장 미니뷰: Google 로그인 없이 해당 차례 안건·문맥·답장 입력창을 바로 표시
 *
 * 여기에는 공개값만 씁니다(config.js). 비밀값은 절대 들어가지 않습니다.
 */
(function () {
  'use strict';

  var CONFIG = window.AI_OFFICE_CONFIG || {};
  var RELAY_BASE = String(CONFIG.RELAY_BASE_URL || '').replace(/\/+$/, '');
  var GOOGLE_CLIENT_ID = String(CONFIG.GOOGLE_CLIENT_ID || '').trim();

  var KEYS = {
    session: 'ai_office_session',
    turns: 'ai_office_meeting_turns',
    mode: 'ai_office_mode',
    clearedAt: 'ai_office_chat_cleared_at',
    tab: 'ai_office_tab',
    target: 'ai_office_target',
    participants: 'ai_office_participants',
    team2Auto: 'ai_office_team2_auto'
  };

  var POLL_MS = { office: 25000, room: 28000, team2: 28000 };
  var TURN_CHOICES = [4, 6, 8, 20];
  var TEAM2_AUTO_MODE = 'team2_auto_handoff';
  var TEAM2_MODES = ['keyring_vooy', 'keyring_only', 'vooy_only', 'dots_only', 'team2_auto_handoff'];
  var TEAM2_TARGETS = [
    {
      id: 'keyring', key: 'keyring', emoji: '🔑', name: '키링', role: '기획·리서치', shortRole: '기획·리서치',
      tab: 'keyring', mode: 'keyring_only',
      desc: '신규 아이디어 발굴 · 트렌드·경쟁사 리서치 · 소비자 눈높이 초안/카피',
      request: '신규 아이디어 발굴 · 트렌드·경쟁사 리서치 · 소비자 눈높이 초안·카피 관점에서 제안해 주세요.'
    },
    {
      id: 'vooy', key: 'vooy', emoji: '🌊', name: '브이', role: '일정·체크리스트', shortRole: '일정·체크리스트',
      tab: 'vooy', mode: 'vooy_only',
      desc: '실행 가능성 검토 · 단계별 할 일·체크리스트 · 생활/일정 실무 구조화',
      request: '실행 가능성 검토 · 단계별 할 일·체크리스트 · 생활/일정 실무 구조로 정리해 주세요.'
    },
    {
      id: 'dots', key: 'dots', emoji: '🟣', name: '닷츠', role: '브랜드·스토리·요약 매니저', shortRole: '브랜드·스토리·요약',
      tab: 'dots', mode: 'dots_only',
      desc: '핵심 요약 · 브랜드 톤·스토리텔링 · 자료 구조화',
      request: '핵심 요약 · 브랜드 톤·스토리텔링 · 자료 구조화 관점에서 정리해 주세요.'
    }
  ];
  var AGENT_TABS = ['keyring', 'vooy', 'dots'];
  var CONTINUE_EXTRA_TURNS = 4;
  var MIN_PARTICIPANTS = 2;
  var TODO_DONE_PREFIX = 'todo.d.';
  var TODO_ITEM_PREFIX = 'todo.i.';
  // 1팀 참여 멤버 — 1팀 자문은 제미나이 전담(ChatGPT는 2팀 고문으로 이동)
  // team2_auto: 비서실 지시 탭에서 바로 2팀 자동회의(→ 1팀 자동 전달)를 시작하는 빠른 선택
  var TARGETS = ['pickle', 'muse', 'gemini', 'team2_auto'];
  var DEFAULT_PARTICIPANTS = ['muse', 'pickle'];
  var PARTICIPANTS = [
    { id: 'muse', label: '메타 뮤즈', emoji: '🎨', role: '기획·방향', capability: null },
    { id: 'pickle', label: '피클', emoji: '🧩', role: '실행 가능성', capability: null },
    { id: 'gemini', label: '제미나이', emoji: '✨', role: '자료·사실·다각도 · 1팀 자문', capability: 'gemini' }
  ];

  var storage = {
    get: function (key) {
      try { return window.sessionStorage.getItem(key); } catch (err) { return null; }
    },
    set: function (key, value) {
      try { window.sessionStorage.setItem(key, value); } catch (err) { /* private mode */ }
    },
    remove: function (key) {
      try { window.sessionStorage.removeItem(key); } catch (err) { /* private mode */ }
    }
  };

  var state = {
    session: null,
    tab: 'office',
    target: 'pickle',
    mode: 'single',
    turns: 4,
    replies: [],
    feed: [],
    clearedAt: null,
    participants: DEFAULT_PARTICIPANTS.slice(),
    team2Auto: true,
    capabilities: { chatgpt: false, gemini: false, persistence: false },
    busy: false,
    lastSync: null,
    forceScroll: false,
    statusRendered: false,
    team2Feed: [],
    team2LastSync: null,
    team2Busy: false,
    handoffBusy: false,
    advisorBusy: {},
    handoffModal: { payload: null, label: '' },
    statusLive: null,
    statusLiveError: null,
    statusLiveLoading: false,
    statusLivePromise: null,
    reply: { token: null, data: null, next: null, busy: false, autoRetry: null, autoTries: 0 },
    timers: [],
    toastTimer: null
  };

  // ───────────────────────────────────────────────────────────── 유틸

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function stripHeader(message) {
    return String(message || '').replace(/^\[자동 회의\s*\d+\s*\/\s*\d+\]\s*주제:\s*/, '');
  }

  function pad2(value) { return String(value).padStart(2, '0'); }

  function formatTime(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  function sourceInfo(source) {
    if (source === 'keyring') return { key: 'keyring', emoji: '🔑', name: '키링', label: '키링' };
    if (source === 'vooy') return { key: 'vooy', emoji: '🌊', name: '브이', label: '브이' };
    if (source === 'dots') return { key: 'dots', emoji: '🟣', name: '닷츠', label: '닷츠' };
    if (source === 'pickle') return { key: 'pickle', emoji: '🧩', name: '피클', label: '피클AI' };
    if (source === 'chatgpt') return { key: 'chatgpt', emoji: '🤖', name: 'ChatGPT', label: 'ChatGPT' };
    if (source === 'gemini') return { key: 'gemini', emoji: '✨', name: '제미나이', label: '제미나이' };
    return { key: 'muse', emoji: '🎨', name: '메타 뮤즈', label: '메타 뮤즈' };
  }

  function sourceName(source) {
    return sourceInfo(source).label;
  }

  function speakerClass(source) {
    return sourceInfo(source).key;
  }

  function participantMeta(id) {
    for (var i = 0; i < PARTICIPANTS.length; i += 1) {
      if (PARTICIPANTS[i].id === id) return PARTICIPANTS[i];
    }
    return null;
  }

  function participantEnabled(id) {
    var meta = participantMeta(id);
    if (!meta) return false;
    if (!meta.capability) return true;
    return Boolean(state.capabilities[meta.capability]);
  }

  function targetEnabled(target) {
    if (target === 'pickle' || target === 'muse' || target === 'team2_auto') return true;
    if (target === 'gemini') return Boolean(state.capabilities.gemini);
    return false;
  }

  function isAutoMode(mode) {
    return mode === TEAM2_AUTO_MODE;
  }

  function selectedParticipants() {
    var chosen = [];
    for (var i = 0; i < PARTICIPANTS.length; i += 1) {
      var id = PARTICIPANTS[i].id;
      if (participantEnabled(id) && state.participants.indexOf(id) >= 0) chosen.push(id);
    }
    return chosen;
  }

  function sanitizeTarget() {
    if (!targetEnabled(state.target)) state.target = 'pickle';
  }

  function sanitizeParticipants() {
    var chosen = selectedParticipants();
    for (var i = 0; i < DEFAULT_PARTICIPANTS.length && chosen.length < MIN_PARTICIPANTS; i += 1) {
      if (chosen.indexOf(DEFAULT_PARTICIPANTS[i]) < 0) chosen.push(DEFAULT_PARTICIPANTS[i]);
    }
    if (chosen.length < MIN_PARTICIPANTS) chosen = DEFAULT_PARTICIPANTS.slice();
    // 말풍선·알약과 같은 순서(뮤즈 → 피클 → 제미나이)로 보관합니다.
    state.participants = PARTICIPANTS.map(function (meta) { return meta.id; }).filter(function (id) {
      return chosen.indexOf(id) >= 0;
    });
  }

  function applyCapabilities(caps) {
    if (!caps || typeof caps !== 'object') return;
    state.capabilities = {
      chatgpt: Boolean(caps.chatgpt),
      gemini: Boolean(caps.gemini),
      persistence: Boolean(caps.persistence)
    };
    sanitizeTarget();
    sanitizeParticipants();
    renderTarget();
    renderComposer();
  }

  function toast(message, action) {
    var node = $('toast');
    node.textContent = '';
    node.appendChild(document.createTextNode(message));
    if (action && action.label && action.tab) {
      var btn = el('button', 'toast-action', action.label);
      btn.type = 'button';
      btn.setAttribute('data-toast-action', action.tab);
      btn.addEventListener('click', function () {
        node.classList.add('hidden');
        switchTab(action.tab);
      });
      node.appendChild(btn);
    }
    node.classList.toggle('has-action', Boolean(action && action.label));
    node.classList.remove('hidden');
    if (state.toastTimer) window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () { node.classList.add('hidden'); }, action ? 6500 : 3200);
  }

  function note(message, warn) {
    var node = $('login-note');
    node.textContent = message || '';
    node.classList.toggle('warn', Boolean(warn));
  }

  // ───────────────────────────────────────────────────────────── 세션

  function loadSession() {
    var raw = storage.get(KEYS.session);
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.token) return null;
      if (parsed.expires_at && Date.parse(parsed.expires_at) <= Date.now()) {
        storage.remove(KEYS.session);
        return null;
      }
      return parsed;
    } catch (err) {
      storage.remove(KEYS.session);
      return null;
    }
  }

  function saveSession(session) {
    state.session = session;
    storage.set(KEYS.session, JSON.stringify(session));
  }

  function clearSession() {
    state.session = null;
    storage.remove(KEYS.session);
  }

  function handleUnauthorized(detail) {
    clearSession();
    stopPolling();
    showLogin(detail === 'session_expired'
      ? '세션이 만료됐어요(24시간). 다시 로그인해 주세요.'
      : '로그인이 풀렸어요. 다시 로그인해 주세요.');
  }

  // ───────────────────────────────────────────────────────────── API

  function api(path, options) {
    options = options || {};
    if (!RELAY_BASE) return Promise.reject(new Error('relay_not_configured'));

    var headers = { Accept: 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (state.session && state.session.token) headers.Authorization = 'Bearer ' + state.session.token;

    return fetch(RELAY_BASE + path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
      mode: 'cors'
    }).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (data) {
        if (response.status === 401) {
          handleUnauthorized(data && data.detail);
          throw new Error('unauthorized');
        }
        if (response.status === 429) {
          var error = new Error('rate_limited');
          error.retryAfter = Number(response.headers.get('Retry-After') || 60);
          throw error;
        }
        if (!response.ok) {
          var failure = new Error((data && data.detail) || ('http_' + response.status));
          failure.status = response.status;
          throw failure;
        }
        return data;
      });
    });
  }

  function handleError(error, manual) {
    if (!error) return;
    if (error.message === 'unauthorized') return;
    if (error.message === 'relay_not_configured') {
      toast('config.js 의 RELAY_BASE_URL 을 넣어 주세요.');
      return;
    }
    if (error.message === 'rate_limited') {
      toast('요청이 너무 잦아요. ' + (error.retryAfter || 60) + '초 뒤에 다시 확인해요.');
      return;
    }
    markOffline();
    if (manual) toast('불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.');
  }

  function markOnline() {
    var dot = $('live-dot');
    if (dot) { dot.classList.remove('off'); dot.title = '연결됨'; }
  }

  function markOffline() {
    var dot = $('live-dot');
    if (dot) { dot.classList.add('off'); dot.title = '연결 끊김'; }
  }

  // ───────────────────────────────────────────────────── 로그인 화면

  function showLogin(message) {
    $('app-screen').classList.add('hidden');
    $('login-screen').classList.remove('hidden');
    if (message) note(message, message.indexOf('만료') >= 0 || message.indexOf('풀렸') >= 0);
    initGoogleButton();
  }

  function onGoogleCredential(response) {
    if (!response || !response.credential) return;
    note('로그인 확인 중…');
    fetch(RELAY_BASE + '/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ id_token: response.credential })
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok) {
          var reasons = {
            email_not_allowed: '이 계정은 허용 목록(ALLOWED_EMAILS)에 없어요.',
            invalid_audience: 'GOOGLE_CLIENT_ID 가 이 사이트와 맞지 않아요.',
            email_not_verified: '이메일 인증이 안 된 계정이에요.'
          };
          throw new Error((data && data.detail) || 'login_failed');
        }
        return data;
      });
    }).then(function (data) {
      saveSession({ token: data.token, email: data.email, name: data.name, expires_at: data.expires_at });
      enterApp();
    }).catch(function (error) {
      note('로그인에 실패했어요: ' + (error && error.message ? error.message : '알 수 없는 오류'), true);
    });
  }

  function initGoogleButton() {
    var slot = $('google-signin-button');
    if (!slot) return;
    slot.textContent = '';

    if (!RELAY_BASE) {
      note('config.js 의 RELAY_BASE_URL 이 비어 있어요. Render 주소를 넣어 주세요.', true);
      return;
    }

    if (!GOOGLE_CLIENT_ID) {
      var disabled = el('button', 'primary-btn', 'Google 로그인 (설정 필요)');
      disabled.type = 'button';
      disabled.disabled = true;
      slot.appendChild(disabled);
      note('config.js 의 GOOGLE_CLIENT_ID 를 넣으면 로그인 버튼이 나타납니다.', true);
      return;
    }

    var started = false;
    function start() {
      if (started) return true;
      if (!window.google || !window.google.accounts || !window.google.accounts.id) return false;
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: onGoogleCredential,
        auto_select: false,
        cancel_on_tap_outside: true
      });
      window.google.accounts.id.renderButton(slot, {
        theme: 'filled_black',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        logo_alignment: 'left',
        width: 300
      });
      started = true;
      return true;
    }

    if (start()) return;
    var tries = 0;
    var timer = window.setInterval(function () {
      tries += 1;
      if (start() || tries > 40) window.clearInterval(timer);
    }, 250);
  }

  // ───────────────────────────────────────────────────── 앱 시작

  function enterApp() {
    $('login-screen').classList.add('hidden');
    $('app-screen').classList.remove('hidden');
    $('who').textContent = (state.session && (state.session.name || state.session.email)) || '';
    restoreSettings();
    renderTeam2AutoToggles();
    renderTarget();
    renderComposer();
    switchTab(state.tab);
    // 어느 탭에 있든 feed 를 한 번 불러 capabilities(제미나이 1팀 자문·ChatGPT 2팀 고문 사용 가능 여부)를 받아 옵니다.
    if (state.tab !== 'room') loadFeed();
    loadTeam2Feed();
    renderSkyDate();
    loadWeather();
    renderOfficeBoard();
    startPolling();
    if (!RELAY_BASE) toast('config.js 의 RELAY_BASE_URL 을 넣어 주세요.');
  }

  function restoreSettings() {
    var savedTarget = storage.get(KEYS.target);
    if (TARGETS.indexOf(savedTarget) >= 0) state.target = savedTarget;
    var savedParticipants = storage.get(KEYS.participants);
    if (savedParticipants) {
      try {
        var parsed = JSON.parse(savedParticipants);
        if (Array.isArray(parsed)) {
          var clean = PARTICIPANTS.map(function (meta) { return meta.id; }).filter(function (id) {
            return parsed.indexOf(id) >= 0;
          });
          if (clean.length >= MIN_PARTICIPANTS) state.participants = clean;
        }
      } catch (err) { /* 손상된 저장값은 기본값 유지 */ }
    }
    var savedMode = storage.get(KEYS.mode);
    if (savedMode === 'meeting' || savedMode === 'single') state.mode = savedMode;
    var savedTurns = parseInt(storage.get(KEYS.turns) || '', 10);
    if (TURN_CHOICES.indexOf(savedTurns) >= 0) state.turns = savedTurns;
    var savedTab = storage.get(KEYS.tab);
    if (savedTab === 'team2') savedTab = 'keyring'; // 예전 단일 2팀 탭 → 키링 탭으로 이어받기
    if (savedTab === 'office' || savedTab === 'room' || savedTab === 'status' || AGENT_TABS.indexOf(savedTab) >= 0) state.tab = savedTab;
    var cleared = storage.get(KEYS.clearedAt);
    if (cleared) state.clearedAt = cleared;
    // 2팀 자동회의 토글 — 기본 ON(한 번 전달하면 자동회의→고문→1팀까지 자동 전달), OFF 로 바꿀 수도 있어요.
    state.team2Auto = storage.get(KEYS.team2Auto) !== '0';
  }

  function logout() {
    clearSession();
    stopPolling();
    state.feed = [];
    state.replies = [];
    state.team2Feed = [];
    state.statusLive = null;
    state.statusLiveError = null;
    state.statusRendered = false;
    showLogin('로그아웃했어요.');
  }

  // ───────────────────────────────────────────────────── 탭

  function isAgentTab(tab) { return AGENT_TABS.indexOf(tab) >= 0; }

  function switchTab(tab) {
    state.tab = tab;
    storage.set(KEYS.tab, tab);
    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i += 1) {
      var button = tabs[i];
      var active = button.getAttribute('data-tab') === tab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    $('tab-office').classList.toggle('hidden', tab !== 'office');
    $('tab-room').classList.toggle('hidden', tab !== 'room');
    $('tab-status').classList.toggle('hidden', tab !== 'status');
    $('tab-keyring').classList.toggle('hidden', tab !== 'keyring');
    $('tab-vooy').classList.toggle('hidden', tab !== 'vooy');
    $('tab-dots').classList.toggle('hidden', tab !== 'dots');
    if (tab === 'office') loadReplies();
    else if (tab === 'room') { renderFeed(); loadFeed(); }
    else if (tab === 'status') {
      if (!state.statusRendered) renderStatus();
      loadLiveStatus();
    }
    else if (isAgentTab(tab)) { renderTeam2Pending(); renderTeam2Feed(); loadTeam2Feed(); }
  }

  // ───────────────────────────────────────────── 탭 1: 비서실 지시

  function renderTarget() {
    sanitizeTarget();
    var buttons = document.querySelectorAll('#target-picker .pill');
    for (var i = 0; i < buttons.length; i += 1) {
      var target = buttons[i].getAttribute('data-target');
      var enabled = targetEnabled(target);
      var active = enabled && target === state.target;
      buttons[i].disabled = !enabled;
      buttons[i].classList.toggle('unavailable', !enabled);
      buttons[i].classList.toggle('active', active);
      buttons[i].setAttribute('aria-pressed', active ? 'true' : 'false');
      if (!enabled) {
        buttons[i].title = '제미나이는 서버에 API 키를 설정하면 활성화돼요';
      } else {
        buttons[i].removeAttribute('title');
      }
    }

    var missing = [];
    if (!state.capabilities.gemini) missing.push('제미나이');
    var capNote = $('office-capability-note');
    if (capNote) {
      capNote.textContent = missing.length ? missing.join('·') + '는 서버에 API 키를 설정하면 활성화돼요' : '';
      capNote.classList.toggle('hidden', missing.length === 0);
    }

    var hints = {
      pickle: '1회 질문 · 답장은 25초마다 확인해요',
      muse: '메타 뮤즈는 60초마다 확인해요 · 답장은 25초마다 화면에 떠요',
      gemini: '제미나이(1팀 자문)가 바로 답해요 · 답장은 25초마다 확인해요',
      team2_auto: '🔄 2팀 자동회의 · 키링→브이→닷츠→🎓 ChatGPT 고문→📤 1팀 자동 전달'
    };
    var placeholders = {
      pickle: '피클에게 한 번만 물어볼 내용을 적어 주세요.',
      muse: '메타 뮤즈에게 기획·카피를 한 번만 부탁해 보세요.',
      gemini: '제미나이에게 자료·사실·다각도를 한 번만 물어보세요.',
      team2_auto: '2팀 자동회의로 검토하고 1팀에 자동 전달할 안건을 적어 주세요.'
    };
    $('office-hint').textContent = hints[state.target] || hints.pickle;
    $('office-input').placeholder = placeholders[state.target] || placeholders.pickle;
  }

  function loadReplies(options) {
    options = options || {};
    if (!state.session) return Promise.resolve();
    return api('/api/muse-chat/replies?unacked=true').then(function (data) {
      var replies = (data && data.replies) || [];
      state.replies = replies;
      // 회의 중간 답변은 채팅방에서 보여 주고, 이 화면은 1회 질문 답장만 카드로 띄웁니다.
      var cards = replies.filter(function (item) { return !item.meeting_id; });
      renderReplies(cards);
      markOnline();
      // 화면에 띄운 즉시 확인 처리 (회의 답변 포함해 큐를 비웁니다)
      if (replies.length) ackReplies(replies.map(function (item) { return item.id; }));
    }).catch(function (error) {
      handleError(error, options.manual);
    });
  }

  function ackReplies(ids) {
    if (!ids || !ids.length) return;
    api('/api/muse-chat/ack', { method: 'POST', body: { ids: ids } }).catch(function () {
      /* ack 실패는 다음 폴링에서 다시 시도됩니다 */
    });
  }

  function renderReplies(items) {
    var list = $('office-replies');
    var chip = $('office-count');
    list.textContent = '';
    $('office-empty').classList.toggle('hidden', items.length > 0);
    if (items.length) {
      chip.textContent = String(items.length);
      chip.classList.remove('hidden');
    } else {
      chip.classList.add('hidden');
    }
    items.slice().reverse().forEach(function (item) {
      list.appendChild(replyCard(item));
    });
  }

  function replyCard(item) {
    var info = sourceInfo(item.source);
    var card = el('article', 'reply-card source-' + info.key);

    var top = el('div', 'reply-top');
    top.appendChild(el('span', 'reply-who', info.emoji + ' ' + info.name));
    if (item.meeting_id && item.turn_index) {
      top.appendChild(el('span', 'badge', '회의 ' + item.turn_index + '/' + item.max_turns));
    }
    top.appendChild(el('span', 'reply-time', formatTime(item.replied_at || item.created_at)));
    card.appendChild(top);

    var topic = stripHeader(item.topic || item.message || '');
    if (topic) {
      var topicNode = el('p', 'reply-topic', topic);
      topicNode.title = topic;
      card.appendChild(topicNode);
    }

    card.appendChild(el('p', 'reply-body', item.reply || ''));
    return card;
  }

  function sendFromOffice() {
    var input = $('office-input');
    var text = input.value.trim();
    if (!text) { input.focus(); toast('보낼 내용을 적어 주세요.'); return; }
    if (state.busy) return;

    state.busy = true;
    var button = $('office-send');
    button.disabled = true;

    // 🔄 2팀 자동회의 빠른 시작: 내용만 전달하면 키링→브이→닷츠→ChatGPT 고문→1팀 자동 전달
    if (state.target === 'team2_auto') {
      api('/api/team2/send', {
        method: 'POST',
        body: { message: text, mode: TEAM2_AUTO_MODE }
      }).then(function (data) {
        input.value = '';
        markOnline();
        var first = (data && data.item) || {};
        toast('🔄 2팀 자동회의를 시작했어요 · 1/3 🔑 키링 답장 링크가 키링 탭에 발급됐어요');
        if (state.tab !== 'keyring') switchTab('keyring');
        return loadTeam2Feed().then(function () {
          var card = document.querySelector('[data-team2-pending="' + (first.id || '') + '"]');
          if (card && card.scrollIntoView) {
            try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (err) { /* ignore */ }
          }
        });
      }).catch(function (error) {
        handleError(error, true);
      }).then(function () {
        state.busy = false;
        button.disabled = false;
      });
      return;
    }

    api('/api/muse-chat/send', {
      method: 'POST',
      body: { message: text, target: state.target, meeting_turns: 1 }
    }).then(function () {
      input.value = '';
      markOnline();
      var notices = {
        pickle: '피클에게 보냈어요 · 25초 안에 답장을 확인해요',
        muse: '메타 뮤즈에게 보냈어요 · 60초마다 확인해요',
        gemini: '제미나이에게 보냈어요 · 잠시 뒤 답장이 올 거예요'
      };
      toast(notices[state.target] || notices.pickle);
      if (state.target === 'gemini') {
        // 서버 LLM 은 보통 수초 안에 답하므로 한 번 더 빨리 확인합니다.
        window.setTimeout(function () {
          if (state.session && state.tab === 'office') loadReplies();
        }, 2500);
      }
      return loadReplies();
    }).catch(function (error) {
      handleError(error, true);
    }).then(function () {
      state.busy = false;
      button.disabled = false;
    });
  }

  // ─────────────────────────────────────── 탭 2: 에이전트 채팅방

  function loadFeed(options) {
    options = options || {};
    if (!state.session) return Promise.resolve();
    return api('/api/agent-chat/feed?limit=200').then(function (data) {
      if (data && data.capabilities) applyCapabilities(data.capabilities);
      state.feed = (data && data.items) || [];
      state.lastSync = new Date();
      renderFeed();
      updateRoomStatus(data && data.signal);
      renderOfficeBoard();
      markOnline();
    }).catch(function (error) {
      handleError(error, options.manual);
    });
  }

  function visibleFeed() {
    if (!state.clearedAt) return state.feed.slice();
    return state.feed.filter(function (item) {
      return String(item.created_at || '') > state.clearedAt;
    });
  }

  function renderFeed() {
    var list = $('chat-list');
    var visible = visibleFeed();
    var hiddenCount = state.feed.length - visible.length;
    // 읽는 중이면 스크롤 위치를 유지하고, 바닥 근처일 때만 따라 내려갑니다.
    var stick = state.forceScroll || list.scrollHeight - list.scrollTop - list.clientHeight < 90;
    state.forceScroll = false;
    var previousTop = list.scrollTop;
    list.textContent = '';

    updateUndoBar(hiddenCount);

    if (!visible.length) {
      var empty = el('p', 'empty room-empty');
      empty.innerHTML = state.clearedAt
        ? '정리된 상태예요. <br />되돌리면 지난 대화가 다시 보여요.'
        : '아직 대화가 없어요.<br />아래에서 첫 질문을 보내 보세요.';
      list.appendChild(empty);
      return;
    }

    var continueId = finishedMeetingId(visible);
    var continueAfterId = null;
    if (continueId) {
      for (var k = visible.length - 1; k >= 0; k -= 1) {
        if (visible[k].meeting_id === continueId) { continueAfterId = visible[k].id; break; }
      }
    }

    var lastIndexByGroup = {};
    var handoffByGroup = {};
    var groupKeys = [];
    visible.forEach(function (item, idx) {
      var key = feedGroupKey(item);
      lastIndexByGroup[key] = idx;
      groupKeys.push(key);
    });
    state.feed.forEach(function (item) {
      if (item.handed_off_to_team2) handoffByGroup[feedGroupKey(item)] = item.handed_off_to_team2;
    });

    visible.forEach(function (item, idx) {
      appendFeedItem(list, item);
      if (continueAfterId && item.id === continueAfterId) appendContinueRow(list, continueId);
      var key = groupKeys[idx];
      if (lastIndexByGroup[key] === idx) appendTeam1HandoffRow(list, item, handoffByGroup[key] || null);
    });

    if (stick) list.scrollTop = list.scrollHeight;
    else list.scrollTop = previousTop;
  }

  function feedGroupKey(item) {
    return item.meeting_id ? 'm:' + item.meeting_id : 'i:' + item.id;
  }

  // 1팀 피드의 회의·지시 카드 끝에 「📥 넘기기」 버튼(또는 이관 완료 안내)을 붙입니다.
  function appendTeam1HandoffRow(list, item, record) {
    var row = el('div', 'handoff-row');
    if (record) {
      var mode = record.mode || 'keyring_vooy';
      var singleTarget = team2TargetIdForMode(mode);
      var targetId = singleTarget || 'keyring';
      var info = team2TargetMeta(targetId);
      var label = isAutoMode(mode)
        ? '🔄 2팀 자동회의'
        : (singleTarget ? (info.emoji + ' ' + info.name + ' 전용') : '🔄 키링↔브이 회의');
      var particle = singleTarget ? '으로' : '로';
      row.appendChild(el(
        'span',
        'handoff-done',
        '📥 ' + label + particle + ' 이관됨 · ' + (record.meeting_id || '') + (record.at ? ' · ' + formatDateTime(record.at) : '')
      ));
      var go = el('button', 'handoff-go-btn', info.emoji + ' ' + info.name + ' 탭에서 답장 링크 보기 →');
      go.type = 'button';
      go.setAttribute('data-jump-tab', targetId);
      row.appendChild(go);
    } else {
      var btn = el('button', 'handoff-btn to-team2', '📥 넘기기');
      btn.type = 'button';
      if (item.meeting_id) btn.setAttribute('data-handoff-to-team2-meeting', item.meeting_id);
      else btn.setAttribute('data-handoff-to-team2-item', item.id);
      btn.title = '이 1팀 회의·지시를 키링 또는 브이에게 따로 넘기고 답장 링크를 발급합니다';
      row.appendChild(btn);
    }
    list.appendChild(row);
  }

  // 마지막(최신) 자동 회의가 마지막 턴까지 안료됐고 대기 중인 턴이 없으면 그 meeting_id.
  function finishedMeetingId(visible) {
    var lastMeetingId = null;
    for (var i = visible.length - 1; i >= 0; i -= 1) {
      if (visible[i].meeting_id) { lastMeetingId = visible[i].meeting_id; break; }
    }
    if (!lastMeetingId) return null;

    var latest = null;
    var hasPending = false;
    for (var j = 0; j < state.feed.length; j += 1) {
      var item = state.feed[j];
      if (item.meeting_id !== lastMeetingId) continue;
      latest = item;
      if (item.status === 'pending') hasPending = true;
    }
    if (!latest || hasPending) return null;
    if (latest.status !== 'done' || latest.turns_left !== 0) return null;
    return lastMeetingId;
  }

  function appendContinueRow(list, meetingId) {
    var row = el('div', 'continue-row');
    var button = el('button', 'continue-btn', '+' + CONTINUE_EXTRA_TURNS + '턴 이어하기');
    button.type = 'button';
    button.setAttribute('data-continue-meeting', meetingId);
    button.title = '끝난 회의에 ' + CONTINUE_EXTRA_TURNS + '턴을 더 이어갑니다';
    row.appendChild(button);
    list.appendChild(row);
  }

  function continueMeeting(meetingId, button) {
    if (!meetingId || state.busy || !state.session) return;
    state.busy = true;
    if (button) button.disabled = true;

    api('/api/agent-chat/continue', {
      method: 'POST',
      body: { meeting_id: meetingId, extra_turns: CONTINUE_EXTRA_TURNS }
    }).then(function () {
      markOnline();
      state.forceScroll = true;
      toast(CONTINUE_EXTRA_TURNS + '턴을 더 이어서 회의를 계속해요');
      return loadFeed();
    }).catch(function (error) {
      if (error && error.message === 'meeting_still_pending') {
        toast('이미 이어서 진행 중인 회의예요');
        return loadFeed();
      }
      handleError(error, true);
    }).then(function () {
      state.busy = false;
      if (button) button.disabled = false;
    });
  }

  function appendFeedItem(list, item) {
    var isMeeting = Boolean(item.meeting_id);
    var turn = Number(item.turn_index) || 1;
    var max = Number(item.max_turns) || 1;
    var firstTurn = !isMeeting || turn <= 1;
    var speaker = speakerClass(item.source);

    if (firstTurn) {
      appendBubble(list, 'me', stripHeader(item.message), isMeeting ? '회의 ' + turn + '/' + max : '', item.created_at);
      if (item.status === 'pending') appendPendingNote(list, '답장을 기다려요');
    } else {
      appendRelayBadge(list, turn, max, item.source, item.status);
    }

    if (item.status === 'done' && item.reply) {
      appendBubble(list, speaker, item.reply, isMeeting ? '회의 ' + turn + '/' + max : '', item.replied_at);
    }
  }

  function appendBubble(list, kind, text, badgeText, time) {
    var row = el('div', 'msg-row ' + kind);
    var wrap = el('div', 'bubble-wrap');

    if (kind !== 'me') {
      var info = sourceInfo(kind);
      var speaker = el('div', 'speaker ' + info.key);
      speaker.appendChild(el('span', 'avatar', info.emoji));
      speaker.appendChild(el('span', '', info.name));
      wrap.appendChild(speaker);
    }

    wrap.appendChild(el('div', 'bubble', text));

    if (badgeText || time) {
      var meta = el('div', 'bubble-meta');
      if (badgeText) meta.appendChild(el('span', 'pill-badge', badgeText));
      if (time) meta.appendChild(el('span', '', formatTime(time)));
      wrap.appendChild(meta);
    }

    row.appendChild(wrap);
    list.appendChild(row);
  }

  function appendRelayBadge(list, turn, max, source, status) {
    var badge = el('div', 'relay-badge' + (status === 'done' ? ' done' : ''));
    var action = status === 'done' ? ' 답변 완료' : '에게 전달 중';
    badge.textContent = '🤝 회의 ' + turn + '/' + max + ' · ' + sourceName(source) + action;
    badge.title = '중계 메시지는 접어서 표시합니다';
    list.appendChild(badge);
  }

  function appendPendingNote(list, text) {
    var noteNode = el('div', 'pending-note', text);
    list.appendChild(noteNode);
  }

  function updateUndoBar(hiddenCount) {
    var bar = $('room-undo');
    if (hiddenCount > 0) {
      $('room-undo-text').textContent = hiddenCount + '건 정리됨 · 기록은 서버에 남아 있어요';
      bar.classList.remove('hidden');
    } else {
      bar.classList.add('hidden');
    }
  }

  function updateRoomStatus(signal) {
    var line = $('room-status');
    var pending = state.feed.filter(function (item) { return item.status === 'pending'; });
    if (pending.length) {
      var last = pending[pending.length - 1];
      if (last.meeting_id) {
        var who = (last.source === 'chatgpt' || last.source === 'gemini')
          ? sourceInfo(last.source).name + ' 답변 생성 중…'
          : '다음 답변을 기다려요';
        line.textContent = '회의 ' + last.turn_index + '/' + last.max_turns + ' 진행 중 · ' + who;
      } else if (last.source === 'chatgpt' || last.source === 'gemini') {
        line.textContent = sourceInfo(last.source).name + ' 답변 생성 중…';
      } else {
        line.textContent = '다음 답변을 기다려요';
      }
      line.classList.add('waiting');
    } else {
      line.classList.remove('waiting');
      var synced = state.lastSync ? formatTime(state.lastSync.toISOString()) : '—';
      var meetingDone = signal && signal.done_count ? ' · 완료 ' + signal.done_count + '건' : '';
      line.textContent = '대기 중인 질문이 없어요' + meetingDone + ' · 마지막 동기화 ' + synced;
    }
  }

  function renderParticipants() {
    var row = $('participants-row');
    if (!row) return;
    row.classList.toggle('hidden', state.mode !== 'meeting');
    var buttons = document.querySelectorAll('#participants-picker .chip');
    var missing = [];
    for (var i = 0; i < buttons.length; i += 1) {
      var id = buttons[i].getAttribute('data-participant');
      var meta = participantMeta(id);
      var enabled = participantEnabled(id);
      var active = enabled && state.participants.indexOf(id) >= 0;
      buttons[i].disabled = !enabled;
      buttons[i].classList.toggle('active', active);
      buttons[i].classList.toggle('unavailable', !enabled);
      buttons[i].setAttribute('aria-pressed', active ? 'true' : 'false');
      buttons[i].title = enabled ? '' : meta.label + '는 서버에 API 키를 설정하면 활성화돼요';
      if (!enabled) missing.push(meta.label);
    }
    var note = $('participants-note');
    if (!note) return;
    if (state.mode !== 'meeting') {
      note.textContent = '';
      return;
    }
    var order = selectedParticipants().map(function (participantId) {
      var chosen = participantMeta(participantId);
      return chosen.label + '(' + chosen.role + ')';
    });
    var parts = ['발언 순서: ' + order.join(' → ')];
    parts.push('🎓 ChatGPT는 2팀 고문으로 이동');
    if (missing.length) parts.push(missing.join('·') + '는 서버 API 키 설정 시 활성화돼요');
    note.textContent = parts.join(' · ');
  }

  function toggleParticipant(id) {
    if (!participantEnabled(id)) return;
    var current = selectedParticipants();
    if (current.indexOf(id) >= 0) {
      if (current.length <= MIN_PARTICIPANTS) {
        toast('회의는 최소 2명이 참여해야 해요');
        return;
      }
      state.participants = current.filter(function (value) { return value !== id; });
    } else {
      state.participants = current.concat([id]);
    }
    sanitizeParticipants();
    storage.set(KEYS.participants, JSON.stringify(state.participants));
    renderComposer();
  }

  function renderComposer() {
    var modes = document.querySelectorAll('#mode-toggle .mode');
    for (var i = 0; i < modes.length; i += 1) {
      modes[i].classList.toggle('active', modes[i].getAttribute('data-mode') === state.mode);
    }

    var picker = $('turns-picker');
    picker.classList.toggle('hidden', state.mode !== 'meeting');
    var pills = picker.querySelectorAll('.pill');
    for (var j = 0; j < pills.length; j += 1) {
      pills[j].classList.toggle('active', Number(pills[j].getAttribute('data-turns')) === state.turns);
    }

    renderParticipants();

    var hint = $('composer-hint');
    var input = $('room-input');
    if (state.mode === 'meeting') {
      var order = selectedParticipants().map(function (id) {
        return participantMeta(id).label;
      });
      hint.textContent = state.turns + '턴 회의를 시작해요 · ' + order.join(' → ') + ' 순서로 답해요';
      input.placeholder = '회의 주제를 적어 주세요 (예: 이번 주 릴스 기획)';
    } else {
      hint.textContent = '피클에게 한 번 묻고 답을 받아요.';
      input.placeholder = '피클에게 한 번 질문하기';
    }
  }

  function sendFromRoom() {
    var input = $('room-input');
    var text = input.value.trim();
    if (!text) { input.focus(); toast('보낼 내용을 적어 주세요.'); return; }
    if (state.busy) return;

    var isMeeting = state.mode === 'meeting';
    var turns = isMeeting ? state.turns : 1;
    var body = { message: text, meeting_turns: turns, target: 'pickle' };
    if (isMeeting) {
      sanitizeParticipants();
      body.participants = state.participants.slice();
    }

    state.busy = true;
    var button = $('room-send');
    button.disabled = true;

    api('/api/muse-chat/send', {
      method: 'POST',
      body: body
    }).then(function () {
      input.value = '';
      autoGrow(input);
      markOnline();
      state.forceScroll = true;
      var order = isMeeting ? selectedParticipants().map(function (id) {
        return participantMeta(id).label;
      }).join(' → ') : '';
      toast(isMeeting
        ? turns + '턴 회의를 시작했어요 · ' + order + ' 순서로 답해요'
        : '피클에게 보냈어요 · 28초마다 새 소식을 확인해요');
      return loadFeed();
    }).catch(function (error) {
      handleError(error, true);
    }).then(function () {
      state.busy = false;
      button.disabled = false;
    });
  }

  function clearChat() {
    var now = new Date().toISOString();
    state.clearedAt = now;
    storage.set(KEYS.clearedAt, now);
    renderFeed();
    toast('화면을 정리했어요 · 기록은 서버에 그대로 있어요');
  }

  function undoClear() {
    state.clearedAt = null;
    storage.remove(KEYS.clearedAt);
    renderFeed();
  }

  // ───────────────────────────────────────────── 탭 3: 현황판

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // status-data.js 의 `**굵게**` 를 이스케이프된 <b> 로 바꿉니다.
  function richHtml(text) {
    return escapeHtml(text).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  }

  function richNode(tag, className, text) {
    var node = el(tag, className);
    node.innerHTML = richHtml(text);
    return node;
  }

  function localGet(key) {
    try { return window.localStorage.getItem(key); } catch (err) { return null; }
  }

  function localSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch (err) { /* private mode */ }
  }

  function localDrop(key) {
    try { window.localStorage.removeItem(key); } catch (err) { /* private mode */ }
  }

  function startOfToday() {
    var now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function ddayInfo(dateStr) {
    var parts = String(dateStr || '').split('-');
    if (parts.length !== 3) return { text: '-', cls: '' };
    var target = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (isNaN(target.getTime())) return { text: '-', cls: '' };
    var diff = Math.round((target.getTime() - startOfToday().getTime()) / 86400000);
    if (diff === 0) return { text: '오늘', cls: 'd0' };
    if (diff > 0) return { text: 'D-' + diff, cls: 'df' };
    return { text: Math.abs(diff) + '일 지남', cls: 'dp' };
  }

  function schedDateParts(dateStr) {
    var parts = String(dateStr || '').split('-');
    var year = Number(parts[0]);
    var month = Number(parts[1]);
    var day = Number(parts[2]);
    var now = new Date();
    var sameYear = year === now.getFullYear();
    return {
      month: sameYear ? month + '월' : year + '.' + month,
      day: pad2(day),
      muted: !(sameYear && month === now.getMonth() + 1)
    };
  }

  function chipNode(chip) {
    if (!chip) return null;
    return el('span', 'st-chip' + (chip.tone ? ' ' + chip.tone : ''), chip.text || '');
  }

  function ddayNode(dateStr) {
    var info = ddayInfo(dateStr);
    var node = el('span', 'st-dday' + (info.cls ? ' ' + info.cls : ''), info.text);
    node.setAttribute('data-date', dateStr || '');
    return node;
  }

  function statusTodoBlock(block) {
    var defaults = block.items || [];
    var wrap = el('div', 'st-todo-wrap');

    var head = el('div', 'st-todo-head');
    var bar = el('div', 'st-pbar');
    var fill = el('i');
    bar.appendChild(fill);
    var cnt = el('span', 'st-todo-cnt', '0 / 0');
    head.appendChild(bar);
    head.appendChild(cnt);
    wrap.appendChild(head);

    var list = el('ul', 'st-todo');
    wrap.appendChild(list);

    function customItems() {
      var out = [];
      try {
        for (var k = 0; k < window.localStorage.length; k += 1) {
          var key = window.localStorage.key(k);
          if (key && key.indexOf(TODO_ITEM_PREFIX) === 0) {
            var id = key.slice(TODO_ITEM_PREFIX.length);
            var text = window.localStorage.getItem(key);
            if (text) out.push({ id: id, text: text, custom: true });
          }
        }
      } catch (err) { /* private mode */ }
      out.sort(function (a, b) { return a.id < b.id ? -1 : 1; });
      return out;
    }

    function renderTodos() {
      var items = defaults.concat(customItems());
      var done = 0;
      list.textContent = '';
      items.forEach(function (item) {
        var isDone = localGet(TODO_DONE_PREFIX + item.id) === '1';
        if (isDone) done += 1;
        var li = el('li', 'st-todo-item' + (isDone ? ' done' : ''));
        var label = el('label');
        var box = document.createElement('input');
        box.type = 'checkbox';
        box.className = 'st-box';
        box.checked = isDone;
        box.setAttribute('aria-label', item.text);
        box.addEventListener('change', function () {
          localSet(TODO_DONE_PREFIX + item.id, box.checked ? '1' : '0');
          renderTodos();
        });
        label.appendChild(box);
        label.appendChild(el('span', 'st-todo-txt', item.text));
        li.appendChild(label);
        if (item.custom) {
          var del = el('button', 'st-todo-del', '×');
          del.type = 'button';
          del.setAttribute('aria-label', '삭제');
          del.addEventListener('click', function () {
            localDrop(TODO_DONE_PREFIX + item.id);
            localDrop(TODO_ITEM_PREFIX + item.id);
            renderTodos();
          });
          li.appendChild(del);
        }
        list.appendChild(li);
      });
      cnt.textContent = done + ' / ' + items.length;
      fill.style.width = items.length ? (done / items.length * 100) + '%' : '0%';
    }

    var addRow = el('div', 'st-addrow');
    var input = document.createElement('input');
    input.type = 'text';
    input.placeholder = '할 일 추가 (예: 스케일링 예약)';
    input.maxLength = 80;
    input.setAttribute('aria-label', '할 일 추가');
    var addBtn = el('button', 'st-add-btn', '추가');
    addBtn.type = 'button';

    function addTodo() {
      var text = (input.value || '').replace(/\s+/g, ' ').trim();
      if (!text) return;
      var id = 'c' + Date.now();
      localSet(TODO_ITEM_PREFIX + id, text);
      localSet(TODO_DONE_PREFIX + id, '0');
      input.value = '';
      renderTodos();
    }

    addBtn.addEventListener('click', addTodo);
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        addTodo();
      }
    });
    addRow.appendChild(input);
    addRow.appendChild(addBtn);
    wrap.appendChild(addRow);

    renderTodos();
    return wrap;
  }

  function statusBlock(block) {
    if (!block || !block.type) return null;
    var wrap, row;

    if (block.type === 'lead') return richNode('p', 'st-lead', block.text || '');
    if (block.type === 'note') return richNode('p', 'st-note', block.text || '');
    if (block.type === 'subhead') return el('h3', 'st-sub', block.text || '');

    if (block.type === 'link') {
      var line = el('p', 'st-linkline');
      var link = el('a', '', block.text || block.href || '');
      link.href = block.href || '#';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      line.appendChild(link);
      return line;
    }

    if (block.type === 'prompts') {
      var cta = el('div', 'st-cta');
      (block.items || []).forEach(function (entry) {
        var button = el('button', 'st-cta-btn' + (entry.ghost ? ' ghost' : ''), entry.label || '요청');
        button.type = 'button';
        button.setAttribute('data-prompt', entry.prompt || '');
        cta.appendChild(button);
      });
      return cta;
    }

    if (block.type === 'rows') {
      wrap = el('div', 'st-rows');
      (block.rows || []).forEach(function (entry) {
        row = el('div', 'st-row');
        if (entry.dot === 'on') row.appendChild(el('span', 'st-dot'));
        else if (entry.dot) row.appendChild(el('span', 'st-dot ' + entry.dot));
        var text = el('span', 'st-row-t');
        text.appendChild(el('b', '', entry.title || ''));
        if (entry.sub) text.appendChild(el('small', entry.mono ? 'mono' : '', entry.sub));
        row.appendChild(text);
        if (entry.chip) row.appendChild(chipNode(entry.chip));
        if (entry.right) row.appendChild(el('span', 'st-row-r', entry.right));
        wrap.appendChild(row);
      });
      return wrap;
    }

    if (block.type === 'plain') {
      var plain = el('ul', 'st-plain');
      (block.items || []).forEach(function (entry) {
        var li = el('li');
        li.appendChild(richNode('span', '', entry));
        plain.appendChild(li);
      });
      return plain;
    }

    if (block.type === 'sched') {
      var sched = el('ul', 'st-sched');
      (block.items || []).forEach(function (entry) {
        var li = el('li');
        li.setAttribute('data-date', entry.date || '');
        var parts = schedDateParts(entry.date);
        var box = el('div', 'st-datebox' + (parts.muted ? ' muted' : ''));
        box.appendChild(el('span', 'm', parts.month));
        box.appendChild(el('span', 'd', parts.day));
        li.appendChild(box);
        var evt = el('div', 'st-evt');
        evt.appendChild(el('div', 'st-evt-n', entry.title || ''));
        var meta = el('div', 'st-evt-m', entry.meta || '');
        if (entry.metaChip) {
          meta.appendChild(document.createTextNode(' '));
          meta.appendChild(chipNode(entry.metaChip));
        }
        evt.appendChild(meta);
        li.appendChild(evt);
        li.appendChild(ddayNode(entry.date));
        sched.appendChild(li);
      });
      return sched;
    }

    if (block.type === 'dead') {
      var dead = el('ul', 'st-dead');
      (block.items || []).forEach(function (entry) {
        var li = el('li');
        var name = el('span', 'st-dead-n');
        name.appendChild(el('b', '', entry.title || ''));
        if (entry.sub) name.appendChild(el('small', '', entry.sub));
        li.appendChild(name);
        li.appendChild(ddayNode(entry.date));
        dead.appendChild(li);
      });
      return dead;
    }

    if (block.type === 'table') {
      var details = el('details', 'st-breakdown');
      details.appendChild(el('summary', '', block.summary || '자세히 보기'));
      var inner = el('div', 'st-bd-inner');
      var table = el('table', 'st-mini');
      var thead = el('thead');
      var headRow = el('tr');
      (block.head || []).forEach(function (cell) { headRow.appendChild(el('th', '', cell)); });
      thead.appendChild(headRow);
      table.appendChild(thead);
      var tbody = el('tbody');
      (block.rows || []).forEach(function (cells) {
        var tr = el('tr');
        (cells || []).forEach(function (cell) { tr.appendChild(el('td', '', cell)); });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      inner.appendChild(table);
      details.appendChild(inner);
      return details;
    }

    if (block.type === 'pills') {
      var pills = el('div', 'st-pills');
      (block.items || []).forEach(function (entry) { pills.appendChild(el('span', 'st-chip ok', entry)); });
      return pills;
    }

    if (block.type === 'clean') {
      var clean = el('ul', 'st-clean');
      (block.items || []).forEach(function (entry) {
        var li = el('li');
        var name = el('span', 'st-clean-n');
        name.appendChild(el('b', '', entry.title || ''));
        if (entry.sub) name.appendChild(richNode('small', '', entry.sub));
        li.appendChild(name);
        if (entry.chip) li.appendChild(chipNode(entry.chip));
        clean.appendChild(li);
      });
      return clean;
    }

    if (block.type === 'timeline') {
      var tl = el('ol', 'st-tl');
      (block.items || []).forEach(function (entry) {
        var li = el('li');
        var when = el('div', 'st-when');
        when.appendChild(el('span', 'd', entry.date || ''));
        when.appendChild(el('span', 'w', entry.when || ''));
        li.appendChild(when);
        var what = el('div', 'st-what');
        what.appendChild(el('div', 'st-what-ttl', entry.title || ''));
        var meta = el('div', 'st-what-meta');
        (entry.meta || []).forEach(function (item) {
          if (item.mono) meta.appendChild(el('span', 'st-mono', item.text || ''));
          else if (item.tone) meta.appendChild(el('span', 'st-chip ' + item.tone, item.text || ''));
          else meta.appendChild(el('span', '', item.text || ''));
        });
        what.appendChild(meta);
        li.appendChild(what);
        tl.appendChild(li);
      });
      return tl;
    }

    if (block.type === 'todo') return statusTodoBlock(block);
    return null;
  }

  function statusCard(card) {
    var section = el('section', 'card st-card tone-' + (card.tone || 'biz'));
    section.setAttribute('data-status-card', card.id || '');
    var head = el('div', 'st-card-head');
    head.appendChild(el('span', 'st-card-icon', card.icon || '📌'));
    head.appendChild(el('h2', 'st-card-title', card.title || ''));
    if (card.tag) head.appendChild(el('span', 'st-card-tag', card.tag));
    section.appendChild(head);
    var body = el('div', 'st-card-body');
    (card.blocks || []).forEach(function (block) {
      var node = statusBlock(block);
      if (node) body.appendChild(node);
    });
    section.appendChild(body);
    return section;
  }

  function statusHeader(data) {
    var header = el('header', 'card st-header');
    var brand = el('div', 'st-brand');
    brand.appendChild(el('div', 'st-brand-mark', (data.brand && data.brand.icon) || '🗂️'));
    var text = el('div', 'st-brand-text');
    text.appendChild(el('h1', 'st-brand-title', (data.brand && data.brand.title) || '노예1호 비서실'));
    text.appendChild(el('p', 'st-brand-sub', (data.brand && data.brand.subtitle) || ''));
    brand.appendChild(text);
    header.appendChild(brand);

    var stamps = el('div', 'st-stamps');
    (data.stamps || []).forEach(function (stamp) {
      stamps.appendChild(el('span', 'st-stamp' + (stamp.tone ? ' ' + stamp.tone : ''), stamp.text || ''));
    });
    header.appendChild(stamps);

    if (data.quickPrompts && data.quickPrompts.length) {
      var bar = el('div', 'st-update-bar');
      data.quickPrompts.forEach(function (entry) {
        var button = el('button', 'st-update-btn' + (entry.primary ? ' primary' : ''), entry.label || '요청');
        button.type = 'button';
        button.setAttribute('data-prompt', entry.prompt || '');
        bar.appendChild(button);
      });
      header.appendChild(bar);
      header.appendChild(el('p', 'st-update-hint', '버튼을 누르면 비서실 지시 탭으로 이동해 피클에게 보낼 요청을 채워 드려요. 보내기를 누르면 전송됩니다.'));
    }
    return header;
  }

  function statusNotice(notice) {
    var node = el('div', 'st-notice');
    node.appendChild(el('span', 'st-notice-ic', notice.icon || '💡'));
    node.appendChild(richNode('span', 'st-notice-text', notice.text || ''));
    return node;
  }

  function statusTiles(data) {
    var wrap = el('div', 'st-tiles');
    (data.tiles || []).forEach(function (tile) {
      var node = el('div', 'card st-tile tone-' + (tile.tone || 'biz'));
      node.appendChild(el('div', 'st-tile-k', tile.label || ''));
      var value = el('div', 'st-tile-v');
      value.appendChild(el('span', '', tile.value || ''));
      if (tile.unit) value.appendChild(el('span', 'st-tile-unit', tile.unit));
      node.appendChild(value);
      if (tile.sub) node.appendChild(el('div', 'st-tile-s', tile.sub));
      wrap.appendChild(node);
    });
    if (data.deadlines && data.deadlines.length) {
      var dead = el('div', 'card st-tile st-tile-dead');
      dead.appendChild(el('div', 'st-tile-k', '⏳ 다가오는 핵심 마감'));
      var row = el('div', 'st-deadrow');
      data.deadlines.forEach(function (entry) {
        var item = el('span', 'st-deaditem');
        var dd = el('span', 'st-dd', ddayInfo(entry.date).text);
        dd.setAttribute('data-date', entry.date || '');
        item.appendChild(dd);
        item.appendChild(document.createTextNode(' ' + (entry.label || '')));
        row.appendChild(item);
      });
      dead.appendChild(row);
      wrap.appendChild(dead);
    }
    return wrap;
  }

  function statusFooter(lines) {
    var footer = el('footer', 'st-footer');
    lines.forEach(function (line) { footer.appendChild(richNode('p', '', line)); });
    return footer;
  }

  function renderStatus() {
    var root = $('status-root');
    if (!root) return;
    state.statusRendered = true;
    root.textContent = '';
    var data = window.AI_OFFICE_STATUS;
    if (!data || typeof data !== 'object') {
      root.appendChild(el('p', 'empty', '현황판 데이터를 불러오지 못했어요. status-data.js 를 확인해 주세요.'));
      return;
    }
    root.appendChild(statusHeader(data));
    if (data.notice) root.appendChild(statusNotice(data.notice));
    if (data.tiles && data.tiles.length) root.appendChild(statusTiles(data));
    if (data.cards && data.cards.length) {
      var grid = el('div', 'st-grid');
      data.cards.forEach(function (card) { grid.appendChild(statusCard(card)); });
      root.appendChild(grid);
    }
    if (data.footer && data.footer.length) root.appendChild(statusFooter(data.footer));
    // 헤더 바로 아래에 「1팀 · 2팀 실시간 현황」 카드(로그인 상태면 라이브 값으로 갱신)
    renderStatusTeamsCard();
  }

  // ─────────────────────────────── 현황판: 1팀 · 2팀 실시간 현황 카드

  function shortLine(text, max) {
    var flat = String(text || '').replace(/\s+/g, ' ').trim();
    if (!flat) return '';
    return flat.length > max ? flat.slice(0, max - 1) + '…' : flat;
  }

  function finishedMeetingsOf(items) {
    var byMeeting = {};
    (items || []).forEach(function (item) {
      if (!item.meeting_id) return;
      if (!byMeeting[item.meeting_id]) byMeeting[item.meeting_id] = [];
      byMeeting[item.meeting_id].push(item);
    });
    var done = [];
    Object.keys(byMeeting).forEach(function (mid) {
      var turns = byMeeting[mid].slice().sort(function (a, b) {
        return (Number(a.turn_index) || 0) - (Number(b.turn_index) || 0);
      });
      var latest = turns[turns.length - 1];
      if (latest && latest.status === 'done' && Number(latest.turns_left) === 0) {
        done.push({ meetingId: mid, first: turns[0], latest: latest, items: turns });
      }
    });
    done.sort(function (a, b) {
      var ta = String(a.latest.replied_at || a.latest.created_at || '');
      var tb = String(b.latest.replied_at || b.latest.created_at || '');
      if (ta === tb) return 0;
      return ta < tb ? -1 : 1;
    });
    return done;
  }

  function summarizeTeam1Live(data) {
    var items = (data && data.items) || [];
    var signal = (data && data.signal) || {};
    var pending = items.filter(function (i) { return i.status === 'pending'; });
    var pendingMeetings = pending.filter(function (i) { return i.meeting_id; });
    var pendingSingles = pending.filter(function (i) { return !i.meeting_id; });
    var active = pendingMeetings.length ? pendingMeetings[pendingMeetings.length - 1] : null;
    var activeText;
    if (active) {
      activeText = '진행 중: 자동 회의 ' + active.turn_index + '/' + active.max_turns + ' · ' + sourceInfo(active.source).name + ' 차례';
      if (pendingSingles.length) activeText += ' 외 1회 질문 ' + pendingSingles.length + '건';
    } else if (pendingSingles.length) {
      activeText = '진행 중: 1회 질문 ' + pendingSingles.length + '건 · ' + sourceInfo(pendingSingles[0].source).name + ' 답장 대기';
    } else {
      activeText = '진행 중: 없음';
    }
    var finished = finishedMeetingsOf(items);
    var recent = finished.length ? finished[finished.length - 1] : null;
    var recentTopic = recent
      ? stripHeader(String(recent.first.message || recent.first.topic || '')).split('\n')[0].trim()
      : '';
    var recentText = recent
      ? '최근 완료: ' + shortLine(recentTopic, 42)
      : '최근 완료: 아직 없음';
    var doneCount = signal.done_count != null
      ? signal.done_count
      : items.filter(function (i) { return i.status === 'done'; }).length;
    return {
      pendingCount: pending.length,
      doneCount: doneCount,
      activeText: activeText,
      recentText: recentText
    };
  }

  function summarizeTeam2AgentLive(data, target) {
    var items = (data && data.items) || [];
    var info = team2TargetMeta(target);
    var mine = items.filter(function (i) { return i.target === target; });
    var pending = mine.filter(function (i) { return i.status === 'pending'; });
    var active = pending.length ? pending[pending.length - 1] : null;
    var activeText;
    if (active) {
      if (isAutoMode(active.mode)) {
        activeText = '진행 중: 2팀 자동회의 ' + active.turn_index + '/' + active.max_turns + ' · ' + info.name + ' 차례 → 1팀 자동 전달';
      } else {
        activeText = Number(active.max_turns) <= 1
          ? '진행 중: ' + info.emoji + ' ' + info.name + ' 전용 · 답장 대기'
          : '진행 중: 키링↔브이 회의 ' + active.turn_index + '/' + active.max_turns + ' · ' + info.name + ' 차례';
      }
    } else {
      activeText = '진행 중: 없음';
    }
    var finished = finishedMeetingsOf(items).filter(function (f) {
      return (f.items || []).some(function (t) { return t.target === target; });
    });
    var recent = finished.length ? finished[finished.length - 1] : null;
    var recentText = recent
      ? '최근 완료: ' + shortLine(recent.first.topic || recent.first.agenda || '', 42) + (isAutoMode(recent.first.mode) ? ' · 1팀 자동 전달' : '')
      : '최근 완료: 아직 없음';
    var doneCount = mine.filter(function (i) { return i.status === 'done'; }).length;
    return {
      pendingCount: pending.length,
      doneCount: doneCount,
      activeText: activeText,
      recentText: recentText
    };
  }

  function statusTeamBox(kind, summary) {
    var isTeam1 = kind === 'team1';
    var meta = isTeam1 ? null : team2TargetMeta(kind);
    var jumpTab = isTeam1 ? 'room' : meta.tab;
    var names = { team1: '🧩 1팀 실행' };
    var roles = { team1: '피클·뮤즈·제미나이' };
    var goText = { team1: '💬 에이전트 채팅방으로 이동 →' };
    if (meta) {
      names[kind] = meta.emoji + ' ' + meta.name + ' 전용';
      roles[kind] = meta.shortRole || meta.role;
      goText[kind] = meta.emoji + ' ' + meta.name + ' 탭으로 이동 →';
    }
    var box = el('button', 'st-team-box ' + kind);
    box.type = 'button';
    box.setAttribute('data-jump-tab', jumpTab);
    box.setAttribute('data-live-team', kind);
    var top = el('div', 'st-team-top');
    top.appendChild(el('span', 'st-team-name', names[kind] || kind));
    top.appendChild(el('span', 'st-team-role', roles[kind] || ''));
    box.appendChild(top);
    var stat = el('div', 'st-team-stat');
    stat.appendChild(el('b', 'st-team-pending', '대기 ' + summary.pendingCount + '건'));
    stat.appendChild(el('span', 'st-team-done', '완료 ' + summary.doneCount + '건'));
    box.appendChild(stat);
    box.appendChild(el('p', 'st-team-line', summary.activeText));
    box.appendChild(el('p', 'st-team-line', summary.recentText));
    box.appendChild(el('span', 'st-team-go', goText[kind] || ''));
    return box;
  }

  function autoHandoffGroupsOf(items) {
    var map = {};
    var out = [];
    (items || []).forEach(function (item) {
      if (!isAutoMode(item.mode)) return;
      var key = item.meeting_id || item.id;
      if (!map[key]) { map[key] = { meetingId: key, items: [] }; out.push(map[key]); }
      map[key].items.push(item);
    });
    out.forEach(function (group) {
      group.items.sort(function (a, b) {
        return (Number(a.turn_index) || 0) - (Number(b.turn_index) || 0);
      });
    });
    return out;
  }

  function summarizeAutoHandoffGroup(group) {
    var turns = group.items;
    var latest = turns[turns.length - 1] || {};
    var first = turns[0] || {};
    var status = latest.auto_handoff_status || null;
    var handoffId = null;
    for (var i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].handoff_to_team1_id) { handoffId = turns[i].handoff_to_team1_id; break; }
      if (turns[i].handed_off_to_team1) {
        handoffId = turns[i].handed_off_to_team1.meeting_id || turns[i].handed_off_to_team1.item_id || null;
        break;
      }
    }
    var doneTurns = turns.filter(function (t) { return t.status === 'done' && t.reply; }).length;
    var pending = turns.filter(function (t) { return t.status === 'pending'; });
    var statusText;
    if (handoffId) {
      if (status === 'completed_advisor_skipped') statusText = '1팀 전달 완료 · 고문 생략';
      else if (status === 'completed_advisor_failed' || status === 'handed_off_without_advisor') statusText = '1팀 전달 완료 · 고문 실패 → 자동 전달';
      else statusText = '1팀 전달 완료';
    } else if (status === 'failed') {
      statusText = '1팀 자동 전달 실패';
    } else if (pending.length) {
      var pInfo = team2TargetMeta(pending[0].target);
      statusText = pending[0].turn_index + '/' + pending[0].max_turns + ' ' + pInfo.emoji + ' ' + pInfo.name + ' 대기';
    } else {
      statusText = '고문·1팀 전달 준비 중';
    }
    var jumpTab = handoffId ? 'room' : (pending.length ? team2TargetMeta(pending[0].target).tab : 'keyring');
    return {
      meetingId: group.meetingId,
      topic: shortLine(first.topic || first.agenda || '(주제 없음)', 40),
      statusText: statusText,
      jumpTab: jumpTab,
      done: Boolean(handoffId),
      failed: !handoffId && status === 'failed',
      turnsText: doneTurns + '/' + turns.length + '턴'
    };
  }

  function appendStatusAutoHandoffs(card, two) {
    var groups = autoHandoffGroupsOf(two && two.items);
    if (!groups.length) return;
    var box = el('div', 'st-auto-box');
    box.id = 'status-auto-handoffs';
    var head = el('div', 'st-auto-head');
    head.appendChild(el('span', 'st-auto-title', '🔄 2팀 자동회의 → 1팀 자동 전달'));
    head.appendChild(el('span', 'st-auto-count', groups.length + '건'));
    box.appendChild(head);
    var list = el('div', 'st-auto-list');
    groups.slice(-3).reverse().forEach(function (group) {
      var s = summarizeAutoHandoffGroup(group);
      var btn = el('button', 'st-auto-item' + (s.done ? ' done' : (s.failed ? ' failed' : '')));
      btn.type = 'button';
      btn.setAttribute('data-jump-tab', s.jumpTab);
      btn.setAttribute('data-auto-meeting', s.meetingId);
      btn.appendChild(el('span', 'st-auto-topic', s.topic));
      btn.appendChild(el('span', 'st-auto-state', (s.done ? '✅ ' : (s.failed ? '⚠️ ' : '🔄 ')) + s.statusText + ' · ' + s.turnsText));
      list.appendChild(btn);
    });
    box.appendChild(list);
    card.appendChild(box);
  }

  function renderStatusTeamsCard() {
    var root = $('status-root');
    if (!root) return;
    var header = root.querySelector('.st-header');
    if (!header) return;
    var old = root.querySelector('#status-teams-card');
    if (old && old.parentNode) old.parentNode.removeChild(old);

    var card = el('section', 'card st-teams-card');
    card.id = 'status-teams-card';
    card.setAttribute('aria-label', '1팀 · 키링 · 브이 · 닷츠 실시간 현황');
    var head = el('div', 'st-teams-head');
    head.appendChild(el('h2', 'st-teams-title', '🔄 1팀 · 🔑 키링 · 🌊 브이 · 🟣 닷츠 실시간 현황'));
    var syncText = state.statusLive && state.statusLive.at
      ? '동기화 ' + formatTime(state.statusLive.at.toISOString())
      : (state.statusLiveLoading ? '불러오는 중…' : '대기');
    var sync = el('span', 'hint st-teams-sync', syncText);
    sync.id = 'status-teams-sync';
    head.appendChild(sync);
    var refresh = el('button', 'ghost-btn tiny', '새로고침');
    refresh.type = 'button';
    refresh.id = 'status-teams-refresh';
    refresh.setAttribute('data-status-teams-refresh', '1');
    head.appendChild(refresh);
    card.appendChild(head);

    if (!state.session) {
      card.appendChild(el('p', 'empty st-teams-empty', '로그인하면 1팀 · 키링 · 브이 · 닷츠의 실시간 대기·회의 현황이 표시돼요.'));
    } else if (!state.statusLive) {
      card.appendChild(el('p', 'empty st-teams-empty', state.statusLiveError
        ? '실시간 현황을 불러오지 못했어요. 새로고침을 눌러 다시 시도해 주세요.'
        : '1팀 · 키링 · 브이 · 닷츠 실시간 현황을 불러오는 중…'));
    } else {
      var grid = el('div', 'st-teams-grid');
      grid.appendChild(statusTeamBox('team1', summarizeTeam1Live(state.statusLive.one)));
      TEAM2_TARGETS.forEach(function (meta) {
        grid.appendChild(statusTeamBox(meta.id, summarizeTeam2AgentLive(state.statusLive.two, meta.id)));
      });
      card.appendChild(grid);
      appendStatusAutoHandoffs(card, state.statusLive.two);
    }
    header.parentNode.insertBefore(card, header.nextSibling);
  }

  function loadLiveStatus(options) {
    options = options || {};
    if (!state.session) { renderStatusTeamsCard(); return Promise.resolve(); }
    if (state.statusLiveLoading) return state.statusLivePromise || Promise.resolve();
    state.statusLiveLoading = true;
    state.statusLiveError = null;
    state.statusLivePromise = Promise.all([
      api('/api/agent-chat/feed?limit=200'),
      api('/api/team2/feed?limit=200')
    ]).then(function (results) {
      var one = results[0] || {};
      var two = results[1] || {};
      if (one.capabilities) applyCapabilities(one.capabilities);
      state.feed = one.items || [];
      state.team2Feed = two.items || [];
      state.lastSync = new Date();
      state.team2LastSync = new Date();
      state.statusLive = { one: one, two: two, at: new Date() };
      renderStatusTeamsCard();
      renderOfficeBoard();
      if (isAgentTab(state.tab)) {
        renderTeam2Pending();
        renderTeam2Feed();
        updateTeam2Status(two.signal);
        renderTeam2ApiInfo();
      }
      markOnline();
    }).catch(function (error) {
      state.statusLiveError = (error && error.message) || 'error';
      renderStatusTeamsCard();
      handleError(error, options.manual);
    }).then(function () {
      state.statusLiveLoading = false;
      state.statusLivePromise = null;
    });
    return state.statusLivePromise;
  }

  // 현황판의 「최신화 요청」 버튼 → 비서실 지시 탭으로 이동해 피클 대상·입력창을 채워 둡니다(전송은 사용자가).
  function fillOfficePrompt(prompt) {
    var text = String(prompt || '').trim();
    if (!text) return;
    state.target = 'pickle';
    storage.set(KEYS.target, state.target);
    renderTarget();
    switchTab('office');
    var input = $('office-input');
    input.value = text;
    try { input.focus(); } catch (err) { /* focus 실패는 무시 */ }
    toast('비서실 지시 탭에 요청을 채웠어요 · 보내기를 누르면 피클에게 전송돼요');
  }

  // ───────────────────────────────────────────── 탭 4~6: 2팀(키링·브이·닷츠)

  function formatDateTime(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    return (date.getMonth() + 1) + '/' + date.getDate() + ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  function team2ModeLabel(mode) {
    if (mode === 'keyring_only') return '키링 전용';
    if (mode === 'vooy_only') return '브이 전용';
    if (mode === 'dots_only') return '닷츠 전용';
    if (mode === TEAM2_AUTO_MODE) return '2팀 자동회의';
    return '키링↔브이 회의';
  }

  function team2TargetIdForMode(mode) {
    if (mode === 'keyring_only') return 'keyring';
    if (mode === 'vooy_only') return 'vooy';
    if (mode === 'dots_only') return 'dots';
    return null;
  }

  function team2TargetMeta(target) {
    for (var i = 0; i < TEAM2_TARGETS.length; i += 1) {
      if (TEAM2_TARGETS[i].id === target) return TEAM2_TARGETS[i];
    }
    return { id: target || 'unknown', key: 'unknown', emoji: '👤', name: String(target || '알 수 없음'), role: '', tab: 'keyring', mode: 'keyring_only' };
  }

  function team2Peers(target) {
    return TEAM2_TARGETS.filter(function (meta) { return meta.id !== target; });
  }

  function team2PeerMeta(target) {
    return team2Peers(target)[0] || team2TargetMeta(target === 'keyring' ? 'vooy' : 'keyring');
  }

  function team2TurnBadge(item) {
    var info = team2TargetMeta(item.target);
    if (Number(item.max_turns) <= 1) return info.emoji + ' ' + info.name + ' 전용';
    if (isAutoMode(item.mode)) return '🔄 2팀 자동회의 ' + item.turn_index + '/' + item.max_turns;
    return '🔄 키링↔브이 회의 ' + item.turn_index + '/' + item.max_turns;
  }

  // 백엔드가 만든 머리말([2팀 단독] / [2팀 회의 x/y] / [2팀 자동회의 x/y])을 탭 구조에 맞는 라벨로 보여 줍니다.
  function team2DisplayMessage(item) {
    if (!item) return '';
    var info = team2TargetMeta(item.target);
    return String(item.message || '')
      .replace(/^\[2팀 단독\]\s*주제:\s*/, '[' + info.emoji + ' ' + info.name + ' 전용] 주제: ')
      .replace(/^\[2팀 자동회의\s*(\d+)\/(\d+)\]\s*주제:\s*/, '[🔄 2팀 자동회의 $1/$2] 주제: ')
      .replace(/^\[2팀 회의\s*(\d+)\/(\d+)\]\s*주제:\s*/, '[🔄 키링↔브이 회의 $1/$2] 주제: ');
  }

  function team2TokenOf(item) {
    if (!item) return '';
    if (item.reply_token) return String(item.reply_token);
    var match = /[?&]team2_token=([^&]+)/.exec(String(item.reply_url || ''));
    return match ? decodeURIComponent(match[1]) : '';
  }

  // 복사 텍스트: 역할·주제·웹 링크 + 안건 본문 + 웹페이지를 못 여는 AI(브이 등)용 직통 API 안내.
  function buildTeam2Prompt(item) {
    var info = team2TargetMeta(item.target);
    var isSingle = Number(item.max_turns) <= 1;
    var isAuto = isAutoMode(item.mode);
    var header = isSingle
      ? '[' + info.emoji + ' ' + info.name + ' 전용] 주제: ' + (item.topic || '')
      : '[🔄 ' + (isAuto ? '2팀 자동회의' : '키링↔브이 회의') + ' ' + item.turn_index + '/' + item.max_turns + '] 주제: ' + (item.topic || '');
    var base = RELAY_BASE || 'https://ai-office-relay-nzdh.onrender.com';
    var token = team2TokenOf(item) || '<reply_token>';
    var body = team2DisplayMessage(item);
    var lines = [
      "너는 AI 비서실의 '" + info.name + "'이야. (" + info.role + ' 역할 · ' + info.name + ' 전용)',
      '아래 전용 링크를 열어 안건을 확인하고, 답장 칸에 답을 입력해 제출해 줘. 이 링크는 이번 차례 전용 단기 링크야.',
      header,
      '답장 링크: ' + (item.reply_url || ''),
      '',
      '[안건 본문]',
      body,
      '',
      '[웹페이지를 열 수 없는 AI(브이 등)용 직통 API — 로그인 불필요]',
      '조회: GET ' + base + '/api/team2/item?token=' + token,
      '답장: POST ' + base + '/api/team2/reply',
      '  JSON 본문 {"reply_token":"' + token + '","reply":"<답장내용>"}',
      '위 GET 조회로 안건·앞선 논의를 읽고, POST 답장으로 reply를 보내면 돼. (Content-Type: application/json)',
      'HTTP 요청이 불가능하면 위 [안건 본문]을 읽고 "답장 텍스트"만 출력해 줘. 대표님이 전용 답장 링크에 그대로 붙여넣어 제출할게.'
    ];
    if (isAuto) {
      lines.push('');
      lines.push('[자동회의 안내] 이 회의는 키링 → 브이 → 닷츠 3턴 자동회의예요. 마지막 닷츠 답장이 끝나면 🎓 ChatGPT 고문 의견과 함께 📤 1팀으로 자동 전달돼요.');
    }
    return lines.join('\n');
  }

  function legacyCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); } catch (err) { /* ignore */ }
    document.body.removeChild(area);
  }

  function copyText(text) {
    if (!text) return Promise.reject(new Error('empty'));
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { legacyCopy(text); });
    }
    legacyCopy(text);
    return Promise.resolve();
  }

  function renderTeam2ApiInfo() {
    var base = RELAY_BASE || 'https://<relay-주소>';
    TEAM2_TARGETS.forEach(function (meta) {
      var node = $(meta.id + '-api-endpoints');
      if (!node) return;
      node.textContent = [
        '[' + meta.emoji + ' ' + meta.name + ' 전용 답장 링크 — 로그인 불필요]',
        'GET  ' + base + '/api/team2/item?token=<reply_token>',
        'POST ' + base + '/api/team2/reply   {"reply_token":"...","reply":"답장 내용"}',
        '',
        '[1팀 ↔ 2팀(키링·브이·닷츠) 이관]',
        'POST ' + base + '/api/team2/handoff-to-team1   {"meeting_id":"t2mtg_..."} 또는 {"item_id":"t2_..."}',
        'POST ' + base + '/api/muse-chat/handoff-to-team2   {"meeting_id":"mtg_...","mode":"keyring_only|vooy_only|dots_only|keyring_vooy|team2_auto_handoff"}',
        '',
        '[🔄 2팀 자동회의(키링→브이→닷츠) → 🎓 ChatGPT 고문 → 📤 1팀 자동 전달]',
        'POST ' + base + '/api/team2/send    {"topic":"...","message":"...","mode":"team2_auto_handoff"}   (고정 3턴 · 또는 "auto_handoff_to_team1": true)',
        ' → 마지막 닷츠 답장이 끝나면 advisor_comment 자동 생성 후 1팀 자동 회의(mtg_...) 생성',
        ' → 2팀 항목에 handoff_to_team1_id · handoff_to_team1_at · auto_handoff_status 기록',
        '',
        '[' + meta.emoji + ' ' + meta.name + ' 전용 — ChatGPT 2팀 고문 의견]',
        'POST ' + base + '/api/team2/advisor-comment   {"meeting_id":"t2mtg_..."} 또는 {"item_id":"t2_..."}',
        '',
        '[' + meta.emoji + ' ' + meta.name + ' 직접 HTTP 연동 — X-API-Key 또는 Google 세션]',
        'GET  ' + base + '/api/team2/pending?target=' + meta.id + '   (X-API-Key)',
        'GET  ' + base + '/api/team2/feed',
        'POST ' + base + '/api/team2/send    {"topic":"...","message":"...","mode":"' + meta.mode + '","max_turns":1}',
        'POST ' + base + '/api/team2/extend  {"meeting_id":"t2mtg_...","extra_turns":4}',
        'GET  ' + base + '/health'
      ].join('\n');
    });
  }

  function loadTeam2Feed(options) {
    options = options || {};
    if (!state.session) return Promise.resolve();
    return api('/api/team2/feed?limit=200').then(function (data) {
      if (data && data.capabilities) applyCapabilities(data.capabilities);
      state.team2Feed = (data && data.items) || [];
      state.team2LastSync = new Date();
      renderTeam2Pending();
      renderTeam2Feed();
      updateTeam2Status(data && data.signal);
      renderTeam2ApiInfo();
      renderOfficeBoard();
      markOnline();
    }).catch(function (error) {
      handleError(error, options.manual);
    });
  }

  function updateTeam2Status(signal) {
    TEAM2_TARGETS.forEach(function (meta) {
      var line = $(meta.id + '-status');
      if (!line) return;
      var mine = state.team2Feed.filter(function (item) { return item.target === meta.id; });
      var pending = mine.filter(function (item) { return item.status === 'pending'; });
      if (pending.length) {
        line.textContent = '대기 ' + pending.length + '건 · ' + meta.name + ' 차례';
        line.classList.add('waiting');
      } else {
        line.classList.remove('waiting');
        var synced = state.team2LastSync ? formatTime(state.team2LastSync.toISOString()) : '—';
        var done = mine.filter(function (item) { return item.status === 'done'; }).length;
        var doneText = done ? ' · 완료 ' + done + '건' : '';
        line.textContent = '대기 없음' + doneText + ' · 동기화 ' + synced;
      }
    });
  }

  function team2PendingCard(item) {
    var info = team2TargetMeta(item.target);
    var card = el('article', 't2-pending-card target-' + info.key + (isAutoMode(item.mode) ? ' auto-mode' : ''));
    card.setAttribute('data-team2-pending', item.id || '');
    card.setAttribute('data-team2-mode', item.mode || '');
    card.setAttribute('data-team2-turn', String(item.turn_index || 1) + '/' + String(item.max_turns || 1));

    var top = el('div', 't2-pending-top');
    top.appendChild(el('span', 't2-badge ' + info.key, info.emoji + ' ' + info.name + ' · ' + info.role));
    top.appendChild(el('span', 't2-badge turn', team2TurnBadge(item)));
    if (item.reply_token_expires_at) {
      top.appendChild(el('span', 'reply-time', '~' + formatDateTime(item.reply_token_expires_at) + '까지'));
    }
    card.appendChild(top);

    card.appendChild(el('p', 't2-pending-topic', item.topic || '(주제 없음)'));
    card.appendChild(el('p', 't2-pending-msg', team2DisplayMessage(item)));

    var row = el('div', 't2-copy-row');
    var linkBtn = el('button', 't2-copy-btn', '🔗 ' + info.name + '용 전용 답장 링크 복사');
    linkBtn.type = 'button';
    linkBtn.setAttribute('data-copy-team2-link', item.reply_url || '');
    linkBtn.setAttribute('data-team2-label', info.name);
    var promptBtn = el('button', 't2-copy-btn secondary', '📋 프롬프트+링크 한 번에 복사');
    promptBtn.type = 'button';
    promptBtn.setAttribute('data-copy-team2-prompt', buildTeam2Prompt(item));
    promptBtn.setAttribute('data-team2-label', info.name);
    row.appendChild(linkBtn);
    row.appendChild(promptBtn);
    card.appendChild(row);

    card.appendChild(el('p', 't2-copy-meta', '전용 링크: ' + (item.reply_url || '발급 중…')));
    return card;
  }

  function team2PendingFor(target) {
    return state.team2Feed.filter(function (item) {
      return item.status === 'pending' && item.target === target;
    });
  }

  function renderTeam2Pending() {
    TEAM2_TARGETS.forEach(function (meta) {
      var list = $(meta.id + '-pending-list');
      if (!list) return;
      var pending = team2PendingFor(meta.id);
      list.textContent = '';
      var empty = $(meta.id + '-pending-empty');
      if (empty) empty.classList.toggle('hidden', pending.length > 0);
      pending.forEach(function (item) { list.appendChild(team2PendingCard(item)); });
    });
  }

  function team2GroupsOf(items) {
    var groups = [];
    var map = {};
    (items || []).forEach(function (item) {
      var key = item.meeting_id || item.id;
      if (!map[key]) { map[key] = { meetingId: key, items: [] }; groups.push(map[key]); }
      map[key].items.push(item);
    });
    return groups;
  }

  function team2HeadBadge(first) {
    if (Number(first.max_turns) <= 1) {
      var info = team2TargetMeta(first.target);
      return info.emoji + ' ' + info.name + ' 전용';
    }
    if (isAutoMode(first.mode)) return '🔄 2팀 자동회의 (→ 1팀 자동 전달)';
    return '🔄 키링↔브이 회의 · ' + first.max_turns + '턴';
  }

  function team2IsAutoGroup(group) {
    return (group.items || []).some(function (item) { return isAutoMode(item.mode); });
  }

  function renderTeam2Feed() {
    var groups = team2GroupsOf(state.team2Feed || []);
    TEAM2_TARGETS.forEach(function (meta) { renderAgentFeed(meta, groups); });
  }

  function team2IsJointGroup(group) {
    return group.items.some(function (item) {
      return Number(item.max_turns) > 1 || item.mode === 'keyring_vooy';
    });
  }

  function renderAgentFeed(meta, groups) {
    var list = $(meta.id + '-feed');
    if (!list) return;
    list.textContent = '';
    var chip = $(meta.id + '-count');
    var mineGroups = groups.filter(function (group) {
      return team2IsJointGroup(group) || group.items.some(function (item) { return item.target === meta.id; });
    });
    var myTurnCount = 0;
    mineGroups.forEach(function (group) {
      group.items.forEach(function (item) { if (item.target === meta.id) myTurnCount += 1; });
    });
    if (chip) {
      if (myTurnCount) {
        chip.textContent = String(myTurnCount);
        chip.classList.remove('hidden');
      } else {
        chip.classList.add('hidden');
      }
    }
    if (!mineGroups.length) {
      list.appendChild(el('p', 'empty t2-feed-empty', '아직 ' + meta.name + '에게 보낸 지시가 없어요. 위 「' + meta.emoji + ' ' + meta.name + ' 호출」에서 보내면 기록이 여기에 쌓여요.'));
      return;
    }
    mineGroups.forEach(function (group) { renderAgentGroup(list, meta, group); });
  }

  function renderAgentGroup(list, meta, group) {
    var turns = group.items.slice().sort(function (a, b) {
      return (Number(a.turn_index) || 0) - (Number(b.turn_index) || 0);
    });
    var first = turns[0];
    var isSingle = Number(first.max_turns) <= 1;
    var isJoint = !isSingle;
    var isAuto = team2IsAutoGroup(group);
    var agendaText = first.topic || '';
    if (first.agenda) agendaText = agendaText + '\n\n' + first.agenda;
    appendBubble(list, 'me', agendaText, team2HeadBadge(first), first.created_at);
    if (isAuto) appendTeam2AutoProgress(list, group, turns);

    var myTurns = turns.filter(function (turn) { return turn.target === meta.id; });
    var otherTurns = turns.filter(function (turn) { return turn.target !== meta.id; });

    myTurns.forEach(function (turn) {
      var info = team2TargetMeta(turn.target);
      var badge = team2TurnBadge(turn);
      if (turn.status === 'done' && turn.reply) {
        appendBubble(list, info.key, turn.reply, badge, turn.replied_at);
      } else if (isJoint) {
        var noteNode = el('div', 'pending-note t2-pending-note', info.emoji + ' ' + info.name + ' 차례 (' + turn.turn_index + '/' + turn.max_turns + ') · 답장을 기다려요 · 위 연결 가이드에서 링크를 복사하세요');
        list.appendChild(noteNode);
      } else {
        var singleNote = el('div', 'pending-note t2-pending-note', info.emoji + ' ' + info.name + ' 전용 · 답장을 기다려요 · 위 연결 가이드에서 링크를 복사하세요');
        list.appendChild(singleNote);
      }
    });

    // 자동회의(키링→브이→닷츠)는 상대(들) 차례를 건너뛰고 보여 주므로, 다른 멤버 탭 안내를 붙입니다.
    if (isAuto && otherTurns.length) {
      var otherTargetIds = [];
      otherTurns.forEach(function (t) {
        if (otherTargetIds.indexOf(t.target) < 0) otherTargetIds.push(t.target);
      });
      var autoCrossRow = el('div', 't2-cross-row');
      var autoCrossNotes = otherTargetIds.map(function (tid) {
        var oInfo = team2TargetMeta(tid);
        var oTurns = turns.filter(function (t) { return t.target === tid; });
        var oDone = oTurns.filter(function (t) { return t.status === 'done'; }).length;
        var oPending = oTurns.filter(function (t) { return t.status === 'pending'; });
        var oText = oInfo.emoji + ' ' + oInfo.name + ' ' + oDone + '/' + oTurns.length + '건 완료';
        if (oPending.length) {
          oText += ' · ' + oPending[0].turn_index + '/' + oPending[0].max_turns + ' 답장 대기 중';
        }
        return oText;
      });
      autoCrossRow.appendChild(el('span', 't2-cross-note', autoCrossNotes.join(' · ')));
      otherTargetIds.forEach(function (tid) {
        var oInfo = team2TargetMeta(tid);
        var autoCrossBtn = el('button', 't2-cross-btn', oInfo.emoji + ' ' + oInfo.name + ' 탭에서 보기 →');
        autoCrossBtn.type = 'button';
        autoCrossBtn.setAttribute('data-jump-tab', oInfo.tab);
        autoCrossRow.appendChild(autoCrossBtn);
      });
      list.appendChild(autoCrossRow);
    } else if (isJoint && otherTurns.length) {
      var other = team2TargetMeta(otherTurns[0].target);
      var otherDone = otherTurns.filter(function (t) { return t.status === 'done'; }).length;
      var otherPending = otherTurns.filter(function (t) { return t.status === 'pending'; });
      var noteText = other.emoji + ' ' + other.name + ' 차례 ' + otherDone + '/' + otherTurns.length + '건 완료';
      if (otherPending.length) {
        noteText += ' · ' + otherPending[0].turn_index + '/' + otherPending[0].max_turns + ' 답장 대기 중';
      }
      var crossRow = el('div', 't2-cross-row');
      crossRow.appendChild(el('span', 't2-cross-note', noteText));
      var crossBtn = el('button', 't2-cross-btn', other.emoji + ' ' + other.name + ' 탭에서 보기 →');
      crossBtn.type = 'button';
      crossBtn.setAttribute('data-jump-tab', other.tab);
      crossRow.appendChild(crossBtn);
      list.appendChild(crossRow);
    }

    var latest = turns[turns.length - 1];
    var hasPending = turns.some(function (t) { return t.status === 'pending'; });
    if (isJoint && !isAuto && latest && latest.status === 'done' && Number(latest.turns_left) === 0 && !hasPending) {
      var row = el('div', 'continue-row');
      var button = el('button', 'continue-btn', '+' + CONTINUE_EXTRA_TURNS + '턴 이어하기');
      button.type = 'button';
      button.setAttribute('data-continue-team2-meeting', group.meetingId);
      button.title = '끝난 키링↔브이 회의에 ' + CONTINUE_EXTRA_TURNS + '턴을 더 이어갑니다';
      row.appendChild(button);
      list.appendChild(row);
    }
    appendTeam2HandoffRow(list, group, turns, meta);
  }

  // 🔄 2팀 자동회의 진행 상태 계산 (키링 → 브이 → 닷츠 → ChatGPT 고문 → 1팀 전달)
  function team2AutoStatusOf(turns) {
    var status = null;
    for (var i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].auto_handoff_status) { status = turns[i].auto_handoff_status; break; }
    }
    var handoffId = null;
    var handoffAt = null;
    for (var j = turns.length - 1; j >= 0; j -= 1) {
      if (turns[j].handoff_to_team1_id) {
        handoffId = turns[j].handoff_to_team1_id;
        handoffAt = turns[j].handoff_to_team1_at || null;
        break;
      }
      if (turns[j].handed_off_to_team1) {
        handoffId = turns[j].handed_off_to_team1.meeting_id || turns[j].handed_off_to_team1.item_id || null;
        handoffAt = turns[j].handed_off_to_team1.at || null;
        break;
      }
    }
    var advisor = advisorCommentOf(turns);
    var advisorError = advisorErrorOf(turns);
    return {
      status: status,
      handoffId: handoffId,
      handoffAt: handoffAt,
      advisorDone: Boolean(advisor && advisor.text),
      advisorError: advisorError
    };
  }

  // 2팀 피드 카드 상단의 자동회의 진행 바 (1.키링 → 2.브이 → 3.닷츠 → 4.고문 → 5.1팀 전달)
  function appendTeam2AutoProgress(list, group, turns) {
    var info = team2AutoStatusOf(turns);
    var box = el('div', 't2-auto-progress');
    box.setAttribute('data-auto-progress', group.meetingId || '');

    var head = el('div', 't2-auto-head');
    head.appendChild(el('span', 't2-auto-title', '🔄 2팀 자동회의 → 1팀 자동 전달'));
    var statusText;
    var statusCls;
    if (info.handoffId) {
      statusCls = 'done';
      if (info.status === 'completed_advisor_skipped') statusText = '전달 완료 · 고문 생략';
      else if (info.status === 'completed_advisor_failed' || info.status === 'handed_off_without_advisor') statusText = '전달 완료 · 고문 실패 → 자동 전달';
      else statusText = '전달 완료';
    } else if (info.status === 'failed') {
      statusCls = 'failed';
      statusText = '자동 전달 실패';
    } else {
      statusCls = 'progress';
      statusText = '진행 중';
    }
    head.appendChild(el('span', 't2-auto-status ' + statusCls, statusText));
    box.appendChild(head);

    function targetState(target) {
      var done = turns.some(function (t) { return t.target === target && t.status === 'done' && t.reply; });
      if (done) return 'done';
      var pending = turns.some(function (t) { return t.target === target && t.status === 'pending'; });
      return pending ? 'active' : 'waiting';
    }
    var advisorFailed = Boolean(info.advisorError) || info.status === 'completed_advisor_failed' || info.status === 'handed_off_without_advisor';
    var advisorState = info.advisorDone
      ? 'done'
      : (advisorFailed ? 'failed' : (info.status === 'completed_advisor_skipped' ? 'skipped' : 'waiting'));
    var handoffState = info.handoffId ? 'done' : (info.status === 'failed' ? 'failed' : 'waiting');
    var steps = [
      { id: 'keyring', label: '1. 🔑 키링', state: targetState('keyring') },
      { id: 'vooy', label: '2. 🌊 브이', state: targetState('vooy') },
      { id: 'dots', label: '3. 🟣 닷츠', state: targetState('dots') },
      { id: 'advisor', label: '4. 🎓 ChatGPT 고문', state: advisorState },
      { id: 'team1', label: '5. 📤 1팀 전달 완료', state: handoffState }
    ];
    var stepRow = el('div', 't2-auto-steps');
    steps.forEach(function (step, index) {
      if (index > 0) stepRow.appendChild(el('span', 't2-auto-arrow', '→'));
      var chip = el('span', 't2-auto-step ' + step.state, step.label);
      chip.setAttribute('data-auto-step', step.id);
      chip.setAttribute('data-state', step.state);
      stepRow.appendChild(chip);
    });
    box.appendChild(stepRow);

    var noteText;
    if (info.handoffId) {
      noteText = '📤 1팀 전달: ' + info.handoffId + (info.handoffAt ? ' · ' + formatDateTime(info.handoffAt) : '');
      if (info.advisorError && !info.advisorDone) {
        noteText += ' · ⚠️ ChatGPT 고문 호출 실패(' + (info.advisorError.reason || '오류') + ') → 고문 없이 자동 전달';
      }
    } else if (info.status === 'failed') {
      noteText = '1팀 자동 전달에 실패했어요 · 아래 「📤 1팀으로 넘기기」로 다시 시도하세요';
    } else {
      noteText = '마지막 닷츠 답장이 끝나면 🎓 ChatGPT 고문 의견과 함께 1팀으로 자동 전달돼요';
    }
    box.appendChild(el('p', 't2-auto-note', noteText));

    if (info.handoffId) {
      var go = el('button', 'handoff-go-btn t2-auto-go', '💬 1팀 채팅방에서 보기 →');
      go.type = 'button';
      go.setAttribute('data-jump-tab', 'room');
      box.appendChild(go);
    }
    list.appendChild(box);
  }

  // 카드 끝에 🎓 ChatGPT 고문 의견 + 「📤 1팀으로 넘기기」 + 「➡️ 다른 2팀 멤버에게 넘기기」 버튼(또는 이관 완료 안내)을 붙입니다.
  function appendTeam2HandoffRow(list, group, turns, meta) {
    appendTeam2AdvisorBlock(list, group, turns, meta);

    var isAuto = team2IsAutoGroup(group);
    var record = null;
    for (var i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].handed_off_to_team1) { record = turns[i].handed_off_to_team1; break; }
    }
    if (!record && isAuto) {
      var autoInfo = team2AutoStatusOf(turns);
      if (autoInfo.handoffId) {
        record = { meeting_id: autoInfo.handoffId, item_id: null, at: autoInfo.handoffAt, auto: true };
      }
    }
    var row = el('div', 'handoff-row');
    if (record) {
      row.appendChild(el(
        'span',
        'handoff-done',
        (record.fallback ? '📤 고문 실패 → 1팀으로 자동 전달됨 · ' : (isAuto ? '📤 1팀으로 자동 이관됨 · ' : '📤 1팀으로 이관됨 · ')) + (record.meeting_id || record.item_id || '') + (record.at ? ' · ' + formatDateTime(record.at) : '')
      ));
      var go = el('button', 'handoff-go-btn', '💬 에이전트 채팅방(1팀)으로 이동 →');
      go.type = 'button';
      go.setAttribute('data-jump-tab', 'room');
      row.appendChild(go);
    } else if (isAuto) {
      var autoInfo2 = team2AutoStatusOf(turns);
      if (autoInfo2.status === 'failed') {
        var retryBtn = el('button', 'handoff-btn to-team1', '📤 1팀으로 넘기기');
        retryBtn.type = 'button';
        retryBtn.setAttribute('data-handoff-to-team1', group.meetingId);
        retryBtn.title = '자동 전달이 실패해 1팀으로 직접 넘깁니다';
        row.appendChild(retryBtn);
      } else {
        row.appendChild(el('span', 'handoff-pending', '🔄 ChatGPT 고문 정리 후 1팀으로 자동 전달 중…'));
      }
    } else {
      var btn = el('button', 'handoff-btn to-team1', '📤 1팀으로 넘기기');
      btn.type = 'button';
      btn.setAttribute('data-handoff-to-team1', group.meetingId);
      btn.title = '이 ' + meta.name + ' 회의를 1팀(피클·뮤즈·제미나이) 실행 회의로 넘깁니다';
      row.appendChild(btn);
    }
    // 자동회의는 키링→브이→닷츠 전원이 이미 회의에 참여하므로 상대 넘기기 버튼은 두지 않습니다.
    if (!isAuto) {
      team2Peers(meta.id).forEach(function (peer) {
        var peerBtn = el('button', 'handoff-btn to-peer', '➡️ ' + peer.emoji + ' ' + peer.name + '에게 넘기기');
        peerBtn.type = 'button';
        peerBtn.setAttribute('data-forward-team2-meeting', group.meetingId);
        peerBtn.setAttribute('data-forward-from', meta.id);
        peerBtn.setAttribute('data-forward-to', peer.id);
        peerBtn.title = meta.name + ' 안건·답변을 ' + peer.name + '(' + peer.role + ')에게 따로 넘깁니다';
        row.appendChild(peerBtn);
      });
    }
    list.appendChild(row);
  }

  // 🎓 ChatGPT 2팀 고문 코멘트 블록 (advisor_comment 가 있으면 카드로, 항상 버튼으로 다시 받기 가능)
  function advisorCommentOf(turns) {
    var record = null;
    for (var i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].advisor_comment && turns[i].advisor_comment.text) {
        record = turns[i].advisor_comment;
        break;
      }
    }
    return record;
  }

  // ⚠️ ChatGPT 고문 호출 실패 기록(advisor_error) 조회
  function advisorErrorOf(turns) {
    var record = null;
    for (var i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].advisor_error && turns[i].advisor_error.reason) {
        record = turns[i].advisor_error;
        break;
      }
    }
    return record;
  }

  function appendTeam2AdvisorBlock(list, group, turns, meta) {
    var record = advisorCommentOf(turns);
    var advisorError = advisorErrorOf(turns);
    if (record) {
      var card = el('div', 't2-advisor-card');
      var head = el('div', 't2-advisor-head');
      head.appendChild(el('span', 't2-advisor-badge', '🎓 ChatGPT 고문'));
      if (record.at) head.appendChild(el('span', 't2-advisor-time', formatDateTime(record.at) + ' 의견'));
      card.appendChild(head);
      card.appendChild(el('p', 't2-advisor-text', record.text));
      if (record.focus) card.appendChild(el('p', 't2-advisor-focus', '요청: ' + record.focus));
      list.appendChild(card);
    } else if (advisorError) {
      var errCard = el('div', 't2-advisor-card t2-advisor-error');
      errCard.setAttribute('data-advisor-error', group.meetingId || '');
      var errHead = el('div', 't2-advisor-head');
      errHead.appendChild(el('span', 't2-advisor-badge failed', '⚠️ ChatGPT 고문 호출 실패'));
      if (advisorError.at) errHead.appendChild(el('span', 't2-advisor-time', formatDateTime(advisorError.at) + ' 실패'));
      errCard.appendChild(errHead);
      errCard.appendChild(el(
        'p',
        't2-advisor-error-text',
        '사유: ' + (advisorError.reason || '알 수 없는 오류') + (advisorError.hint ? ' · ' + advisorError.hint : '')
      ));
      var autoInfo = team2AutoStatusOf(turns);
      if (autoInfo.handoffId) {
        errCard.appendChild(el('p', 't2-advisor-error-note', '고문 의견 없이 1팀으로 자동 전달됐어요 (1팀: ' + autoInfo.handoffId + ').'));
        var goBtn = el('button', 'handoff-go-btn', '💬 1팀 채팅방에서 보기 →');
        goBtn.type = 'button';
        goBtn.setAttribute('data-jump-tab', 'room');
        goBtn.setAttribute('data-advisor-error-go', autoInfo.handoffId);
        errCard.appendChild(goBtn);
      } else {
        errCard.appendChild(el('p', 't2-advisor-error-note', '아직 1팀으로 전달되지 않았어요 · 아래 「🎓 ChatGPT 고문 의견 다시 받기」로 다시 시도하세요.'));
      }
      list.appendChild(errCard);
    }
    var busy = Boolean(state.advisorBusy[group.meetingId]);
    var tried = Boolean(record || advisorError);
    var btn = el(
      'button',
      't2-advisor-btn' + (busy ? ' busy' : ''),
      busy ? '🎓 ChatGPT 고문 의견 작성 중…' : (tried ? '🎓 ChatGPT 고문 의견 다시 받기' : '🎓 ChatGPT 고문 의견 받기')
    );
    btn.type = 'button';
    btn.setAttribute('data-advisor-comment', group.meetingId);
    btn.title = 'ChatGPT 2팀 고문에게 ' + meta.name + ' 안건·답변의 아이디어 확장·카피·리스크 보완 의견을 받습니다';
    if (busy) btn.disabled = true;
    list.appendChild(btn);
  }

  function requestAdvisorComment(meetingId, button) {
    if (!meetingId || state.advisorBusy[meetingId] || !state.session) return;
    state.advisorBusy[meetingId] = true;
    if (button) {
      button.disabled = true;
      button.classList.add('busy');
      button.textContent = '🎓 ChatGPT 고문 의견 작성 중…';
    }
    api('/api/team2/advisor-comment', { method: 'POST', body: { meeting_id: meetingId } }).then(function (data) {
      markOnline();
      if (data && data.fallback) {
        var fallbackId = data.handoff_to_team1_id || '';
        var fallbackReason = data.fallback_reason || (data.advisor_error && data.advisor_error.reason) || '오류';
        toast(
          '⚠️ ChatGPT 고문 호출 실패 → 1팀으로 자동 전달됐어요' + (fallbackId ? ' · ' + fallbackId : '') + ' (' + fallbackReason + ')',
          { label: '1팀 채팅방 보기 →', tab: 'room' }
        );
      } else {
        var text = data && data.advisor_comment && data.advisor_comment.text;
        toast(text ? '🎓 ChatGPT 고문 의견을 받았어요' : '🎓 ChatGPT 고문 의견이 저장됐어요');
      }
      return loadTeam2Feed();
    }).catch(function (error) {
      var message = error && error.message;
      if (message === 'chatgpt_advisor_unavailable') {
        toast('ChatGPT 고문은 서버에 OPENAI_API_KEY 를 설정하면 사용할 수 있어요');
      } else if (message === 'chatgpt_advisor_failed') {
        toast('ChatGPT 고문 의견을 받지 못했어요 · 잠시 뒤 다시 시도해 주세요');
      } else {
        handleError(error, true);
      }
      return loadTeam2Feed();
    }).then(function () {
      state.advisorBusy[meetingId] = false;
      renderTeam2Feed();
    });
  }

  function handoffTeam2ToTeam1(meetingId, button) {
    if (!meetingId || state.handoffBusy || !state.session) return;
    var ok = window.confirm(
      '이 2팀 회의를 1팀(피클·뮤즈·제미나이) 실행 회의로 넘길까요?\n\n' +
      '1팀 대기열에 새 회의(기본 4턴)가 만들어지고, 2팀 기록에는 이관 기록이 남습니다.\n' +
      '※ 이관 후에도 대표님 승인 전 대외 실행 금지 원칙은 그대로 유지됩니다.'
    );
    if (!ok) return;
    state.handoffBusy = true;
    if (button) button.disabled = true;
    api('/api/team2/handoff-to-team1', { method: 'POST', body: { meeting_id: meetingId } }).then(function (data) {
      markOnline();
      var target = (data && data.meeting_id) || '';
      toast('📤 1팀으로 넘겼어요' + (target ? ' · ' + target : '') + ' · 에이전트 채팅방에서 확인하세요');
      return loadTeam2Feed();
    }).catch(function (error) {
      if (error && error.message === 'already_handed_off_to_team1') {
        toast('이미 1팀으로 이관된 회의예요');
        return loadTeam2Feed();
      }
      handleError(error, true);
    }).then(function () {
      state.handoffBusy = false;
      if (button) button.disabled = false;
    });
  }

  // 1팀 → 2팀 이관: 대상 선택 모달(키링 / 브이 / 닷츠 / 키링↔브이 4턴)
  function openHandoffModal(payload) {
    if (!payload || state.handoffBusy || !state.session) return;
    state.handoffModal = { payload: payload };
    var modal = $('handoff-modal');
    if (!modal) return;
    modal.classList.remove('hidden');
    try { $('handoff-to-keyring').focus(); } catch (err) { /* ignore */ }
  }

  function closeHandoffModal() {
    state.handoffModal = { payload: null };
    var modal = $('handoff-modal');
    if (modal) modal.classList.add('hidden');
    var choices = document.querySelectorAll('#handoff-modal .handoff-choice');
    for (var i = 0; i < choices.length; i += 1) choices[i].disabled = false;
  }

  function handoffModalOpen() {
    var modal = $('handoff-modal');
    return !!(modal && !modal.classList.contains('hidden'));
  }

  function chooseHandoff(choice) {
    var payload = state.handoffModal && state.handoffModal.payload;
    if (!payload || state.handoffBusy) return;
    var mode = 'keyring_vooy';
    if (choice === 'keyring') mode = 'keyring_only';
    else if (choice === 'vooy') mode = 'vooy_only';
    else if (choice === 'dots') mode = 'dots_only';
    else if (choice === 'auto') mode = TEAM2_AUTO_MODE;
    var body = {
      mode: mode,
      max_turns: mode === TEAM2_AUTO_MODE ? 3 : (mode === 'keyring_vooy' ? 4 : 1)
    };
    if (payload.meeting_id) body.meeting_id = payload.meeting_id;
    if (payload.item_id) body.item_id = payload.item_id;
    var choices = document.querySelectorAll('#handoff-modal .handoff-choice');
    for (var i = 0; i < choices.length; i += 1) choices[i].disabled = true;
    handoffTeam1ToTeam2(body);
  }

  function handoffTeam1ToTeam2(payload) {
    if (!payload || state.handoffBusy || !state.session) return;
    state.handoffBusy = true;
    api('/api/muse-chat/handoff-to-team2', { method: 'POST', body: payload }).then(function (data) {
      markOnline();
      var first = (data && data.item) || {};
      var info = team2TargetMeta(first.target);
      var isJoint = Number(first.max_turns) > 1;
      var isAuto = isAutoMode(first.mode);
      var targetTab = info.tab || 'keyring';
      closeHandoffModal();
      if (isAuto) {
        toast('📥 2팀 자동회의로 넘겼어요 · ' + info.emoji + ' ' + info.name + ' 답장 링크가 발급됐어요 · 🎓 고문 후 📤 1팀 자동 전달');
      } else if (isJoint) {
        toast('📥 키링↔브이 회의로 넘겼어요 · ' + info.emoji + ' ' + info.name + ' 답장 링크가 발급됐어요');
      } else {
        toast('📥 ' + info.emoji + ' ' + info.name + '에게 넘겼어요 · ' + info.emoji + ' ' + info.name + ' 답장 링크가 발급됐어요');
      }
      if (state.tab !== targetTab) switchTab(targetTab);
      return loadTeam2Feed().then(function () {
        var card = document.querySelector('[data-team2-pending="' + (first.id || '') + '"]');
        if (card && card.scrollIntoView) {
          try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (err) { /* ignore */ }
        }
      });
    }).catch(function (error) {
      if (error && error.message === 'already_handed_off_to_team2') {
        toast('이미 2팀에게 이관된 항목이에요');
        closeHandoffModal();
        return loadFeed();
      }
      handleError(error, true);
      var choices = document.querySelectorAll('#handoff-modal .handoff-choice');
      for (var i = 0; i < choices.length; i += 1) choices[i].disabled = false;
    }).then(function () {
      state.handoffBusy = false;
    });
  }

  // 같은 2팀 큐 안에서 다른 멤버에게 따로 넘기기(새 단독 1턴 생성)
  function buildPeerForwardPayload(meetingId, fromTarget, toTarget) {
    var items = (state.team2Feed || []).filter(function (i) { return (i.meeting_id || i.id) === meetingId; });
    if (!items.length) return null;
    items = items.slice().sort(function (a, b) {
      return (Number(a.turn_index) || 0) - (Number(b.turn_index) || 0);
    });
    var first = items[0];
    var from = team2TargetMeta(fromTarget);
    var to = team2TargetMeta(toTarget);
    var baseTopic = String(first.topic || '').trim() || (from.name + ' 안건');
    var topic = ('[' + from.emoji + ' ' + from.name + ' → ' + to.emoji + ' ' + to.name + '] ' + baseTopic).slice(0, 200);
    var lines = [];
    lines.push(to.emoji + ' ' + to.name + ', 아래 ' + from.emoji + ' ' + from.name + '의 안건과 답변을 ' + to.role + ' 관점에서 이어서 정리해 주세요.');
    lines.push('');
    lines.push('■ 원 주제: ' + baseTopic);
    if (first.agenda) {
      lines.push('■ 원 안건:');
      lines.push(String(first.agenda).trim());
    }
    var replies = items.filter(function (i) { return i.target === fromTarget && i.status === 'done' && i.reply; });
    if (replies.length) {
      lines.push('');
      lines.push('■ ' + from.name + ' 답변:');
      replies.forEach(function (r) {
        lines.push((replies.length > 1 ? '[' + r.turn_index + '턴] ' : '') + String(r.reply));
      });
    } else {
      lines.push('');
      lines.push('(아직 ' + from.name + ' 답변은 없어요. 원 안건을 바탕으로 진행해 주세요.)');
    }
    lines.push('');
    lines.push('■ 요청: ' + (to.request || to.desc || '맡은 역할 관점에서 정리해 주세요.'));
    return { topic: topic, message: lines.join('\n'), mode: to.mode, max_turns: 1 };
  }

  function forwardTeam2ToPeer(meetingId, fromTarget, toTarget, button) {
    if (!meetingId || state.team2Busy || !state.session) return;
    var from = team2TargetMeta(fromTarget);
    var to = team2TargetMeta(toTarget);
    var payload = buildPeerForwardPayload(meetingId, fromTarget, toTarget);
    if (!payload) { toast('넘길 항목을 찾지 못했어요'); return; }
    var existing = (state.team2Feed || []).some(function (i) {
      return i.target === toTarget && (i.topic || '') === payload.topic;
    });
    if (existing) {
      toast('이미 ' + to.emoji + ' ' + to.name + '에게 전달된 항목이 있어요 · ' + to.emoji + ' ' + to.name + ' 탭에서 확인하세요');
      switchTab(to.tab);
      return;
    }
    var ok = window.confirm(
      from.emoji + ' ' + from.name + '의 안건·답변을 ' + to.emoji + ' ' + to.name + '에게 넘길까요?\n\n' +
      to.emoji + ' ' + to.name + '(' + to.role + ') 전용 1건이 새로 만들어지고 답장 링크가 발급됩니다.\n' +
      '넘긴 뒤 ' + to.emoji + ' ' + to.name + ' 탭으로 이동합니다.'
    );
    if (!ok) return;
    state.team2Busy = true;
    if (button) button.disabled = true;
    api('/api/team2/send', { method: 'POST', body: payload }).then(function (data) {
      markOnline();
      var first = (data && data.item) || {};
      toast('➡️ ' + to.emoji + ' ' + to.name + '에게 넘겼어요 · 답장 링크가 발급됐어요');
      switchTab(to.tab);
      return loadTeam2Feed().then(function () {
        var card = document.querySelector('[data-team2-pending="' + (first.id || '') + '"]');
        if (card && card.scrollIntoView) {
          try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (err) { /* ignore */ }
        }
      });
    }).catch(function (error) {
      handleError(error, true);
    }).then(function () {
      state.team2Busy = false;
      if (button) button.disabled = false;
    });
  }

  function team2AutoToggleText(target, on) {
    var meta = team2TargetMeta(target);
    if (on) return '2팀 자동회의(키링→브이→닷츠) → 🎓 고문 → 📤 1팀 자동 전달 · 첫 차례 답장 링크가 발급돼요';
    if (meta.id === 'keyring') return '키링 단독 1턴 · 기획·리서치 관점 답장 링크가 발급돼요';
    if (meta.id === 'vooy') return '브이 단독 1턴 · 일정·체크리스트 관점 답장 링크가 발급돼요';
    return '닷츠 단독 1턴 · 브랜드·스토리·요약 관점 답장 링크가 발급돼요';
  }

  function renderTeam2AutoToggle(target, on) {
    var toggle = $(target + '-auto');
    var hint = $(target + '-form-hint');
    if (toggle) toggle.checked = Boolean(on);
    if (hint) hint.textContent = team2AutoToggleText(target, Boolean(on));
  }

  function renderTeam2AutoToggles() {
    TEAM2_TARGETS.forEach(function (meta) { renderTeam2AutoToggle(meta.id, state.team2Auto); });
  }

  function sendTeam2Agent(target) {
    var meta = team2TargetMeta(target);
    var topicInput = $(meta.id + '-topic');
    var messageInput = $(meta.id + '-message');
    var button = $(meta.id + '-send');
    if (!topicInput || !messageInput || !button) return;
    var message = messageInput.value.trim();
    if (!message) {
      messageInput.focus();
      toast(meta.emoji + ' ' + meta.name + '에게 보낼 안건 내용을 적어 주세요.');
      return;
    }
    if (state.team2Busy) return;
    state.team2Busy = true;
    button.disabled = true;
    var auto = Boolean(state.team2Auto);
    var body = auto
      ? { topic: topicInput.value.trim(), message: message, mode: TEAM2_AUTO_MODE }
      : { topic: topicInput.value.trim(), message: message, mode: meta.mode, max_turns: 1 };
    api('/api/team2/send', { method: 'POST', body: body }).then(function (data) {
      topicInput.value = '';
      messageInput.value = '';
      markOnline();
      var first = (data && data.item) || {};
      if (auto) {
        toast('🔄 2팀 자동회의를 시작했어요 · 1/3 🔑 키링 답장 링크가 키링 탭에 발급됐어요');
        // 어느 탭에서 보냈든 첫 차례는 키링 — 키링 탭으로 이동해 대기 링크를 보여 줍니다.
        if (state.tab !== 'keyring') switchTab('keyring');
        return loadTeam2Feed().then(function () {
          var card = document.querySelector('[data-team2-pending="' + (first.id || '') + '"]');
          if (card && card.scrollIntoView) {
            try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (err) { /* ignore */ }
          }
        });
      }
      var info = team2TargetMeta(first.target);
      toast(info.emoji + ' ' + info.name + ' 차례 답장 링크가 발급됐어요 · 아래 연결 가이드에서 복사하세요');
      return loadTeam2Feed();
    }).catch(function (error) {
      handleError(error, true);
    }).then(function () {
      state.team2Busy = false;
      button.disabled = false;
    });
  }

  function continueTeam2(meetingId, button) {
    if (!meetingId || state.team2Busy || !state.session) return;
    state.team2Busy = true;
    if (button) button.disabled = true;
    api('/api/team2/extend', {
      method: 'POST',
      body: { meeting_id: meetingId, extra_turns: CONTINUE_EXTRA_TURNS }
    }).then(function () {
      markOnline();
      toast(CONTINUE_EXTRA_TURNS + '턴을 더 이어서 키링↔브이 회의를 계속해요');
      return loadTeam2Feed();
    }).catch(function (error) {
      if (error && error.message === 'meeting_still_pending') {
        toast('이미 이어서 진행 중인 회의예요');
        return loadTeam2Feed();
      }
      handleError(error, true);
    }).then(function () {
      state.team2Busy = false;
      if (button) button.disabled = false;
    });
  }

  // ── 2팀 전용 답장 미니뷰 (?team2_token=...) ──

  function getTeam2TokenFromUrl() {
    try {
      return new URLSearchParams(window.location.search).get('team2_token');
    } catch (err) {
      return null;
    }
  }

  function team2ReplyErrorText(detail, status) {
    if (detail === 'reply_token_expired') {
      return '이 답장 링크의 유효 시간(기본 72시간)이 지났어요. 대표님께 새 링크를 요청해 주세요.';
    }
    if (detail === 'invalid_reply_token' || detail === 'malformed_reply_token') {
      return '답장 링크가 올바르지 않아요. 링크 주소를 다시 확인해 주세요.';
    }
    if (detail === 'item_not_found' || status === 404) {
      return '해당 안건을 찾을 수 없어요. 이미 정리되었을 수 있어요.';
    }
    return '답장 링크를 확인하지 못했어요. (' + (detail || ('http_' + status)) + ')';
  }

  function showReplyScreenError(message) {
    $('reply-loading').classList.add('hidden');
    $('reply-content').classList.add('hidden');
    var box = $('reply-error');
    box.textContent = message;
    box.classList.remove('hidden');
  }

  function showReplyView(token) {
    if (state.reply.token !== token) {
      state.reply.autoTries = 0;
      window.clearTimeout(state.reply.autoRetry);
    }
    state.reply.token = token;
    $('login-screen').classList.add('hidden');
    $('app-screen').classList.add('hidden');
    $('reply-screen').classList.remove('hidden');
    $('reply-loading').classList.remove('hidden');
    $('reply-error').classList.add('hidden');
    $('reply-content').classList.add('hidden');
    if (!RELAY_BASE) {
      showReplyScreenError('relay 주소가 설정되지 않았어요(config.js).');
      return;
    }
    fetch(RELAY_BASE + '/api/team2/item?token=' + encodeURIComponent(token), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    }).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (data) { return { response: response, data: data }; });
    }).then(function (result) {
      if (!result.response.ok) {
        var detail = result.data && result.data.detail;
        showReplyScreenError(team2ReplyErrorText(detail, result.response.status));
        return;
      }
      state.reply.data = result.data;
      renderTeam2Reply(result.data);
      // 자동회의 마지막 답장 뒤 백그라운드(고문·1팀 이관)가 끝나면 자동으로 화면을 갱신합니다(최대 8회).
      var rItem = (result.data && result.data.item) || {};
      if (result.data && result.data.finished && isAutoMode(rItem.mode) && !rItem.handoff_to_team1_id && rItem.auto_handoff_status !== 'failed' && state.reply.autoTries < 8) {
        window.clearTimeout(state.reply.autoRetry);
        state.reply.autoTries = (state.reply.autoTries || 0) + 1;
        state.reply.autoRetry = window.setTimeout(function () {
          if (state.reply.token === token) showReplyView(token);
        }, 4000);
      }
    }).catch(function () {
      showReplyScreenError('연결하지 못했어요. 인터넷 연결을 확인하고 다시 열어 주세요.');
    });
  }

  function renderTeam2Reply(data) {
    var item = data.item || {};
    var info = team2TargetMeta(item.target);
    var badge = $('reply-badge');
    badge.className = 't2-badge ' + info.key;
    badge.textContent = info.emoji + ' ' + info.name + ' · ' + info.role;

    var meta = $('reply-meta');
    meta.textContent = '';
    meta.appendChild(el('span', 't2-badge ' + info.key, info.emoji + ' ' + info.name));
    meta.appendChild(el('span', 't2-badge turn', team2TurnBadge(item)));
    if (Number(item.max_turns) > 1 || item.mode === 'keyring_vooy') {
      meta.appendChild(el('span', 't2-badge turn', team2ModeLabel(item.mode)));
    }
    if (data.expires_at) meta.appendChild(el('span', 'hint', '링크 만료 ' + formatDateTime(data.expires_at)));

    $('reply-topic').textContent = data.topic || item.topic || '(주제 없음)';
    $('reply-agenda').textContent = data.agenda || item.agenda || '';
    $('reply-message').textContent = team2DisplayMessage(item);

    var ctxWrap = $('reply-context-wrap');
    var ctx = $('reply-context');
    ctx.textContent = '';
    var context = data.context || [];
    ctxWrap.classList.toggle('hidden', context.length === 0);
    context.forEach(function (turn) {
      var cInfo = team2TargetMeta(turn.target);
      var box = el('div', 't2-ctx-item');
      var top = el('div', 't2-ctx-top');
      top.appendChild(el('span', 't2-badge ' + cInfo.key, cInfo.emoji + ' ' + cInfo.name));
      top.appendChild(el('span', 't2-badge turn', '턴 ' + turn.turn_index + '/' + turn.max_turns));
      if (turn.replied_at) top.appendChild(el('span', 'hint', formatDateTime(turn.replied_at)));
      box.appendChild(top);
      box.appendChild(el('p', 't2-ctx-text', turn.reply || ''));
      ctx.appendChild(box);
    });

    var isDone = item.status === 'done';
    $('reply-answer-card').classList.toggle('hidden', isDone);
    $('reply-done-card').classList.toggle('hidden', !isDone);
    if (isDone) {
      $('reply-done-text').textContent = item.reply || '';
      $('reply-done-note').textContent = '이미 제출된 차례예요. 같은 링크로 다시 제출해도 다음 차례가 중복 생성되지 않아요.';
    } else {
      $('reply-input-label').textContent = info.emoji + ' ' + info.name + ' 답장 · ' + info.role;
      $('reply-input').placeholder = info.name + '의 답장을 여기에 입력하거나 붙여넣어 주세요.';
      $('reply-hint').textContent = '제출하면 ' + info.name + ' 탭 피드에 바로 반영돼요';
    }

    var next = data.next || null;
    state.reply.next = next;
    var nextCard = $('reply-next-card');
    var nextText = $('reply-next-text');
    var linkBox = nextCard.querySelector('.t2-link-box');
    var copyLinkBtn = $('reply-next-copy-link');
    var copyPromptBtn = $('reply-next-copy-prompt');
    var label = nextCard.querySelector('.field-label');
    if (next) {
      var nInfo = team2TargetMeta(next.target);
      label.textContent = '다음 차례';
      nextText.textContent = nInfo.emoji + ' ' + nInfo.name + ' 차례 (' + next.turn_index + '/' + next.max_turns
        + ') — 다음 링크를 열어 이어서 답장해 주세요.';
      $('reply-next-link-text').textContent = next.reply_url || '';
      linkBox.classList.remove('hidden');
      copyLinkBtn.classList.remove('hidden');
      copyPromptBtn.classList.remove('hidden');
      nextCard.classList.remove('hidden');
    } else if (data.finished) {
      label.textContent = '완료';
      if (isAutoMode(item.mode)) {
        var autoDone = item.auto_handoff_status === 'completed'
          || item.auto_handoff_status === 'completed_advisor_skipped'
          || item.auto_handoff_status === 'completed_advisor_failed'
          || item.auto_handoff_status === 'handed_off_without_advisor'
          || Boolean(item.handoff_to_team1_id);
        var advisorErrorReason = item.advisor_error && item.advisor_error.reason;
        nextText.textContent = autoDone
          ? (advisorErrorReason
            ? '✅ 2팀 자동회의가 끝났어요. ⚠️ ChatGPT 고문 호출 실패(사유: ' + advisorErrorReason + ') → 고문 없이 📤 1팀으로 자동 전달됐어요. (1팀: ' + (item.handoff_to_team1_id || '') + ')'
            : '✅ 2팀 자동회의가 끝났어요. 🎓 ChatGPT 고문 정리와 함께 📤 1팀으로 자동 전달됐어요. (1팀: ' + (item.handoff_to_team1_id || '') + ')')
          : '✅ 2팀 자동회의가 끝났어요. 🎓 ChatGPT 고문 정리 후 📤 1팀으로 자동 전달 중이에요. 1팀 에이전트 채팅방에서 확인하세요.';
      } else {
        nextText.textContent = Number(item.max_turns) <= 1
          ? '✅ ' + info.emoji + ' ' + info.name + ' 전용 답장이 끝났어요. 결과가 ' + info.name + ' 탭 피드에 반영됐어요.'
          : '✅ 키링↔브이 회의가 끝났어요. 결과가 각 탭 피드와 회의록에 반영됐어요.';
      }
      linkBox.classList.add('hidden');
      copyLinkBtn.classList.add('hidden');
      copyPromptBtn.classList.add('hidden');
      nextCard.classList.remove('hidden');
    } else {
      nextCard.classList.add('hidden');
    }

    $('reply-loading').classList.add('hidden');
    $('reply-error').classList.add('hidden');
    $('reply-content').classList.remove('hidden');
  }

  function submitTeam2Reply() {
    if (state.reply.busy || !state.reply.token) return;
    var input = $('reply-input');
    var text = input.value.trim();
    if (!text) { input.focus(); toast('답장 내용을 입력해 주세요.'); return; }
    state.reply.busy = true;
    var button = $('reply-submit');
    button.disabled = true;
    fetch(RELAY_BASE + '/api/team2/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ reply_token: state.reply.token, reply: text })
    }).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (data) {
        return { response: response, data: data };
      });
    }).then(function (result) {
      if (!result.response.ok) {
        var detail = result.data && result.data.detail;
        toast(team2ReplyErrorText(detail, result.response.status));
        return;
      }
      input.value = '';
      var data = result.data || {};
      var doneInfo = team2TargetMeta((state.reply.data && state.reply.data.item && state.reply.data.item.target) || 'keyring');
      toast(data.finished
        ? '답장을 제출했어요 · ' + doneInfo.emoji + ' ' + doneInfo.name + ' 차례가 끝났어요'
        : '답장을 제출했어요 · 다음 차례 링크가 준비됐어요');
      showReplyView(state.reply.token);
    }).catch(function () {
      toast('답장을 제출하지 못했어요. 연결을 확인하고 다시 시도해 주세요.');
    }).then(function () {
      state.reply.busy = false;
      button.disabled = false;
    });
  }

  function bindTeam2Reply() {
    $('reply-submit').addEventListener('click', submitTeam2Reply);
    $('reply-input').addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        submitTeam2Reply();
      }
    });
    $('reply-next-copy-link').addEventListener('click', function () {
      var next = state.reply.next;
      if (!next || !next.reply_url) return;
      copyText(next.reply_url).then(function () {
        toast('🔗 다음 턴 답장 링크를 복사했어요');
      }).catch(function () { toast('복사하지 못했어요'); });
    });
    $('reply-next-copy-prompt').addEventListener('click', function () {
      var next = state.reply.next;
      if (!next || !next.reply_url) return;
      copyText(buildTeam2Prompt(next)).then(function () {
        toast('📋 다음 차례 프롬프트+링크를 복사했어요');
      }).catch(function () { toast('복사하지 못했어요'); });
    });
  }

  // ═════════════════════════════ 2026-12-21 개편 — 밤하늘 헤더 · 고양이 「비서실」 오피스 보드 ═════════════════════════════

  var OFFICE_THEME_KEY = 'ai_office_office_theme';
  var OFFICE_LOCATION_KEY = 'ai_office_weather_place';
  var OFFICE_WEATHER_CACHE_KEY = 'ai_office_weather_cache_v1';
  var OFFICE_GEO_KEY = 'ai_office_weather_geo_v1';
  var OFFICE_THEME_LABELS = { night: '밤하늘', day: '낮 오피스', dark: '다크 모드' };
  var BOARD_STATUS = {
    todo: { label: '할 일', color: '#f2b200' },
    doing: { label: '진행', color: '#3b74d9' },
    done: { label: '완료', color: '#22a35a' },
    worked: { label: '한 일', color: '#8e97a6' },
    brief: { label: '브리핑', color: '#e5484d' },
    sched: { label: '일정·뉴스', color: '#8a5cd1' }
  };
  var BOARD_STATUS_ORDER = ['todo', 'doing', 'brief', 'done', 'worked', 'sched'];
  var BOARD_BADGE_ORDER = ['todo', 'doing', 'done', 'brief', 'worked', 'sched'];

  var OFFICE_MEMBERS = [
    { id: 'pickle', name: '피클', tag: '노예1호', role: '일정·실행·소통', cat: 'black', team: 1, icon: '🧩', tab: 'office', tabLabel: '🗂️ 비서실 지시' },
    { id: 'muse', name: '뮤즈', tag: '메타 뮤즈', role: '인스타·쓰레드·유튜브', cat: 'cheese', team: 1, icon: '🎨', tab: 'room', tabLabel: '💬 에이전트 채팅방' },
    { id: 'gemini', name: '제미나이', tag: '1팀 자문', role: '법령·구글·교차검토', cat: 'white', team: 1, icon: '✨', tab: 'office', tabLabel: '🗂️ 비서실 지시' },
    { id: 'keyring', name: '키링', tag: '2팀 기획', role: '기획·리서치', cat: 'gray', team: 2, icon: '🔑', tab: 'keyring', tabLabel: '🔑 키링' },
    { id: 'vooy', name: '브이', tag: '2팀 검증', role: '일정·실행 검증', cat: 'brown', team: 2, icon: '🌊', tab: 'vooy', tabLabel: '🌊 브이' },
    { id: 'dots', name: '닷츠', tag: '2팀 브랜드', role: '브랜드·스토리·요약', cat: 'orange', team: 2, icon: '🟣', tab: 'dots', tabLabel: '🟣 닷츠' }
  ];

  var CAT_PALETTE = {
    black: { body: '#2e2f3d', ear: '#f0a8b8', eye: '#ffd166', stripe: '#43455a', muzzle: '#3a3b4c', line: '#1f202b' },
    cheese: { body: '#f0a63e', ear: '#f7b6c2', eye: '#4a2f18', stripe: '#d98a24', muzzle: '#fff3dd', line: '#8a5a1e' },
    white: { body: '#f7f1ee', ear: '#f6b8c4', eye: '#5e8be0', stripe: '#e9dfdb', muzzle: '#ffffff', line: '#bfb4ae' },
    gray: { body: '#a9b5c3', ear: '#f2b3c0', eye: '#2f3b52', stripe: '#7f8ea3', muzzle: '#e8eef5', line: '#66748a' },
    brown: { body: '#6e4d3c', ear: '#e7a3ad', eye: '#9fe07a', stripe: '#55382a', muzzle: '#d9b9a3', line: '#402b20' },
    orange: { body: '#e8a578', ear: '#f6b8c4', eye: '#3d2b22', stripe: '#cf8657', muzzle: '#fff0e3', line: '#9a5f38' }
  };

  var WEATHER_PLACES = {
    hwaseong: { id: 'hwaseong', label: '화성 석우동', lat: 37.2101, lon: 127.0762 },
    ulsan: { id: 'ulsan', label: '울산 울주군', lat: 35.5222, lon: 129.2424 },
    geo: { id: 'geo', label: '내 위치', lat: null, lon: null }
  };

  var weatherState = { placeId: 'hwaseong', loading: false, data: null, error: null, geoLabel: '' };
  var weatherSeq = 0;
  var boardState = { detailMember: null };

  // ── 테마 (밤하늘 / 낮 오피스 / 다크 모드 · localStorage 저장) ──

  function getOfficeTheme() {
    var saved = localGet(OFFICE_THEME_KEY);
    return OFFICE_THEME_LABELS[saved] ? saved : 'night';
  }

  function applyOfficeTheme(theme, options) {
    options = options || {};
    var next = OFFICE_THEME_LABELS[theme] ? theme : 'night';
    var app = $('app-screen');
    if (app) app.setAttribute('data-office-theme', next);
    if (document.body) document.body.setAttribute('data-office-theme', next);
    if (document.documentElement) document.documentElement.setAttribute('data-office-theme', next);
    localSet(OFFICE_THEME_KEY, next);
    var opts = document.querySelectorAll('#theme-menu .theme-option');
    for (var i = 0; i < opts.length; i += 1) {
      var active = opts[i].getAttribute('data-theme') === next;
      opts[i].classList.toggle('active', active);
      opts[i].setAttribute('aria-checked', active ? 'true' : 'false');
    }
    if (!options.silent) toast('테마를 ' + OFFICE_THEME_LABELS[next] + '로 바꿨어요');
  }

  function toggleThemeMenu(force) {
    var menu = $('theme-menu');
    var btn = $('theme-btn');
    if (!menu) return;
    var next = typeof force === 'boolean' ? force : menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !next);
    if (btn) btn.setAttribute('aria-expanded', next ? 'true' : 'false');
    if (next) toggleLocationMenu(false);
  }

  function toggleLocationMenu(force) {
    var menu = $('sky-loc-menu');
    var btn = $('sky-loc-btn');
    if (!menu) return;
    var next = typeof force === 'boolean' ? force : menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !next);
    if (btn) btn.setAttribute('aria-expanded', next ? 'true' : 'false');
    if (next) toggleThemeMenu(false);
  }

  function closeSkyMenus() {
    toggleThemeMenu(false);
    toggleLocationMenu(false);
  }

  // ── 날짜·날씨 (Open-Meteo 무료 API · 실패 시 안전한 폴백) ──

  function kstDateParts(value) {
    var t = value instanceof Date ? value.getTime() : Number(value);
    if (!isFinite(t)) t = Date.now();
    var d = new Date(t + 9 * 3600 * 1000);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
  }

  function kstDateString(value) {
    var p = kstDateParts(value);
    return p.y + '-' + pad2(p.m) + '-' + pad2(p.d);
  }

  function kstTodayLabel() {
    var p = kstDateParts(new Date());
    var days = ['일', '월', '화', '수', '목', '금', '토'];
    return p.m + '월 ' + p.d + '일 ' + days[p.wd] + '요일';
  }

  function boardTimeText(iso) {
    if (!iso) return '';
    var ms = Date.parse(iso);
    if (isNaN(ms)) return '';
    var p = kstDateParts(ms);
    var now = kstDateParts(new Date());
    var day = Math.floor(Date.UTC(p.y, p.m - 1, p.d) / 86400000);
    var today = Math.floor(Date.UTC(now.y, now.m - 1, now.d) / 86400000);
    var hm = pad2(p.h) + ':' + pad2(p.mi);
    if (day === today) return '오늘 ' + hm;
    if (day === today - 1) return '어제 ' + hm;
    return p.m + '/' + p.d + ' ' + hm;
  }

  function renderSkyDate() {
    var node = $('sky-date');
    if (node) node.textContent = kstTodayLabel();
  }

  function weatherCodeInfo(code) {
    var c = Number(code);
    if (c === 0) return '맑음';
    if (c === 1) return '대체로 맑음';
    if (c === 2) return '구름 조금';
    if (c === 3) return '흐림';
    if (c === 45 || c === 48) return '안개';
    if (c === 51 || c === 53 || c === 55) return '이슬비';
    if (c === 56 || c === 57) return '어는 이슬비';
    if (c === 61 || c === 63 || c === 65) return '비';
    if (c === 66 || c === 67) return '어는 비';
    if (c === 71 || c === 73 || c === 75) return '눈';
    if (c === 77) return '눈발';
    if (c === 80 || c === 81 || c === 82) return '소나기';
    if (c === 85 || c === 86) return '눈 소나기';
    if (c === 95 || c === 96 || c === 99) return '뇌우';
    return '날씨';
  }

  function pmGrade(kind, value) {
    var v = Number(value);
    if (!isFinite(v)) return null;
    if (kind === 'pm10') {
      if (v <= 30) return '좋음';
      if (v <= 80) return '보통';
      if (v <= 150) return '나쁨';
      return '매우나쁨';
    }
    if (v <= 15) return '좋음';
    if (v <= 35) return '보통';
    if (v <= 75) return '나쁨';
    return '매우나쁨';
  }

  function pmGradeTone(grade) {
    if (grade === '좋음') return 'good';
    if (grade === '보통') return 'ok';
    if (grade === '나쁨') return 'bad';
    if (grade === '매우나쁨') return 'worst';
    return '';
  }

  function fetchJsonTimeout(url, ms) {
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = null;
    var options = { cache: 'no-store', mode: 'cors' };
    if (controller) {
      options.signal = controller.signal;
      timer = window.setTimeout(function () { try { controller.abort(); } catch (err) { /* ignore */ } }, ms || 8000);
    }
    return fetch(url, options).then(function (response) {
      if (timer) window.clearTimeout(timer);
      if (!response.ok) throw new Error('http_' + response.status);
      return response.json();
    }, function (error) {
      if (timer) window.clearTimeout(timer);
      throw error;
    });
  }

  function readWeatherCache() {
    try {
      var parsed = JSON.parse(localGet(OFFICE_WEATHER_CACHE_KEY) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) { return {}; }
  }

  function writeWeatherCache(placeId, payload) {
    try {
      var all = readWeatherCache();
      all[placeId] = payload;
      localSet(OFFICE_WEATHER_CACHE_KEY, JSON.stringify(all));
    } catch (err) { /* ignore */ }
  }

  function locateForWeather(placeId) {
    if (placeId !== 'geo') {
      var place = WEATHER_PLACES[placeId] || WEATHER_PLACES.hwaseong;
      return Promise.resolve({ lat: place.lat, lon: place.lon, label: place.label });
    }
    var saved = null;
    try { saved = JSON.parse(localGet(OFFICE_GEO_KEY) || 'null'); } catch (err) { saved = null; }
    if (saved && isFinite(saved.lat) && isFinite(saved.lon)) {
      return Promise.resolve({ lat: Number(saved.lat), lon: Number(saved.lon), label: saved.label || '내 위치' });
    }
    return new Promise(function (resolve, reject) {
      if (!navigator.geolocation) { reject(new Error('geolocation_unsupported')); return; }
      navigator.geolocation.getCurrentPosition(function (position) {
        var lat = position.coords.latitude;
        var lon = position.coords.longitude;
        var reverse = 'https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=' + encodeURIComponent(lat) + '&longitude=' + encodeURIComponent(lon) + '&localityLanguage=ko';
        fetchJsonTimeout(reverse, 5000).then(function (data) {
          var label = '내 위치';
          if (data) {
            var a = String(data.city || data.principalSubdivision || '').trim();
            var b = String(data.locality || '').trim();
            if (a && b && a !== b) label = a + ' ' + b;
            else if (b || a) label = b || a;
          }
          localSet(OFFICE_GEO_KEY, JSON.stringify({ lat: lat, lon: lon, label: label }));
          resolve({ lat: lat, lon: lon, label: label });
        }).catch(function () {
          localSet(OFFICE_GEO_KEY, JSON.stringify({ lat: lat, lon: lon, label: '내 위치' }));
          resolve({ lat: lat, lon: lon, label: '내 위치' });
        });
      }, function () {
        reject(new Error('geolocation_denied'));
      }, { enableHighAccuracy: false, timeout: 9000, maximumAge: 600000 });
    });
  }

  function setWeatherPlace(placeId) {
    if (!WEATHER_PLACES[placeId]) return;
    localSet(OFFICE_LOCATION_KEY, placeId);
    toggleLocationMenu(false);
    weatherState.placeId = placeId;
    weatherState.data = null;
    weatherState.error = null;
    if (placeId === 'geo' && !navigator.geolocation) {
      toast('이 브라우저에서는 내 위치를 쓸 수 없어요');
      weatherState.placeId = 'hwaseong';
      loadWeather({ manual: true });
      return;
    }
    loadWeather({ manual: true });
  }

  function loadWeather(options) {
    options = options || {};
    var header = $('sky-header');
    if (!header) return Promise.resolve(null);
    var placeId = localGet(OFFICE_LOCATION_KEY);
    if (!WEATHER_PLACES[placeId]) placeId = weatherState.placeId || 'hwaseong';
    if (!WEATHER_PLACES[placeId]) placeId = 'hwaseong';
    weatherState.placeId = placeId;
    weatherState.loading = true;
    weatherState.error = null;
    var seq = (weatherSeq += 1);
    renderWeather();
    return locateForWeather(placeId).then(function (loc) {
      var lat = encodeURIComponent(loc.lat);
      var lon = encodeURIComponent(loc.lon);
      var forecastUrl = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
        '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
        '&timezone=Asia%2FSeoul&forecast_days=1';
      var airUrl = 'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' + lat + '&longitude=' + lon +
        '&current=pm10,pm2_5&timezone=Asia%2FSeoul';
      return Promise.all([
        fetchJsonTimeout(forecastUrl, 8000).catch(function () { return null; }),
        fetchJsonTimeout(airUrl, 8000).catch(function () { return null; })
      ]).then(function (results) {
        if (seq !== weatherSeq) return null;
        var forecast = results[0];
        var air = results[1];
        if (!forecast || !forecast.current) throw new Error('weather_unavailable');
        var daily = forecast.daily || {};
        var round = function (v) { var n = Math.round(Number(v)); return isFinite(n) ? n : null; };
        var payload = {
          placeId: placeId,
          label: loc.label || WEATHER_PLACES[placeId].label,
          temp: round(forecast.current.temperature_2m),
          code: weatherCodeInfo(forecast.current.weather_code),
          min: round((daily.temperature_2m_min || [])[0]),
          max: round((daily.temperature_2m_max || [])[0]),
          rain: round((daily.precipitation_probability_max || [])[0]),
          pm10: air && air.current && air.current.pm10 != null ? Math.round(Number(air.current.pm10)) : null,
          pm25: air && air.current && air.current.pm2_5 != null ? Math.round(Number(air.current.pm2_5)) : null,
          fetchedAt: new Date().toISOString(),
          cached: false
        };
        writeWeatherCache(placeId, payload);
        weatherState.data = payload;
        weatherState.error = null;
        weatherState.loading = false;
        if (placeId === 'geo') weatherState.geoLabel = payload.label;
        renderWeather();
        return payload;
      });
    }).catch(function (error) {
      if (seq !== weatherSeq) return null;
      weatherState.loading = false;
      weatherState.error = (error && error.message) || 'weather_failed';
      var cached = readWeatherCache()[placeId];
      if (cached) {
        var copy = {};
        for (var key in cached) { if (Object.prototype.hasOwnProperty.call(cached, key)) copy[key] = cached[key]; }
        copy.placeId = placeId;
        copy.cached = true;
        weatherState.data = copy;
      } else {
        weatherState.data = null;
      }
      renderWeather();
      if (options.manual) toast('날씨를 불러오지 못했어요 · 잠시 뒤 다시 시도해 주세요');
      return null;
    });
  }

  function setPmBadge(id, title, value, kind) {
    var node = $(id);
    if (!node) return;
    if (value === null || value === undefined || !isFinite(Number(value))) {
      node.className = 'sky-badge empty';
      node.removeAttribute('data-grade');
      node.textContent = title + ' 정보 없음';
      return;
    }
    var grade = pmGrade(kind, value);
    node.className = 'sky-badge';
    node.setAttribute('data-grade', pmGradeTone(grade));
    node.innerHTML = '<i class="sky-badge-dot"></i>' + escapeHtml(title + ' ' + grade + ' ' + Math.round(Number(value)));
  }

  function renderWeather() {
    renderSkyDate();
    var tempNode = $('sky-temp');
    var condNode = $('sky-cond');
    var subNode = $('sky-sub');
    if (!tempNode || !condNode || !subNode) return;
    var placeId = weatherState.placeId;
    var place = WEATHER_PLACES[placeId] || WEATHER_PLACES.hwaseong;
    var data = weatherState.data;
    var loading = weatherState.loading;
    var label = placeId === 'geo' ? (weatherState.geoLabel || (data && data.label) || '내 위치') : place.label;
    if (loading && !data) {
      tempNode.textContent = '--°';
      condNode.textContent = '날씨 확인 중…';
      subNode.textContent = label + ' · 최저 --° 최고 --° · 비나 눈 --%';
      setPmBadge('sky-pm10', '미세먼지', null);
      setPmBadge('sky-pm25', '초미세먼지', null);
    } else if (data) {
      tempNode.textContent = (data.temp === null || data.temp === undefined ? '--' : data.temp) + '°';
      condNode.textContent = data.code || '날씨';
      var num = function (v, suffix) { return (v === null || v === undefined) ? '--' : v + (suffix || ''); };
      subNode.textContent = (data.label || label) + ' · 최저 ' + num(data.min, '°') + ' 최고 ' + num(data.max, '°') +
        ' · 비나 눈 ' + num(data.rain, '%') + (data.cached ? ' · 최근 저장값' : '');
      setPmBadge('sky-pm10', '미세먼지', data.pm10, 'pm10');
      setPmBadge('sky-pm25', '초미세먼지', data.pm25, 'pm25');
    } else {
      tempNode.textContent = '--°';
      condNode.textContent = '날씨를 불러오지 못했어요';
      subNode.textContent = '새로고침을 눌러 다시 확인해 주세요 · ' + label;
      setPmBadge('sky-pm10', '미세먼지', null);
      setPmBadge('sky-pm25', '초미세먼지', null);
    }
    var locBtn = $('sky-loc-btn');
    if (locBtn) locBtn.textContent = '📍 ' + label + ' · 위치 변경';
    var options = document.querySelectorAll('#sky-loc-menu .sky-loc-option');
    for (var i = 0; i < options.length; i += 1) {
      var active = options[i].getAttribute('data-place') === placeId;
      options[i].classList.toggle('active', active);
      options[i].setAttribute('aria-checked', active ? 'true' : 'false');
    }
  }

  function refreshSky() {
    renderSkyDate();
    var tasks = [loadWeather({ manual: true })];
    if (state.session) {
      tasks.push(loadFeed({ manual: true }));
      tasks.push(loadTeam2Feed({ manual: true }));
      if (state.tab === 'office') tasks.push(loadReplies({ manual: true }));
      if (state.tab === 'status') tasks.push(loadLiveStatus({ manual: true }));
      renderOfficeBoard();
    }
    toast('날씨와 비서실 피드를 새로고침해요');
    return Promise.all(tasks.map(function (task) {
      return Promise.resolve(task).catch(function () { return null; });
    }));
  }

  // ── 「비서실」 오피스 보드 — 릴레이 피드 · 현황판 데이터를 비서별로 파싱 ──

  function boardMember(memberId) {
    for (var i = 0; i < OFFICE_MEMBERS.length; i += 1) {
      if (OFFICE_MEMBERS[i].id === memberId) return OFFICE_MEMBERS[i];
    }
    return null;
  }

  function catSvg(kind) {
    var pal = CAT_PALETTE[kind] || CAT_PALETTE.black;
    var striped = (kind === 'cheese' || kind === 'gray' || kind === 'orange' || kind === 'brown');
    var stripes = striped
      ? '<path d="M50 31 L51 22 M60 29 L60 20 M70 31 L69 22" stroke="' + pal.stripe + '" stroke-width="4" stroke-linecap="round" fill="none"/>'
      : '';
    return '<svg viewBox="0 0 120 112" role="presentation" focusable="false">' +
      '<path d="M30 43 L26 12 L52 30 Z" fill="' + pal.body + '"/>' +
      '<path d="M90 43 L94 12 L68 30 Z" fill="' + pal.body + '"/>' +
      '<path d="M33 37 L31 21 L44 31 Z" fill="' + pal.ear + '"/>' +
      '<path d="M87 37 L89 21 L76 31 Z" fill="' + pal.ear + '"/>' +
      '<path d="M20 112 C20 78 38 66 60 66 C82 66 100 78 100 112 Z" fill="' + pal.body + '"/>' +
      '<ellipse cx="60" cy="48" rx="30" ry="27" fill="' + pal.body + '"/>' +
      stripes +
      '<ellipse cx="60" cy="59" rx="13" ry="9" fill="' + pal.muzzle + '" opacity=".92"/>' +
      '<ellipse cx="47" cy="48" rx="4.4" ry="5.4" fill="' + pal.eye + '"/>' +
      '<ellipse cx="73" cy="48" rx="4.4" ry="5.4" fill="' + pal.eye + '"/>' +
      '<circle cx="48.5" cy="46" r="1.4" fill="#ffffff"/>' +
      '<circle cx="74.5" cy="46" r="1.4" fill="#ffffff"/>' +
      '<path d="M56 55 L64 55 L60 60 Z" fill="#f08a9b"/>' +
      '<path d="M60 60 q-5 6 -10 2 M60 60 q5 6 10 2" stroke="' + pal.line + '" stroke-width="2" fill="none" stroke-linecap="round"/>' +
      '<path d="M24 52 L36 55 M24 60 L36 60 M96 52 L84 55 M96 60 L84 60" stroke="' + pal.line + '" stroke-width="1.6" stroke-linecap="round" opacity=".55"/>' +
      '<path d="M46 72 L60 96 L74 72" stroke="#2f5fd0" stroke-width="4" fill="none" stroke-linecap="round"/>' +
      '<rect x="51" y="93" width="18" height="15" rx="3" fill="#ffffff" stroke="#cfd8e8"/>' +
      '<rect x="56" y="90" width="8" height="5" rx="2" fill="#2f5fd0"/>' +
      '<rect x="55" y="99" width="10" height="2.6" rx="1.3" fill="#9fb2d6"/>' +
      '</svg>';
  }

  function boardTeam1Owner(item) {
    var src = String(item.source || '').toLowerCase();
    if (src === 'pickle') return 'pickle';
    if (src === 'gemini') return 'gemini';
    if (src === 'chatgpt') return 'chatgpt';
    if (src === 'agent-room' || src === 'web') return 'muse';
    var target = String(item.target || '').toLowerCase();
    if (target === 'pickle') return 'pickle';
    if (target === 'muse') return 'muse';
    if (target === 'gemini') return 'gemini';
    return null;
  }

  function boardTopicOf(item) {
    var raw = String(item.topic || item.message || '');
    var first = stripHeader(raw).split('\n')[0];
    return first.replace(/^\[자동 회의\s*\d+\s*\/\s*\d+\]\s*/, '').replace(/^주제:\s*/, '').trim();
  }

  function boardTeamEntries(memberId, seqRef) {
    var entries = [];
    var isTeam2 = memberId === 'keyring' || memberId === 'vooy' || memberId === 'dots';
    if (!isTeam2) {
      (state.feed || []).forEach(function (item) {
        if (boardTeam1Owner(item) !== memberId) return;
        if (item.status !== 'pending' && item.status !== 'done') return;
        var isMeeting = Boolean(item.meeting_id);
        var topic = boardTopicOf(item);
        var at = item.replied_at || item.created_at || '';
        var ts = Date.parse(at) || 0;
        var statusKey;
        var text;
        if (item.status === 'pending') {
          if (isMeeting) {
            statusKey = 'doing';
            text = '자동 회의 ' + (item.turn_index || 1) + '/' + (item.max_turns || 1) + ' 차례 · ' + (topic || '회의 진행 중');
          } else {
            statusKey = 'todo';
            text = topic || '새 질문에 답장하기';
          }
        } else if (isMeeting) {
          statusKey = 'done';
          text = topic || '자동 회의 완료';
        } else {
          statusKey = 'worked';
          text = topic || '1회 질문 답변';
        }
        seqRef.n += 1;
        entries.push({ status: statusKey, text: text, at: at, ts: ts, seq: seqRef.n, feedAt: at, kind: 'feed' });
      });
      return entries;
    }
    (state.team2Feed || []).forEach(function (item) {
      if (item.target !== memberId) return;
      if (item.status !== 'pending' && item.status !== 'done') return;
      var topic = String(item.topic || item.agenda || '').trim().split('\n')[0].trim();
      if (!topic) topic = boardTopicOf(item) || '(주제 없음)';
      var auto = isAutoMode(item.mode);
      var multi = Number(item.max_turns) > 1 || auto;
      var at = item.replied_at || item.created_at || '';
      var ts = Date.parse(at) || 0;
      var handoffId = item.handoff_to_team1_id || (item.handed_off_to_team1 && (item.handed_off_to_team1.meeting_id || item.handed_off_to_team1.item_id));
      var statusKey;
      var text;
      if (item.status === 'pending') {
        if (multi) {
          statusKey = 'doing';
          text = (auto ? '2팀 자동회의 ' : '회의 ') + (item.turn_index || 1) + '/' + (item.max_turns || 1) + ' 차례 · ' + topic;
        } else {
          statusKey = 'todo';
          text = topic;
        }
      } else if (auto && handoffId) {
        statusKey = 'done';
        text = '1팀 전달 완료 · ' + topic;
      } else if (multi) {
        statusKey = 'done';
        text = topic;
      } else {
        statusKey = 'worked';
        text = topic;
      }
      seqRef.n += 1;
      entries.push({ status: statusKey, text: text, at: at, ts: ts, seq: seqRef.n, feedAt: at, kind: 'feed' });
    });
    return entries;
  }

  function boardStatusEntries(memberId, seqRef) {
    var entries = [];
    var data = window.AI_OFFICE_STATUS;
    if (!data || memberId !== 'pickle') return entries;
    var cards = data.cards || [];
    cards.forEach(function (card) {
      (card.blocks || []).forEach(function (block) {
        if (block.type === 'todo' && block.items) {
          block.items.forEach(function (todo, index) {
            if (!todo || !todo.text) return;
            if (localGet(TODO_DONE_PREFIX + todo.id) === '1') return;
            seqRef.n += 1;
            entries.push({ status: 'todo', text: String(todo.text), at: '', ts: 0, seq: seqRef.n, feedAt: '', kind: 'status-todo' });
          });
        }
        if (block.type === 'timeline' && block.items) {
          block.items.slice(0, 6).forEach(function (entry, index) {
            if (!entry || !entry.title) return;
            var stamp = [String(entry.date || '').trim(), String(entry.when || '').trim()].filter(Boolean).join(' ');
            seqRef.n += 1;
            entries.push({ status: 'worked', text: String(entry.title), at: '', stamp: stamp, ts: 0, seq: seqRef.n, feedAt: '', kind: 'status-timeline', order: index });
          });
        }
      });
    });
    var today = kstDateString(new Date());
    var deadlines = (data.deadlines || []).slice().sort(function (a, b) {
      return String(a.date || '').localeCompare(String(b.date || ''));
    });
    deadlines.forEach(function (deadline) {
      if (!deadline || !deadline.date || String(deadline.date) < today) return;
      var md = String(deadline.date).slice(5).replace('-', '/');
      seqRef.n += 1;
      entries.push({
        status: 'sched',
        text: md + ' · ' + String(deadline.label || ''),
        at: '',
        ts: Date.parse(deadline.date + 'T00:00:00+09:00') || 0,
        seq: seqRef.n,
        feedAt: '',
        kind: 'status-deadline'
      });
    });
    return entries;
  }

  function boardEntryCompare(a, b) {
    var pa = BOARD_STATUS_ORDER.indexOf(a.status);
    var pb = BOARD_STATUS_ORDER.indexOf(b.status);
    if (pa === -1) pa = 99;
    if (pb === -1) pb = 99;
    if (pa !== pb) return pa - pb;
    if (a.status === 'sched') return (a.ts - b.ts) || (a.seq - b.seq);
    if (a.status === 'todo' && a.kind === 'status-todo' && b.kind === 'status-todo') return a.seq - b.seq;
    if (b.ts !== a.ts) return b.ts - a.ts;
    return a.seq - b.seq;
  }

  function collectBoardEntries(memberId) {
    var seqRef = { n: 0 };
    var feedEntries = boardTeamEntries(memberId, seqRef);
    var extraEntries = boardStatusEntries(memberId, seqRef);
    var entries = feedEntries.concat(extraEntries);
    var counts = {};
    entries.forEach(function (entry) { counts[entry.status] = (counts[entry.status] || 0) + 1; });
    if (entries.length) {
      var open = (counts.todo || 0) + (counts.doing || 0);
      var finished = (counts.done || 0) + (counts.worked || 0);
      var briefText;
      if (open > 0 && finished > 0) briefText = '지금 챙길 일 ' + open + '건 · 완료 ' + finished + '건이에요';
      else if (open > 0) briefText = '지금 챙길 일 ' + open + '건이 있어요';
      else briefText = '최근 완료 ' + finished + '건 · 대기 없음';
      seqRef.n += 1;
      entries.push({ status: 'brief', text: briefText, at: '', ts: 0, seq: 999999 + seqRef.n, feedAt: '', kind: 'brief' });
      counts.brief = 1;
    }
    var lastAt = '';
    var lastMs = 0;
    var remember = function (iso) {
      if (!iso) return;
      var ms = Date.parse(iso);
      if (isNaN(ms)) return;
      if (!lastMs || ms > lastMs) { lastMs = ms; lastAt = iso; }
    };
    feedEntries.forEach(function (entry) { remember(entry.feedAt); });
    if (memberId === 'pickle' && window.AI_OFFICE_STATUS && window.AI_OFFICE_STATUS.updatedAt) {
      var updated = String(window.AI_OFFICE_STATUS.updatedAt).replace(' ', 'T');
      if (updated.length === 16) updated += ':00';
      remember(updated + '+09:00');
    }
    return { entries: entries, counts: counts, total: entries.length, lastAt: lastAt };
  }

  function boardTopEntries(entries) {
    var sorted = entries.slice().sort(boardEntryCompare);
    var out = [];
    var i;
    var first = null;
    for (i = 0; i < sorted.length; i += 1) {
      if (sorted[i].status === 'doing') { first = sorted[i]; break; }
    }
    if (!first) {
      for (i = 0; i < sorted.length; i += 1) {
        if (sorted[i].status === 'todo') { first = sorted[i]; break; }
      }
    }
    if (first) out.push(first);
    if (out.length < 2) {
      for (i = 0; i < sorted.length; i += 1) {
        if (sorted[i].status === 'brief' && out.indexOf(sorted[i]) < 0) { out.push(sorted[i]); break; }
      }
    }
    for (i = 0; i < sorted.length && out.length < 2; i += 1) {
      if (out.indexOf(sorted[i]) < 0) out.push(sorted[i]);
    }
    return out;
  }

  function boardAdvisorInfo() {
    var items = state.team2Feed || [];
    var comments = 0;
    var failed = 0;
    var seen = {};
    items.forEach(function (item) {
      var key = item.meeting_id || item.id;
      if (item.advisor_comment && !seen['c' + key]) { seen['c' + key] = 1; comments += 1; }
      if (item.auto_handoff_status === 'completed_advisor_failed' || item.auto_handoff_status === 'handed_off_without_advisor') {
        if (!seen['f' + key]) { seen['f' + key] = 1; failed += 1; }
      }
    });
    var synced = Boolean(state.lastSync || state.team2LastSync);
    if (!synced) return { text: '확인 중', tone: 'idle' };
    if (failed && !comments) return { text: '호출 실패', tone: 'warn' };
    if (comments) return { text: '의견 ' + comments + '건', tone: 'on' };
    if (!state.capabilities.chatgpt) return { text: '미연결', tone: 'idle' };
    return { text: '대기 중', tone: 'on' };
  }

  function renderBoardAdvisor() {
    var badge = $('board-advisor-badge');
    if (!badge) return;
    var info = boardAdvisorInfo();
    badge.innerHTML = '🎓 ChatGPT 고문(2팀) <b class="advisor-state ' + info.tone + '">' + escapeHtml(info.text) + '</b>';
  }

  function boardCatHtml(member, summary) {
    var parts = [];
    if (!summary.total) {
      parts.push('<div class="cat-bubble empty" data-member="' + escapeHtml(member.id) + '"><span class="cat-empty-text">아직 보고가 없어요.</span></div>');
    } else {
      parts.push('<div class="cat-bubble" data-member="' + escapeHtml(member.id) + '">');
      parts.push('<div class="cat-counts"><span class="count-total" title="총 보고 ' + summary.total + '건">' + summary.total + '</span><span class="count-dots">');
      var shown = 0;
      BOARD_BADGE_ORDER.forEach(function (statusKey) {
        if (shown >= 4) return;
        var count = summary.counts[statusKey] || 0;
        if (!count) return;
        shown += 1;
        parts.push('<span class="count-dot" data-status="' + statusKey + '" title="' + escapeHtml(BOARD_STATUS[statusKey].label) + ' ' + count + '"><i style="--dot:' + BOARD_STATUS[statusKey].color + '"></i>' + count + '</span>');
      });
      parts.push('</span></div>');
      parts.push('<div class="cat-items">');
      boardTopEntries(summary.entries).forEach(function (entry) {
        parts.push('<div class="cat-item" data-status="' + entry.status + '"><i class="cat-dot" style="--dot:' + BOARD_STATUS[entry.status].color + '"></i><span>' + escapeHtml(shortLine(entry.text, 42)) + '</span></div>');
      });
      parts.push('</div>');
      parts.push('<p class="cat-last">' + (summary.lastAt ? '마지막 보고 ' + escapeHtml(boardTimeText(summary.lastAt)) : '아직 보고가 없어요.') + '</p>');
      parts.push('<button type="button" class="cat-view-btn" data-board-view="' + escapeHtml(member.id) + '">모두 보기</button>');
      parts.push('</div>');
    }
    parts.push('<div class="cat-figure cat-' + escapeHtml(member.cat) + '" aria-hidden="true">' + catSvg(member.cat) + '</div>');
    parts.push('<div class="cat-plate"><b>' + escapeHtml(member.name) + '</b><span class="cat-tag">' + escapeHtml(member.tag) + '</span></div>');
    parts.push('<div class="cat-role">' + escapeHtml(member.role) + '</div>');
    return '<div class="cat-col cat-' + escapeHtml(member.cat) + '" data-member="' + escapeHtml(member.id) + '" data-team="' + member.team + '">' + parts.join('') + '</div>';
  }

  function renderOfficeBoard() {
    var root = $('office-cats');
    if (!root) return;
    var html = '';
    OFFICE_MEMBERS.forEach(function (member) {
      html += boardCatHtml(member, collectBoardEntries(member.id));
    });
    root.innerHTML = html;
    renderBoardAdvisor();
  }

  function openBoardDetail(memberId) {
    var member = boardMember(memberId);
    if (!member) return;
    var summary = collectBoardEntries(memberId);
    boardState.detailMember = memberId;
    var title = $('board-detail-title');
    if (title) title.textContent = member.name + ' (' + member.tag + ') · ' + member.role;
    var sub = $('board-detail-sub');
    if (sub) sub.textContent = '총 ' + summary.total + '건 · ' + (summary.lastAt ? ('마지막 보고 ' + boardTimeText(summary.lastAt)) : '아직 보고가 없어요.');
    var list = $('board-detail-list');
    if (list) {
      list.textContent = '';
      var sorted = summary.entries.slice().sort(boardEntryCompare);
      if (!sorted.length) {
        list.appendChild(el('p', 'empty', '아직 보고가 없어요.'));
      } else {
        sorted.forEach(function (entry) {
          var row = el('div', 'board-detail-row');
          var dot = el('i', 'board-detail-dot');
          dot.style.background = BOARD_STATUS[entry.status].color;
          row.appendChild(dot);
          var body = el('div', 'board-detail-body');
          body.appendChild(el('p', 'board-detail-text', entry.text));
          var bits = [BOARD_STATUS[entry.status].label];
          if (entry.at) {
            var timeText = boardTimeText(entry.at);
            if (timeText) bits.push(timeText);
          }
          if (entry.stamp) bits.push(entry.stamp);
          body.appendChild(el('p', 'board-detail-meta', bits.join(' · ')));
          row.appendChild(body);
          list.appendChild(row);
        });
      }
    }
    var tabBtn = $('board-detail-tab');
    if (tabBtn) {
      tabBtn.textContent = member.tabLabel + ' 탭으로 이동 →';
      tabBtn.setAttribute('data-board-tab', member.tab);
    }
    var modal = $('board-detail-modal');
    if (modal) modal.classList.remove('hidden');
  }

  function closeBoardDetail() {
    var modal = $('board-detail-modal');
    if (modal) modal.classList.add('hidden');
    boardState.detailMember = null;
  }

  function openBoardSettings() {
    var list = $('board-settings-list');
    if (!list) return;
    list.textContent = '';
    var teams = [
      { key: 1, title: '1팀 · 실행 · 자문' },
      { key: 2, title: '2팀 · 기획 · 검증 · 브랜드' }
    ];
    teams.forEach(function (team) {
      var group = el('div', 'board-settings-group');
      group.appendChild(el('p', 'board-settings-heading', team.title));
      OFFICE_MEMBERS.filter(function (member) { return member.team === team.key; }).forEach(function (member) {
        var row = el('div', 'board-settings-row');
        row.appendChild(el('span', 'board-settings-icon', member.icon));
        var info = el('div', 'board-settings-info');
        info.appendChild(el('p', 'board-settings-name', member.name + ' · ' + member.tag));
        info.appendChild(el('p', 'board-settings-role', member.role));
        row.appendChild(info);
        if (member.id === 'gemini') {
          var on = Boolean(state.capabilities.gemini);
          row.appendChild(el('span', 'board-settings-state' + (on ? '' : ' off'), on ? '연결됨' : '미연결'));
        } else if (member.team === 1) {
          row.appendChild(el('span', 'board-settings-state', '가동 중'));
        } else {
          row.appendChild(el('span', 'board-settings-state', '2팀'));
        }
        var go = el('button', 'board-settings-go', '탭 열기');
        go.type = 'button';
        go.setAttribute('data-board-tab', member.tab);
        row.appendChild(go);
        group.appendChild(row);
      });
      list.appendChild(group);
    });
    var advGroup = el('div', 'board-settings-group');
    advGroup.appendChild(el('p', 'board-settings-heading', '고문 · 2팀'));
    var advRow = el('div', 'board-settings-row');
    advRow.appendChild(el('span', 'board-settings-icon', '🎓'));
    var advInfo = el('div', 'board-settings-info');
    advInfo.appendChild(el('p', 'board-settings-name', 'ChatGPT 고문 (2팀)'));
    advInfo.appendChild(el('p', 'board-settings-role', '아이디어 확장 · 카피 · 리스크 보완 코멘트'));
    advRow.appendChild(advInfo);
    var advisor = boardAdvisorInfo();
    advRow.appendChild(el('span', 'board-settings-state' + (advisor.tone === 'on' ? '' : (advisor.tone === 'warn' ? ' warn' : ' off')), advisor.text));
    advGroup.appendChild(advRow);
    list.appendChild(advGroup);
    var modal = $('board-settings-modal');
    if (modal) modal.classList.remove('hidden');
  }

  function closeBoardSettings() {
    var modal = $('board-settings-modal');
    if (modal) modal.classList.add('hidden');
  }

  function scrollWorkspaceIntoView() {
    var ws = $('workspace');
    if (ws && ws.scrollIntoView) {
      try { ws.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (err) { /* ignore */ }
    }
  }

  function bindOfficeBoardEvents() {
    var themeBtn = $('theme-btn');
    if (themeBtn) {
      themeBtn.addEventListener('click', function (event) {
        if (event && event.stopPropagation) event.stopPropagation();
        toggleThemeMenu();
      });
    }
    document.querySelectorAll('#theme-menu .theme-option').forEach(function (button) {
      button.addEventListener('click', function (event) {
        if (event && event.stopPropagation) event.stopPropagation();
        applyOfficeTheme(button.getAttribute('data-theme'));
        toggleThemeMenu(false);
      });
    });
    var locBtn = $('sky-loc-btn');
    if (locBtn) {
      locBtn.addEventListener('click', function (event) {
        if (event && event.stopPropagation) event.stopPropagation();
        toggleLocationMenu();
      });
    }
    document.querySelectorAll('#sky-loc-menu .sky-loc-option').forEach(function (button) {
      button.addEventListener('click', function (event) {
        if (event && event.stopPropagation) event.stopPropagation();
        setWeatherPlace(button.getAttribute('data-place'));
      });
    });
    var refreshBtn = $('sky-refresh');
    if (refreshBtn) refreshBtn.addEventListener('click', refreshSky);

    var board = $('office-board');
    if (board) {
      board.addEventListener('click', function (event) {
        var node = event.target;
        while (node && node !== board) {
          if (node.getAttribute) {
            var view = node.getAttribute('data-board-view');
            if (view) { openBoardDetail(view); return; }
            var tab = node.getAttribute('data-board-tab');
            if (tab) { closeBoardDetail(); closeBoardSettings(); switchTab(tab); scrollWorkspaceIntoView(); return; }
          }
          node = node.parentNode;
        }
      });
    }
    var settingsBtn = $('board-settings-btn');
    if (settingsBtn) settingsBtn.addEventListener('click', openBoardSettings);
    var settingsClose = $('board-settings-close');
    if (settingsClose) settingsClose.addEventListener('click', closeBoardSettings);
    var settingsModal = $('board-settings-modal');
    if (settingsModal) {
      settingsModal.addEventListener('click', function (event) {
        if (event.target === settingsModal) { closeBoardSettings(); return; }
        var node = event.target;
        while (node && node !== settingsModal) {
          if (node.getAttribute && node.getAttribute('data-board-tab')) {
            var tab = node.getAttribute('data-board-tab');
            closeBoardSettings();
            closeBoardDetail();
            switchTab(tab);
            scrollWorkspaceIntoView();
            return;
          }
          node = node.parentNode;
        }
      });
    }
    var detailClose = $('board-detail-close');
    if (detailClose) detailClose.addEventListener('click', closeBoardDetail);
    var detailTab = $('board-detail-tab');
    if (detailTab) {
      detailTab.addEventListener('click', function () {
        var tab = detailTab.getAttribute('data-board-tab');
        closeBoardDetail();
        if (tab) { switchTab(tab); scrollWorkspaceIntoView(); }
      });
    }
    var detailModal = $('board-detail-modal');
    if (detailModal) {
      detailModal.addEventListener('click', function (event) {
        if (event.target === detailModal) closeBoardDetail();
      });
    }
    document.addEventListener('click', function (event) {
      var menu = $('theme-menu');
      var locMenu = $('sky-loc-menu');
      if (!menu || !locMenu) return;
      var node = event.target;
      var inside = false;
      while (node) {
        if (node === menu || node === locMenu || node.id === 'theme-btn' || node.id === 'sky-loc-btn') { inside = true; break; }
        node = node.parentNode;
      }
      if (!inside) closeSkyMenus();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      var menu = $('theme-menu');
      var locMenu = $('sky-loc-menu');
      if ((menu && !menu.classList.contains('hidden')) || (locMenu && !locMenu.classList.contains('hidden'))) {
        closeSkyMenus();
        return;
      }
      var detail = $('board-detail-modal');
      if (detail && !detail.classList.contains('hidden')) { closeBoardDetail(); return; }
      var settings = $('board-settings-modal');
      if (settings && !settings.classList.contains('hidden')) { closeBoardSettings(); }
    });
  }

  // ───────────────────────────────────────────────────── 폴링

  function startPolling() {
    stopPolling();
    state.timers.push(window.setInterval(function () {
      if (document.hidden || !state.session) return;
      if (state.tab === 'office') loadReplies();
    }, POLL_MS.office));
    state.timers.push(window.setInterval(function () {
      if (document.hidden || !state.session) return;
      if (state.tab === 'room') loadFeed();
    }, POLL_MS.room));
    state.timers.push(window.setInterval(function () {
      if (document.hidden || !state.session) return;
      if (isAgentTab(state.tab)) loadTeam2Feed();
    }, POLL_MS.team2));
    state.timers.push(window.setInterval(function () {
      if (document.hidden || !state.session) return;
      if (state.tab === 'status') loadLiveStatus();
    }, POLL_MS.room));
    // 오피스 보드(고양이 6명 말풍선)는 어느 탭에 있든 60초마다 최신 릴레이 피드로 맞춥니다.
    state.timers.push(window.setInterval(function () {
      if (document.hidden || !state.session) return;
      loadFeed();
      loadTeam2Feed();
    }, 60000));
  }

  function stopPolling() {
    state.timers.forEach(function (timer) { window.clearInterval(timer); });
    state.timers = [];
  }

  // ───────────────────────────────────────────────────── 입력창

  function autoGrow(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 108) + 'px';
  }

  // ───────────────────────────────────────────────────── 이벤트 연결

  function bindEvents() {
    $('logout-btn').addEventListener('click', logout);
    bindOfficeBoardEvents();

    document.querySelectorAll('.tab').forEach(function (button) {
      button.addEventListener('click', function () { switchTab(button.getAttribute('data-tab')); });
    });

    // 현황판 안의 최신화 요청 버튼·실시간 현황 카드(동적 생성)는 위임으로 처리합니다.
    $('tab-status').addEventListener('click', function (event) {
      var node = event.target;
      while (node && node !== this) {
        if (node.getAttribute) {
          if (node.getAttribute('data-prompt') !== null) {
            fillOfficePrompt(node.getAttribute('data-prompt'));
            return;
          }
          if (node.getAttribute('data-status-teams-refresh') !== null) {
            loadLiveStatus({ manual: true });
            return;
          }
          var jump = node.getAttribute('data-jump-tab');
          if (jump) { switchTab(jump); return; }
        }
        node = node.parentNode;
      }
    });

    document.querySelectorAll('#target-picker .pill').forEach(function (button) {
      button.addEventListener('click', function () {
        var target = button.getAttribute('data-target');
        if (!targetEnabled(target)) return;
        state.target = target;
        storage.set(KEYS.target, state.target);
        renderTarget();
      });
    });

    $('office-send').addEventListener('click', sendFromOffice);
    $('office-input').addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendFromOffice();
      }
    });
    $('office-refresh').addEventListener('click', function () { loadReplies({ manual: true }); });

    document.querySelectorAll('#mode-toggle .mode').forEach(function (button) {
      button.addEventListener('click', function () {
        state.mode = button.getAttribute('data-mode') === 'meeting' ? 'meeting' : 'single';
        storage.set(KEYS.mode, state.mode);
        renderComposer();
      });
    });

    document.querySelectorAll('#turns-picker .pill').forEach(function (button) {
      button.addEventListener('click', function () {
        var turns = Number(button.getAttribute('data-turns'));
        if (TURN_CHOICES.indexOf(turns) < 0) return;
        state.turns = turns;
        storage.set(KEYS.turns, String(turns));
        renderComposer();
      });
    });

    document.querySelectorAll('#participants-picker .chip').forEach(function (button) {
      button.addEventListener('click', function () {
        toggleParticipant(button.getAttribute('data-participant'));
      });
    });

    $('room-send').addEventListener('click', sendFromRoom);
    $('room-input').addEventListener('input', function (event) { autoGrow(event.target); });
    $('room-input').addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendFromRoom();
      }
    });

    $('room-clear').addEventListener('click', clearChat);
    $('room-undo-btn').addEventListener('click', undoClear);

    // 2팀(키링·브이·닷츠) 분리 탭 — 각 탭 호출 폼·새로고침·패널 위임 클릭
    TEAM2_TARGETS.forEach(function (meta) {
      var sendBtn = $(meta.id + '-send');
      if (sendBtn) sendBtn.addEventListener('click', function () { sendTeam2Agent(meta.id); });
      var refreshBtn = $(meta.id + '-refresh');
      if (refreshBtn) refreshBtn.addEventListener('click', function () { loadTeam2Feed({ manual: true }); });
      var autoToggle = $(meta.id + '-auto');
      if (autoToggle) {
        autoToggle.addEventListener('change', function () {
          state.team2Auto = Boolean(autoToggle.checked);
          storage.set(KEYS.team2Auto, state.team2Auto ? '1' : '0');
          renderTeam2AutoToggles();
        });
      }
      var messageInput = $(meta.id + '-message');
      if (messageInput) {
        messageInput.addEventListener('keydown', function (event) {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
            event.preventDefault();
            sendTeam2Agent(meta.id);
          }
        });
      }
      var panel = $('tab-' + meta.id);
      if (panel) {
        panel.addEventListener('click', function (event) {
          var node = event.target;
          while (node && node !== panel) {
            if (node.getAttribute && node.tagName === 'BUTTON') {
              var link = node.getAttribute('data-copy-team2-link');
              var prompt = node.getAttribute('data-copy-team2-prompt');
              var label = node.getAttribute('data-team2-label') || '';
              if (link !== null && link !== undefined) {
                copyText(link).then(function () {
                  toast('🔗 ' + label + '용 전용 답장 링크를 복사했어요');
                }).catch(function () { toast('링크가 아직 준비되지 않았어요'); });
                return;
              }
              if (prompt !== null && prompt !== undefined) {
                copyText(prompt).then(function () {
                  toast('📋 ' + label + '용 프롬프트+링크를 복사했어요');
                }).catch(function () { toast('복사하지 못했어요'); });
                return;
              }
              if (node.getAttribute('data-continue-team2-meeting')) {
                continueTeam2(node.getAttribute('data-continue-team2-meeting'), node);
                return;
              }
              if (node.getAttribute('data-handoff-to-team1')) {
                handoffTeam2ToTeam1(node.getAttribute('data-handoff-to-team1'), node);
                return;
              }
              if (node.getAttribute('data-advisor-comment')) {
                requestAdvisorComment(node.getAttribute('data-advisor-comment'), node);
                return;
              }
              if (node.getAttribute('data-forward-team2-meeting')) {
                var forwardFrom = node.getAttribute('data-forward-from') || meta.id;
                var forwardTo = node.getAttribute('data-forward-to') || team2PeerMeta(forwardFrom).id;
                forwardTeam2ToPeer(node.getAttribute('data-forward-team2-meeting'), forwardFrom, forwardTo, node);
                return;
              }
              var jump = node.getAttribute('data-jump-tab');
              if (jump) { switchTab(jump); return; }
            }
            node = node.parentNode;
          }
        });
      }
    });

    // 1팀 → 키링·브이·닷츠 이관 대상 선택 모달
    $('handoff-modal-close').addEventListener('click', closeHandoffModal);
    $('handoff-modal').addEventListener('click', function (event) {
      if (event.target === this) closeHandoffModal();
    });
    document.querySelectorAll('#handoff-modal .handoff-choice').forEach(function (button) {
      button.addEventListener('click', function () {
        chooseHandoff(button.getAttribute('data-handoff-choice'));
      });
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && handoffModalOpen()) closeHandoffModal();
    });

    // 2팀 전용 답장 미니뷰
    bindTeam2Reply();

    // 채팅방의 '+4턴 이어하기' · '📥 넘기기' · 이동 버튼은 렌더링 때 동적으로 생기므로 위임으로 처리합니다.
    $('chat-list').addEventListener('click', function (event) {
      var node = event.target;
      while (node && node !== this) {
        if (node.getAttribute) {
          if (node.getAttribute('data-continue-meeting')) {
            continueMeeting(node.getAttribute('data-continue-meeting'), node);
            return;
          }
          if (node.getAttribute('data-handoff-to-team2-meeting')) {
            openHandoffModal({ meeting_id: node.getAttribute('data-handoff-to-team2-meeting') });
            return;
          }
          if (node.getAttribute('data-handoff-to-team2-item')) {
            openHandoffModal({ item_id: node.getAttribute('data-handoff-to-team2-item') });
            return;
          }
          var jump2 = node.getAttribute('data-jump-tab');
          if (jump2) { switchTab(jump2); return; }
        }
        node = node.parentNode;
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden || !state.session) return;
      if (state.tab === 'office') loadReplies();
      else if (state.tab === 'room') loadFeed();
      else if (state.tab === 'status') loadLiveStatus();
      else if (isAgentTab(state.tab)) loadTeam2Feed();
    });
  }

  // ───────────────────────────────────────────────────── 부트

  function boot() {
    applyOfficeTheme(getOfficeTheme(), { silent: true });
    bindEvents();
    renderTeam2AutoToggles();
    // ?team2_token=... 이면 Google 로그인 없이 전용 답장 미니뷰를 바로 엽니다.
    var team2Token = getTeam2TokenFromUrl();
    if (team2Token) {
      showReplyView(team2Token);
      return;
    }
    state.session = loadSession();
    if (state.session) {
      enterApp();
    } else {
      showLogin('');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
