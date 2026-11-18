const BADGE_LIMIT = 99;
const FONT_FAMILY = '"Segoe UI", "Microsoft YaHei", system-ui, sans-serif';

export const ICON_SIZES = [16, 32, 48, 128];

export const ICON_PATHS = {
  16: 'icons/icon16.png',
  32: 'icons/icon32.png',
  48: 'icons/icon48.png',
  128: 'icons/icon128.png',
};

export function badgeLabel(count) {
  const value = Math.max(0, Math.floor(Number(count) || 0));
  return value > BADGE_LIMIT ? `${BADGE_LIMIT}+` : String(value);
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, width, height, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/**
 * 有提醒次数时，整块图标变成红底白字的大数字；次数为 0 时由调用方恢复静态图标。
 */
export function drawCountIcon(size, count) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const label = badgeLabel(count);

  ctx.clearRect(0, 0, size, size);

  const fill = ctx.createLinearGradient(0, 0, size, size);
  fill.addColorStop(0, '#ef5a4f');
  fill.addColorStop(1, '#d92d20');
  ctx.fillStyle = fill;
  roundRect(ctx, 0.5, 0.5, size - 1, size - 1, size * 0.22);
  ctx.fill();

  let fontSize = size * 0.92;
  let metrics;
  for (;;) {
    ctx.font = `800 ${fontSize}px ${FONT_FAMILY}`;
    metrics = ctx.measureText(label);
    const height = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
    if ((metrics.width <= size * 0.84 && height <= size * 0.86) || fontSize <= 4) break;
    fontSize -= 0.5;
  }

  const ascent = metrics.actualBoundingBoxAscent || size * 0.36;
  const descent = metrics.actualBoundingBoxDescent || 0;
  const baseline = size / 2 + (ascent - descent) / 2;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(111,20,15,0.3)';
  ctx.shadowBlur = size * 0.035;
  ctx.shadowOffsetY = size * 0.02;
  ctx.fillText(label, size / 2, baseline);
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  return ctx.getImageData(0, 0, size, size);
}
