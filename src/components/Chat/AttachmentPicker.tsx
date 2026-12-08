import { useState, useEffect } from "react";
import { Image, FileText, X, Loader2 } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { readFile, stat } from "@tauri-apps/plugin-fs";
import { useProviderStore } from "@/stores/providerStore";
import { useUIStore } from "@/stores/uiStore";
import { modelSupportsImages } from "@/lib/vision";
import { hasTransparency } from "@/lib/imageFormat";
import { extractDocumentText } from "@/lib/documentText";
import { IMAGE_SIZE_LIMIT, FILE_SIZE_LIMIT, MAX_IMAGES, MAX_FILES } from "@/providers/openai";

export interface Attachment {
  id: string;
  type: "image" | "file";
  name: string;
  dataUrl: string; // base64 data URL
  size?: number;
}

interface AttachmentPickerProps {
  attachments: Attachment[];
  onChange: (attachments: Attachment[]) => void;
  disabled?: boolean;
  /** 紧凑模式：只显示按钮，不显示预览 */
  compact?: boolean;
}

// 支持的图片类型
const IMAGE_TYPES = ["png", "jpg", "jpeg", "gif", "webp", "bmp"];
// 支持的文件类型（文本类 + PDF/DOCX 文档）
const FILE_TYPES = ["txt", "md", "json", "csv", "xml", "yaml", "yml", "html", "css", "js", "ts", "tsx", "jsx", "py", "java", "c", "cpp", "h", "hpp", "rs", "go", "sh", "bat", "ps1", "pdf", "docx"];
// PDF / DOCX 单独的大小上限（解析库要整份读进内存）
const DOC_SIZE_LIMIT = 20 * 1024 * 1024;
// 文本附件拼进 prompt 的字符上限（超出截断，避免撑爆上下文）
const MAX_TEXT_CHARS = 200000;
// 图片长边上限，超出等比缩放（降低 base64 体积）
const MAX_IMAGE_EDGE = 1568;

/** 解码文本：优先严格 UTF-8，失败后按 GBK/GB18030 处理。 */
function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("gb18030").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

/** 图片压缩：GIF 保留动画；需要重编码时按透明度输出 PNG 或白底 JPEG（不再输出 WebP）。 */
async function compressImage(bytes: Uint8Array, mime: string): Promise<string> {
  const asOriginal = () => `data:${mime};base64,${arrayBufferToBase64(bytes)}`;
  // GIF 转码会丢动画：原样保留
  if (mime === "image/gif") return asOriginal();
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = objectUrl;
    });
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    // 未超过长边上限的 PNG/JPEG 原样保留；WebP 一律重编码（很多中转站不接受），BMP 也重编码
    const needsReencode = scale < 1 || mime === "image/bmp" || mime === "image/webp";
    if (!needsReencode) return asOriginal();

    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas 不可用");
    // 先透明底画一遍，检测是否有透明像素（有透明 → PNG，否则白底 JPEG）
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    let transparent = false;
    try {
      const data = ctx.getImageData(0, 0, w, h).data;
      transparent = hasTransparency(data, 16);
    } catch {
      // 取像素失败（极端尺寸）时按不透明处理
      transparent = false;
    }
    if (transparent) return canvas.toDataURL("image/png");
    // 透明背景铺白，避免转 JPEG 后变黑
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function AttachmentPicker({ attachments, onChange, disabled, compact }: AttachmentPickerProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { providers, activeProviderId, activeModel } = useProviderStore();
  const { notify } = useUIStore();
  const activeProvider = providers.find((p) => p.id === activeProviderId);
  // 视觉能力按「当前选中的模型」判断（模型级精确控制）
  const supportsImages = modelSupportsImages(activeProvider, activeModel);

  // 清除错误提示
  useEffect(() => {
    if (error) {
      const t = setTimeout(() => setError(null), 3000);
      return () => clearTimeout(t);
    }
  }, [error]);

  // 选择图片
  const handleSelectImage = async () => {
    if (disabled || loading) return;
    
    if (!supportsImages) {
      notify("当前模型服务不支持图片，请切换到支持视觉的模型");
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const selected = await open({
        multiple: true,
        filters: [{ name: "图片", extensions: IMAGE_TYPES }],
      });

      if (!selected) {
        setLoading(false);
        return;
      }

      const files = Array.isArray(selected) ? selected : [selected];
      const newAttachments: Attachment[] = [];
      const remaining = MAX_IMAGES - attachments.filter((a) => a.type === "image").length;
      if (remaining <= 0) {
        setError(`最多添加 ${MAX_IMAGES} 张图片`);
        setLoading(false);
        return;
      }

      for (const filePath of files) {
        if (newAttachments.length >= remaining) {
          setError(`最多添加 ${MAX_IMAGES} 张图片`);
          break;
        }
        if (typeof filePath !== "string") continue;
        
        const fileName = filePath.split(/[/\\]/).pop() || "image";
        const ext = fileName.split(".").pop()?.toLowerCase() || "";
        
        if (!IMAGE_TYPES.includes(ext)) {
          setError(`不支持的图片格式: ${ext}`);
          continue;
        }

        // 先看大小再读文件，避免大图直接把内存撑爆
        try {
          const info = await stat(filePath);
          if (info.size > IMAGE_SIZE_LIMIT) {
            setError(`图片 ${fileName} 超过 ${Math.round(IMAGE_SIZE_LIMIT / 1024 / 1024)}MB 限制`);
            continue;
          }
        } catch {
          // stat 失败（如权限/scope）时继续尝试读取
        }

        const fileData = await readFile(filePath);
        if (fileData.length > IMAGE_SIZE_LIMIT) {
          setError(`图片 ${fileName} 超过 ${Math.round(IMAGE_SIZE_LIMIT / 1024 / 1024)}MB 限制`);
          continue;
        }

        const mimeType = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
        let dataUrl: string;
        try {
          dataUrl = await compressImage(fileData, mimeType);
        } catch (e) {
          console.warn("[AttachmentPicker] 压缩失败，使用原图:", e);
          dataUrl = `data:${mimeType};base64,${arrayBufferToBase64(fileData)}`;
        }

        newAttachments.push({
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          type: "image",
          name: fileName,
          dataUrl,
          size: fileData.length,
        });
      }

      if (newAttachments.length > 0) {
        onChange([...attachments, ...newAttachments]);
      }
    } catch (e) {
      console.error("[AttachmentPicker] 图片选择失败:", e);
      setError("图片选择失败");
    } finally {
      setLoading(false);
    }
  };

  // 选择文件
  const handleSelectFile = async () => {
    if (disabled || loading) return;

    try {
      setLoading(true);
      setError(null);

      const selected = await open({
        multiple: true,
        filters: [{ name: "文本 / 文档", extensions: FILE_TYPES }],
      });

      if (!selected) {
        setLoading(false);
        return;
      }

      const files = Array.isArray(selected) ? selected : [selected];
      const newAttachments: Attachment[] = [];
      const remaining = MAX_FILES - attachments.filter((a) => a.type === "file").length;
      if (remaining <= 0) {
        setError(`最多添加 ${MAX_FILES} 个文件`);
        setLoading(false);
        return;
      }

      for (const filePath of files) {
        if (newAttachments.length >= remaining) {
          setError(`最多添加 ${MAX_FILES} 个文件`);
          break;
        }
        if (typeof filePath !== "string") continue;
        
        const fileName = filePath.split(/[/\\]/).pop() || "file";
        const ext = fileName.split(".").pop()?.toLowerCase() || "";
        
        if (!FILE_TYPES.includes(ext)) {
          setError(`不支持的文件格式: ${ext}`);
          continue;
        }

        // 先看大小再读文件，避免超大文件导致内存暴涨（PDF/DOCX 单独 20MB）
        const sizeLimit = ext === "pdf" || ext === "docx" ? DOC_SIZE_LIMIT : FILE_SIZE_LIMIT;
        try {
          const info = await stat(filePath);
          if (info.size > sizeLimit) {
            setError(`文件 ${fileName} 超过 ${Math.round(sizeLimit / 1024 / 1024)}MB 限制`);
            continue;
          }
        } catch {
          // stat 失败（如权限/scope）时继续尝试读取
        }

        const fileData = await readFile(filePath);
        if (fileData.length > sizeLimit) {
          setError(`文件 ${fileName} 超过 ${Math.round(sizeLimit / 1024 / 1024)}MB 限制`);
          continue;
        }

        // PDF/DOCX 走文本提取（动态 import 解析库）；其他按 UTF-8 → GB18030 解码
        let textContent: string;
        if (ext === "pdf" || ext === "docx") {
          try {
            textContent = await extractDocumentText(fileData, ext === "pdf" ? "pdf" : "docx");
          } catch (e) {
            setError(e instanceof Error ? e.message : `无法读取 ${fileName}`);
            continue;
          }
        } else {
          textContent = decodeText(fileData);
        }
        if (textContent.length > MAX_TEXT_CHARS) {
          textContent = textContent.slice(0, MAX_TEXT_CHARS) + "\n…（内容过长，已截断）";
          setError(`文件 ${fileName} 内容过长，已截断到约 ${Math.round(MAX_TEXT_CHARS / 1000)}K 字符`);
        }
        
        // 作为 dataUrl 存储（实际是文本内容，用于发送时处理）
        newAttachments.push({
          id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          type: "file",
          name: fileName,
          dataUrl: textContent,
          size: fileData.length,
        });
      }

      if (newAttachments.length > 0) {
        onChange([...attachments, ...newAttachments]);
      }
    } catch (e) {
      console.error("[AttachmentPicker] 文件选择失败:", e);
      setError("文件选择失败");
    } finally {
      setLoading(false);
    }
  };

  // 移除附件
  const handleRemove = (id: string) => {
    onChange(attachments.filter((a) => a.id !== id));
  };

  return (
    <div className={compact ? "seed-attachment-compact" : "seed-attachment-picker"}>
      {/* 上传按钮 */}
      <div className={compact ? "seed-attachment-compact-btns" : "seed-attachment-btns"}>
        <button
          className={compact ? "seed-attachment-compact-btn" : "seed-attachment-btn"}
          data-pick="image"
          onClick={handleSelectImage}
          disabled={disabled || loading}
          data-tooltip={supportsImages ? "上传图片" : "当前模型不支持图片"}
          style={{ opacity: supportsImages ? 1 : 0.4 }}
        >
          {loading ? <Loader2 size={compact ? 16 : 16} className="seed-spin" /> : <Image size={compact ? 16 : 16} />}
        </button>
        <button
          className={compact ? "seed-attachment-compact-btn" : "seed-attachment-btn"}
          data-pick="file"
          onClick={handleSelectFile}
          disabled={disabled || loading}
          data-tooltip="上传文件"
        >
          {loading ? <Loader2 size={compact ? 16 : 16} className="seed-spin" /> : <FileText size={compact ? 16 : 16} />}
        </button>
      </div>

      {/* 附件预览（非 compact 模式） */}
      {!compact && attachments.length > 0 && (
        <div className="seed-attachment-preview">
          {attachments.map((att) => (
            <div key={att.id} className="seed-attachment-item">
              {att.type === "image" ? (
                <div className="seed-attachment-image">
                  <img src={att.dataUrl} alt={att.name} />
                  <button
                    className="seed-attachment-remove"
                    onClick={() => handleRemove(att.id)}
                    disabled={disabled}
                  >
                    <X size={12} />
                  </button>
                </div>
              ) : (
                <div className="seed-attachment-file">
                  <FileText size={14} />
                  <span className="seed-attachment-filename">{att.name}</span>
                  <button
                    className="seed-attachment-remove"
                    onClick={() => handleRemove(att.id)}
                    disabled={disabled}
                  >
                    <X size={12} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 错误提示 */}
      {error && (
        <div className="seed-attachment-error">
          {error}
        </div>
      )}
    </div>
  );
}

// ArrayBuffer 转 Base64
function arrayBufferToBase64(buffer: Uint8Array): string {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
