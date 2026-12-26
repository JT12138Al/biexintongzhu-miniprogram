'use strict';

const Party = require('../../utils/game');
const cloud = require('../../utils/cloud');
const { cat, ears } = require('../../utils/example');

const { Match, DEFAULT_MODE, MODES, PACKS, PASS_STAGES, REACTIONS, RANDOM_NAMES, labels, stages, symbols, dist, pathOK } = Party;

const DEMO_NAMES = [
  '你', '阿橙', '小鱼', '丸子', '小白', '芋圆', '大宇', '阿南',
  '芝麻', '九月', '花生', '果冻', '豆子', '阿蓝', '可乐', '奶盖',
  '球球', '柠檬', '糯米', '冰块', '小满', '小西', '云朵', '小麦'
];

const rankSort = (a, b) => b.f - a.f || a.seed - b.seed;
const teamName = t => (t === 0 ? '胜者组' : '逆袭组');

function buildRankList(users, myId, type) {
  const sorted = users.slice();
  if (type === 'a') sorted.sort((a, b) => b.a - a.a || a.ticket - b.ticket);
  if (type === 'seed') sorted.sort((a, b) => a.seed - b.seed);
  if (type === 'f') sorted.sort(rankSort);
  return sorted.map((u, i) => {
    let tagText = '';
    if (type === 'a' && u.team !== undefined) tagText = teamName(u.team);
    if (type === 'seed') tagText = teamName(u.team) + ' #' + u.sub;
    const stars = type === 'seed' ? u.start : u[type];
    return {
      id: u.id,
      rank: i + 1,
      name: u.name,
      isMe: u.id === myId,
      tagText,
      tagHot: u.team === 1,
      stars
    };
  });
}

function buildArenaCells(board, phase) {
  const self = board.steps || [];
  const hit = board.mine !== undefined ? self.indexOf(board.mine) : -1;
  return Array.from({ length: 16 }, (_, idx) => {
    const start = idx === board.start;
    const star = (board.stars || []).includes(idx);
    const step = self.indexOf(idx);
    const trap = phase === 'signal' && idx === board.trap;
    const mine = phase === 'duel' && board.mine === idx;
    const valid =
      phase === 'signal'
        ? !start && dist(idx, board.start) <= 3
        : phase === 'lock' && pathOK(board.start, self.concat(idx));

    let cls = '';
    if (start) cls = 'begin';
    else if (trap || mine) cls = 'boom';
    else if (step >= 0) cls = 'trail';
    else if (valid) cls = 'reach';

    const label = start ? '起' : trap ? '埋伏' : mine ? '陷阱' : star ? '★' : '·';
    return {
      idx,
      cls,
      label,
      isStar: star && !start && !trap && !mine,
      stepNum: step >= 0 ? step + 1 : 0,
      stepLost: hit >= 0 && step >= hit,
      disabled: !valid,
      actOp: phase === 'signal' ? 'trap' : 'walk'
    };
  });
}

function buildViewModel(s, isDemo, roomCode) {
  if (!s) return {};
  if (s.lobby) {
    const modeObj = MODES[s.mode] || MODES[DEFAULT_MODE];
    const packObj = PACKS[s.pack] || PACKS.classic;
    const userCount = (s.users || []).length;
    const canStart = userCount >= 4 || Boolean(s.fillBots);
    const me = (s.users || []).find(u => u.id === s.id);
    return {
      lobby: true,
      inMatch: false,
      modeTag: '联机大厅 · 房号 ' + (s.code || roomCode || ''),
      meName: me ? me.name : '',
      code: s.code || roomCode || '',
      isHost: Boolean(s.isHost),
      mode: s.mode || DEFAULT_MODE,
      modeName: modeObj.name,
      pack: s.pack || 'classic',
      packName: packObj.name,
      fillBots: Boolean(s.fillBots),
      userCount,
      canStart,
      needMore: Math.max(0, 4 - userCount),
      users: (s.users || []).map(u => ({
        id: u.id,
        name: u.name,
        isHost: Boolean(u.isHost),
        isMe: u.id === s.id
      }))
    };
  }

  const me = s.me;
  const users = s.users || [];
  const nameOf = id => (users[id] ? users[id].name : '玩家');
  const rounds = s.rounds || MODES[DEFAULT_MODE].rounds;
  const points = s.k === 'merge' ? me.f : [0, me.a, me.b, me.f][s.ch];
  const chapterText =
    '第 ' + s.ch + ' 关' + (s.r ? ' · ' + s.r + ' / ' + rounds[s.ch] + ' 轮' : '');
  const modeObj = MODES[s.mode] || MODES[DEFAULT_MODE];
  const isPassStage = PASS_STAGES.has(s.k);
  const passStats = s.passStats || { readyCount: s.passed ? 1 : 0, humanCount: 1 };
  const passProgress = passStats.readyCount + ' / ' + passStats.humanCount;

  const vm = {
    lobby: false,
    inMatch: true,
    isHost: s.id === 0,
    modeTag:
      (isDemo ? '模拟桌' : '联机 · ' + (roomCode || '')) +
      ' · ' +
      users.length +
      ' 人',
    meName: me.name,
    chapterText,
    points,
    k: s.k,
    at: s.at,
    round: s.r,
    roundsCount: rounds[s.ch],
    stageTitle: labels[s.k] || '',
    showTeamBadge: s.ch === 2 && s.k !== 'merge',
    teamLabel: me.team !== undefined ? teamName(me.team) : '',
    teamHot: me.team === 1,
    isWinner: me.team === 0,
    delta: me.delta,
    note: me.note || '',
    passed: Boolean(s.passed),
    hurried: Boolean(s.hurried),
    passProgress,
    passHudLabel: isPassStage
      ? (isDemo
        ? (s.passed ? '✓ 已交棒' : '🥁 画完即传')
        : (s.hurried ? '🥁 鼓声加快 ' + passProgress : '🥁 已交棒 ' + passProgress))
      : '',
    showReactions: ['art', 'duel', 'stop', 'end'].includes(s.k)
  };

  // 第三关双图任务在置顶栏显示实际提交进度。未选和选了第一项要区分。
  if (['show', 'hide'].includes(s.k)) {
    const cards = s.writes || s.ballots;
    const complete = card => s.k === 'show' ? Boolean(card.line) : Number.isInteger(card.vote);
    const count = cards.length;
    const done = cards.filter(complete).length;
    const action = { show: '已配', hide: '已投' }[s.k];
    vm.progressLabel = count ? action + ' ' + done + ' / ' + count : '';
    vm.nextCard = cards.findIndex(card => !complete(card));
    vm.boostNeeded = s.k === 'show' && done === count && s.boost < 0;
  }

  if (s.k === 'open') {
    vm.ticket = me.ticket;
  }

  if ((s.k === 'draw' || s.k === 'redraw') && s.draw) {
    vm.stageKey = s.at + '_' + s.k;
    vm.drawLeg = s.draw.leg || (s.k === 'draw' ? 1 : 3);
    vm.drawWord = s.draw.word;
    vm.drawFromName = s.draw.fromUser >= 0 ? nameOf(s.draw.fromUser) : '';
    vm.drawNextName = s.draw.nextUser >= 0 ? nameOf(s.draw.nextUser) : '下家';
    vm.drawInk = s.draw.ink || [];
    vm.drawSavedCount = vm.drawInk.length;
    vm.drawLimitSec = stages[s.k] || 40;
  }

  if ((s.k === 'guess1' || s.k === 'guess2') && s.relayGuess) {
    const g = s.relayGuess;
    const subjects = g.subjects || [];
    const actions = g.actions || [];
    const sub = Number.isInteger(g.sub) ? g.sub : -1;
    const act = Number.isInteger(g.act) ? g.act : -1;
    const subText = sub >= 0 ? subjects[sub] || '' : '';
    const actText = act >= 0 ? actions[act] || '' : '';
    vm.guessLeg = g.leg || (s.k === 'guess1' ? 2 : 4);
    vm.guessFromName = g.fromUser >= 0 ? nameOf(g.fromUser) : '上家';
    vm.guessNextName = g.nextUser >= 0 ? nameOf(g.nextUser) : '';
    vm.guessBlank = Boolean(g.blank);
    vm.guessInk = g.ink || [];
    vm.guessSub = sub;
    vm.guessAct = act;
    vm.guessSubText = subText;
    vm.guessActText = actText;
    vm.guessComplete = Boolean(subText && actText);
    vm.guessWord = vm.guessComplete ? subText + actText : '';
    vm.guessCanPass = vm.guessLeg === 4 && vm.guessBlank ? true : vm.guessComplete;
    vm.guessSubjects = subjects.map((text, idx) => ({ idx, text, picked: sub === idx }));
    vm.guessActions = actions.map((text, idx) => ({ idx, text, picked: act === idx }));
  }

  if (s.k === 'art' && Array.isArray(s.art)) {
    const roleLabels = {
      1: '第 1 棒 · 你起手画',
      2: '第 2 棒 · 你看画猜词',
      3: '第 3 棒 · 你接力重画',
      4: '第 4 棒 · 你终极猜词'
    };
    const hitBadge = (hits, blank, auto) => {
      if (blank) return { text: '未交画', cls: '' };
      if (auto) return { text: '超时未猜', cls: '' };
      if (hits === 2) return { text: '全中 +2★', cls: 'tag-gold' };
      if (hits === 1) return { text: '对一半 +1★', cls: 'tag-blue' };
      return { text: '猜跑偏了', cls: 'tag-hot' };
    };
    vm.artChains = s.art.map((c, idx) => {
      let verdictTag = '🌀 画风跑偏！';
      let verdictHot = true;
      if (c.intact) {
        verdictTag = '🎯 原汁原味！全链 +1★';
        verdictHot = false;
      } else if (c.blank1 && c.blank2) {
        verdictTag = '本链空画';
        verdictHot = false;
      }
      const leg1 = hitBadge(c.leg1Hits, c.blank1, c.autoGuess1);
      const leg2 = hitBadge(c.leg2Hits, c.blank2, c.autoGuess2);
      return {
        idx,
        roleTag: roleLabels[c.myRole] || '你参与的传画',
        verdictTag,
        verdictHot,
        truth: c.truth,
        drawer1Name: nameOf(c.drawer1),
        guesser1Name: nameOf(c.guesser1),
        drawer2Name: nameOf(c.drawer2),
        guesser2Name: nameOf(c.guesser2),
        ink1: c.ink1 || [],
        blank1: Boolean(c.blank1),
        guess1Label: c.autoGuess1 ? (c.guess1 ? c.guess1 + '（系统续传）' : '未猜') : c.guess1,
        leg1Text: leg1.text,
        leg1Cls: leg1.cls,
        ink2: c.ink2 || [],
        blank2: Boolean(c.blank2),
        guess2Label: c.autoGuess2 ? '未作答' : c.guess2,
        leg2Text: leg2.text,
        leg2Cls: leg2.cls
      };
    });
  }

  if (s.k === 'split') {
    vm.rank = me.rank;
    vm.winnerSlots = Math.ceil(users.length / 2);
    vm.rankList = buildRankList(users, s.id, 'a');
  }

  if (['signal', 'lock', 'duel'].includes(s.k)) {
    vm.leftName = nameOf(me.left);
    vm.rightName = nameOf(me.right);
    if (me.team === 0 && s.board) {
      vm.arenaCells = buildArenaCells(s.board, s.k);
      vm.stepsCount = (s.board.steps || []).length;
    } else if (me.team === 1) {
      if (s.k === 'signal' && s.send) {
        const code = s.send.code || [];
        vm.sendTitle = s.send.title;
        vm.sendCodeCount = code.length;
        vm.sendCodeText = code.map(i => symbols[i]).join(' ');
        vm.symbolItems = symbols.map((emoji, idx) => ({
          idx,
          emoji,
          picked: code.includes(idx)
        }));
      }
      if (s.k === 'lock' && s.read) {
        const code = s.read.code || [];
        vm.readHasCode = code.length > 0;
        vm.readCodeText = code.map(i => symbols[i]).join(' ');
        vm.readOptions = s.read.options || [];
        vm.readAnswer = s.read.answer;
      }
      if (s.k === 'duel' && s.codes) {
        vm.sentText = (s.codes[0] || []).map(i => symbols[i]).join(' ');
        vm.receivedText = (s.codes[1] || []).map(i => symbols[i]).join(' ');
      }
    }
  }

  if (s.k === 'merge') {
    vm.seed = me.seed;
    vm.sub = me.sub;
    vm.startStars = me.start;
    vm.seedList = buildRankList(users, s.id, 'seed');
  }

  if (s.k === 'depart') {
    vm.startStars = me.start;
  }

  if (s.k === 'show' && s.writes) {
    vm.theme = s.theme || '';
    vm.writeCards = s.writes.map((w, idx) => ({
      idx,
      ink: w.ink || [],
      line: w.line || '',
      savedLabel: w.line ? '已交 · ' + w.line : '未交（点短句或自写提交）',
      choices: w.choices || [],
      isBoosted: s.boost === idx
    }));
  }

  if (s.k === 'hide' && s.ballots) {
    vm.theme = s.theme || '';
    vm.ballotCards = s.ballots.map((b, idx) => ({
      idx,
      ink: b.ink || [],
      lines: b.lines || [],
      vote: b.vote
    }));
  }

  if (s.k === 'stop' && s.writes) {
    vm.stopCards = s.writes.map((f, idx) => ({
      idx,
      ink: f.ink || [],
      authorTag: f.author === -1 ? '备用线稿' : nameOf(f.author) + ' 的首关画作',
      isBoosted: s.boost === idx,
      entries: (f.lines || []).map((text, j) => ({
        idx: j,
        writerName: f.auto && f.auto[j] ? '系统补位' : nameOf(f.writers[j]),
        text,
        votes: (f.tally && f.tally[j]) || 0,
        isMe: f.side === j
      }))
    }));
  }

  if (s.k === 'end') {
    const sorted = users.slice().sort(rankSort);
    const myRank = sorted.findIndex(u => u.id === s.id) + 1;
    const moves = sorted
      .slice()
      .sort((a, b) => b.seed - sorted.indexOf(b) - (a.seed - sorted.indexOf(a)));
    const topMover = moves[0];
    const improved = topMover ? topMover.seed - sorted.indexOf(topMover) - 1 : 0;
    const comebackText =
      improved > 0
        ? '最大逆袭：' + topMover.name + ' 从种子 #' + topMover.seed + ' 冲到第 ' + (topMover.seed - improved) + ' 名'
        : '';

    vm.championName = sorted[0] ? sorted[0].name : '';
    vm.championStars = sorted[0] ? sorted[0].f : 0;
    vm.myRank = myRank;
    vm.startStars = me.start || 0;
    vm.finalGained = (me.f || 0) - vm.startStars;
    vm.comebackText = comebackText;
    vm.awards = s.awards || [];
    vm.highlights = (s.highlights || []).map((h, idx) => Object.assign({ idx }, h));
    vm.finalList = buildRankList(users, s.id, 'f');
    vm.posterData = {
      modeName: modeObj.name,
      playerCount: users.length,
      championName: vm.championName,
      championStars: vm.championStars,
      comebackText,
      awards: vm.awards,
      highlights: vm.highlights
    };
  }

  return vm;
}

Page({
  data: {
    isDemo: false,
    cat, ears,
    syncing: false,
    loading: true,
    needJoin: false,
    fatalError: '',
    busy: false,
    roomId: '',
    roomCode: '',
    joinName: '',
    packList: Object.values(PACKS),
    reactions: REACTIONS,
    vm: {},
    clockText: '--',
    clockWarn: false,
    progressPct: 100,
    paused: false,
    customInputs: ['', ''],
    floatingReactions: [],
    showPoster: false
  },

  onLoad(options) {
    this._localMatch = null;
    this._rawState = null;
    this._version = 0;
    this._rev = -1;
    this._entered = false;
    this._disposed = false;
    this._queue = [];
    this._actionEpoch = 0;
    this._confirmed = null;
    this._viewId = '';
    this._offset = 0;
    this._pausedAt = 0;
    this._lastAt = -99;
    this._lastBuzzSec = -1;
    this._tickPending = false;
    this._tickTimer = null;
    this._clockTimer = null;
    this._viewWatcher = null;
    this._pubWatcher = null;
    this._seenReactions = new Set();
    this._demoOpts = null;

    if (wx.setKeepScreenOn) {
      wx.setKeepScreenOn({ keepScreenOn: true });
    }

    const mode = options && options.mode;
    if (mode === 'demo') {
      const size = Math.max(4, Math.min(24, Number(options.size) || 10));
      const jump = Number(options.jump) || 0;
      const gameMode = MODES[options.gameMode] ? options.gameMode : DEFAULT_MODE;
      const pack = PACKS[options.pack] ? options.pack : 'classic';
      this._demoOpts = { size, jump, gameMode, pack };
      this.setData({ isDemo: true, loading: false });
      this.startDemo(size, jump, gameMode, pack);
      this.startClockLoop();
      return;
    }

    const roomId = decodeURIComponent((options && options.roomId) || '');
    const roomCode = decodeURIComponent((options && options.code) || '');
    const viewId = decodeURIComponent((options && options.viewId) || '');
    const app = getApp();
    const savedName =
      (app && app.globalData && app.globalData.nickname) ||
      RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)];

    this._viewId = viewId;
    this.setData({
      isDemo: false,
      roomId,
      roomCode,
      joinName: savedName
    });

    this.initCloudRoom();
  },

  onShow() {
    // onLoad 后的第一次 onShow 不再重复查座，避免把尚未入座的访客判成被踢。
    if (this._entered && !this._disposed) {
      this.syncCloudState();
    }
  },

  onUnload() {
    this._disposed = true;
    this.clearTimersAndWatchers();
    if (wx.setKeepScreenOn) {
      wx.setKeepScreenOn({ keepScreenOn: false });
    }
  },

  clearTimersAndWatchers() {
    this._entered = false;
    this._queue = [];
    clearTimeout(this._retryWatch);
    this._tickPending = false;
    if (this._clockTimer) {
      clearInterval(this._clockTimer);
      this._clockTimer = null;
    }
    if (this._tickTimer) {
      clearTimeout(this._tickTimer);
      this._tickTimer = null;
    }
    if (this._viewWatcher && this._viewWatcher.close) {
      this._viewWatcher.close();
      this._viewWatcher = null;
    }
    if (this._pubWatcher && this._pubWatcher.close) {
      this._pubWatcher.close();
      this._pubWatcher = null;
    }
  },

  // ====== 本地模拟桌逻辑 ======
  startDemo(size, jump, gameMode, pack) {
    const match = new Match(DEMO_NAMES.slice(0, size), {
      bots: true,
      mode: gameMode,
      pack
    });
    if (jump === 1) {
      while (match.key !== 'draw') match.advance();
    } else if (jump >= 2) {
      while (match.key !== 'split') match.advance();
      const wantWinner = jump === 2;
      const me = match.p[0];
      if (me.team !== (wantWinner ? 0 : 1)) {
        const other = match.p.find(p => p.team === (wantWinner ? 0 : 1));
        if (other) {
          [me.team, other.team] = [other.team, me.team];
          [me.rank, other.rank] = [other.rank, me.rank];
        }
      }
      const target = jump === 4 ? 'show' : 'brief';
      while (match.key !== target) match.advance();
    }
    this._localMatch = match;
    this._offset = 0;
    this._pausedAt = 0;
    this._lastAt = -99;
    this.setData({ paused: false, showPoster: false });
    this.applyState(match.view(0));
  },

  onRestartDemo() {
    const o = this._demoOpts || { size: 10, jump: 0, gameMode: DEFAULT_MODE, pack: 'classic' };
    this.startDemo(o.size, 0, o.gameMode, o.pack);
  },

  onTogglePause() {
    if (!this._localMatch) return;
    if (this._pausedAt) {
      this._localMatch.until += Date.now() - this._pausedAt;
      this._pausedAt = 0;
      this.setData({ paused: false });
      this.applyState(this._localMatch.view(0));
    } else {
      this._pausedAt = Date.now();
      this.setData({ paused: true });
      this.updateClock();
    }
  },

  onDemoNext() {
    if (!this._localMatch) return;
    this._pausedAt = 0;
    this.setData({ paused: false });
    this._localMatch.advance();
    this.applyState(this._localMatch.view(0));
  },

  // ====== 云联机初始化与实时同步 ======
  async initCloudRoom() {
    const { roomId, roomCode } = this.data;
    if (!roomId && !roomCode) {
      this.setData({ loading: false, fatalError: '缺少房间信息，请返回首页重新加入' });
      return;
    }

    // 先尝试直接恢复（如果本人已在桌内，或刚建房进来）
    if (roomId) {
      const res = await cloud.callRoom('getState', { roomId });
      if (this._disposed) return;
      if (res.ok && res.state) {
        this.onCloudEntered(res);
        return;
      }
      if (res.notConfigured) {
        this.setData({ loading: false, fatalError: res.error });
        return;
      }
      if (!res.kicked) {
        const message = res.closed ? '这桌已经关闭或过期了，回首页开一桌新的吧' : res.error;
        this.setData({ loading: false, fatalError: message || '暂时无法连接，请稍后重试' });
        return;
      }
    }

    // 通过分享卡片进入的新朋友，展示昵称确认入座卡片
    this.setData({ loading: false, needJoin: true });
  },

  onJoinNameInput(e) {
    this.setData({ joinName: (e.detail.value || '').slice(0, 10) });
  },

  onRandomJoinName() {
    const name = RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)];
    this.setData({ joinName: name });
  },

  async onConfirmJoin() {
    if (this.data.busy) return;
    const name = (this.data.joinName || '').trim() || RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)];
    try {
      wx.setStorageSync('bxtz_nickname', name);
      getApp().globalData.nickname = name;
    } catch (_) {}
    this.setData({ busy: true, joinName: name });
    const res = await cloud.callRoom('join', {
      roomId: this.data.roomId,
      code: this.data.roomCode,
      name
    });
    if (this._disposed) return;
    this.setData({ busy: false });
    if (!res.ok) {
      wx.showToast({ title: res.error || '加入失败', icon: 'none' });
      return;
    }
    this.setData({ needJoin: false });
    this.onCloudEntered(res);
  },

  onCloudEntered(res) {
    if (this._disposed) return;
    this._entered = true;
    this._viewId = res.viewId || this._viewId;
    const roomId = res.roomId || this.data.roomId;
    const code = res.code || this.data.roomCode || (res.state && res.state.code) || '';
    this.setData({ loading: false, needJoin: false, fatalError: '', roomId, roomCode: code });

    try {
      wx.setStorageSync('bxtz_last_room', {
        roomId,
        code,
        viewId: this._viewId,
        ts: Date.now()
      });
    } catch (_) {}

    this.acceptCloudState(res, true);
    this.startClockLoop();
    this.ingestReactions(res.reactions || [], true);
    this.attachWatchers(roomId, this._viewId);
  },

  attachWatchers(roomId, viewId) {
    if (this._viewWatcher && this._viewWatcher.close) this._viewWatcher.close();
    if (this._pubWatcher && this._pubWatcher.close) this._pubWatcher.close();

    this._viewWatcher = cloud.watchView(viewId, {
      onState: doc => {
        // watch 初次返回的是阶段起点，不能覆盖重连时恢复的笔迹和选择。
        if (!this._entered || doc.rev <= this._rev) return;
        if (doc.kicked) {
          this.clearTimersAndWatchers();
          this.setData({ fatalError: '你已被房主请出本桌' });
          return;
        }
        if (doc.closed) {
          this.clearTimersAndWatchers();
          this.setData({ fatalError: '房间已关闭' });
          return;
        }
        this.acceptCloudState(doc);
      },
      onError: () => {
        if (!this._entered) return;
        this._viewWatcher = null;
        this.retryWatch();
      }
    });

    this._pubWatcher = cloud.watchRoomPublic(roomId, {
      onPublic: doc => {
        if (!doc) return;
        if (Array.isArray(doc.reactions)) {
          this.ingestReactions(doc.reactions, false);
        }
        if (
          this._entered &&
          this._confirmed &&
          !this._confirmed.lobby &&
          doc.readyAt === this._confirmed.at &&
          PASS_STAGES.has(this._confirmed.k)
        ) {
          let changed = false;
          const prevStats = this._confirmed.passStats || {};
          if (
            typeof doc.readyCount === 'number' &&
            (prevStats.readyCount !== doc.readyCount || prevStats.humanCount !== doc.humanCount)
          ) {
            this._confirmed = {
              ...this._confirmed,
              passStats: {
                readyCount: doc.readyCount,
                humanCount: doc.humanCount || prevStats.humanCount || 1
              }
            };
            changed = true;
          }
          if (doc.hurried && doc.until && doc.until < this._confirmed.until) {
            const newlyHurried = !this._confirmed.hurried;
            this._confirmed = {
              ...this._confirmed,
              until: doc.until,
              hurried: true
            };
            changed = true;
            if (newlyHurried) {
              if (wx.vibrateShort) wx.vibrateShort({ type: 'medium' });
              if (wx.showToast) wx.showToast({ title: '🥁 过半已交棒，鼓声加快！', icon: 'none' });
            }
          }
          if (changed) this.renderConfirmed();
        }
      }
    });
  },

  retryWatch() {
    clearTimeout(this._retryWatch);
    this._retryWatch = setTimeout(() => this.syncCloudState(), 1500);
  },

  acceptCloudState(res, refresh = false) {
    if (!this._entered || !res.state) return;
    const rev = res.rev ?? this._rev;
    if (rev < this._rev || (rev === this._rev && !refresh)) return;
    if (rev > this._rev) {
      if (res.version !== this._version) this._lastAt = -1;
      this._queue = [];
      this._actionEpoch++;
    }
    this._rev = rev;
    this._version = res.version ?? this._version;
    // 只用主动拉取的实时响应校时，watch 文档可能是几秒前的快照。
    if (refresh && res.state.now) this._offset = res.state.now - Date.now();
    this._confirmed = res.state;
    this.renderConfirmed();
  },

  async syncCloudState() {
    if (!this._entered || !this.data.roomId) return;
    const epoch = this._actionEpoch;
    const res = await cloud.callRoom('getState', { roomId: this.data.roomId });
    if (!this._entered) return;
    if (res.ok && res.state) {
      this.acceptCloudState(res, epoch === this._actionEpoch && !this._queue.length);
      this.ingestReactions(res.reactions || [], false);
      if (!this._viewWatcher && (res.viewId || this._viewId)) {
        this._viewId = res.viewId || this._viewId;
        this.attachWatchers(this.data.roomId, this._viewId);
      }
    } else if (res.kicked || res.closed) {
      this.clearTimersAndWatchers();
      this.setData({ fatalError: res.error || '本桌已结束' });
    } else if (!this._viewWatcher) {
      this.retryWatch();
    }
  },

  scheduleCloudTick() {
    if (this._tickPending || this.data.isDemo || !this.data.roomId) return;
    this._tickPending = true;
    // 随机微抖动（80~480ms），避免全桌同时打爆同一毫秒并发
    const delay = 80 + Math.floor(Math.random() * 400);
    this._tickTimer = setTimeout(async () => {
      const res = await cloud.callRoom('tick', {
        roomId: this.data.roomId,
        version: this._version
      });
      this._tickPending = false;
      if (res.ok && res.state) this.acceptCloudState(res);
    }, delay);
  },

  // ====== 状态应用与时钟循环 ======
  applyState(state) {
    if (!state) return;
    const prevAt = this._lastAt;
    const stageChanged = !state.lobby && state.at !== prevAt;
    this._rawState = state;

    const vm = buildViewModel(state, this.data.isDemo, this.data.roomCode);
    const patch = { vm, syncing: this._queue.length > 0 };
    if (stageChanged || state.lobby) patch.showPoster = false;

    if (stageChanged) {
      this._lastAt = state.at;
      this._lastBuzzSec = -1;
      if (state.k === 'show' && state.writes) {
        patch.customInputs = state.writes.map(w => w.line || '');
      }
      if (wx.pageScrollTo) {
        wx.pageScrollTo({ scrollTop: 0, duration: 150 });
      }
    } else if (state.lobby) {
      this._lastAt = -1;
    }

    this.setData(patch);
    this.updateClock();
  },

  onJumpToCard() {
    const { nextCard, at } = this.data.vm;
    if (!(nextCard >= 0)) return;
    const query = wx.createSelectorQuery().in(this);
    query.select('.hud-bar').boundingClientRect();
    query.select('#task-' + nextCard).boundingClientRect();
    query.selectViewport().scrollOffset();
    query.exec(([hud, card, viewport]) => {
      if (!hud || !card || !viewport || this.data.vm.at !== at) return;
      wx.pageScrollTo({ scrollTop: Math.max(0, viewport.scrollTop + card.top - hud.height - 14), duration: 160 });
    });
  },

  startClockLoop() {
    if (this._clockTimer) clearInterval(this._clockTimer);
    this._clockTimer = setInterval(() => {
      if (this.data.isDemo && this._localMatch && !this._pausedAt) {
        const before = this._localMatch.at;
        this._localMatch.tick();
        if (before !== this._localMatch.at) {
          this.applyState(this._localMatch.view(0));
        }
      }
      this.updateClock();
    }, 140);
  },

  updateClock() {
    const s = this._rawState;
    if (!s || s.lobby) return;
    if (s.k === 'end') {
      if (this.data.clockText !== '完赛') {
        this.setData({ clockText: '完赛', progressPct: 100, clockWarn: false });
      }
      return;
    }
    const now = this._pausedAt || Date.now();
    const left = Math.max(0, s.until - now - this._offset);
    const sec = Math.ceil(left / 1000);
    const total = (stages[s.k] || 10) * 1000;
    const pct = Math.min(100, Math.max(0, Math.round((left / total) * 100)));
    const warn = ((s.hurried && left <= 6000) || left <= 3000) && left > 0;
    const text = (this._pausedAt ? '暂停 ' : '') + sec + ' s';

    if (left <= 3000 && sec !== this._lastBuzzSec && sec > 0 && !this._pausedAt) {
      this._lastBuzzSec = sec;
      if (wx.vibrateShort) wx.vibrateShort({ type: 'light' });
    }

    if (text !== this.data.clockText || Math.abs(pct - this.data.progressPct) >= 2 || warn !== this.data.clockWarn) {
      this.setData({ clockText: text, progressPct: pct, clockWarn: warn });
    }

    if (this._entered && left <= 0 && !this._tickPending) {
      this.scheduleCloudTick();
    }
  },

  // ====== 玩家操作分发 ======
  // 先在本地显示累积选择。服务端回包未到时，下一次点击仍从最新草稿继续。
  renderConfirmed() {
    const state = { ...this._confirmed };
    for (const { op, value } of this._queue) {
      if (op === 'steps' && state.board) state.board = { ...state.board, steps: value };
      if (op === 'code' && state.send) state.send = { ...state.send, code: value };
      if (op === 'ink' && state.draw) {
        state.draw = { ...state.draw, ink: value };
        if (!value.length) state.passed = false;
      }
      if (op === 'guess' && state.relayGuess) {
        state.relayGuess = { ...state.relayGuess, sub: value[0], act: value[1] };
        if (value[0] < 0 || value[1] < 0) state.passed = false;
      }
      if (op === 'pass' && PASS_STAGES.has(state.k)) {
        state.passed = Boolean(value);
      }
    }
    this.applyState(state);
  },

  submitAct(op, value) {
    if (this.data.isDemo) {
      if (this._localMatch && this._localMatch.play(0, op, value)) {
        if (op === 'pass' && value && this._localMatch.canEarlyAdvance()) {
          if (wx.vibrateShort) wx.vibrateShort({ type: 'light' });
          this._localMatch.advance(Date.now());
        }
        this.applyState(this._localMatch.view(0));
      }
      return;
    }
    const s = this._rawState;
    if (!this._entered || !s || s.lobby || s.k === 'end') return;
    if (Date.now() + this._offset >= s.until) {
      this.scheduleCloudTick();
      return;
    }
    // 每个操作携带完整选择或笔迹。保留在途请求，合并同一位置尚未发出的草稿。
    const slot = ['line', 'vote', 'ballot'].includes(op) ? op + '_' + value[0] : op;
    const queue = this._queue;
    const pending = queue.find((item, i) => i > 0 && item.slot === slot);
    if (pending) pending.value = value;
    else queue.push({ op, value, slot });
    this._actionEpoch++;
    if (['steps', 'code', 'ink', 'guess', 'pass'].includes(op)) this.renderConfirmed();
    else if (!this.data.syncing) this.setData({ syncing: true });
    if (queue.length === 1) return this.flushActions(queue, this._version, s.at);
  },

  async flushActions(queue, version, at) {
    while (queue === this._queue && queue.length) {
      const { op, value } = queue[0];
      const res = await cloud.callRoom('act', { roomId: this.data.roomId, version, at, op, value });
      if (queue !== this._queue) return;
      queue.shift();
      this._actionEpoch++;
      if (res.stale) {
        this._queue = [];
        this.setData({ syncing: false });
        if (res.state) this.acceptCloudState(res);
        else await this.syncCloudState();
        return;
      }
      if (res.ok && res.state && (res.advanced || (typeof res.rev === 'number' && res.rev > this._rev))) {
        this._queue = [];
        this.acceptCloudState(res, true);
        return;
      }
      if (res.ok && res.state && res.state.at === at && res.version === version) {
        this._confirmed = res.state;
      } else {
        wx.showToast({ title: res.error || '未同步，请重试', icon: 'none' });
      }
      this.renderConfirmed();
    }
  },

  // 第一关操作（传画接龙）
  onCommitInk(e) {
    this.submitAct('ink', (e.detail && e.detail.ink) || []);
  },

  onPickGuessSub(e) {
    const idx = Number(e.currentTarget.dataset.val);
    const g = this._rawState && this._rawState.relayGuess;
    if (!g) return;
    const nextSub = g.sub === idx ? -1 : idx;
    this.submitAct('guess', [nextSub, Number.isInteger(g.act) ? g.act : -1]);
  },

  onPickGuessAct(e) {
    const idx = Number(e.currentTarget.dataset.val);
    const g = this._rawState && this._rawState.relayGuess;
    if (!g) return;
    const nextAct = g.act === idx ? -1 : idx;
    this.submitAct('guess', [Number.isInteger(g.sub) ? g.sub : -1, nextAct]);
  },

  onTogglePass() {
    const s = this._rawState;
    if (!s || !PASS_STAGES.has(s.k)) return;
    const next = !s.passed;
    if (next && wx.vibrateShort) wx.vibrateShort({ type: 'light' });
    this.submitAct('pass', next);
  },

  // 第二关操作
  onTapArena(e) {
    const op = e.currentTarget.dataset.op;
    const val = Number(e.currentTarget.dataset.val);
    if (op === 'trap') {
      this.submitAct('trap', val);
    } else if (op === 'walk') {
      const steps = (this._rawState && this._rawState.board && this._rawState.board.steps) || [];
      this.submitAct('steps', steps.concat(val));
    }
  },

  onUndoStep() {
    const steps = (this._rawState && this._rawState.board && this._rawState.board.steps) || [];
    if (!steps.length) return;
    this.submitAct('steps', steps.slice(0, -1));
  },

  onPickIcon(e) {
    const idx = Number(e.currentTarget.dataset.val);
    const code = (this._rawState && this._rawState.send && this._rawState.send.code) || [];
    if (code.length >= 2) {
      wx.showToast({ title: '最多选两个，可以先退一个', icon: 'none' });
      return;
    }
    this.submitAct('code', code.concat(idx));
  },

  onUndoIcon() {
    const code = (this._rawState && this._rawState.send && this._rawState.send.code) || [];
    if (!code.length) return;
    this.submitAct('code', code.slice(0, -1));
  },

  onPickAnswer(e) {
    this.submitAct('answer', Number(e.currentTarget.dataset.val));
  },

  // 第三关操作
  onPickQuip(e) {
    const cardIdx = Number(e.currentTarget.dataset.card);
    const text = e.currentTarget.dataset.text || '';
    const next = this.data.customInputs.slice();
    next[cardIdx] = text;
    this.setData({ customInputs: next });
    this.submitAct('line', [cardIdx, text]);
  },

  onCustomInput(e) {
    const cardIdx = Number(e.currentTarget.dataset.card);
    const next = this.data.customInputs.slice();
    next[cardIdx] = (e.detail.value || '').slice(0, 24);
    this.setData({ customInputs: next });
  },

  onSubmitCustom(e) {
    const cardIdx = Number(e.currentTarget.dataset.card);
    const text = (this.data.customInputs[cardIdx] || '').trim();
    if (!text) {
      wx.showToast({ title: '先写一句话再提交吧', icon: 'none' });
      return;
    }
    this.submitAct('line', [cardIdx, text]);
  },

  onPickBoost(e) {
    this.submitAct('boost', Number(e.currentTarget.dataset.card));
  },

  onVoteBallot(e) {
    const cardIdx = Number(e.currentTarget.dataset.card);
    const val = Number(e.currentTarget.dataset.val);
    this.submitAct('ballot', [cardIdx, val]);
  },

  // ====== 大厅操作 ======
  onCopyCode() {
    const code = this.data.vm.code || this.data.roomCode;
    if (!code) return;
    wx.setClipboardData({
      data: code,
      success: () => wx.showToast({ title: '房号已复制', icon: 'none' })
    });
  },

  async onChangeMode(e) {
    const mode = e.currentTarget.dataset.mode;
    const res = await cloud.callRoom('config', { roomId: this.data.roomId, mode });
    if (res.ok && res.state) this.acceptCloudState(res);
    else if (res.error) wx.showToast({ title: res.error, icon: 'none' });
  },

  async onChangePack(e) {
    const pack = e.currentTarget.dataset.pack;
    const res = await cloud.callRoom('config', { roomId: this.data.roomId, pack });
    if (res.ok && res.state) this.acceptCloudState(res);
    else if (res.error) wx.showToast({ title: res.error, icon: 'none' });
  },

  async onToggleFillBots(e) {
    const fillBots = Boolean(e.detail.value);
    const res = await cloud.callRoom('config', { roomId: this.data.roomId, fillBots });
    if (res.ok && res.state) this.acceptCloudState(res);
    else if (res.error) wx.showToast({ title: res.error, icon: 'none' });
  },

  onKickSeat(e) {
    const targetSeatId = Number(e.currentTarget.dataset.seat);
    wx.showModal({
      title: '移出座位',
      content: '确定把该玩家移出房间吗？',
      success: async r => {
        if (!r.confirm) return;
        const res = await cloud.callRoom('kick', { roomId: this.data.roomId, targetSeatId });
        if (res.ok && res.state) this.acceptCloudState(res);
        else if (res.error) wx.showToast({ title: res.error, icon: 'none' });
      }
    });
  },

  async onStartMatch() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    const res = await cloud.callRoom('start', { roomId: this.data.roomId });
    this.setData({ busy: false });
    if (res.ok && res.state) {
      this.acceptCloudState(res);
    } else if (res.error) {
      wx.showToast({ title: res.error, icon: 'none' });
    }
  },

  async onLeaveLobby() {
    await cloud.callRoom('leave', { roomId: this.data.roomId });
    try {
      wx.removeStorageSync('bxtz_last_room');
    } catch (_) {}
    this.onExitHome();
  },

  onResetRoom() {
    const ended = this.data.vm.k === 'end';
    const go = async () => {
      const res = await cloud.callRoom('reset', {
        roomId: this.data.roomId,
        version: this._version
      });
      if (res.ok && res.state) {
        this.acceptCloudState(res);
      } else if (res.error) {
        wx.showToast({ title: res.error, icon: 'none' });
      }
    };
    if (ended) {
      go();
    } else {
      wx.showModal({
        title: '结束本局',
        content: '确定结束当前对局并让全桌回到大厅吗？',
        success: r => {
          if (r.confirm) go();
        }
      });
    }
  },

  // ====== 飘屏表情起哄 ======
  ingestReactions(list, silentInit) {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || !item.uid || this._seenReactions.has(item.uid)) continue;
      this._seenReactions.add(item.uid);
      if (!silentInit) {
        this.spawnFloatingReaction(item);
      }
    }
  },

  spawnFloatingReaction(item) {
    const top = 20 + Math.floor(Math.random() * 240);
    const next = this.data.floatingReactions.concat(Object.assign({}, item, { top })).slice(-8);
    this.setData({ floatingReactions: next });
    setTimeout(() => {
      const filtered = this.data.floatingReactions.filter(x => x.uid !== item.uid);
      this.setData({ floatingReactions: filtered });
    }, 3700);
  },

  async onSendReaction(e) {
    const id = e.currentTarget.dataset.id;
    const item = REACTIONS.find(r => r.id === id);
    if (!item) return;
    if (wx.vibrateShort) wx.vibrateShort({ type: 'light' });

    if (this.data.isDemo) {
      this.spawnFloatingReaction({
        uid: Date.now() + '_' + Math.random().toString(36).slice(2, 5),
        emoji: item.emoji,
        text: item.text,
        from: '你'
      });
      return;
    }

    await cloud.callRoom('react', {
      roomId: this.data.roomId,
      reactionId: id
    });
  },

  // ====== 海报弹窗 & 导航 & 微信分享 ======
  onOpenPoster() {
    this.setData({ showPoster: true });
  },

  onClosePoster() {
    this.setData({ showPoster: false });
  },

  onExitHome() {
    this.clearTimersAndWatchers();
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
    } else {
      wx.reLaunch({ url: '/pages/home/home' });
    }
  },

  onShareAppMessage() {
    if (!this.data.isDemo && this.data.roomId) {
      const code = this.data.vm.code || this.data.roomCode || '';
      return {
        title: '别信同桌｜房号 ' + code + '，快来玩传画接龙，看一幅画能传得多离谱！',
        path:
          '/pages/room/room?mode=cloud&roomId=' +
          encodeURIComponent(this.data.roomId) +
          '&code=' +
          encodeURIComponent(code)
      };
    }
    return {
      title: '别信同桌｜画得离谱，梗更离谱！4～24人静音派对赛',
      path: '/pages/home/home'
    };
  }
});
