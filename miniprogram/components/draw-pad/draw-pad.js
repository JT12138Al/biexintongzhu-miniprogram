'use strict';

const Party = require('../../utils/game');
const { validExtra, strokeLength } = Party;

function getDpr() {
  try {
    if (wx.getWindowInfo) return wx.getWindowInfo().pixelRatio || 2;
    return wx.getSystemInfoSync().pixelRatio || 2;
  } catch (_) {
    return 2;
  }
}

Component({
  properties: {
    // 切换轮次或阶段时变化，用于重置本地草稿
    stageKey: {
      type: String,
      value: ''
    },
    extraMode: {
      type: Boolean,
      value: false
    },
    baseInk: {
      type: Array,
      value: []
    },
    initialInk: {
      type: Array,
      value: []
    },
    savedCount: {
      type: Number,
      value: 0
    }
  },

  data: {
    strokeCount: 0,
    statusText: '抬手自动保存',
    inkPct: 0
  },

  observers: {
    stageKey(nextKey) {
      if (nextKey !== this._loadedKey) {
        this._loadedKey = nextKey;
        this._lines = (this.properties.initialInk || []).map(l => l.slice());
        this._stroke = null;
        this.updateStatus();
        this.redraw();
      }
    },
    baseInk() {
      this.redraw();
    },
    savedCount() {
      this.updateStatus();
    }
  },

  lifetimes: {
    created() {
      this._lines = [];
      this._stroke = null;
      this._loadedKey = '';
      this._canvas = null;
      this._ctx = null;
      this._w = 0;
      this._h = 0;
      this._rect = null;
    },
    ready() {
      this._loadedKey = this.properties.stageKey;
      this._lines = (this.properties.initialInk || []).map(l => l.slice());
      this.updateStatus();
      this.initCanvas();
    },
    detached() {
      this._canvas = null;
      this._ctx = null;
    }
  },

  methods: {
    initCanvas() {
      const query = this.createSelectorQuery();
      query
        .select('#drawCanvas')
        .fields({ node: true, size: true, rect: true })
        .exec(res => {
          const item = res && res[0];
          if (!item || !item.node || !item.width || !item.height) return;
          const canvas = item.node;
          const dpr = getDpr();
          canvas.width = Math.round(item.width * dpr);
          canvas.height = Math.round(item.height * dpr);
          const ctx = canvas.getContext('2d');
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          this._canvas = canvas;
          this._ctx = ctx;
          this._w = item.width;
          this._h = item.height;
          this._rect = { left: item.left, top: item.top, width: item.width, height: item.height };
          this.redraw();
        });
    },

    totalCoords() {
      return this._lines.reduce((sum, l) => sum + l.length, 0);
    },

    updateStatus() {
      const count = this._lines.length;
      const saved = this.properties.savedCount;
      const text = this.properties.extraMode
        ? '已添 ' + count + ' / 3 笔' + (saved === count && count > 0 ? ' · 已同步' : '')
        : '已画 ' + count + ' 笔' + (saved === count && count > 0 ? ' · 已自动保存' : ' · 抬手自动保存');
      this.setData({ strokeCount: count, statusText: text });
    },

    redraw() {
      const ctx = this._ctx;
      if (!ctx || !this._w || !this._h) return;
      const w = this._w;
      const h = this._h;
      ctx.clearRect(0, 0, w, h);

      ctx.strokeStyle = '#1f2036';
      ctx.lineWidth = Math.max(3, w * 0.012);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const all = (this.properties.baseInk || []).concat(this._lines || []);
      for (const line of all) {
        if (!Array.isArray(line) || line.length < 2) continue;
        ctx.beginPath();
        const x0 = (line[0] / 1000) * w;
        const y0 = (line[1] / 1000) * h;
        ctx.moveTo(x0, y0);
        if (line.length === 2) {
          ctx.lineTo(x0 + 0.1, y0 + 0.1);
        } else {
          for (let i = 2; i < line.length; i += 2) {
            ctx.lineTo((line[i] / 1000) * w, (line[i + 1] / 1000) * h);
          }
        }
        ctx.stroke();
      }
    },

    extractPoint(e) {
      const touch = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
      if (!touch || !this._w || !this._h) return null;
      let xPx = typeof touch.x === 'number' ? touch.x : touch.clientX - (this._rect ? this._rect.left : 0);
      let yPx = typeof touch.y === 'number' ? touch.y : touch.clientY - (this._rect ? this._rect.top : 0);
      const norm = v => Math.max(0, Math.min(1000, Math.round(1000 * v)));
      return [norm(xPx / this._w), norm(yPx / this._h)];
    },

    onTouchStart(e) {
      if (this._stroke) return;
      if (this.properties.extraMode && this._lines.length >= 3) {
        wx.showToast({ title: '三笔已用完，可撤销再画', icon: 'none' });
        return;
      }
      if (this._lines.length >= 100 || this.totalCoords() >= 8000) {
        wx.showToast({ title: '画布已满，可以撤一笔', icon: 'none' });
        return;
      }
      const pt = this.extractPoint(e);
      if (!pt) return;
      this._stroke = [pt[0], pt[1]];
      this._lines.push(this._stroke);
      this.setData({ inkPct: 0 });
      this.redraw();
    },

    onTouchMove(e) {
      if (!this._stroke) return;
      if (this.totalCoords() >= 8000) return;
      const pt = this.extractPoint(e);
      if (!pt) return;
      const s = this._stroke;
      const lastX = s[s.length - 2];
      const lastY = s[s.length - 1];
      // 去抖抽稀：过滤过于密集的相邻点，减小笔迹体积同时保持流畅
      if (Math.abs(pt[0] - lastX) + Math.abs(pt[1] - lastY) < 6) return;

      s.push(pt[0], pt[1]);
      if (this.properties.extraMode) {
        if (!validExtra(this._lines)) {
          s.splice(-2);
          this.setData({ inkPct: 100 });
          return;
        }
        const pct = Math.min(100, Math.round((strokeLength(s) / 1250) * 100));
        if (Math.abs(pct - this.data.inkPct) >= 4) {
          this.setData({ inkPct: pct });
        }
      }
      this.redraw();
    },

    onTouchEnd() {
      if (!this._stroke) return;
      this._stroke = null;
      this.setData({ inkPct: 0 });
      this.emitCommit();
    },

    onUndo() {
      if (this._stroke || !this._lines.length) return;
      this._lines.pop();
      this.redraw();
      this.emitCommit();
    },

    onClear() {
      if (this._stroke || !this._lines.length) return;
      this._lines = [];
      this.redraw();
      this.emitCommit();
    },

    emitCommit() {
      this.updateStatus();
      const snapshot = this._lines.map(l => l.slice());
      this.triggerEvent('commit', { ink: snapshot });
    }
  }
});
