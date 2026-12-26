'use strict';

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
    ink: {
      type: Array,
      value: []
    },
    extra: {
      type: Array,
      value: []
    },
    showExtra: {
      type: Boolean,
      value: false
    },
    heightRpx: {
      type: Number,
      value: 260
    },
    compact: {
      type: Boolean,
      value: false
    }
  },

  data: {
    hasInk: false
  },

  observers: {
    'ink, extra, showExtra': function (ink, extra) {
      const hasInk = (Array.isArray(ink) && ink.length > 0) || (Array.isArray(extra) && extra.length > 0);
      const changed = hasInk !== this.data.hasInk;
      if (changed) {
        this.setData({ hasInk }, () => {
          if (hasInk) this.initAndDraw();
        });
      } else if (hasInk) {
        if (this._ctx) this.redraw();
        else this.initAndDraw();
      }
    }
  },

  lifetimes: {
    ready() {
      this._ready = true;
      if (this.data.hasInk) {
        this.initAndDraw();
      }
    },
    detached() {
      this._canvas = null;
      this._ctx = null;
    }
  },

  methods: {
    initAndDraw() {
      if (!this._ready) return;
      const query = this.createSelectorQuery();
      query
        .select('#artCanvas')
        .fields({ node: true, size: true })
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
          this.redraw();
        });
    },

    redraw() {
      const ctx = this._ctx;
      if (!ctx || !this._w || !this._h) return;
      const w = this._w;
      const h = this._h;
      ctx.clearRect(0, 0, w, h);

      // 保持 5:3（1000×600）原始纵横比居中缩放，避免在窄容器里拉伸变形
      const ratio = 1000 / 600;
      let drawW = w;
      let drawH = w / ratio;
      if (drawH > h) {
        drawH = h;
        drawW = h * ratio;
      }
      const ox = (w - drawW) / 2;
      const oy = (h - drawH) / 2;

      const drawStrokes = (list, color) => {
        if (!Array.isArray(list) || !list.length) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(2, drawW * 0.012);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const line of list) {
          if (!Array.isArray(line) || line.length < 2) continue;
          ctx.beginPath();
          const x0 = ox + (line[0] / 1000) * drawW;
          const y0 = oy + (line[1] / 1000) * drawH;
          ctx.moveTo(x0, y0);
          if (line.length === 2) {
            ctx.lineTo(x0 + 0.1, y0 + 0.1);
          } else {
            for (let i = 2; i < line.length; i += 2) {
              ctx.lineTo(ox + (line[i] / 1000) * drawW, oy + (line[i + 1] / 1000) * drawH);
            }
          }
          ctx.stroke();
        }
      };

      drawStrokes(this.properties.ink, '#1f2036');
      if (this.properties.extra && this.properties.extra.length) {
        drawStrokes(this.properties.extra, this.properties.showExtra ? '#df4122' : '#1f2036');
      }
    }
  }
});
