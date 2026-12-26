'use strict';

/**
 * 别信同桌 · 三关派对赛核心规则引擎（小程序端 / 云函数共用）
 * 支持 4～24 人、快闪局（默认，6分11秒）与加长派对局（13分56秒）、多主题词包、
 * 第一关「传画接龙」（击鼓传花式 40s画→20s猜→30s重画→18s终猜 + 过半交棒鼓声催促 + 全员交棒立刻推进）、
 * 完整 JSON 状态序列化（适配无状态云函数）、防剧透个人视图、终局奖项与高光名画精选。
 */

const Party = (() => {
  const pick = a => a[Math.floor(Math.random() * a.length)];

  function shuffle(a) {
    const b = a.slice();
    for (let i = b.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [b[i], b[j]] = [b[j], b[i]];
    }
    return b;
  }

  const valid = (v, max) => Number.isInteger(v) && v >= 0 && v < max;

  // ====== 游戏模式配置（默认快闪局） ======
  const DEFAULT_MODE = 'flash';

  const MODES = {
    flash: {
      id: 'flash',
      name: '快闪局',
      desc: '1轮传画接龙 + 3轮快战 + 2场整活',
      durationText: '6 分 11 秒',
      rounds: [0, 1, 3, 2]
    },
    standard: {
      id: 'standard',
      name: '加长派对局',
      desc: '2轮传画接龙 + 6轮快战 + 6场整活',
      durationText: '13 分 56 秒',
      rounds: [0, 2, 6, 6]
    }
  };

  // ====== 第一关主题词包（每包 8×8 = 64 词） ======
  const PACKS = {
    classic: {
      id: 'classic',
      name: '经典萌物',
      desc: '小猪打伞、熊猫举重等经典脑洞',
      subjects: ['小猪', '兔子', '小猫', '小狗', '熊猫', '恐龙', '企鹅', '青蛙'],
      actions: ['打伞', '吃面', '钓鱼', '唱歌', '骑车', '睡觉', '举重', '打篮球']
    },
    office: {
      id: 'office',
      name: '打工人日常',
      desc: '老板、实习生与工位名场面',
      subjects: ['老板', '实习生', '程序员', '摸鱼猫', '外卖员', '咖啡杯', '会议室', '打字机'],
      actions: ['写PPT', '改需求', '喝美式', '准点跑', '假开会', '修Bug', '刷手机', '画大饼']
    },
    campus: {
      id: 'campus',
      name: '校园回忆',
      desc: '同桌传纸条、抢食堂与期末考',
      subjects: ['同桌', '班长', '学霸', '校猫', '宿管', '黑板擦', '考试卷', '篮球架'],
      actions: ['抄作业', '抢食堂', '打瞌睡', '传纸条', '跑八百', '背课文', '藏手机', '翻墙头']
    }
  };

  function getPackWords(packId) {
    const pack = PACKS[packId] || PACKS.classic;
    const list = [];
    for (let s = 0; s < pack.subjects.length; s++) {
      for (let a = 0; a < pack.actions.length; a++) {
        list.push({
          label: pack.subjects[s] + pack.actions[a],
          sub: pack.subjects[s],
          act: pack.actions[a],
          s,
          a
        });
      }
    }
    return list;
  }

  // 支持「画完/猜完提前传给下家，过半交棒鼓声催促，全员交棒立刻推进」的阶段
  const PASS_STAGES = new Set(['draw', 'guess1', 'redraw', 'guess2']);
  const HURRY_SECONDS = { draw: 12, guess1: 8, redraw: 12, guess2: 8 };

  const stages = {
    open: 10, draw: 40, guess1: 20, redraw: 30, guess2: 18, art: 18, split: 10,
    brief: 10, signal: 5, lock: 7, duel: 5, merge: 8,
    depart: 12, show: 34, hide: 20, stop: 18
  };

  const labels = {
    open: '传画接龙',
    draw: '第 1 棒 · 起手画',
    guess1: '第 2 棒 · 看画猜词',
    redraw: '第 3 棒 · 接力重画',
    guess2: '第 4 棒 · 终极猜词',
    art: '传画跑偏揭晓',
    split: '分组揭晓',
    brief: '双线快战',
    signal: '准备行动',
    lock: '轮到你了',
    duel: '本轮战报',
    merge: '全员会师',
    depart: '名画整活夜',
    show: '给两幅画配梗',
    hide: '匿名选出神配文',
    stop: '本轮作品揭晓',
    end: '终场榜单'
  };

  // 预设线稿（保证模拟试玩与 AI 补位时机器人画作可读、能真实接龙）
  function sketchByIndex(aIdx, bIdx) {
    const a = ((aIdx % 8) + 8) % 8;
    const b = ((bIdx % 8) + 8) % 8;
    const oval = (x, y, w, h) =>
      Array.from({ length: 25 }, (_, i) => [
        Math.round(x + w * Math.cos((Math.PI * i) / 12)),
        Math.round(y + h * Math.sin((Math.PI * i) / 12))
      ]).flat();
    const head = [
      oval(295, 505, 188, 224),
      [227, 467, 227, 499],
      [353, 465, 353, 498],
      [258, 610, 290, 635, 321, 610]
    ];
    const features = [
      [oval(290, 586, 78, 67), [265, 578, 265, 598], [310, 578, 310, 598], [128, 400, 80, 222, 205, 310], [380, 305, 503, 228, 460, 397]],
      [oval(216, 180, 46, 138), oval(361, 180, 45, 135)],
      [[118, 438, 90, 178, 240, 298], [360, 293, 496, 173, 471, 440], [161, 541, 34, 510], [167, 595, 27, 639], [415, 534, 542, 503], [415, 585, 548, 620]],
      [oval(96, 444, 59, 154), oval(492, 441, 52, 155), oval(295, 645, 27, 59)],
      [oval(154, 295, 55, 63), oval(419, 295, 57, 68), oval(222, 480, 45, 65), oval(353, 480, 47, 65)],
      [[100, 476, 21, 381, 130, 395, 64, 253, 183, 326, 172, 143, 261, 283, 305, 96, 352, 287], [227, 610, 245, 667, 273, 634]],
      [oval(291, 532, 151, 183), [234, 562, 293, 598, 361, 563, 293, 535, 234, 562]],
      [oval(188, 310, 67, 86), oval(392, 311, 64, 83), [190, 282, 190, 326], [391, 277, 391, 319], [163, 506, 270, 566, 390, 540, 424, 500]]
    ];
    const action = [
      [[475, 377, 550, 186, 706, 109, 864, 173, 962, 377, 475, 377], [710, 84, 710, 818, 663, 849, 612, 792]],
      [[487, 560, 544, 745, 677, 814, 837, 731, 899, 566, 487, 560], [663, 576, 730, 162], [708, 569, 787, 176], [595, 560, 589, 421, 648, 293, 624, 202]],
      [[413, 652, 679, 105, 865, 178, 865, 790, 822, 816, 801, 787], [594, 820, 685, 798, 764, 845, 700, 887, 592, 820, 550, 770, 550, 892, 594, 820]],
      [oval(608, 519, 70, 111), [588, 632, 710, 898, 745, 855, 658, 590], [794, 428, 794, 138, 943, 83, 943, 365], oval(759, 431, 37, 25), oval(913, 375, 31, 23)],
      [oval(538, 755, 102, 160), oval(855, 755, 104, 158), [538, 758, 756, 449, 660, 754, 538, 758, 493, 492, 758, 447, 698, 303, 798, 303], [756, 449, 855, 751]],
      [[512, 425, 638, 425, 512, 635, 651, 635], [657, 202, 750, 202, 657, 366, 756, 366], [786, 70, 868, 70, 786, 163, 878, 163]],
      [[490, 391, 968, 391], [558, 243, 558, 554, 604, 554, 604, 243, 558, 243], [861, 246, 861, 547, 911, 547, 911, 246, 861, 246], [650, 389, 664, 764, 767, 850, 807, 402]],
      [oval(753, 491, 180, 294), [578, 492, 932, 492], [750, 201, 751, 786], [639, 259, 714, 495, 637, 719], [864, 271, 792, 489, 860, 713]]
    ];
    return [...head, ...features[a], ...action[b]];
  }

  function sketchWord(wordObj) {
    return sketchByIndex(wordObj.s || 0, wordObj.a || 0);
  }

  function validInk(a) {
    if (!Array.isArray(a) || a.length > 100) return false;
    let len = 0;
    return a.every(
      line =>
        Array.isArray(line) &&
        line.length >= 2 &&
        line.length % 2 === 0 &&
        (len += line.length) <= 8000 &&
        line.every(x => valid(x, 1001))
    );
  }

  function strokeLength(line) {
    let len = 0;
    for (let j = 2; j < line.length; j += 2) {
      len += Math.hypot(line[j] - line[j - 2], 0.6 * (line[j + 1] - line[j - 1]));
    }
    return len;
  }

  function validExtra(ink) {
    return validInk(ink) && ink.length <= 3 && ink.every(line => strokeLength(line) <= 1250);
  }

  function pickOther(cur, max) {
    const others = [];
    for (let i = 0; i < max; i++) {
      if (i !== cur) others.push(i);
    }
    return others.length ? pick(others) : cur;
  }

  const symbols = [
    '🐱', '🐷', '🍜', '💸', '⏰',
    '🚇', '😴', '👀', '📱', '🚪',
    '☔', '🎤', '💔', '🎁', '💪',
    '😱', '🔥', '💻', '🤫', '🥳'
  ];

  const puzzles = [
    ['上班迟到', 4, 5], ['闹钟没响', 4, 6], ['地铁睡过站', 5, 6], ['老板在身后', 7, 17],
    ['减肥失败', 14, 2], ['饭钱花光了', 2, 3], ['深夜偷吃', 18, 2], ['面条烫嘴', 2, 16],
    ['手机没电', 8, 15], ['半夜刷手机', 6, 8], ['摸鱼被抓', 17, 15], ['抢红包', 8, 3],
    ['小猫怕水', 0, 10], ['小猪开演唱会', 1, 11], ['猫咪拆家', 0, 9], ['小猪健身', 1, 14],
    ['生日惊喜', 13, 19], ['忘带钥匙', 9, 15], ['礼物被拆穿', 7, 13], ['雨中失恋', 10, 12],
    ['唱到天亮', 11, 4], ['加班到崩溃', 17, 12], ['偷偷开派对', 18, 19], ['工资到账', 3, 19]
  ];

  const themes = ['当代打工人', '假装没事', '离谱广告', '恋爱现场', '回家过年', '最后一条朋友圈'];

  const captions = [
    ['说好五分钟的会呢', '这是我本周的精神状态', '老板说要有主人翁意识', '下班前一分钟的我', '工位上的极限运动', '工资到账前请勿打扰'],
    ['别慌，我有自己的节奏', '刚刚那段能剪掉吗', '看起来一切正常', '我只是路过这场事故', '这事儿我熟，先躺下', '我妈来了，装乖'],
    ['九块九的快乐到账了', '买一送一，送的是麻烦', '用了它，邻居都搬走了', '本品不含任何理智', '现在下单送黑眼圈', '全网唯一会后悔的选择'],
    ['他说喜欢有趣的灵魂', '见家长预演失败', '第一次约会别太用力', '你管这叫仪式感', '我发誓没看过你手机', '暗恋对象刚刚路过'],
    ['亲戚问我存了多少钱', '这就是我的才艺', '红包拿到，立刻撤退', '和表弟争夺遥控器', '又被安排坐小孩那桌', '我妈说这样比较喜庆'],
    ['感谢摄影师全程没救我', '生活终于对我下手了', '仅老板不可见', '请记住我光辉的样子', '当时就是非常后悔', '地球很好，下次不来了']
  ];

  // 揭晓期快捷起哄弹幕
  const REACTIONS = [
    { id: 'lol', emoji: '😂', text: '笑死' },
    { id: 'drift', emoji: '🌀', text: '跑偏了' },
    { id: 'what', emoji: '❓', text: '画的啥' },
    { id: 'sneaky', emoji: '🔪', text: '抓老六' },
    { id: 'clap', emoji: '👏', text: '神配文' }
  ];

  // 随机趣味昵称
  const RANDOM_NAMES = [
    '摸鱼冠军', '半糖去冰', '灵魂画手', '野生芋圆', '芝士脆脆',
    '熬夜冠军', '快乐小狗', '草莓大福', '摸鱼小猫', '脆皮打工人',
    '冰美式续命', '加蛋不加葱', '反卷先锋', '烤冷面侠', '柠檬精本精',
    '糯米团子', '全糖珍珠', '热心市民', '干饭第一名', '周五狂喜'
  ];

  const cells = Array.from({ length: 16 }, (_, i) => i);
  const dist = (a, b) => Math.abs((a % 4) - (b % 4)) + Math.abs(Math.floor(a / 4) - Math.floor(b / 4));

  function pathOK(start, steps) {
    return (
      Array.isArray(steps) &&
      steps.length <= 3 &&
      new Set([start, ...steps]).size === steps.length + 1 &&
      steps.every((v, i) => valid(v, 16) && dist(i ? steps[i - 1] : start, v) === 1)
    );
  }

  function field() {
    const start = pick([5, 6, 9, 10]);
    const pool = d => shuffle(cells.filter(c => dist(start, c) === d));
    return {
      start,
      stars: [...pool(1).slice(0, 2), ...pool(2).slice(0, 3), ...pool(3).slice(0, 2)]
    };
  }

  function botRoute(board) {
    const steps = [];
    let at = board.start;
    while (steps.length < 3) {
      const options = cells.filter(x => dist(at, x) === 1 && x !== board.start && !steps.includes(x));
      if (!options.length) break;
      const prize = options.filter(x => board.stars.includes(x));
      at = pick(prize.length && Math.random() < 0.8 ? prize : options);
      steps.push(at);
    }
    return steps;
  }

  function buildSchedule(modeId = DEFAULT_MODE) {
    const cfg = MODES[modeId] || MODES[DEFAULT_MODE];
    const [, r1, r2, r3] = cfg.rounds;
    const s = [['open', 0, 1]];
    const block = (times, keys, ch) => {
      for (let r = 1; r <= times; r++) {
        for (const k of keys) s.push([k, r, ch]);
      }
    };
    block(r1, ['draw', 'guess1', 'redraw', 'guess2', 'art'], 1);
    s.push(['split', 0, 1], ['brief', 0, 2]);
    block(r2, ['signal', 'lock', 'duel'], 2);
    s.push(['merge', 0, 2], ['depart', 0, 3]);
    block(r3, ['show', 'hide', 'stop'], 3);
    s.push(['end', 0, 3]);
    return s;
  }

  const plan = buildSchedule(DEFAULT_MODE);

  class Match {
    /**
     * 支持两种构造方式：
     * 1) new Match(names, botsBoolean, now)  — 兼容原版
     * 2) new Match(names, { bots, botIds, mode, pack, now })
     */
    constructor(names, opts = false, nowArg = Date.now()) {
      if (names === '__FROM_STATE__') return;

      const options =
        typeof opts === 'object' && opts !== null
          ? opts
          : { bots: Boolean(opts), now: nowArg };

      const now = typeof options.now === 'number' ? options.now : Date.now();
      const mode = MODES[options.mode] ? options.mode : DEFAULT_MODE;
      const pack = PACKS[options.pack] ? options.pack : 'classic';
      const botIds = new Set(Array.isArray(options.botIds) ? options.botIds : []);

      if (!Array.isArray(names) || names.length < 4 || names.length > 24) {
        throw Error('需要 4～24 名玩家');
      }

      this.mode = mode;
      this.pack = pack;
      this.plan = buildSchedule(mode);
      this.themeOrder =
        mode === 'flash'
          ? shuffle([0, 1, 2, 3, 4, 5])
          : [0, 1, 2, 3, 4, 5];

      this.p = names.map((name, id) => ({
        id,
        name,
        bot: Boolean(options.bots && id > 0) || botIds.has(id),
        a: 0,
        b: 0,
        f: 0,
        delta: 0,
        note: '',
        passed: false,
        stat: {
          guessed: 0,    // 传画作画被猜中项数
          readArt: 0,    // 看画猜词命中项数
          drifted: 0,    // 把传画带偏次数
          snared: 0,     // 陷阱截住下家次数
          stepped: 0,    // 踩雷次数
          telegraph: 0,  // 表情急电默契次数
          votes: 0       // 决赛配文累计得票
        }
      }));

      this.ids = this.p.map(p => p.id);
      this.n = this.ids.length;
      shuffle(this.ids).forEach((id, i) => {
        this.p[id].ticket = i + 1;
      });

      this.gallery = [];
      this.highlights = [];
      this.chains = [];
      this.deck = [];
      this.board = null;
      this.reel = [];
      this.frames = [];
      this.at = -1;
      this.until = now;
      this.hurried = false;
      this.advance(now);
    }

    static fromState(data) {
      const m = new Match('__FROM_STATE__');
      const copy = JSON.parse(JSON.stringify(data));
      m.mode = MODES[copy.mode] ? copy.mode : DEFAULT_MODE;
      m.pack = PACKS[copy.pack] ? copy.pack : 'classic';
      m.plan = buildSchedule(m.mode);
      m.themeOrder = Array.isArray(copy.themeOrder) ? copy.themeOrder : [0, 1, 2, 3, 4, 5];
      m.p = copy.p || [];
      m.ids = copy.ids || m.p.map(x => x.id);
      m.n = m.ids.length;
      m.gallery = copy.gallery || [];
      m.highlights = copy.highlights || [];
      m.chains = copy.chains || [];
      m.deck = copy.deck || [];
      m.board = copy.board || null;
      m.reel = copy.reel || [];
      m.frames = copy.frames || [];
      m.at = copy.at;
      m.until = copy.until;
      m.hurried = Boolean(copy.hurried);
      return m;
    }

    toState() {
      return {
        mode: this.mode,
        pack: this.pack,
        themeOrder: this.themeOrder,
        p: this.p,
        ids: this.ids,
        n: this.n,
        gallery: this.gallery,
        highlights: this.highlights,
        chains: this.chains,
        deck: this.deck,
        board: this.board,
        reel: this.reel,
        frames: this.frames,
        at: this.at,
        until: this.until,
        hurried: Boolean(this.hurried)
      };
    }

    get key() {
      return this.plan[this.at][0];
    }

    get round() {
      return this.plan[this.at][1];
    }

    get chapter() {
      return this.plan[this.at][2];
    }

    get roundsConfig() {
      return (MODES[this.mode] || MODES[DEFAULT_MODE]).rounds;
    }

    get currentThemeIndex() {
      if (!this.round) return 0;
      return this.themeOrder[(this.round - 1) % this.themeOrder.length];
    }

    passStats() {
      const humans = this.p.filter(u => !u.bot);
      return {
        readyCount: humans.filter(u => u.passed).length,
        humanCount: humans.length
      };
    }

    canEarlyAdvance() {
      if (!PASS_STAGES.has(this.key)) return false;
      const humans = this.p.filter(u => !u.bot);
      return humans.length > 0 && humans.every(u => u.passed);
    }

    advance(now = Date.now()) {
      if (this.at >= 0 && this.key === 'end') return;
      this.at++;
      const k = this.key;
      const r = this.round;
      const p = this.p;
      const packObj = PACKS[this.pack] || PACKS.classic;
      this.until = now + (stages[k] || 0) * 1000;
      this.hurried = false;
      for (const a of p) {
        a.note = '';
        a.delta = 0;
        a.passed = false;
      }

      if (k === 'draw') {
        const words = getPackWords(this.pack);
        const deal = shuffle(words);
        const order = shuffle(this.ids);
        const ring = i => order[i % this.n];
        this.chains = [];
        for (let i = 0; i < this.n; i++) {
          const drawer1 = ring(i);
          const guesser1 = ring(i + 1);
          const drawer2 = ring(i + 2);
          const guesser2 = ring(i + 3);
          const truth = deal[i];
          const chain = {
            id: i,
            drawer1,
            guesser1,
            drawer2,
            guesser2,
            truth: truth.label,
            truthSub: truth.s,
            truthAct: truth.a,
            ink1: p[drawer1].bot ? sketchWord(truth) : [],
            blank1: false,
            guess1Sub: -1,
            guess1Act: -1,
            guess1: '',
            autoGuess1: false,
            ink2: [],
            blank2: false,
            guess2Sub: -1,
            guess2Act: -1,
            guess2: '',
            autoGuess2: false,
            leg1Hits: 0,
            leg2Hits: 0,
            intact: false
          };
          this.chains.push(chain);
          p[drawer1].chainDraw1 = i;
          p[guesser1].chainGuess1 = i;
          p[drawer2].chainDraw2 = i;
          p[guesser2].chainGuess2 = i;
        }
      }

      if (k === 'guess1') {
        for (const c of this.chains) {
          c.blank1 = !c.ink1 || !c.ink1.length;
        }
      }

      if (k === 'redraw') {
        const subLen = packObj.subjects.length;
        const actLen = packObj.actions.length;
        for (const c of this.chains) {
          const complete = valid(c.guess1Sub, subLen) && valid(c.guess1Act, actLen);
          if (!complete) {
            c.autoGuess1 = true;
            if (!valid(c.guess1Sub, subLen)) {
              c.guess1Sub = c.blank1 ? c.truthSub : Math.floor(Math.random() * subLen);
            }
            if (!valid(c.guess1Act, actLen)) {
              c.guess1Act = c.blank1 ? c.truthAct : Math.floor(Math.random() * actLen);
            }
          }
          c.guess1 = packObj.subjects[c.guess1Sub] + packObj.actions[c.guess1Act];
          if (p[c.drawer2].bot) {
            c.ink2 = sketchByIndex(c.guess1Sub, c.guess1Act);
          }
        }
      }

      if (k === 'guess2') {
        for (const c of this.chains) {
          c.blank2 = !c.ink2 || !c.ink2.length;
        }
      }

      if (k === 'art') {
        const subLen = packObj.subjects.length;
        const actLen = packObj.actions.length;
        const drawHits = new Array(this.n).fill(0);
        const readHits = new Array(this.n).fill(0);
        const intactBonus = new Array(this.n).fill(0);

        for (const c of this.chains) {
          if (!c.blank1) {
            this.gallery.push({
              gid: this.gallery.length,
              author: c.drawer1,
              liar: -1,
              truth: c.truth,
              decoy: c.autoGuess1 ? '' : c.guess1,
              ink: c.ink1
            });
          }

          const g2Complete = !c.blank2 && valid(c.guess2Sub, subLen) && valid(c.guess2Act, actLen);
          if (g2Complete) {
            c.guess2 = packObj.subjects[c.guess2Sub] + packObj.actions[c.guess2Act];
            c.autoGuess2 = false;
          } else {
            c.guess2 = '';
            c.autoGuess2 = true;
          }

          if (!c.blank2) {
            this.gallery.push({
              gid: this.gallery.length,
              author: c.drawer2,
              liar: -1,
              truth: c.guess1 || c.truth,
              decoy: g2Complete ? c.guess2 : '',
              ink: c.ink2
            });
          }

          // 第 1 棒传接计分：drawer1 → guesser1
          c.leg1Hits = 0;
          if (!c.blank1 && !c.autoGuess1) {
            const hitSub = c.guess1Sub === c.truthSub ? 1 : 0;
            const hitAct = c.guess1Act === c.truthAct ? 1 : 0;
            c.leg1Hits = hitSub + hitAct;
            if (c.leg1Hits > 0) {
              p[c.drawer1].delta += c.leg1Hits;
              p[c.guesser1].delta += c.leg1Hits;
              p[c.drawer1].stat.guessed += c.leg1Hits;
              p[c.guesser1].stat.readArt += c.leg1Hits;
              drawHits[c.drawer1] += c.leg1Hits;
              readHits[c.guesser1] += c.leg1Hits;
            }
            if (c.leg1Hits < 2) {
              p[c.guesser1].stat.drifted++;
            }
          }

          // 第 2 棒传接计分：drawer2 → guesser2
          c.leg2Hits = 0;
          if (!c.blank2 && !c.autoGuess2) {
            const hitSub = c.guess2Sub === c.guess1Sub ? 1 : 0;
            const hitAct = c.guess2Act === c.guess1Act ? 1 : 0;
            c.leg2Hits = hitSub + hitAct;
            if (c.leg2Hits > 0) {
              p[c.drawer2].delta += c.leg2Hits;
              p[c.guesser2].delta += c.leg2Hits;
              p[c.drawer2].stat.guessed += c.leg2Hits;
              p[c.guesser2].stat.readArt += c.leg2Hits;
              drawHits[c.drawer2] += c.leg2Hits;
              readHits[c.guesser2] += c.leg2Hits;
            }
            if (c.leg2Hits < 2) {
              p[c.guesser2].stat.drifted++;
            }
          }

          // 原汁原味传到底彩蛋：首尾完全一致，整条链 4 人全员 +1 ★
          c.intact = Boolean(
            !c.blank1 &&
            !c.autoGuess1 &&
            !c.blank2 &&
            !c.autoGuess2 &&
            c.guess2Sub === c.truthSub &&
            c.guess2Act === c.truthAct
          );
          if (c.intact) {
            for (const uid of [c.drawer1, c.guesser1, c.drawer2, c.guesser2]) {
              p[uid].delta += 1;
              intactBonus[uid] += 1;
            }
          }
        }

        for (const a of p) {
          a.a += a.delta;
          a.note =
            '两幅画被猜中 ' +
            drawHits[a.id] +
            '/4 项 · 猜画命中 ' +
            readHits[a.id] +
            '/4 项' +
            (intactBonus[a.id] ? ' · 传到底彩蛋 +' + intactBonus[a.id] + '★' : '');
        }
      }

      if (k === 'split') {
        const ranking = this.ids.slice().sort((i, j) => p[j].a - p[i].a || p[i].ticket - p[j].ticket);
        ranking.forEach((id, i) => {
          p[id].rank = i + 1;
          p[id].team = i < Math.ceil(this.n / 2) ? 0 : 1;
        });
        this.chains = [];
      }

      if (k === 'brief') this.deck = shuffle(puzzles);

      if (k === 'signal') {
        this.board = field();
        for (const team of [0, 1]) {
          const ids = shuffle(this.ids.filter(id => p[id].team === team));
          ids.forEach((id, i) => {
            const a = p[id];
            a.left = ids[(i + ids.length - 1) % ids.length];
            a.right = ids[(i + 1) % ids.length];
            a.trap = -1;
            a.steps = [];
            a.code = [];
            a.answer = -1;
            if (team) {
              a.puzzle = this.deck[((r - 1) * ids.length + i) % this.deck.length];
              const distract = shuffle(puzzles.filter(x => x[0] !== a.puzzle[0]));
              const similar = distract.find(x => x.slice(1).some(v => a.puzzle.slice(1).includes(v)));
              a.options = shuffle([
                a.puzzle,
                similar,
                ...distract.filter(x => x !== similar).slice(0, 2)
              ]).map(x => x[0]);
            }
          });
        }
      }

      if (k === 'duel') {
        for (const a of p) {
          const left = p[a.left];
          const right = p[a.right];
          if (!a.team) {
            const hit = a.steps.indexOf(left.trap);
            const snared = right.steps.includes(a.trap);
            const gained = a.steps
              .slice(0, hit < 0 ? 3 : hit)
              .filter(x => this.board.stars.includes(x)).length;
            if (hit >= 0) a.stat.stepped++;
            if (snared) a.stat.snared++;
            a.delta = gained + (snared ? 2 : 0);
            a.note =
              (hit < 0 ? '避开埋伏' : '第 ' + (hit + 1) + ' 步踩中 ' + left.name + ' 的陷阱') +
              '，捡到 ' +
              gained +
              ' 星。' +
              (snared ? '你截住了 ' + right.name + '，另加 2 星。' : '对手没踩中你的陷阱。');
          } else {
            const read = Boolean(left.code.length && left.options[a.answer] === left.puzzle[0]);
            const sent = Boolean(a.code.length && a.options[right.answer] === a.puzzle[0]);
            if (read) a.stat.telegraph++;
            if (sent) a.stat.telegraph++;
            a.delta = (read ? 2 : 0) + (sent ? (a.code.length === 1 ? 2 : 1) : 0);
            a.note =
              left.name +
              ' 发的是「' +
              left.puzzle[0] +
              '」' +
              (read ? '，猜中 +2。' : '，没猜中。') +
              right.name +
              (sent
                ? ' 看懂了你的「' + a.puzzle[0] + '」 +' + (a.code.length === 1 ? 2 : 1) + '。'
                : ' 没看懂你的「' + a.puzzle[0] + '」。');
          }
          a.b += a.delta;
        }
      }

      if (k === 'merge') {
        for (const team of [0, 1]) {
          this.ids
            .filter(id => p[id].team === team)
            .sort((i, j) => p[j].b - p[i].b || p[i].rank - p[j].rank)
            .forEach((id, i) => {
              const a = p[id];
              a.sub = i + 1;
              a.seed = 2 * i + team + 1;
              a.f = 3 - Math.floor(((a.seed - 1) * 4) / this.n);
              a.start = a.f;
            });
        }
      }

      if (k === 'show') {
        const ids = shuffle(this.ids);
        const at = i => ids[i % this.n];
        if (!this.reel || !this.reel.length) this.reel = shuffle(this.gallery);
        this.frames = [];
        const themeIdx = this.currentThemeIndex;
        for (const a of p) {
          a.writes = [];
          a.ballots = [];
          a.boost = -1;
        }
        const words = getPackWords(this.pack);
        for (let i = 0; i < this.n; i++) {
          if (!this.reel.length) this.reel = shuffle(this.gallery);
          const seenGids = new Set(this.frames.map(f => f.pic.gid));
          const fresh = this.reel.findIndex(pic => !seenGids.has(pic.gid));
          let pic;
          if (this.reel.length) {
            pic = fresh < 0 ? this.reel.pop() : this.reel.splice(fresh, 1)[0];
          } else {
            const fallbackWord = pick(words);
            pic = {
              gid: -1 - i,
              author: -1,
              liar: -1,
              truth: fallbackWord.label,
              decoy: '',
              ink: sketchWord(fallbackWord)
            };
          }
          const lines = shuffle(captions[themeIdx]);
          const f = {
            pic,
            theme: themes[themeIdx],
            writers: [at(i), at(i + 1)],
            judges: [at(i + 2), at(i + 3)],
            lines: ['', ''],
            choices: [lines.slice(0, 3), lines.slice(3)],
            order: shuffle([0, 1]),
            votes: {}
          };
          this.frames.push(f);
          f.writers.forEach(id => p[id].writes.push(i));
          f.judges.forEach(id => p[id].ballots.push(i));
        }
      }

      if (k === 'hide') {
        for (const f of this.frames) {
          f.auto = f.lines.map(s => !s);
          f.lines = f.lines.map((s, i) => s || f.choices[i][0]);
        }
      }

      if (k === 'stop') {
        for (const [idx, f] of this.frames.entries()) {
          f.tally = [0, 0];
          for (const v of Object.values(f.votes)) f.tally[f.order[v]]++;
          f.writers.forEach((id, i) => {
            if (!f.auto[i]) {
              p[id].stat.votes += f.tally[i];
              p[id].delta += f.tally[i] * (p[id].boost === p[id].writes.indexOf(idx) ? 2 : 1);
            }
          });
          // 收集高光作品（供终局名画整活报海报展示）
          const winSide = f.tally[0] >= f.tally[1] ? 0 : 1;
          const loseSide = 1 - winSide;
          const humanScore = (f.auto[winSide] ? 0 : 10) + f.tally[winSide] * 3 + (f.tally[0] + f.tally[1]);
          this.highlights.push({
            gid: f.pic.gid,
            round: r,
            theme: f.theme || themes[this.currentThemeIndex],
            ink: f.pic.ink,
            author: f.pic.author,
            liar: f.pic.liar ?? -1,
            truth: f.pic.truth || '',
            decoy: f.pic.decoy || '',
            winLine: f.lines[winSide],
            winWriter: f.writers[winSide],
            winAuto: f.auto[winSide],
            winVotes: f.tally[winSide],
            loseLine: f.lines[loseSide],
            loseWriter: f.writers[loseSide],
            loseAuto: f.auto[loseSide],
            loseVotes: f.tally[loseSide],
            score: humanScore
          });
        }
        for (const a of p) a.f += a.delta;
      }

      this.botPlay();
    }

    tick(now = Date.now()) {
      while (this.key !== 'end' && this.until <= now) {
        this.advance(this.until);
      }
    }

    botPlay() {
      const packObj = PACKS[this.pack] || PACKS.classic;
      const subLen = packObj.subjects.length;
      const actLen = packObj.actions.length;

      for (const a of this.p.filter(p => p.bot)) {
        const k = this.key;
        if (k === 'draw' || k === 'redraw') {
          a.passed = true;
        }
        if (k === 'guess1') {
          const c = this.chains[a.chainGuess1];
          if (c) {
            const sub = c.blank1
              ? Math.floor(Math.random() * subLen)
              : Math.random() < 0.65
                ? c.truthSub
                : pickOther(c.truthSub, subLen);
            const act = c.blank1
              ? Math.floor(Math.random() * actLen)
              : Math.random() < 0.65
                ? c.truthAct
                : pickOther(c.truthAct, actLen);
            this.play(a.id, 'guess', [sub, act]);
            a.passed = true;
          }
        }
        if (k === 'guess2') {
          const c = this.chains[a.chainGuess2];
          if (c && !c.blank2) {
            const sub = Math.random() < 0.65 ? c.guess1Sub : pickOther(c.guess1Sub, subLen);
            const act = Math.random() < 0.65 ? c.guess1Act : pickOther(c.guess1Act, actLen);
            this.play(a.id, 'guess', [sub, act]);
          }
          a.passed = true;
        }
        if (k === 'signal') {
          if (a.team) this.play(a.id, 'code', a.puzzle.slice(1, Math.random() < 0.25 ? 2 : 3));
          else a.trap = pick(this.board.stars);
        }
        if (k === 'lock') {
          const src = this.p[a.left];
          if (!a.team) a.steps = botRoute(this.board);
          else if (src.code.length) {
            a.answer = Math.random() < 0.72 ? src.options.indexOf(src.puzzle[0]) : pick([0, 1, 2, 3]);
          }
        }
        if (k === 'show') {
          a.boost = pick([0, 1]);
          a.writes.forEach((idx, i) => {
            const f = this.frames[idx];
            this.play(a.id, 'line', [i, pick(f.choices[f.writers.indexOf(a.id)])]);
          });
        }
        if (k === 'hide') {
          for (let i = 0; i < 2; i++) this.play(a.id, 'ballot', [i, pick([0, 1])]);
        }
      }
    }

    play(id, op, v) {
      const a = this.p[id];
      const k = this.key;
      if (!a) return false;
      const packObj = PACKS[this.pack] || PACKS.classic;
      const subLen = packObj.subjects.length;
      const actLen = packObj.actions.length;

      if (k === 'draw' && op === 'ink' && validInk(v)) {
        this.chains[a.chainDraw1].ink1 = v;
        if (!v.length) a.passed = false;
        return true;
      }
      if (k === 'draw' && op === 'pass' && typeof v === 'boolean') {
        const c = this.chains[a.chainDraw1];
        if (v && (!c.ink1 || !c.ink1.length)) return false;
        a.passed = v;
        return true;
      }
      if (k === 'guess1' && op === 'guess' && Array.isArray(v) && v.length === 2) {
        const okSub = v[0] === -1 || valid(v[0], subLen);
        const okAct = v[1] === -1 || valid(v[1], actLen);
        if (!okSub || !okAct) return false;
        const c = this.chains[a.chainGuess1];
        c.guess1Sub = v[0];
        c.guess1Act = v[1];
        if (v[0] < 0 || v[1] < 0) a.passed = false;
        return true;
      }
      if (k === 'guess1' && op === 'pass' && typeof v === 'boolean') {
        const c = this.chains[a.chainGuess1];
        if (v && (!valid(c.guess1Sub, subLen) || !valid(c.guess1Act, actLen))) return false;
        a.passed = v;
        return true;
      }
      if (k === 'redraw' && op === 'ink' && validInk(v)) {
        this.chains[a.chainDraw2].ink2 = v;
        if (!v.length) a.passed = false;
        return true;
      }
      if (k === 'redraw' && op === 'pass' && typeof v === 'boolean') {
        const c = this.chains[a.chainDraw2];
        if (v && (!c.ink2 || !c.ink2.length)) return false;
        a.passed = v;
        return true;
      }
      if (k === 'guess2' && op === 'guess' && Array.isArray(v) && v.length === 2) {
        const c = this.chains[a.chainGuess2];
        if (c.blank2) return false;
        const okSub = v[0] === -1 || valid(v[0], subLen);
        const okAct = v[1] === -1 || valid(v[1], actLen);
        if (!okSub || !okAct) return false;
        c.guess2Sub = v[0];
        c.guess2Act = v[1];
        if (v[0] < 0 || v[1] < 0) a.passed = false;
        return true;
      }
      if (k === 'guess2' && op === 'pass' && typeof v === 'boolean') {
        const c = this.chains[a.chainGuess2];
        if (v && !c.blank2 && (!valid(c.guess2Sub, subLen) || !valid(c.guess2Act, actLen))) return false;
        a.passed = v;
        return true;
      }
      if (k === 'signal' && !a.team && op === 'trap' && valid(v, 16) && v !== this.board.start && dist(this.board.start, v) <= 3) {
        a.trap = v;
        return true;
      }
      if (k === 'lock' && !a.team && op === 'steps' && pathOK(this.board.start, v)) {
        a.steps = v.slice();
        return true;
      }
      if (k === 'signal' && a.team && op === 'code' && Array.isArray(v) && v.length <= 2 && v.every(x => valid(x, symbols.length))) {
        a.code = v.slice();
        return true;
      }
      if (k === 'lock' && a.team && op === 'answer' && valid(v, 4) && this.p[a.left].code.length) {
        a.answer = v;
        return true;
      }
      if (k === 'show' && op === 'line' && Array.isArray(v) && valid(v[0], 2) && typeof v[1] === 'string' && [...v[1]].length <= 24) {
        const f = this.frames[a.writes[v[0]]];
        f.lines[f.writers.indexOf(id)] = v[1].replace(/[\x00-\x1F]/g, '').trim();
        return true;
      }
      if (k === 'show' && op === 'boost' && valid(v, 2)) {
        a.boost = v;
        return true;
      }
      if (k === 'hide' && op === 'ballot' && Array.isArray(v) && valid(v[0], 2) && valid(v[1], 2)) {
        this.frames[a.ballots[v[0]]].votes[id] = v[1];
        return true;
      }
      return false;
    }

    computeAwards() {
      const p = this.p;
      const awards = [];
      const topBy = (fn, title, badge, descFn) => {
        let best = null;
        let bestVal = 0;
        for (const u of p) {
          const val = fn(u);
          if (val > bestVal) {
            bestVal = val;
            best = u;
          }
        }
        if (best && bestVal > 0) {
          awards.push({
            title,
            badge,
            userId: best.id,
            userName: best.name,
            desc: descFn(bestVal)
          });
        }
      };

      topBy(u => u.stat.guessed, '灵魂画手', '🎨', v => '画作被猜中 ' + v + ' 项');
      topBy(u => u.stat.drifted, '带偏大师', '🌀', v => '把传画带偏 ' + v + ' 次');
      topBy(u => u.stat.readArt, '火眼金睛', '🔍', v => '看画猜词命中 ' + v + ' 项');
      topBy(u => u.stat.votes, '热梗之王', '🎤', v => '决赛配文狂揽 ' + v + ' 票');
      topBy(u => u.stat.snared, '头号老六', '🦊', v => '埋雷截胡 ' + v + ' 次');
      topBy(u => u.stat.telegraph, '灵魂电波', '📡', v => '表情急电默契连中 ' + v + ' 次');
      topBy(u => u.stat.stepped, '排雷先锋', '💣', v => '以身试雷 ' + v + ' 次');

      return awards;
    }

    getTopHighlights(limit = 3) {
      const sorted = this.highlights
        .slice()
        .sort((a, b) => b.score - a.score || b.winVotes - a.winVotes);
      const picked = [];
      const usedGids = new Set();
      for (const h of sorted) {
        if (picked.length >= limit) break;
        if (h.gid >= 0 && usedGids.has(h.gid)) continue;
        usedGids.add(h.gid);
        picked.push({
          theme: h.theme,
          ink: h.ink,
          author: h.author,
          authorName: h.author >= 0 ? this.p[h.author].name : '备用线稿',
          liar: h.liar,
          liarName: h.liar >= 0 ? this.p[h.liar].name : '',
          truth: h.truth,
          decoy: h.decoy || '',
          winLine: h.winLine,
          winWriterName: h.winAuto ? '系统补位' : this.p[h.winWriter].name,
          winVotes: h.winVotes,
          loseLine: h.loseLine,
          loseWriterName: h.loseAuto ? '系统补位' : this.p[h.loseWriter].name,
          loseVotes: h.loseVotes
        });
      }
      return picked;
    }

    view(id, now = Date.now()) {
      const k = this.key;
      const p = this.p;
      const a = p[id];
      const packObj = PACKS[this.pack] || PACKS.classic;
      const users = p.map(({ id: uid, name, bot, ticket, a: sa, b: sb, f: sf, team, rank, sub, seed, start, delta }) => ({
        id: uid,
        name,
        bot,
        ticket,
        a: sa,
        b: sb,
        f: sf,
        team,
        rank,
        sub,
        seed,
        start,
        delta
      }));
      const out = {
        mode: this.mode,
        pack: this.pack,
        rounds: this.roundsConfig,
        users,
        id,
        k,
        at: this.at,
        r: this.round,
        ch: this.chapter,
        until: this.until,
        hurried: Boolean(this.hurried),
        now,
        passed: Boolean(a.passed),
        passStats: PASS_STAGES.has(k) ? this.passStats() : null,
        me: { ...users[id], note: a.note, left: a.left, right: a.right }
      };

      if (k === 'draw') {
        const c = this.chains[a.chainDraw1];
        out.draw = {
          leg: 1,
          word: c.truth,
          fromUser: -1,
          nextUser: c.guesser1,
          ink: c.ink1
        };
      }
      if (k === 'guess1') {
        const c = this.chains[a.chainGuess1];
        out.relayGuess = {
          leg: 2,
          fromUser: c.drawer1,
          nextUser: c.drawer2,
          ink: c.blank1 ? [] : c.ink1,
          blank: Boolean(c.blank1),
          subjects: packObj.subjects,
          actions: packObj.actions,
          sub: c.guess1Sub,
          act: c.guess1Act
        };
      }
      if (k === 'redraw') {
        const c = this.chains[a.chainDraw2];
        out.draw = {
          leg: 3,
          word: c.guess1,
          fromUser: c.guesser1,
          nextUser: c.guesser2,
          ink: c.ink2
        };
      }
      if (k === 'guess2') {
        const c = this.chains[a.chainGuess2];
        out.relayGuess = {
          leg: 4,
          fromUser: c.drawer2,
          nextUser: -1,
          ink: c.blank2 ? [] : c.ink2,
          blank: Boolean(c.blank2),
          subjects: packObj.subjects,
          actions: packObj.actions,
          sub: c.guess2Sub,
          act: c.guess2Act
        };
      }
      if (k === 'art') {
        const chainOrder = [
          { cid: a.chainDraw1, myRole: 1 },
          { cid: a.chainGuess1, myRole: 2 },
          { cid: a.chainDraw2, myRole: 3 },
          { cid: a.chainGuess2, myRole: 4 }
        ];
        out.art = chainOrder.map(({ cid, myRole }) => {
          const c = this.chains[cid];
          return {
            cid,
            myRole,
            drawer1: c.drawer1,
            guesser1: c.guesser1,
            drawer2: c.drawer2,
            guesser2: c.guesser2,
            truth: c.truth,
            ink1: c.ink1,
            blank1: Boolean(c.blank1),
            guess1: c.guess1,
            autoGuess1: Boolean(c.autoGuess1),
            leg1Hits: c.leg1Hits,
            ink2: c.ink2,
            blank2: Boolean(c.blank2),
            guess2: c.guess2,
            autoGuess2: Boolean(c.autoGuess2),
            leg2Hits: c.leg2Hits,
            intact: Boolean(c.intact)
          };
        });
      }
      if (['signal', 'lock', 'duel'].includes(k)) {
        const src = p[a.left];
        if (a.team) {
          if (k === 'signal') out.send = { title: a.puzzle[0], code: a.code };
          if (k === 'lock') out.read = { code: src.code, options: src.options, answer: a.answer };
          if (k === 'duel') out.codes = [a.code, src.code];
        } else {
          out.board = { ...this.board, trap: a.trap, steps: a.steps };
          if (k === 'duel') Object.assign(out.board, { mine: src.trap, other: p[a.right].steps });
        }
      }
      if (k === 'show' || k === 'stop') {
        out.theme = themes[this.currentThemeIndex];
        out.boost = a.boost;
        out.writes = a.writes.map(i => {
          const f = this.frames[i];
          const side = f.writers.indexOf(id);
          if (k === 'show') return { ink: f.pic.ink, line: f.lines[side], choices: f.choices[side] };
          return {
            ink: f.pic.ink,
            author: f.pic.author,
            writers: f.writers,
            lines: f.lines,
            tally: f.tally,
            auto: f.auto,
            side
          };
        });
      }
      if (k === 'hide') {
        out.theme = themes[this.currentThemeIndex];
        out.ballots = a.ballots.map(i => {
          const f = this.frames[i];
          return { ink: f.pic.ink, lines: f.order.map(j => f.lines[j]), vote: f.votes[id] };
        });
      }
      if (k === 'end') {
        out.awards = this.computeAwards();
        out.highlights = this.getTopHighlights(3);
      }
      return out;
    }
  }

  return {
    Match,
    DEFAULT_MODE,
    MODES,
    PACKS,
    PASS_STAGES,
    HURRY_SECONDS,
    REACTIONS,
    RANDOM_NAMES,
    plan,
    buildSchedule,
    stages,
    labels,
    validInk,
    validExtra,
    strokeLength,
    pathOK,
    symbols,
    themes,
    dist
  };
})();

module.exports = Party;
