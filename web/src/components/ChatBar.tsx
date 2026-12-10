import { useEffect, useRef, useState } from "react";
import { sendMessage, uploadFile, useStore, type AttachmentInfo, type Message } from "../state/store";
import { RichReply } from "./RichReply";
import { STATE_LABEL } from "./panels";

interface Pending {
  key: string;
  file: File;
  preview: string | null;
  status: "uploading" | "ready" | "error";
  info?: AttachmentInfo;
  error?: string;
}

const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,application/pdf,text/*,.md,.csv,.json,.ts,.tsx,.js,.py,.java,.c,.cpp,.cs,.go,.rs,.rb,.php,.sql,.yaml,.yml,.toml,.xml,.html,.css,.sh,.ps1,.log";
const fmtSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const contentUrl = (id: string) => `/api/attachments/${encodeURIComponent(id)}/content`;

function FileGlyph({ kind }: { kind: string }) {
  return <span className="file-glyph">{kind === "pdf" ? "PDF" : kind === "image" ? "IMG" : "TXT"}</span>;
}

/** Attachments shown on a sent user message. */
function SentAttachments({ items, onZoom }: { items: AttachmentInfo[]; onZoom: (url: string) => void }) {
  return (
    <div className="sent-files">
      {items.map((a) =>
        a.kind === "image" && !a.id.startsWith("local") ? (
          <button key={a.id} className="thumb" onClick={() => onZoom(contentUrl(a.id))} aria-label={`Open ${a.name}`}>
            <img src={contentUrl(a.id)} alt={a.name} />
          </button>
        ) : (
          <a key={a.id} className="file-chip" href={contentUrl(a.id)} download={a.name}>
            <FileGlyph kind={a.kind} />
            <span className="name">{a.name}</span>
            <span className="size">{fmtSize(a.bytes)}</span>
          </a>
        ),
      )}
    </div>
  );
}

function MessageView({ m, onZoom }: { m: Message; onZoom: (url: string) => void }) {
  return (
    <div className={`msg ${m.role}`}>
      {m.role === "user" && m.attachments?.length ? <SentAttachments items={m.attachments} onZoom={onZoom} /> : null}
      {m.role === "assistant" ? <RichReply text={m.content} /> : m.content ? <p>{m.content}</p> : null}
    </div>
  );
}

export function ChatBar() {
  const [text, setText] = useState("");
  const [pending, setPending] = useState<Pending[]>([]);
  const [dragging, setDragging] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const sending = useStore((s) => s.sending);
  const messages = useStore((s) => s.messages);
  const state = useStore((s) => s.status?.state);
  const [open, setOpen] = useState(true);
  const [height, setHeight] = useState(() => Number(localStorage.getItem("abi.transcriptHeight")) || 200);
  const [tall, setTall] = useState(false);
  const [dragY, setDragY] = useState<{ y: number; h: number } | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, open]);

  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoom(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoom]);

  // Drag and drop anywhere on the window.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current++;
      setDragging(true);
    };
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      addFiles([...(e.dataTransfer?.files ?? [])]);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  // Revoke preview URLs when chips go away.
  useEffect(() => () => pending.forEach((p) => p.preview && URL.revokeObjectURL(p.preview)), []);

  function addFiles(files: File[]) {
    // The server enforces 10 files per message and per-type size limits.
    for (const file of files.slice(0, 10)) {
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const preview = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
      setPending((p) => [...p, { key, file, preview, status: "uploading" }]);
      uploadFile(file)
        .then((info) => setPending((p) => p.map((x) => (x.key === key ? { ...x, status: "ready", info } : x))))
        .catch((e) => setPending((p) => p.map((x) => (x.key === key ? { ...x, status: "error", error: (e as Error).message } : x))));
    }
  }
  const remove = (key: string) =>
    setPending((p) => {
      const x = p.find((i) => i.key === key);
      if (x?.preview) URL.revokeObjectURL(x.preview);
      return p.filter((i) => i.key !== key);
    });

  const uploading = pending.some((p) => p.status === "uploading");
  const ready = pending.filter((p) => p.status === "ready" && p.info).map((p) => p.info!);
  const canSend = !sending && !uploading && (!!text.trim() || ready.length > 0);

  const submit = () => {
    if (!canSend) return;
    const t = text.trim();
    setText("");
    pending.forEach((p) => p.preview && URL.revokeObjectURL(p.preview));
    setPending([]);
    void sendMessage(t, ready);
  };

  // The transcript may take at most the stage height minus room for the Cortex and the composer.
  const maxHeight = () => {
    const stage = chatRef.current?.parentElement?.clientHeight ?? window.innerHeight;
    // Keep at least ~40% of the stage for the Cortex, even when expanded.
    return Math.max(120, Math.round(stage * 0.6) - 100);
  };
  const shown = Math.min(tall ? maxHeight() : height, maxHeight());
  useEffect(() => {
    if (!dragY) return;
    const move = (e: PointerEvent) => setHeight(Math.round(Math.min(maxHeight(), Math.max(80, dragY.h + (dragY.y - e.clientY)))));
    const up = () => setDragY(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [dragY]);
  useEffect(() => {
    if (!dragY) localStorage.setItem("abi.transcriptHeight", String(height));
  }, [dragY, height]);

  const recent = messages.slice(-6);
  const showTranscript = open && recent.length > 0;
  return (
    <div className={`chat${showTranscript ? "" : " collapsed"}`} ref={chatRef} data-testid="chat-dock">
      {dragging && (
        <div className="dropzone" data-testid="dropzone">
          <span>Drop images, PDFs or text files to attach</span>
        </div>
      )}
      {showTranscript && (
        <div
          className={`resize-handle${dragY ? " dragging" : ""}`}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize conversation"
          title="Drag to resize"
          onPointerDown={(e) => {
            e.preventDefault();
            setTall(false);
            setDragY({ y: e.clientY, h: shown });
          }}
          onDoubleClick={() => setTall(!tall)}
        />
      )}
      {showTranscript && (
        <div className="transcript" data-testid="transcript" style={{ height: shown }}>
          {recent.map((m) => (
            <MessageView key={m.id} m={m} onZoom={setZoom} />
          ))}
          {sending && <p className="working">{STATE_LABEL[state ?? "reasoning"] ?? "Working"}, follow along in Activity</p>}
          <div ref={endRef} />
        </div>
      )}
      <div className="composer-wrap">
        {pending.length > 0 && (
          <div className="pending-files" data-testid="pending-files">
            {pending.map((p) => (
              <div key={p.key} className={`pending ${p.status}`} title={p.error ?? p.file.name}>
                {p.preview ? <img src={p.preview} alt="" /> : <FileGlyph kind={p.file.type === "application/pdf" ? "pdf" : "text"} />}
                <span className="pmeta">
                  <span className="name">{p.file.name || "pasted image"}</span>
                  <span className="size">{p.status === "uploading" ? "Uploading" : p.status === "error" ? p.error : fmtSize(p.file.size)}</span>
                </span>
                <button className="remove" onClick={() => remove(p.key)} aria-label={`Remove ${p.file.name}`}>
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="composer">
          <button className="btn ghost attach" onClick={() => fileRef.current?.click()} aria-label="Attach files" title="Attach images, PDFs or text files">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M10.5 4.5 5.8 9.2a1.4 1.4 0 0 0 2 2l5-5a2.8 2.8 0 0 0-4-4l-5.2 5.2a4.2 4.2 0 0 0 6 6L14 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={ACCEPT}
            hidden
            data-testid="file-input"
            onChange={(e) => {
              addFiles([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          <textarea
            data-testid="composer"
            value={text}
            placeholder="Message ABI"
            aria-label="Message ABI"
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const files = [...e.clipboardData.files];
              if (files.length) {
                e.preventDefault();
                addFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
          />
          {messages.length > 0 && open && (
            <button className="btn ghost expand" onClick={() => setTall(!tall)} aria-label={tall ? "Shrink transcript" : "Expand transcript"}>
              {tall ? "Shrink" : "Expand"}
            </button>
          )}
          {messages.length > 0 && (
            <button className="btn ghost" onClick={() => setOpen(!open)} aria-label="Toggle transcript">
              {open ? "Hide" : "Show"}
            </button>
          )}
          <button className="btn primary" onClick={submit} disabled={!canSend}>
            Send
          </button>
        </div>
      </div>
      {zoom && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label="Image" onClick={() => setZoom(null)}>
          <img src={zoom} alt="" className="photo" />
          <span className="hint">Esc or click to close</span>
        </div>
      )}
    </div>
  );
}
