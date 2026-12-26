'use strict';

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCard(ctx, x, y, w, h, r, fill) {
  // 粗描边硬阴影，复刻卡片风
  roundRect(ctx, x, y + 6, w, h, r);
  ctx.fillStyle = '#1f2036';
  ctx.fill();

  roundRect(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#1f2036';
  ctx.stroke();
}

function drawInk(ctx, ink, x, y, w, h) {
  if (!Array.isArray(ink) || !ink.length) return;
  const ratio = 1000 / 600;
  let drawW = w;
  let drawH = w / ratio;
  if (drawH > h) {
    drawH = h;
    drawW = h * ratio;
  }
  const ox = x + (w - drawW) / 2;
  const oy = y + (h - drawH) / 2;

  ctx.save();
  ctx.strokeStyle = '#1f2036';
  ctx.lineWidth = Math.max(2.5, drawW * 0.012);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const line of ink) {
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
  ctx.restore();
}

function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
  const chars = [...String(text || '')];
  let line = '';
  let lineNum = 0;
  for (let i = 0; i < chars.length; i++) {
    const test = line + chars[i];
    if (ctx.measureText(test).width > maxWidth && line) {
      lineNum++;
      if (lineNum >= maxLines) {
        ctx.fillText(line.slice(0, -1) + '…', x, y);
        return y + lineHeight;
      }
      ctx.fillText(line, x, y);
      y += lineHeight;
      line = chars[i];
    } else {
      line = test;
    }
  }
  if (line) {
    ctx.fillText(line, x, y);
    y += lineHeight;
  }
  return y;
}

Component({
  properties: {
    visible: {
      type: Boolean,
      value: false
    },
    posterData: {
      type: Object,
      value: null
    }
  },

  data: {
    generating: false,
    imagePath: '',
    errorText: '',
    canvasW: 750,
    canvasH: 1200
  },

  observers: {
    visible(show) {
      if (show && this.properties.posterData) {
        this.generatePoster();
      }
    }
  },

  methods: {
    noop() {},

    onClose() {
      this.triggerEvent('close');
    },

    generatePoster() {
      const info = this.properties.posterData;
      if (!info) return;
      const highlights = (info.highlights || []).slice(0, 3);
      const awards = (info.awards || []).slice(0, 4);
      const awardRows = Math.ceil(awards.length / 2);
      const canvasW = 750;
      const canvasH = 400 + (awardRows ? awardRows * 94 + 34 : 0) + highlights.length * 320 + 130;

      this.setData({ generating: true, imagePath: '', errorText: '', canvasW, canvasH }, () => {
        wx.nextTick(() => {
          setTimeout(() => this.renderCanvas(info, highlights, awards, canvasW, canvasH), 80);
        });
      });
    },

    renderCanvas(info, highlights, awards, W, H) {
      const query = this.createSelectorQuery();
      query
        .select('#posterCanvas')
        .fields({ node: true, size: true })
        .exec(res => {
          const item = res && res[0];
          if (!item || !item.node) {
            this.setData({ generating: false, errorText: '画布初始化失败，请重试' });
            return;
          }
          const canvas = item.node;
          const dpr = 2;
          canvas.width = W * dpr;
          canvas.height = H * dpr;
          const ctx = canvas.getContext('2d');
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          // 纸质背景 + 波点
          ctx.fillStyle = '#faf8f1';
          ctx.fillRect(0, 0, W, H);
          ctx.fillStyle = '#dfdcf2';
          for (let px = 20; px < W; px += 28) {
            for (let py = 20; py < H; py += 28) {
              ctx.beginPath();
              ctx.arc(px, py, 2, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          // 顶部报头
          drawCard(ctx, 32, 30, W - 64, 152, 26, '#5148ca');
          ctx.fillStyle = '#ffdb5d';
          ctx.font = 'bold 24px sans-serif';
          ctx.fillText('BIEXIN TONGZHUO  ·  本桌名画整活报', 60, 74);

          ctx.fillStyle = '#ffffff';
          ctx.font = '900 44px sans-serif';
          ctx.fillText('画得离谱，梗更离谱！', 60, 128);

          ctx.fillStyle = '#e5e2ff';
          ctx.font = 'bold 22px sans-serif';
          ctx.fillText((info.modeName || '三关派对赛') + '  ·  ' + info.playerCount + ' 人同桌战报', 60, 162);

          // 冠军卡片
          let y = 212;
          drawCard(ctx, 32, y, W - 64, 146, 24, '#ffdb5d');
          ctx.fillStyle = '#1f2036';
          ctx.font = 'bold 24px sans-serif';
          ctx.fillText('🏆  终场总冠军', 60, y + 44);

          ctx.font = '900 44px sans-serif';
          ctx.fillText(info.championName + '  ·  ' + info.championStars + ' ★', 60, y + 98);

          ctx.font = 'bold 22px sans-serif';
          ctx.fillStyle = '#3f3f58';
          const subLine = info.comebackText || ('全桌共 ' + info.playerCount + ' 位玩家完成三关较量');
          ctx.fillText(subLine, 60, y + 130);

          y += 174;

          // 趣味颁奖墙
          if (awards.length) {
            ctx.fillStyle = '#1f2036';
            ctx.font = '900 26px sans-serif';
            ctx.fillText('本桌趣味头衔', 36, y + 20);
            y += 36;
            const colW = (W - 64 - 18) / 2;
            awards.forEach((aw, idx) => {
              const col = idx % 2;
              const row = Math.floor(idx / 2);
              const ax = 32 + col * (colW + 18);
              const ay = y + row * 94;
              drawCard(ctx, ax, ay, colW, 80, 18, col === 0 ? '#aff0cf' : '#e6e3ff');
              ctx.fillStyle = '#1f2036';
              ctx.font = '900 24px sans-serif';
              ctx.fillText(aw.badge + ' ' + aw.title + '：' + aw.userName, ax + 16, ay + 34);
              ctx.fillStyle = '#484863';
              ctx.font = '20px sans-serif';
              ctx.fillText(aw.desc, ax + 16, ay + 64);
            });
            y += Math.ceil(awards.length / 2) * 94 + 16;
          }

          // 高光名画精选
          if (highlights.length) {
            ctx.fillStyle = '#1f2036';
            ctx.font = '900 26px sans-serif';
            ctx.fillText('本桌高光魔改名画', 36, y + 20);
            y += 36;

            highlights.forEach(h => {
              drawCard(ctx, 32, y, W - 64, 294, 24, '#ffffff');

              // 左侧画框
              const boxX = 52;
              const boxY = y + 24;
              const boxW = 300;
              const boxH = 200;
              roundRect(ctx, boxX, boxY, boxW, boxH, 16);
              ctx.fillStyle = '#fcfbf7';
              ctx.fill();
              ctx.lineWidth = 3;
              ctx.strokeStyle = '#dcd9ea';
              ctx.stroke();
              drawInk(ctx, h.ink, boxX + 8, boxY + 8, boxW - 16, boxH - 16);

              // 画作署名
              ctx.fillStyle = '#55556e';
              ctx.font = '20px sans-serif';
              const artCredit =
                '画：' + h.authorName + (h.liarName ? '  /  添笔：' + h.liarName : '');
              ctx.fillText(artCredit, boxX, boxY + boxH + 34);

              // 右侧配文与主题
              const rx = 374;
              const rw = W - rx - 52;

              // 主题标签
              roundRect(ctx, rx, boxY, 190, 38, 10);
              ctx.fillStyle = '#ffdb5d';
              ctx.fill();
              ctx.fillStyle = '#1f2036';
              ctx.font = 'bold 21px sans-serif';
              ctx.fillText('# ' + h.theme, rx + 12, boxY + 26);

              // 票数标签
              roundRect(ctx, rx + 200, boxY, 96, 38, 10);
              ctx.fillStyle = '#ffb4a1';
              ctx.fill();
              ctx.fillStyle = '#1f2036';
              ctx.fillText(h.winVotes + ' 票', rx + 224, boxY + 26);

              // 获胜神配文
              ctx.fillStyle = '#1f2036';
              ctx.font = '900 30px sans-serif';
              drawWrappedText(ctx, '“' + h.winLine + '”', rx, boxY + 90, rw, 40, 3);

              // 配文作者
              ctx.fillStyle = '#5148ca';
              ctx.font = 'bold 22px sans-serif';
              ctx.fillText('—— 配梗：' + h.winWriterName, rx, boxY + 210);

              if (h.truth) {
                ctx.fillStyle = '#757591';
                ctx.font = '20px sans-serif';
                const originLine =
                  h.decoy && h.decoy !== h.truth
                    ? '原题：' + h.truth + ' → ' + h.decoy
                    : '原题：' + h.truth;
                drawWrappedText(ctx, originLine, rx, boxY + 242, rw, 26, 1);
              }

              y += 316;
            });
          }

          // 底部邀请栏
          roundRect(ctx, 32, H - 96, W - 64, 68, 18);
          ctx.fillStyle = '#1f2036';
          ctx.fill();
          ctx.fillStyle = '#ffdb5d';
          ctx.font = 'bold 24px sans-serif';
          ctx.fillText('别信同桌 · 4～24人静音派对小游戏', 58, H - 54);
          ctx.fillStyle = '#ffffff';
          ctx.font = '22px sans-serif';
          ctx.fillText('来微信开一桌 →', W - 216, H - 54);

          wx.canvasToTempFilePath(
            {
              canvas,
              fileType: 'png',
              quality: 1,
              success: out => {
                this.setData({ generating: false, imagePath: out.tempFilePath });
              },
              fail: err => {
                console.error('[poster] export failed:', err);
                this.setData({ generating: false, errorText: '图片导出失败，请重试' });
              }
            },
            this
          );
        });
    },

    onSave() {
      const path = this.data.imagePath;
      if (!path) return;
      wx.saveImageToPhotosAlbum({
        filePath: path,
        success: () => {
          wx.showToast({ title: '已保存到相册，快发群里炫耀！', icon: 'none' });
        },
        fail: err => {
          if (err && err.errMsg && err.errMsg.includes('auth deny')) {
            wx.showModal({
              title: '需要相册权限',
              content: '请在设置中开启「添加到相册」权限，再保存整活报。',
              confirmText: '去设置',
              success: r => {
                if (r.confirm) wx.openSetting();
              }
            });
          } else {
            wx.showToast({ title: '保存失败，可长按图片转发', icon: 'none' });
          }
        }
      });
    },

    onShareImage() {
      const path = this.data.imagePath;
      if (!path) return;
      if (wx.showShareImageMenu) {
        wx.showShareImageMenu({
          path,
          fail: () => {
            wx.showToast({ title: '可长按上方图片直接发送给好友', icon: 'none' });
          }
        });
      } else {
        wx.showToast({ title: '请长按上方图片发送给好友', icon: 'none' });
      }
    }
  }
});
