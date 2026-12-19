/**
 * AI 비서실 대시보드 (GitHub Pages)
 * - Google 로그인 → 24시간 세션 토큰(sessionStorage)
 * - 비서실 지시: 대상(피클/메타 뮤즈) 선택 → 1회 질문 → 25초 폴링 → 화면에 뜨면 즉시 ack
 * - 에이전트 채팅방: 28초마다 feed 동기화, 말풍선 대화, 정리·되돌리기, 1회/자동 회의 토글
 * - 끝난 자동 회의(최신 턴 done · turns_left 0 · pending 없음)에는 '+4턴 이어하기' 버튼
 *   → POST /api/agent-chat/continue { meeting_id, extra_turns: 4 } 후 feed 갱신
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
    target: 'ai_office_target'
  };

  var POLL_MS = { office: 25000, room: 28000 };
  var TURN_CHOICES = [4, 6, 8, 20];
  var CONTINUE_EXTRA_TURNS = 4;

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
    busy: false,
    lastSync: null,
    forceScroll: false,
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

  function sourceName(source) {
    return source === 'pickle' ? '피클AI' : '메타 뮤즈';
  }

  function speakerClass(source) {
    return source === 'pickle' ? 'pickle' : 'muse';
  }

  function toast(message) {
    var node = $('toast');
    node.textContent = message;
    node.classList.remove('hidden');
    if (state.toastTimer) window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () { node.classList.add('hidden'); }, 3200);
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
    renderTarget();
    renderComposer();
    switchTab(state.tab);
    startPolling();
    if (!RELAY_BASE) toast('config.js 의 RELAY_BASE_URL 을 넣어 주세요.');
  }

  function restoreSettings() {
    var savedTarget = storage.get(KEYS.target);
    if (savedTarget === 'pickle' || savedTarget === 'muse') state.target = savedTarget;
    var savedMode = storage.get(KEYS.mode);
    if (savedMode === 'meeting' || savedMode === 'single') state.mode = savedMode;
    var savedTurns = parseInt(storage.get(KEYS.turns) || '', 10);
    if (TURN_CHOICES.indexOf(savedTurns) >= 0) state.turns = savedTurns;
    var savedTab = storage.get(KEYS.tab);
    if (savedTab === 'office' || savedTab === 'room') state.tab = savedTab;
    var cleared = storage.get(KEYS.clearedAt);
    if (cleared) state.clearedAt = cleared;
  }

  function logout() {
    clearSession();
    stopPolling();
    state.feed = [];
    state.replies = [];
    showLogin('로그아웃했어요.');
  }

  // ───────────────────────────────────────────────────── 탭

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
    if (tab === 'office') loadReplies();
    else { renderFeed(); loadFeed(); }
  }

  // ───────────────────────────────────────────── 탭 1: 비서실 지시

  function renderTarget() {
    var buttons = document.querySelectorAll('#target-picker .pill');
    for (var i = 0; i < buttons.length; i += 1) {
      buttons[i].classList.toggle('active', buttons[i].getAttribute('data-target') === state.target);
    }
    $('office-hint').textContent = state.target === 'pickle'
      ? '1회 질문 · 답장은 25초마다 확인해요'
      : '메타 뮤즈는 60초마다 확인해요 · 답장은 25초마다 화면에 떠요';
    $('office-input').placeholder = state.target === 'pickle'
      ? '피클에게 한 번만 물어볼 내용을 적어 주세요.'
      : '메타 뮤즈에게 기획·카피를 한 번만 부탁해 보세요.';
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
    var isPickle = item.source === 'pickle';
    var card = el('article', 'reply-card ' + (isPickle ? 'source-pickle' : 'source-muse'));

    var top = el('div', 'reply-top');
    top.appendChild(el('span', 'reply-who', isPickle ? '🧩 피클' : '🎨 메타 뮤즈'));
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

    api('/api/muse-chat/send', {
      method: 'POST',
      body: { message: text, target: state.target, meeting_turns: 1 }
    }).then(function () {
      input.value = '';
      markOnline();
      toast(state.target === 'pickle'
        ? '피클에게 보냈어요 · 25초 안에 답장을 확인해요'
        : '메타 뮤즈에게 보냈어요 · 60초마다 확인해요');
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
      state.feed = (data && data.items) || [];
      state.lastSync = new Date();
      renderFeed();
      updateRoomStatus(data && data.signal);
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

    visible.forEach(function (item) {
      appendFeedItem(list, item);
      if (continueAfterId && item.id === continueAfterId) appendContinueRow(list, continueId);
    });

    if (stick) list.scrollTop = list.scrollHeight;
    else list.scrollTop = previousTop;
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
      var speaker = el('div', 'speaker ' + kind);
      speaker.appendChild(el('span', 'avatar', kind === 'pickle' ? '🧩' : '🎨'));
      speaker.appendChild(el('span', '', kind === 'pickle' ? '피클' : '메타 뮤즈'));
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
        line.textContent = '회의 ' + last.turn_index + '/' + last.max_turns + ' 진행 중 · 다음 답변을 기다려요';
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

    var hint = $('composer-hint');
    var input = $('room-input');
    if (state.mode === 'meeting') {
      hint.textContent = state.turns + '턴 회의를 시작해요 · 메타 뮤즈(기획) → 피클(실행) 순서로 번갈아 답해요';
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

    state.busy = true;
    var button = $('room-send');
    button.disabled = true;

    api('/api/muse-chat/send', {
      method: 'POST',
      body: { message: text, meeting_turns: turns, target: 'pickle' }
    }).then(function () {
      input.value = '';
      autoGrow(input);
      markOnline();
      state.forceScroll = true;
      toast(isMeeting
        ? turns + '턴 회의를 시작했어요 · 차례대로 답해요'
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

    document.querySelectorAll('.tab').forEach(function (button) {
      button.addEventListener('click', function () { switchTab(button.getAttribute('data-tab')); });
    });

    document.querySelectorAll('#target-picker .pill').forEach(function (button) {
      button.addEventListener('click', function () {
        state.target = button.getAttribute('data-target');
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

    // 끝난 회의의 '+4턴 이어하기' 버튼은 렌더링 때 동적으로 생기므로 위임으로 처리합니다.
    $('chat-list').addEventListener('click', function (event) {
      var node = event.target;
      while (node && node !== this) {
        if (node.getAttribute && node.getAttribute('data-continue-meeting')) {
          continueMeeting(node.getAttribute('data-continue-meeting'), node);
          return;
        }
        node = node.parentNode;
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden || !state.session) return;
      if (state.tab === 'office') loadReplies();
      else loadFeed();
    });
  }

  // ───────────────────────────────────────────────────── 부트

  function boot() {
    bindEvents();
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
