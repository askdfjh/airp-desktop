/**
 * PU-E1：附件图片输出格式。
 * 只做纯逻辑（透明检测），canvas 相关留在 AttachmentPicker。
 */

/**
 * 判断 RGBA 像素数据里是否存在透明像素（alpha < 255）。
 * @param data canvas.getImageData().data
 * @param step 采样步长（字节）；至少 4（一个像素），越大越快、越可能漏判
 */
export function hasTransparency(data: Uint8ClampedArray | number[], step = 16): boolean {
  const stride = Math.max(4, Math.floor(step / 4) * 4 || 4);
  const n = data.length;
  for (let i = stride - 1; i < n; i += stride) {
    if (data[i] < 255) return true;
  }
  // 步长可能跳过最后一个像素：补查一次
  if (n >= 4 && data[n - 1] < 255) return true;
  return false;
}
