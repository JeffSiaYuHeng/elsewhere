import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  ChevronDown,
  Clock,
  FileText,
  Folder,
  Loader2,
  Mic,
  Plus,
  RotateCcw,
  Settings,
  Shield,
  Square,
  Sparkle,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { api } from '../api';
import { tr } from '../i18n';
import type { Attachment, MentionItem, PermissionMode } from '../types';

export type ComposerCommandId =
  | 'new'
  | 'model'
  | 'permission'
  | 'cwd'
  | 'timeline'
  | 'settings'
  | 'retry'
  | 'stop';

const COMMANDS: {
  id: ComposerCommandId;
  desc: () => string;
  icon: LucideIcon;
  needSession?: boolean;
  streamingOnly?: boolean;
  idleOnly?: boolean;
}[] = [
  { id: 'new', desc: () => tr('新建会话', 'New session'), icon: Plus },
  { id: 'model', desc: () => tr('切换 Agent / 模型 / 思考档位', 'Change agent, model, or thinking effort'), icon: Bot },
  { id: 'permission', desc: () => tr('切换权限模式', 'Change permission mode'), icon: Shield },
  { id: 'cwd', desc: () => tr('切换工作目录', 'Change working directory'), icon: Folder },
  { id: 'timeline', desc: () => tr('查看会话时间线', 'View session timeline'), icon: Clock, needSession: true },
  { id: 'settings', desc: () => tr('打开设置', 'Open settings'), icon: Settings },
  { id: 'retry', desc: () => tr('重试上一条回复', 'Retry last reply'), icon: RotateCcw, needSession: true, idleOnly: true },
  { id: 'stop', desc: () => tr('停止当前任务', 'Stop current task'), icon: Square, streamingOnly: true },
];

export interface PendingImage {
  key: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  attachment?: Attachment;
  uploading?: boolean;
  error?: string;
}

export function Composer({
  inputRef,
  value,
  onChange,
  onSend,
  onAbort,
  streaming,
  submitting,
  cliLabel,
  modelLabel,
  thinkingLabel,
  permissionMode,
  onOpenModelSheet,
  onOpenPermissionSheet,
  images,
  onAddImages,
  onRemoveImage,
  imageInputEnabled,
  onImageUnsupported,
  sttEnabled,
  onAppendText,
  onToast,
  cwd,
  hasSession,
  onCommand,
}: {
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onAbort: () => void;
  streaming: boolean;
  submitting: boolean;
  cliLabel: string;
  modelLabel: string;
  thinkingLabel: string;
  permissionMode: PermissionMode;
  onOpenModelSheet: () => void;
  onOpenPermissionSheet: () => void;
  images: PendingImage[];
  onAddImages: (files: File[]) => void;
  onRemoveImage: (key: string) => void;
  imageInputEnabled: boolean;
  onImageUnsupported?: () => void;
  sttEnabled: boolean;
  onAppendText: (text: string) => void;
  onToast: (message: string) => void;
  cwd: string;
  hasSession: boolean;
  onCommand: (id: ComposerCommandId) => void;
}) {
  const composingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const discardRecordingRef = useRef(false);
  const [voiceLevels, setVoiceLevels] = useState<number[]>([0.28, 0.45, 0.35, 0.5, 0.25]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopAudioMeter = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      try { void audioCtxRef.current.close(); } catch {}
      audioCtxRef.current = null;
    }
  };

  const startAudioMeter = (stream: MediaStream) => {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      audioCtxRef.current = ctx;
      const bins = new Uint8Array(analyser.frequencyBinCount);
      const sample = () => {
        analyser.getByteFrequencyData(bins);
        const picks = [2, 5, 9, 13, 18].map((idx) => {
          const v = (bins[idx] || 0) / 255;
          return Math.max(0.22, Math.min(1, 0.22 + v * 1.15));
        });
        setVoiceLevels(picks);
        rafRef.current = requestAnimationFrame(sample);
      };
      rafRef.current = requestAnimationFrame(sample);
    } catch {}
  };
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (!recording) {
      setRecordSec(0);
      return;
    }
    const id = window.setInterval(() => setRecordSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [recording]);

  const cancelRecording = () => {
    discardRecordingRef.current = true;
    try { recorderRef.current?.stop(); } catch {}
    setRecording(false);
  };
  const [caret, setCaret] = useState(0);
  const [mentionItems, setMentionItems] = useState<MentionItem[]>([]);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState<string | null>(null);

  const slashToken = /^\/([a-z-]*)$/i.exec(value);
  const mention = (() => {
    const before = value.slice(0, caret);
    const m = /(^|\s)@([^\s@]*)$/.exec(before);
    if (!m) return null;
    return { start: before.length - m[2].length - 1, query: m[2], token: `@${m[2]}` };
  })();

  const availableCommands = COMMANDS.filter(
    (c) =>
      (!c.needSession || hasSession) &&
      (!c.streamingOnly || streaming) &&
      (!c.idleOnly || !streaming) &&
      (!slashToken || c.id.startsWith(slashToken[1].toLowerCase())),
  );
  const slashOpen = Boolean(slashToken) && menuDismissed !== value;
  const mentionOpen = Boolean(mention) && !slashToken && menuDismissed !== mention?.token;
  const menuKind: 'slash' | 'mention' | null = slashOpen ? 'slash' : mentionOpen ? 'mention' : null;
  const menuCount = menuKind === 'slash' ? availableCommands.length : mentionItems.length;
  const safeMenuIndex = menuCount ? Math.min(menuIndex, menuCount - 1) : 0;
  const mentionQuery = mention?.query ?? '';

  useEffect(() => {
    if (!mentionOpen) {
      setMentionItems([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      api
        .mentions(cwd, mentionQuery, ctrl.signal)
        .then((res) => {
          setMentionItems(res.items);
          setMenuIndex(0);
        })
        .catch(() => {});
    }, 140);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [mentionOpen, mentionQuery, cwd]);

  const applyMention = (item: MentionItem) => {
    if (!mention) return;
    const insert = `@${item.path} `;
    const next =
      value.slice(0, mention.start) + insert + value.slice(mention.start + 1 + mention.query.length);
    onChange(next);
    setMentionItems([]);
    const pos = mention.start + insert.length;
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  };

  const runCommand = (id: ComposerCommandId) => {
    onChange('');
    setMenuDismissed(null);
    setMenuIndex(0);
    onCommand(id);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  useEffect(() => {
    return () => {
      try {
        recorderRef.current?.stop();
      } catch {}
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopRecording = () => {
    try {
      recorderRef.current?.stop();
    } catch {
      setRecording(false);
    }
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onToast(tr('当前浏览器不支持录音', 'This browser does not support recording'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const mimeType = preferred.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stopAudioMeter();
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setRecording(false);
        const type = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        chunksRef.current = [];
        if (!blob.size) return;
        if (blob.size > 20 * 1024 * 1024) {
          onToast(tr('录音过长，请控制在 20MB 以内', 'Recording is too long; keep it under 20MB'));
          return;
        }
        setTranscribing(true);
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(reader.error || new Error(tr('读取录音失败', 'Failed to read recording')));
            reader.readAsDataURL(blob);
          });
          const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
          // data URLs may carry codec parameters (audio/webm;codecs=opus), so split on the comma.
          const comma = dataUrl.indexOf(',');
          const res = await api.transcribe({
            audio: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
            mimeType: type,
            filename: `speech.${ext}`,
          });
          const text = res.text.trim();
          if (text) onAppendText(text);
          else onToast(tr('没有识别到语音内容', 'No speech detected'));
        } catch (err) {
          const msg = (err as Error).message;
          onToast(
            msg.includes('invalid_media_file')
              ? tr('录音无法识别（可能没有录到声音），请重试', 'Recording could not be recognized (it may be silent); try again')
              : tr(`语音识别失败：${msg}`, `Speech recognition failed: ${msg}`),
          );
        } finally {
          setTranscribing(false);
        }
      };
      recorder.start();
      recorderRef.current = recorder;
      streamRef.current = stream;
      startAudioMeter(stream);
      setRecording(true);
    } catch {
      onToast(tr('无法访问麦克风，请检查浏览器权限', 'Cannot access the microphone; check browser permissions'));
    }
  };

  const toggleMic = () => {
    if (transcribing) return;
    if (recording) stopRecording();
    else void startRecording();
  };

  const pickImages = () => {
    if (!imageInputEnabled) {
      onImageUnsupported?.();
      return;
    }
    fileInputRef.current?.click();
  };

  const handleFiles = (files: FileList | File[] | null) => {
    if (!files || !files.length) return;
    const picked = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (!picked.length) return;
    if (!imageInputEnabled) {
      onImageUnsupported?.();
      return;
    }
    onAddImages(picked);
  };

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [value, inputRef]);

  const uploading = images.some((i) => i.uploading);
  const canSend = (value.trim().length > 0 || images.length > 0) && !submitting && !uploading;

  return (
    <div className="safe-bottom shrink-0 bg-gradient-to-t from-black via-black/95 to-transparent px-3 pt-1.5 sm:px-4">
      <div className="mx-auto w-full max-w-[760px]">
        <div
          onDragOver={(e) => {
            if (!Array.from(e.dataTransfer.types || []).includes('Files')) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            if (!e.dataTransfer?.files?.length) return;
            e.preventDefault();
            setDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          className={`relative flex flex-col gap-2.5 rounded-[28px] border bg-[#141519] px-4 pb-2.5 pt-3.5 transition-colors ${
            dragging ? 'border-blue-400/60 bg-[#161b24]' : 'border-white/10 focus-within:border-white/20'
          }`}
        >
          {menuKind && (
            <div className="absolute bottom-full left-0 right-0 z-20 mb-2 overflow-hidden rounded-2xl border border-white/10 bg-[#15171c] shadow-2xl">
              <div className="max-h-[260px] overflow-y-auto py-1">
                {menuKind === 'slash' ? (
                  availableCommands.length === 0 ? (
                    <div className="px-3 py-2 text-[12.5px] text-zinc-500">{tr('没有匹配的命令', 'No matching commands')}</div>
                  ) : (
                    availableCommands.map((c, i) => {
                      const Icon = c.icon;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => runCommand(c.id)}
                          className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition ${
                            i === safeMenuIndex ? 'bg-white/10' : 'hover:bg-white/5'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0 text-zinc-500" />
                          <span className="shrink-0 font-mono text-[12.5px] text-zinc-200">
                            /{c.id}
                          </span>
                          <span className="truncate text-[12px] text-zinc-500">{c.desc()}</span>
                        </button>
                      );
                    })
                  )
                ) : mentionItems.length === 0 ? (
                  <div className="px-3 py-2 text-[12.5px] text-zinc-500">{tr('没有匹配的文件', 'No matching files')}</div>
                ) : (
                  mentionItems.map((item, i) => (
                    <button
                      key={item.path}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applyMention(item)}
                      className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition ${
                        i === safeMenuIndex ? 'bg-white/10' : 'hover:bg-white/5'
                      }`}
                    >
                      <FileText className="h-4 w-4 shrink-0 text-zinc-500" />
                      <span className="truncate text-[13px] text-zinc-200">{item.name}</span>
                      {item.dir && (
                        <span className="ml-auto shrink-0 truncate text-[11px] text-zinc-600">
                          {item.dir}
                        </span>
                      )}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            className="hidden"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <div className="smooth-collapse" data-open={recording || transcribing ? 'true' : 'false'}>
        <div className="smooth-collapse-inner">
          <div className="mb-2 flex items-center justify-between gap-3 rounded-[14px] border border-white/12 bg-[#0c0c0c]/95 px-3.5 py-2.5 shadow-[0_12px_32px_-10px_rgba(0,0,0,0.75)]">
            {recording ? (
              <>
                <div className="flex items-center gap-2.5">
                  <span className="record-pulse h-2.5 w-2.5 rounded-full bg-red-500" />
                  <div className="flex h-5 items-center gap-[3px]" aria-hidden="true">
                    {voiceLevels.map((lvl, idx) => (
                      <span
                        key={idx}
                        style={{ transform: `scaleY(${lvl.toFixed(2)})` }}
                        className="h-5 w-[3px] origin-center rounded-full bg-red-400 transition-transform duration-75 ease-out"
                      />
                    ))}
                  </div>
                  <span className="font-mono text-[12.5px] tabular-nums text-red-200">
                    {String(Math.floor(recordSec / 60)).padStart(2, '0')}:{String(recordSec % 60).padStart(2, '0')}
                  </span>
                  <span className="text-[12px] text-zinc-400">
                    {tr('正在录音…', 'Recording…')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={cancelRecording}
                    className="rounded-[8px] border border-white/12 px-2.5 py-1 text-[12px] text-zinc-300 transition hover:bg-white/10"
                  >
                    {tr('取消', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="rounded-[8px] bg-red-500 px-2.5 py-1 text-[12px] font-medium text-white transition hover:bg-red-400"
                  >
                    {tr('完成转写', 'Transcribe')}
                  </button>
                </div>
              </>
            ) : (
              <div className="flex w-full items-center gap-2.5 text-[12.5px] text-zinc-200">
                <span className="inline-flex items-center gap-1" aria-hidden="true">
                  <span className="wait-dot h-1.5 w-1.5 rounded-full bg-sky-300" />
                  <span className="wait-dot h-1.5 w-1.5 rounded-full bg-sky-300" />
                  <span className="wait-dot h-1.5 w-1.5 rounded-full bg-sky-300" />
                </span>
                <span>{tr('正在通过语音模型转写…', 'Transcribing voice…')}</span>
                <div className="skeleton-shimmer ml-auto h-2 w-24 rounded-full" />
              </div>
            )}
          </div>
        </div>
      </div>

      {images.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {images.map((img) => (
                <div
                  key={img.key}
                  className="relative h-[68px] w-[68px] overflow-hidden rounded-xl border border-white/15 bg-black"
                >
                  <img
                    src={img.dataUrl}
                    alt={img.name}
                    className={`h-full w-full object-cover ${img.uploading ? 'opacity-50' : ''}`}
                  />
                  {img.uploading && (
                    <span className="absolute inset-0 grid place-items-center">
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/25 border-t-white" />
                    </span>
                  )}
                  {img.error && (
                    <span className="absolute inset-x-0 bottom-0 bg-red-500/85 px-1 py-0.5 text-center text-[9.5px] leading-tight text-white">
                      {tr('上传失败', 'Upload failed')}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveImage(img.key)}
                    aria-label={`Remove ${img.name}`}
                    className="absolute top-1 right-1 grid h-5 w-5 place-items-center rounded-full bg-black/75 text-white active:scale-95"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={inputRef}
            rows={1}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              setCaret(e.target.selectionStart ?? e.target.value.length);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onClick={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            onKeyDown={(e) => {
              const isIme =
                composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229;
              if (!isIme && menuKind && menuCount > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setMenuIndex((safeMenuIndex + 1) % menuCount);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setMenuIndex((safeMenuIndex - 1 + menuCount) % menuCount);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  if (menuKind === 'slash') {
                    const cmd = availableCommands[safeMenuIndex];
                    if (cmd) runCommand(cmd.id);
                  } else {
                    const item = mentionItems[safeMenuIndex];
                    if (item) applyMention(item);
                  }
                  return;
                }
              }
              if (!isIme && e.key === 'Escape' && menuKind) {
                e.preventDefault();
                setMenuDismissed(menuKind === 'slash' ? value : mention?.token ?? null);
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && !isIme) {
                e.preventDefault();
                if (canSend) onSend();
              }
            }}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData?.files || []).filter((f) =>
                f.type.startsWith('image/'),
              );
              if (files.length) {
                e.preventDefault();
                onAddImages(files);
              }
            }}
            placeholder="Ask anything, @ to mention, / for actions"
            aria-label="Message input"
            enterKeyHint="send"
            className="max-h-36 min-h-[26px] w-full resize-none overflow-y-auto border-0 bg-transparent p-0 text-[16px] leading-snug text-[#eceef2] placeholder-zinc-500 outline-none"
          />
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={pickImages}
              title={
                imageInputEnabled
                  ? tr('添加图片（也可直接粘贴或拖入）', 'Add images (you can also paste or drag them in)')
                  : tr('当前 Agent 不支持图片输入', 'This agent does not support image input')
              }
              aria-label="Attach image"
              className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-95 ${
                imageInputEnabled
                  ? 'text-zinc-400 hover:bg-white/5 hover:text-white'
                  : 'cursor-not-allowed text-zinc-600'
              }`}
            >
              <Plus className="h-[19px] w-[19px]" />
            </button>

            <button
              type="button"
              onClick={onOpenModelSheet}
              aria-label="Change agent, model, or thinking effort"
              className="inline-flex min-h-[36px] min-w-0 max-w-[56%] items-center gap-1 rounded-lg px-1.5 py-1 text-[14px] font-medium text-[#eceef2] transition hover:bg-white/5 active:bg-white/10"
            >
              <span className="truncate">
                {cliLabel} · {modelLabel}
              </span>
              {thinkingLabel && (
                <span className="shrink-0 font-normal text-zinc-500">{thinkingLabel}</span>
              )}
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            </button>

            <div className="flex-1" />

            <button
              type="button"
              onClick={onOpenPermissionSheet}
              title="Permission mode: Ask / Auto / Full"
              aria-label="Change permission mode"
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg px-1.5 py-1 text-[13px] font-medium text-zinc-400 transition hover:bg-white/5 hover:text-zinc-200 active:bg-white/10"
            >
              <Shield
                className={`h-4 w-4 shrink-0 ${
                  permissionMode === 'full'
                    ? 'text-red-400'
                    : permissionMode === 'auto'
                      ? 'text-blue-400'
                      : 'text-amber-400'
                }`}
              />
              <span>
                {permissionMode === 'full' ? 'Full' : permissionMode === 'auto' ? 'Auto' : 'Ask'}
              </span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            </button>

            {sttEnabled && (
              <button
                type="button"
                onClick={toggleMic}
                disabled={transcribing}
                title={
                  transcribing
                    ? tr('正在识别语音…', 'Transcribing…')
                    : recording
                      ? tr('停止录音并转写', 'Stop recording and transcribe')
                      : tr('语音输入（2MDB STT）', 'Voice input (2MDB STT)')
                }
                aria-label={recording ? 'Stop recording' : 'Voice input'}
                aria-pressed={recording}
                className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-95 ${
                  recording
                    ? 'animate-pulse bg-red-500/15 text-red-400'
                    : transcribing
                      ? 'text-zinc-500'
                      : 'text-zinc-400 hover:bg-white/5 hover:text-white'
                }`}
              >
                {transcribing ? (
                  <Loader2 className="h-[19px] w-[19px] animate-spin" />
                ) : (
                  <Mic className="h-[19px] w-[19px]" />
                )}
              </button>
            )}

            {streaming && canSend && (
              <button
                type="button"
                onClick={onSend}
                aria-label="Queue message"
                title={tr('加入队列（当前任务结束后发送）', 'Add to queue (sent after the current task finishes)')}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#f2f2f2] text-black transition active:scale-95"
              >
                <Sparkle className="h-[18px] w-[18px]" />
              </button>
            )}

            {streaming ? (
              <button
                type="button"
                onClick={onAbort}
                aria-label="Stop generation"
                className="record-pulse grid h-9 w-9 shrink-0 place-items-center rounded-full bg-red-500 text-white transition-colors duration-150 hover:bg-red-400"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!canSend}
                onClick={onSend}
                aria-label={submitting ? 'Sending message' : 'Send message'}
                className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors duration-200 ${
                  submitting
                    ? 'bg-white/20 text-white'
                    : canSend
                      ? 'bg-[#f5f5f5] text-black hover:bg-white'
                      : 'cursor-default bg-[#1c1c1f] text-zinc-500'
                }`}
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkle className="h-[18px] w-[18px]" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
