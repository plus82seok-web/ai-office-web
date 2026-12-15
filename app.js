/* ============================================================
   AI 비서실 — app.js
   비밀값 없음. 세션 토큰은 sessionStorage 에만 저장한다.
   ============================================================ */
(function () {
  'use strict';

  /* ───────────────────────── 설정 ───────────────────────── */
  var CFG = window.AI_OFFICE_CONFIG || {};
  var BASE = String(CFG.RELAY_BASE_URL || '').replace(/\/+$/, '');
  var CLIENT_ID = CFG.GOOGLE_CLIENT_ID || '';
  var REPLY_MS = Number(CFG.REPLY_POLL_MS || 25000);
  var FEED_MS = Number(CFG.FEED_POLL_MS || 28000);
  var DEFAULT_TURNS = Number(CFG.DEFAULT_MEETING_TURNS || 4);

  var K = {
    session: 'aiOffice.session.v1',
    tab: 'aiOffice.tab.v1',
    target: 'aiOffice.officeTarget.v1',
    mode: 'aiOffice.roomMode.v1',
    turns: 'aiOffice.roomTurns.v1',
    tidy: 'aiOffice.roomTidyAt.v1'
  };

  var SPEAKERS = {
    me:     { name: '나',        avatar: '나', cls: 'me' },
    pickle: { name: '피클 AI',   avatar: '피', cls: 'pickle' },
    muse:   { name: '메타 뮤즈', avatar: '뮤', cls: 'muse' },
    web:    { name: '웹 에이전트', avatar: '웹', cls: 'web' },
    bot:    { name: '비서실',    avatar: '·', cls: 'bot' }
  };

  var TARGETS = [
    { value: 'muse',   label: '✨ 메타 뮤즈', who: '메타 뮤즈' },
    { value: 'pickle', label: '🥒 피클 AI',   who: '피클 AI' },
    { value: 'web',    label: '🌐 웹',        who: '웹 에이전트' }
  ];

  var MODE_HINT = {
    1: '💬 한 번만 묻고 답을 받아요.',
    4: '🤝 4턴 회의 · 뮤즈 → 피클 → 뮤즈 → 피클 순서로 이어져요.',
    6: '🤝 6턴 회의 · 뮤즈와 피클이 6번 주고받아요.',
    8: '🤝 8턴 회의 · 뮤즈와 피클이 8번 주고받아요.'
  };

  /* ───────────────────────── DOM ───────────────────────── */
  var $ = function (id) { return document.getElementById(id); };
  var els = {
    loginView: $('login-view'), appView: $('app-view'),
    gisHost: $('gis-host'), authMessage: $('auth-message'),
    accountLine: $('account-line'), logoutBtn: $('logout-btn'),
    tabOffice: $('tab-office'), tabRoom: $('tab-room'),
    panelOffice: $('panel-office'), panelRoom: $('panel-room'),
    targetChips: $('target-chips'),
    officeThread: $('office-thread'), officeStatus: $('office-status'),
    officeForm: $('office-form'), officeInput: $('office-input'), officeSend: $('office-send'),
    roomStatus: $('room-status'), roomCount: $('room-count'),
    tidyBtn: $('tidy-btn'), undoBtn: $('undo-btn'),
    roomThread: $('room-thread'),
    roomNotice: $('room-notice'), roomNoticeText: $('room-notice-text'), roomNoticeUndo: $('room-notice-undo'),
    modeToggle: $('mode-toggle'), turnPills: $('turn-pills'),
    roomHint: $('room-hint'), roomForm: $('room-form'), roomInput: $('room-input'), roomSend: $('room-send'),
    toast: $('toast')
  };

  /* ───────────────────────── 상태 ───────────────────────── */
  var state = {
    session: null,
    tab: 'office',
    office: { items: [], target: 'muse', sending: false },
    room: { items: [], mode: 'single', turns: DEFAULT_TURNS, tidyAt: null, sending: false },
    timers: { replies: null, feed: null },
    inflight: { replies: false, feed: false },
    gisReady: false,
    toastTimer: null
  };

  /* ───────────────────────── 작은 도우미 ───────────────────────── */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function ssGet(key, fallback) {
    try {
      var v = sessionStorage.getItem(key);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function ssSet(key, value) {
    try {
      if (value == null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, String(value));
    } catch (e) { /* 저장이 막혀도 동작에는 지장 없음 */ }
  }

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { els.toast.hidden = true; }, 3000);
  }

  function parseTs(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return v > 1e12 ? v : v * 1000;
    var s = String(v).trim();
    if (!s) return null;
    if (/^\d+$/.test(s)) {
      var n = Number(s);
      return n > 1e12 ? n : n * 1000;
    }
    var t = Date.parse(s);
    return isNaN(t) ? null : t;
  }

  function hasExplicitZone(v) {
    return typeof v === 'string' && /(z|[+-]\d{2}:?\d{2})$/i.test(v.trim());
  }

  function clockText(item) {
    var raw = item.repliedAt || item.createdAt;
    if (!hasExplicitZone(raw)) return '';
    var t = parseTs(raw);
    if (t == null) return '';
    try {
      return new Date(t).toLocaleTimeString('ko-KR', {
        hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul'
      });
    } catch (e) { return ''; }
  }

  /* ───────────────────────── 항목 정규화 ───────────────────────── */
  function unwrapItem(data) {
    if (!data || typeof data !== 'object') return {};
    if (data.item && typeof data.item === 'object') return data.item;
    if (data.data && typeof data.data === 'object' && !Array.isArray(data.data)) {
      return data.data.item && typeof data.data.item === 'object' ? data.data.item : data.data;
    }
    return data;
  }

  function normalizeItem(raw) {
    var it = unwrapItem(raw);
    return {
      id: (it.id == null ? '' : String(it.id)),
      message: it.message == null ? '' : String(it.message),
      source: it.source == null ? '' : String(it.source),
      status: it.status == null ? 'pending' : String(it.status),
      reply: it.reply == null ? '' : String(it.reply),
      createdAt: it.created_at || it.createdAt || '',
      repliedAt: it.replied_at || it.repliedAt || '',
      acked: !!it.acked,
      meetingId: it.meeting_id != null ? String(it.meeting_id) : (it.meetingId != null ? String(it.meetingId) : ''),
      topic: it.topic == null ? '' : String(it.topic),
      turnIndex: Number(it.turn_index != null ? it.turn_index : (it.turnIndex || 0)) || 0,
      maxTurns: Number(it.max_turns != null ? it.max_turns : (it.maxTurns || 0)) || 0,
      turnsLeft: Number(it.turns_left != null ? it.turns_left : (it.turnsLeft || 0)) || 0,
      target: it.target == null ? '' : String(it.target),
      turns: Number(it.turns || 0) || 0
    };
  }

  function normalizeList(data) {
    var arr = [];
    if (Array.isArray(data)) arr = data;
    else if (data && Array.isArray(data.items)) arr = data.items;
    else if (data && data.data && Array.isArray(data.data.items)) arr = data.data.items;
    else if (data && data.item) arr = [data.item];
    return arr.map(normalizeItem).filter(function (x) { return x.message || x.reply || x.id; });
  }

  function itemTime(item) {
    var t = parseTs(item.createdAt);
    if (t == null) t = parseTs(item.repliedAt);
    return t;
  }

  function sortItems(list) {
    return list.sort(function (a, b) {
      var ta = itemTime(a), tb = itemTime(b);
      if (ta != null && tb != null && ta !== tb) return ta - tb;
      if (ta == null && tb != null) return -1;
      if (ta != null && tb == null) return 1;
      if (a.meetingId === b.meetingId && a.turnIndex !== b.turnIndex) return a.turnIndex - b.turnIndex;
      return 0;
    });
  }

  function mergeItem(list, incoming) {
    var idx = -1;
    for (var i = 0; i < list.length; i++) {
      if (incoming.id && list[i].id === incoming.id) { idx = i; break; }
    }
    if (idx === -1) {
      list.push(incoming);
      sortItems(list);
      return incoming;
    }
    var prev = list[idx];
    var merged = {};
    Object.keys(prev).forEach(function (k) { merged[k] = prev[k]; });
    Object.keys(incoming).forEach(function (k) {
      var v = incoming[k];
      if (k === 'acked') {
        merged.acked = !!(prev.acked || incoming.acked);
        return;
      }
      if (v === '' || v == null || v === 0) {
        if (merged[k] == null || merged[k] === '') merged[k] = v;
        return;
      }
      merged[k] = v;
    });
    if (!merged.reply && prev.reply) merged.reply = prev.reply;
    if (!merged.status || merged.status === 'pending') {
      if (prev.status === 'done') merged.status = 'done';
    }
    list[idx] = merged;
    sortItems(list);
    return merged;
  }

  /* ───────────────────────── 말풍선 그리기 ───────────────────────── */
  function sourceKey(source) {
    var s = String(source || '').toLowerCase();
    if (s === 'pickle' || s === 'pickle-ai' || s === 'pickle_ai') return 'pickle';
    if (s === 'agent-room' || s === 'agent_room' || s === 'muse' || s === 'agent') return 'muse';
    if (s === 'web' || s === 'web-agent') return 'web';
    return 'bot';
  }

  function targetKey(target) {
    var t = String(target || '').toLowerCase();
    if (t === 'pickle') return 'pickle';
    if (t === 'muse' || t === 'agent-room') return 'muse';
    if (t === 'web') return 'web';
    return '';
  }

  var HEADER_RE = /^\[자동\s*회의\s*(\d+)\s*\/\s*(\d+)\]\s*(?:주제\s*[:：]\s*)?/;

  function stripMeetingHeader(text) {
    var out = String(text || '');
    var m = out.match(HEADER_RE);
    if (m) out = out.slice(m[0].length);
    return out.replace(/^\s+/, '');
  }

  function isMeetingItem(item) {
    return !!(item.meetingId || item.turnIndex > 0 || item.maxTurns > 0 || HEADER_RE.test(item.message));
  }

  function isRelayItem(item) {
    if (!isMeetingItem(item)) return false;
    if (item.turnIndex >= 2) return true;
    return /^직전\s*답변/.test(String(item.message || '').trim());
  }

  // 2턴 이후 중계문을 받는 상대: 홀수 턴 메타 뮤즈, 짝수 턴 피클 AI (agent-room → pickle 교대)
  function relayReceiverKey(item) {
    var k = targetKey(item.target);
    if (k) return k;
    if (item.turnIndex > 0) return item.turnIndex % 2 === 0 ? 'pickle' : 'muse';
    return 'muse';
  }

  function relayBadgeText(item) {
    var n = item.turnIndex, total = item.maxTurns;
    var who = SPEAKERS[relayReceiverKey(item)].name;
    var head = (n > 0 && total > 0) ? '회의 ' + n + '/' + total : '회의';
    var tail = item.status === 'done' ? who + ' 전달 완료' : who + '에게 전달 중';
    return '🤝 ' + head + ' · ' + tail;
  }

  function meetingBadge(item) {
    if (!isMeetingItem(item)) return null;
    var n = item.turnIndex, total = item.maxTurns;
    if (n > 0 && total > 0) return '회의 ' + n + '/' + total;
    return '회의';
  }

  function leftBubble(key, text, item) {
    var sp = SPEAKERS[key] || SPEAKERS.bot;
    var row = el('div', 'row row-left');
    row.appendChild(el('div', 'avatar avatar-' + sp.cls, sp.avatar));

    var col = el('div', 'bubble-col');
    var meta = el('div', 'bubble-meta');
    meta.appendChild(el('span', 'speaker speaker-' + sp.cls, sp.name));
    var badge = meetingBadge(item);
    if (badge) meta.appendChild(el('span', 'meet-badge', badge));
    var t = clockText(item);
    if (t) meta.appendChild(el('span', 'time', t));
    col.appendChild(meta);

    var bubble = el('div', 'bubble bubble-' + sp.cls);
    bubble.textContent = text;
    col.appendChild(bubble);

    row.appendChild(col);
    return row;
  }

  function myBubble(text, item) {
    var row = el('div', 'row row-right');
    var col = el('div', 'bubble-col');
    var meta = el('div', 'bubble-meta');
    var badge = meetingBadge(item);
    if (badge) meta.appendChild(el('span', 'meet-badge', badge));
    var t = clockText(item);
    if (t) meta.appendChild(el('span', 'time', t));
    meta.appendChild(el('span', 'speaker speaker-me', '나'));
    col.appendChild(meta);

    var bubble = el('div', 'bubble bubble-me');
    bubble.textContent = text;
    col.appendChild(bubble);

    row.appendChild(col);
    row.appendChild(el('div', 'avatar avatar-me', '나'));
    return row;
  }

  function relayRow(item) {
    var wrap = el('div', 'relay-row');
    wrap.appendChild(el('span', 'relay-badge', relayBadgeText(item)));
    return wrap;
  }

  function typingRow(key, label) {
    var sp = SPEAKERS[key] || SPEAKERS.bot;
    var row = el('div', 'row row-left');
    row.appendChild(el('div', 'avatar avatar-' + sp.cls, sp.avatar));
    var col = el('div', 'bubble-col');
    col.appendChild(el('div', 'speaker speaker-' + sp.cls, (label || sp.name) + ' 답변 준비 중'));
    var bubble = el('div', 'bubble bubble-' + sp.cls + ' typing-row');
    var dots = el('span', 'typing');
    dots.appendChild(el('span')); dots.appendChild(el('span')); dots.appendChild(el('span'));
    bubble.appendChild(dots);
    col.appendChild(bubble);
    row.appendChild(col);
    return row;
  }

  function emptyState(container, title, body) {
    var box = el('div', 'empty');
    box.appendChild(el('strong', null, title));
    box.appendChild(document.createTextNode(body));
    container.appendChild(box);
  }

  /* ───────────────────────── 렌더 ───────────────────────── */
  function shouldAutoScroll(thread) {
    return thread.scrollHeight - thread.scrollTop - thread.clientHeight < 140;
  }
  function scrollToEnd(thread, force) {
    if (force || shouldAutoScroll(thread)) {
      thread.scrollTop = thread.scrollHeight;
    }
  }

  function renderItems(thread, items, emptyTitle, emptyBody) {
    var stick = shouldAutoScroll(thread);
    thread.textContent = '';

    if (!items.length) {
      emptyState(thread, emptyTitle, emptyBody);
      return;
    }

    var frag = document.createDocumentFragment();
    items.forEach(function (item) {
      if (isRelayItem(item)) {
        frag.appendChild(relayRow(item));
      } else {
        var topicText = item.topic || stripMeetingHeader(item.message);
        if (topicText) frag.appendChild(myBubble(topicText, item));
      }
      var reply = String(item.reply || '').trim();
      if (reply) {
        frag.appendChild(leftBubble(sourceKey(item.source), reply, item));
      }
    });

    var last = items[items.length - 1];
    if (last && last.status === 'pending' && !String(last.reply || '').trim()) {
      var expectKey = isRelayItem(last) ? relayReceiverKey(last) : (targetKey(last.target) || 'muse');
      frag.appendChild(typingRow(expectKey));
    }

    thread.appendChild(frag);
    if (stick) thread.scrollTop = thread.scrollHeight;
  }

  function renderOffice() {
    var items = state.office.items;
    renderItems(els.officeThread, items, '아직 지시한 내용이 없어요.', '대상을 고르고 한 번 물어보면\n답변이 여기에 쌓여요.');
    updateOfficeStatus();

    if (state.tab === 'office' && state.session) ackVisible(items);
  }

  function updateOfficeStatus() {
    var pending = state.office.items.filter(function (i) { return i.status === 'pending'; });
    if (pending.length) {
      els.officeStatus.textContent = '다음 답변을 기다려요 · 25초마다 확인해요';
      els.officeStatus.className = 'status-line is-waiting';
    } else {
      els.officeStatus.textContent = '25초마다 새 답변을 확인해요';
      els.officeStatus.className = 'status-line';
    }
  }

  function visibleRoomItems() {
    var cut = state.room.tidyAt;
    if (!cut) return state.room.items;
    return state.room.items.filter(function (it) {
      var t = parseTs(it.createdAt);
      if (t == null) t = parseTs(it.repliedAt);
      if (t == null) return true;
      return t > cut;
    });
  }

  function renderRoom() {
    var items = visibleRoomItems();
    renderItems(els.roomThread, items, '에이전트 채팅방이 비어 있어요.', '1회 질문 또는 자동 회의로\n첫 이야기를 시작해 보세요.');
    updateRoomStatus(items);
    updateTidyState(items);
  }

  function updateRoomStatus(items) {
    items = items || visibleRoomItems();
    var lastPending = null;
    for (var i = items.length - 1; i >= 0; i--) {
      if (items[i].status === 'pending') { lastPending = items[i]; break; }
    }
    if (lastPending) {
      var txt = '⏳ 다음 답변을 기다려요';
      if (lastPending.meetingId && lastPending.turnIndex && lastPending.maxTurns) {
        txt += ' · 회의 ' + lastPending.turnIndex + '/' + lastPending.maxTurns;
      }
      txt += ' · 28초마다 새 소식을 확인해요';
      els.roomStatus.textContent = txt;
      els.roomStatus.className = 'status-line is-waiting';
      return;
    }
    var meeting = null;
    for (var j = items.length - 1; j >= 0; j--) {
      if (items[j].meetingId) { meeting = items[j]; break; }
    }
    if (meeting && meeting.maxTurns && meeting.turnIndex >= meeting.maxTurns) {
      els.roomStatus.textContent = '✅ 회의 ' + meeting.turnIndex + '/' + meeting.maxTurns + ' 마무리 · 새 주제를 보내 보세요';
      els.roomStatus.className = 'status-line is-done';
      return;
    }
    if (items.length) {
      els.roomStatus.textContent = '답변이 도착했어요 · 28초마다 새 소식을 확인해요';
      els.roomStatus.className = 'status-line';
      return;
    }
    els.roomStatus.textContent = '새 주제를 보내면 여기에서 이어집니다';
    els.roomStatus.className = 'status-line';
  }

  function updateTidyState(items) {
    var count = items ? items.length : visibleRoomItems().length;
    var meetings = {};
    var mc = 0;
    (items || visibleRoomItems()).forEach(function (it) {
      if (it.meetingId && !meetings[it.meetingId]) { meetings[it.meetingId] = 1; mc++; }
    });
    els.roomCount.textContent = mc > 0 ? ('메시지 ' + count + '개 · 회의 ' + mc + '개') : ('메시지 ' + count + '개');

    var hasHidden = state.room.tidyAt != null;
    els.undoBtn.disabled = !hasHidden;
    els.tidyBtn.disabled = count === 0 && !hasHidden;
    els.roomNotice.hidden = !hasHidden;
    if (hasHidden) {
      els.roomNoticeText.textContent = '화면에서만 정리했어요 · 서버 기록은 그대로예요';
    }
  }

  /* ───────────────────────── 세션 ───────────────────────── */
  function loadSession() {
    var raw = ssGet(K.session, null);
    if (!raw) return null;
    try {
      var s = JSON.parse(raw);
      if (!s || !s.token) return null;
      var exp = parseTs(s.expiresAt);
      if (exp != null && exp < Date.now()) return null;
      return { token: String(s.token), email: s.email || '', expiresAt: s.expiresAt || '' };
    } catch (e) { return null; }
  }

  function saveSession(s) {
    state.session = s;
    ssSet(K.session, JSON.stringify(s));
  }

  function clearSession() {
    state.session = null;
    ssSet(K.session, null);
    state.office.items = [];
    state.room.items = [];
    try {
      if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
    } catch (e) { /* 무시 */ }
  }

  function handleUnauthorized() {
    var had = !!state.session;
    stopPolling();
    clearSession();
    // 동시에 여러 요청이 401 을 받아도 안내 문구가 덮어써지지 않게
    if (!had && !els.loginView.hidden) return;
    els.officeThread.textContent = '';
    els.roomThread.textContent = '';
    showLogin(had ? '세션이 만료됐어요. 다시 로그인해 주세요.' : '로그인이 필요해요.');
  }

  /* ───────────────────────── API ───────────────────────── */
  function apiFetch(path, options) {
    options = options || {};
    var headers = {};
    Object.keys(options.headers || {}).forEach(function (k) { headers[k] = options.headers[k]; });
    if (state.session && state.session.token) headers['Authorization'] = 'Bearer ' + state.session.token;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

    var init = {
      method: options.method || 'GET',
      headers: headers,
      cache: 'no-store'
    };
    if (options.body) init.body = options.body;

    return fetch(BASE + path, init).then(function (res) {
      if (res.status === 401) {
        var err = new Error('unauthorized');
        err.code = 401;
        handleUnauthorized();
        throw err;
      }
      return res;
    });
  }

  function readJson(res) {
    return res.text().then(function (txt) {
      if (!txt) return {};
      try { return JSON.parse(txt); } catch (e) { return {}; }
    });
  }

  function postSend(payload) {
    return apiFetch('/api/muse-chat/send', {
      method: 'POST',
      body: JSON.stringify(payload)
    }).then(function (res) {
      return readJson(res).then(function (data) {
        if (!res.ok) {
          var err = new Error('send-failed');
          err.status = res.status;
          err.detail = (data && (data.detail || data.error || data.message)) || '';
          throw err;
        }
        return normalizeItem(data.item != null ? data.item : data);
      });
    });
  }

  function fetchReplies() {
    return apiFetch('/api/muse-chat/replies').then(function (res) {
      return readJson(res).then(function (data) {
        if (!res.ok) throw new Error('replies-' + res.status);
        return normalizeList(data);
      });
    });
  }

  function ackItems(items) {
    if (!items.length || !state.session) return Promise.resolve();
    var ids = items.map(function (i) { return i.id; }).filter(Boolean);
    if (!ids.length) return Promise.resolve();
    var payload = ids.length === 1 ? { id: ids[0] } : { ids: ids };
    return apiFetch('/api/muse-chat/ack', {
      method: 'POST',
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (res.ok) {
        items.forEach(function (i) { i.acked = true; });
      }
      return null;
    }).catch(function () { /* 다음 폴링에서 다시 시도 */ });
  }

  function ackVisible(items) {
    var target = items.filter(function (i) {
      return i.status === 'done' && String(i.reply || '').trim() && !i.acked && i.id;
    });
    if (!target.length) return;
    ackItems(target).then(function () { /* 표시 후 확인 완료 */ });
  }

  function fetchFeed() {
    return apiFetch('/api/agent-chat/feed').then(function (res) {
      return readJson(res).then(function (data) {
        if (!res.ok) throw new Error('feed-' + res.status);
        return normalizeList(data);
      });
    });
  }

  /* ───────────────────────── 폴링 ───────────────────────── */
  function pollReplies() {
    if (!state.session || state.inflight.replies) return Promise.resolve();
    state.inflight.replies = true;
    return fetchReplies().then(function (items) {
      items.forEach(function (it) { mergeItem(state.office.items, it); });
      renderOffice();
    }).catch(function () {
      /* 조용히 넘어가고 다음 주기에 다시 시도 */
    }).then(function () {
      state.inflight.replies = false;
    });
  }

  function pollFeed() {
    if (!state.session || state.inflight.feed) return Promise.resolve();
    state.inflight.feed = true;
    return fetchFeed().then(function (items) {
      items.forEach(function (it) { mergeItem(state.room.items, it); });
      renderRoom();
    }).catch(function () {
      /* 조용히 넘어감 */
    }).then(function () {
      state.inflight.feed = false;
    });
  }

  function scheduleReplies() {
    clearTimeout(state.timers.replies);
    state.timers.replies = null;
    if (!state.session) return;
    state.timers.replies = setTimeout(function () {
      if (!state.session) return;
      pollReplies().then(function () {
        scheduleReplies();
      });
    }, REPLY_MS);
  }

  function startFeed() {
    stopFeed();
    if (!state.session) return;
    pollFeed();
    state.timers.feed = setInterval(function () {
      if (!state.session) return;
      pollFeed();
    }, FEED_MS);
  }

  function stopFeed() {
    if (state.timers.feed) {
      clearInterval(state.timers.feed);
      state.timers.feed = null;
    }
  }

  function stopPolling() {
    clearTimeout(state.timers.replies);
    state.timers.replies = null;
    stopFeed();
  }

  /* ───────────────────────── 화면 전환 ───────────────────────── */
  function showLogin(message, isError) {
    els.appView.hidden = true;
    els.loginView.hidden = false;
    if (message) {
      els.authMessage.textContent = message;
      els.authMessage.className = 'auth-message' + (isError ? ' is-error' : '');
    }
    document.title = 'AI 비서실';
    initGis();
  }

  function enterApp(session) {
    els.loginView.hidden = true;
    els.appView.hidden = false;
    els.accountLine.textContent = session.email || '로그인됨';
    document.title = 'AI 비서실';
    restorePrefs();
    setTab(state.tab, true);
    renderOffice();
    renderRoom();
    pollReplies();
    scheduleReplies();
    if (state.tab === 'room') startFeed();
  }

  function restorePrefs() {
    var tab = ssGet(K.tab, 'office');
    state.tab = tab === 'room' ? 'room' : 'office';

    var target = ssGet(K.target, 'muse');
    state.office.target = targetKey(target) || 'muse';

    var mode = ssGet(K.mode, 'single');
    state.room.mode = mode === 'meeting' ? 'meeting' : 'single';

    var turns = Number(ssGet(K.turns, DEFAULT_TURNS));
    state.room.turns = [4, 6, 8].indexOf(turns) >= 0 ? turns : DEFAULT_TURNS;

    var tidy = Number(ssGet(K.tidy, 0));
    state.room.tidyAt = tidy > 0 ? tidy : null;

    renderTargetChips();
    renderMode();
  }

  function setTab(tab, silent) {
    state.tab = tab === 'room' ? 'room' : 'office';
    ssSet(K.tab, state.tab);

    var isOffice = state.tab === 'office';
    els.tabOffice.classList.toggle('is-active', isOffice);
    els.tabRoom.classList.toggle('is-active', !isOffice);
    els.tabOffice.setAttribute('aria-selected', isOffice ? 'true' : 'false');
    els.tabRoom.setAttribute('aria-selected', isOffice ? 'false' : 'true');
    els.panelOffice.hidden = !isOffice;
    els.panelRoom.hidden = isOffice;

    if (isOffice) {
      stopFeed();
      if (!silent && state.session) pollReplies();
      renderOffice();
    } else {
      if (state.session) startFeed();
      renderRoom();
    }
  }

  /* ───────────────────────── 탭1: 비서실 지시 ───────────────────────── */
  function renderTargetChips() {
    els.targetChips.textContent = '';
    TARGETS.forEach(function (t) {
      var b = el('button', 'chip' + (state.office.target === t.value ? ' is-active' : ''), t.label);
      b.type = 'button';
      b.dataset.target = t.value;
      b.addEventListener('click', function () {
        state.office.target = t.value;
        ssSet(K.target, t.value);
        renderTargetChips();
        updateOfficePlaceholder();
      });
      els.targetChips.appendChild(b);
    });
    updateOfficePlaceholder();
  }

  function targetWho(value) {
    for (var i = 0; i < TARGETS.length; i++) if (TARGETS[i].value === value) return TARGETS[i].who;
    return '메타 뮤즈';
  }

  function autoResizeComposer(el) {
    if (!el) return;
    el.style.height = 'auto';
    var next = Math.min(el.scrollHeight, 128);
    el.style.height = Math.max(44, next) + 'px';
  }

  function updateOfficePlaceholder() {
    els.officeInput.placeholder = targetWho(state.office.target) + '에게 한 번 물어보세요';
  }

  function handleOfficeSubmit(ev) {
    ev.preventDefault();
    if (!state.session) return;
    var text = els.officeInput.value.trim();
    if (!text || state.office.sending) return;

    var payload = {
      message: text,
      target: state.office.target,
      meeting_turns: 1
    };

    state.office.sending = true;
    els.officeSend.disabled = true;

    postSend(payload).then(function (item) {
      if (!item.id) item.id = 'local-' + Date.now();
      if (!item.message && !item.topic) item.message = text;
      mergeItem(state.office.items, item);
      els.officeInput.value = '';
      autoResizeComposer(els.officeInput);
      renderOffice();
      scrollToEnd(els.officeThread, true);
    }).catch(function (err) {
      if (err && err.code === 401) return;
      showToast(err && err.status === 403
        ? '이 계정으로는 보낼 수 없어요.'
        : '보내지 못했어요. 잠시 후 다시 시도해 주세요.');
    }).then(function () {
      state.office.sending = false;
      els.officeSend.disabled = false;
      els.officeInput.focus({ preventScroll: true });
    });
  }

  /* ───────────────────────── 탭2: 에이전트 채팅방 ───────────────────────── */
  function renderMode() {
    Array.prototype.forEach.call(els.modeToggle.querySelectorAll('.mode-btn'), function (b) {
      b.classList.toggle('is-active', b.dataset.mode === state.room.mode);
    });
    els.turnPills.hidden = state.room.mode !== 'meeting';
    Array.prototype.forEach.call(els.turnPills.querySelectorAll('.pill'), function (b) {
      b.classList.toggle('is-active', Number(b.dataset.turns) === state.room.turns);
    });
    updateRoomHint();
  }

  function effectiveTurns() {
    return state.room.mode === 'meeting' ? state.room.turns : 1;
  }

  function updateRoomHint() {
    var turns = effectiveTurns();
    els.roomHint.textContent = MODE_HINT[turns] || MODE_HINT[4];
    els.roomInput.placeholder = turns > 1
      ? turns + '턴 회의 주제를 입력하세요'
      : '메타 뮤즈에게 한 번 물어보세요';
  }

  function setMode(mode) {
    state.room.mode = mode === 'meeting' ? 'meeting' : 'single';
    ssSet(K.mode, state.room.mode);
    renderMode();
  }

  function setTurns(n) {
    if ([4, 6, 8].indexOf(n) < 0) return;
    state.room.turns = n;
    ssSet(K.turns, n);
    renderMode();
  }

  function handleRoomSubmit(ev) {
    ev.preventDefault();
    if (!state.session) return;
    var text = els.roomInput.value.trim();
    if (!text || state.room.sending) return;

    var payload = {
      message: text,
      target: 'muse',
      meeting_turns: effectiveTurns()
    };

    state.room.sending = true;
    els.roomSend.disabled = true;

    postSend(payload).then(function (item) {
      if (!item.id) item.id = 'local-' + Date.now();
      if (!item.message && !item.topic) item.message = text;
      if (state.room.tidyAt && !item.createdAt) {
        // 방금 보낸 메시지는 정리 이후로 본다
        item.createdAt = new Date().toISOString();
      }
      mergeItem(state.room.items, item);
      els.roomInput.value = '';
      autoResizeComposer(els.roomInput);
      renderRoom();
      scrollToEnd(els.roomThread, true);
      pollFeed();
    }).catch(function (err) {
      if (err && err.code === 401) return;
      showToast(err && err.status === 403
        ? '이 계정으로는 보낼 수 없어요.'
        : '보내지 못했어요. 잠시 후 다시 시도해 주세요.');
    }).then(function () {
      state.room.sending = false;
      els.roomSend.disabled = false;
      els.roomInput.focus({ preventScroll: true });
    });
  }

  /* 정리 · 되돌리기 — 서버 데이터는 건드리지 않는 로컬 뷰 전용 */
  function tidyRoom() {
    var items = state.room.items;
    var latest = 0;
    items.forEach(function (it) {
      var t = parseTs(it.createdAt);
      if (t != null && t > latest) latest = t;
    });
    if (!items.length && state.room.tidyAt == null) {
      showToast('정리할 메시지가 없어요.');
      return;
    }
    state.room.tidyAt = latest || Date.now();
    ssSet(K.tidy, state.room.tidyAt);
    renderRoom();
    showToast('화면만 정리했어요. 서버 기록은 그대로예요.');
  }

  function undoTidy() {
    if (state.room.tidyAt == null) return;
    state.room.tidyAt = null;
    ssSet(K.tidy, null);
    renderRoom();
    scrollToEnd(els.roomThread, true);
  }

  /* ───────────────────────── Google 로그인 ───────────────────────── */
  function initGis() {
    if (state.gisReady) return;
    var tries = 0;

    (function wait() {
      if (window.google && google.accounts && google.accounts.id) {
        try {
          google.accounts.id.initialize({
            client_id: CLIENT_ID,
            callback: onCredential,
            auto_select: false,
            ux_mode: 'popup',
            locale: 'ko'
          });
          state.gisReady = true;
          els.gisHost.textContent = '';
          var width = Math.max(220, Math.min(320, els.gisHost.clientWidth || 300));
          google.accounts.id.renderButton(els.gisHost, {
            type: 'standard',
            theme: 'outline',
            size: 'large',
            text: 'signin_with',
            shape: 'pill',
            logo_alignment: 'left',
            locale: 'ko',
            width: width
          });
        } catch (e) {
          gisFallback();
        }
        return;
      }
      tries += 1;
      if (tries > 50) { gisFallback(); return; }
      setTimeout(wait, 200);
    })();
  }

  function gisFallback() {
    els.gisHost.textContent = '';
    var box = el('div', 'gis-placeholder');
    box.appendChild(document.createTextNode('Google 로그인 버튼을 불러오지 못했어요.'));
    var br = el('br');
    box.appendChild(br);
    var btn = el('button', 'ghost-btn', '다시 시도');
    btn.type = 'button';
    btn.style.marginTop = '10px';
    btn.addEventListener('click', function () { location.reload(); });
    box.appendChild(btn);
    els.gisHost.appendChild(box);
  }

  function onCredential(resp) {
    if (!resp || !resp.credential) {
      setAuthMessage('Google 로그인 정보를 받지 못했어요. 다시 시도해 주세요.', true);
      return;
    }
    setAuthMessage('로그인 확인 중…', false);

    fetch(BASE + '/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: resp.credential })
    }).then(function (res) {
      return readJson(res).then(function (data) {
        if (res.ok && data.token) {
          saveSession({
            token: data.token,
            email: data.email || '',
            expiresAt: data.expires_at || ''
          });
          setAuthMessage('', false);
          enterApp(state.session);
          return;
        }
        if (res.status === 403) {
          setAuthMessage('이 계정은 비서실에 허용되지 않았어요. 등록된 계정으로 로그인해 주세요.', true);
        } else if (res.status === 401) {
          setAuthMessage('Google 로그인 정보를 확인하지 못했어요. 다시 시도해 주세요.', true);
        } else if (res.status === 503) {
          setAuthMessage('로그인 서버가 아직 준비되지 않았어요 (503). 서버 설정을 확인해 주세요.', true);
        } else {
          setAuthMessage('로그인에 실패했어요 (' + res.status + '). 잠시 후 다시 시도해 주세요.', true);
        }
        try { if (window.google) google.accounts.id.disableAutoSelect(); } catch (e) { /* 무시 */ }
      });
    }).catch(function () {
      setAuthMessage('로그인 서버에 연결하지 못했어요. 네트워크를 확인해 주세요.', true);
    });
  }

  function setAuthMessage(msg, isError) {
    els.authMessage.textContent = msg || '';
    els.authMessage.className = 'auth-message' + (isError ? ' is-error' : '');
  }

  /* ───────────────────────── 이벤트 연결 ───────────────────────── */
  function bind() {
    els.tabOffice.addEventListener('click', function () { setTab('office'); });
    els.tabRoom.addEventListener('click', function () { setTab('room'); });

    els.officeForm.addEventListener('submit', handleOfficeSubmit);
    els.roomForm.addEventListener('submit', handleRoomSubmit);

    els.officeInput.addEventListener('input', function () { autoResizeComposer(els.officeInput); });
    els.roomInput.addEventListener('input', function () { autoResizeComposer(els.roomInput); });

    els.officeInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        handleOfficeSubmit(ev);
      }
    });
    els.roomInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        handleRoomSubmit(ev);
      }
    });

    els.modeToggle.addEventListener('click', function (ev) {
      var b = ev.target.closest('.mode-btn');
      if (b) setMode(b.dataset.mode);
    });
    els.turnPills.addEventListener('click', function (ev) {
      var b = ev.target.closest('.pill');
      if (b) setTurns(Number(b.dataset.turns));
    });

    els.tidyBtn.addEventListener('click', tidyRoom);
    els.undoBtn.addEventListener('click', undoTidy);
    els.roomNoticeUndo.addEventListener('click', undoTidy);

    els.logoutBtn.addEventListener('click', function () {
      stopPolling();
      clearSession();
      els.officeThread.textContent = '';
      els.roomThread.textContent = '';
      state.room.tidyAt = null;
      ssSet(K.tidy, null);
      showLogin('로그아웃했어요.', false);
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden || !state.session) return;
      pollReplies();
      if (state.tab === 'room') pollFeed();
    });

    window.addEventListener('resize', function () {
      if (state.gisReady && !els.loginView.hidden) {
        var host = els.gisHost;
        if (host.firstElementChild && host.clientWidth) {
          host.firstElementChild.style.maxWidth = '100%';
        }
      }
    });
  }

  /* ───────────────────────── 시작 ───────────────────────── */
  function boot() {
    bind();
    renderTargetChips();
    renderMode();

    var session = loadSession();
    if (session) {
      state.session = session;
      enterApp(session);
    } else {
      showLogin(null, false);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
