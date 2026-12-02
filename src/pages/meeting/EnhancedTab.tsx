// Enhanced notes: Short / Medium / Long written by Claude. Streams while writing; a note is only kept once
// it finished. Errors say what to do; "Notes changed" offers a rewrite after edits (spec §5.4, §6.3).
// C2 (ticket 07): the length choice sits in the meeting panel's head (`tools`), the notes read in a
// column under the meeting's title, and the export bar (model and cost, Copy, Share or Email, PDF, Word, Regenerate) stays at the
// panel's foot, so a long note never hides it.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Marked } from "marked";
import DOMPurify from "dompurify";
import type { Length, NoteErrorKind, NoteRow } from "../../lib/meetings";
import { footerLabel, footerParts } from "../../lib/meetingText";
import { inTauri, notesCopyRich, notesEmailDraft, notesSaveDocx, notesSavePdf, notesShare } from "../../lib/api";
import { errorText } from "../../lib/meetings";
import { buildDocx, emailHtml, exportFileName, pdfDocument, plainText, type NoteMeta } from "../../lib/notesExport";
import { useConstants } from "../../lib/useConstants";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/Empty";
import { useToast } from "../../components/Toast";
import { ChevronRight, CircleAlert, Copy, FileDown, FileText, KeyRound, Mail, RotateCw, Share, Sparkles } from "../../components/Icon";

export interface NoteError {
  kind: NoteErrorKind;
  message: string;
}

const LENGTHS: Array<{ id: Length; label: string }> = [
  { id: "short", label: "Short" },
  { id: "medium", label: "Medium" },
  { id: "long", label: "Long" },
];

/** Markdown parser for notes: raw HTML in the model's output is dropped, never rendered. */
const notesMarked = new Marked({ gfm: true, breaks: false, renderer: { html: () => "" } });

/** Only the tags note formatting needs; nothing that can load a resource. */
const ALLOWED_TAGS = [
  "p", "h1", "h2", "h3", "h4", "ul", "ol", "li", "strong", "em", "del", "code", "pre", "blockquote",
  "table", "thead", "tbody", "tr", "th", "td", "a", "hr", "br", "input",
];
const ALLOWED_ATTR = ["href", "type", "checked", "disabled", "align"];

/** Markdown → sanitised HTML. */
function toHtml(md: string): string {
  const html = notesMarked.parse(md, { async: false }) as string;
  return DOMPurify.sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR, ALLOW_DATA_ATTR: false });
}

/** Links never navigate Wren's own window: web links open in the browser, anything else is ignored. */
function onLinkClick(e: MouseEvent<HTMLDivElement>) {
  const a = (e.target as HTMLElement).closest("a");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href") ?? "";
  if (!/^https?:\/\//i.test(href)) return;
  if (inTauri) void import("@tauri-apps/plugin-opener").then((m) => m.openUrl(href)).catch(() => {});
  // Browser preview (no Tauri): just note it, so the page checks can see where it would have gone.
  else (window as unknown as { __wrenOpenedLink?: string }).__wrenOpenedLink = href;
}

function Markdown({ md }: { md: string }) {
  const html = useMemo(() => toHtml(md), [md]);
  return <div className="md" onClick={onLinkClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Model, tokens, cost and time. The narrow window hides the tokens (by clipping, so screen readers keep them). */
function NoteFooter({ note }: { note: NoteRow }) {
  const p = footerParts(note);
  return (
    <span className="enh-footer num" title={footerLabel(note)}>
      {p.model}
      <span className="enh-footer__tokens"> · {p.tokens}</span> · {p.cost} · {p.generated}
    </span>
  );
}

type ExportKind = "copy" | "share" | "email" | "pdf" | "docx";

/** The narrow window's one Export button: a menu with PDF and Word. Escape, Tab or a click elsewhere closes it. */
function ExportMenu({ disabled, onPick }: { disabled: boolean; onPick: (kind: ExportKind, e: MouseEvent<HTMLButtonElement>) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector("button")?.focus();
    const away = (e: globalThis.MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const items = [...(menu.current?.querySelectorAll("button") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Tab") {
      // From the button, so Tab goes on to Regenerate and Shift+Tab back to Share.
      trigger.current?.focus();
      setOpen(false);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      trigger.current?.focus();
      setOpen(false);
    }
  }

  const item = (kind: ExportKind, label: string, icon: ReactNode) => (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className="enh-export__item"
      onClick={(e) => {
        trigger.current?.focus();
        setOpen(false);
        onPick(kind, e);
      }}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <div className="enh-export" ref={box}>
      <Button
        ref={trigger}
        size="sm"
        variant="ghost"
        icon={<FileDown size={14} strokeWidth={1.6} />}
        title="Save as PDF or Word"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        Export
        <ChevronRight size={13} strokeWidth={1.75} aria-hidden="true" className="enh-export__chevron" />
      </Button>
      {open && (
        <div className="enh-export__menu" id={id} ref={menu} role="menu" aria-label="Export" onKeyDown={onKeyDown}>
          {item("pdf", "Save as PDF", <FileDown size={14} strokeWidth={1.6} aria-hidden="true" />)}
          {item("docx", "Save as Word document", <FileText size={14} strokeWidth={1.6} aria-hidden="true" />)}
        </div>
      )}
    </div>
  );
}

/** Copy / Share (macOS) or Email (Windows) / Save as PDF / Save as Word for one finished note (spec: notes export). */
function NoteActions({ md, meta, onRegenerate }: { md: string; meta: NoteMeta; onRegenerate: () => void }) {
  const toast = useToast();
  const isMac = useConstants().platform === "macos";
  const [busy, setBusy] = useState<ExportKind | null>(null);

  async function run(kind: ExportKind, e: MouseEvent<HTMLButtonElement>) {
    if (busy) return;
    const r = e.currentTarget.getBoundingClientRect();
    setBusy(kind);
    try {
      if (kind === "copy") {
        await notesCopyRich(emailHtml(md, meta), plainText(md, meta));
        toast.show("Notes copied");
      } else if (kind === "share") {
        await notesShare(emailHtml(md, meta), plainText(md, meta), meta.title.trim() || "Meeting notes", [r.left, r.top, r.width, r.height]);
      } else if (kind === "email") {
        const app = await notesEmailDraft(emailHtml(md, meta), plainText(md, meta), meta.title.trim() || "Meeting notes");
        toast.show(app ? `Opening a new email in ${app}` : "Opening a new email");
      } else if (kind === "pdf") {
        const saved = await notesSavePdf(pdfDocument(md, meta), exportFileName(meta));
        if (saved) toast.show(`Saved ${saved}`);
      } else {
        const saved = await notesSaveDocx(await buildDocx(md, meta), exportFileName(meta));
        if (saved) toast.show(`Saved ${saved}`);
      }
    } catch (err) {
      const fallback =
        kind === "copy" ? "Couldn't copy the notes"
        : kind === "share" ? "Couldn't open the Share menu"
        : kind === "email" ? "Couldn't open an email draft"
        : "Couldn't save the notes";
      // Errors can carry advice ("Choose one in Windows Settings…"): leave time to read it.
      toast.show(errorText(err) || fallback, { tone: "danger", ms: 7000 });
    } finally {
      setBusy(null);
    }
  }

  // Copy leads, with the one outline. `wide`: only in the wide window; the narrow one has it in the Export menu.
  const btn = (kind: ExportKind, label: string, icon: ReactNode, title: string, wide = false) => (
    <Button
      size="sm"
      variant={kind === "copy" ? "secondary" : "ghost"}
      className={wide ? "enh-act--wide" : ""}
      icon={icon}
      title={title}
      disabled={busy !== null}
      onClick={(e) => void run(kind, e)}
    >
      {label}
    </Button>
  );
  return (
    <div className="enh-actions">
      {btn("copy", "Copy", <Copy size={14} strokeWidth={1.6} />, "Copy with formatting, ready to paste into an email")}
      {isMac && btn("share", "Share", <Share size={14} strokeWidth={1.6} />, "Share to Mail, Notes, AirDrop and more")}
      {!isMac && btn("email", "Email", <Mail size={14} strokeWidth={1.6} />, "Open as a new email in your mail app")}
      {btn("pdf", "PDF", <FileDown size={14} strokeWidth={1.6} />, "Save as PDF", true)}
      {btn("docx", "Word", <FileText size={14} strokeWidth={1.6} />, "Save as Word document", true)}
      <ExportMenu disabled={busy !== null} onPick={(kind, e) => void run(kind, e)} />
      <Button
        size="sm"
        variant="ghost"
        icon={<RotateCw size={14} strokeWidth={1.6} />}
        title="Regenerate these notes"
        disabled={busy !== null}
        onClick={onRegenerate}
      >
        Regenerate
      </Button>
    </div>
  );
}

function errorAdvice(e: NoteError): string {
  switch (e.kind) {
    case "no_key":
      return "Add your Claude API key in Settings to write notes.";
    case "unauthorized":
      return "Claude rejected your API key. Check it in Settings.";
    case "refusal":
      return "Claude declined to summarise this meeting.";
    case "rate_limited":
    case "overloaded":
      return "Claude is busy right now. Try again in a minute.";
    case "network":
      return "Couldn't reach Claude. Check your internet connection and try again.";
    default:
      return e.message || "Something went wrong writing the notes.";
  }
}

export function EnhancedTab({
  notes,
  streams,
  writing,
  errors,
  live,
  hasKey,
  title,
  startedAtUtc,
  onGenerate,
  onOpenSettings,
  tools,
}: {
  /** The panel head's tool slot: the Short / Medium / Long choice goes there. */
  tools: HTMLElement | null;
  notes: NoteRow[];
  streams: Partial<Record<Length, string>>;
  writing: Length[];
  errors: Partial<Record<Length, NoteError>>;
  live: boolean;
  hasKey: boolean;
  /** Meeting title and start, for the exported notes' heading and file name. */
  title: string;
  startedAtUtc: string;
  onGenerate: (len: Length, regenerate: boolean) => void;
  onOpenSettings: () => void;
}) {
  const [len, setLen] = useState<Length>(() => (writing[0] ?? "medium"));
  const note = notes.find((n) => n.length === len);
  const stream = streams[len];
  const isWriting = writing.includes(len);
  const error = errors[len];
  const keyProblem = error?.kind === "no_key" || error?.kind === "unauthorized";

  function pick(l: Length) {
    setLen(l);
    // Spec §5.4: Short and Long are written the first time they're picked.
    const exists = notes.some((n) => n.length === l);
    if (!exists && !writing.includes(l) && !errors[l] && hasKey && !live) onGenerate(l, false);
  }

  let body;
  /** The panel's foot: what's being written, or the finished note's model, cost and export actions. */
  let bar: ReactNode = null;
  if (isWriting) {
    body = stream ? (
      <Markdown md={stream} />
    ) : (
      <div className="enh-wait">
        <p className="enh-wait__text">Reading the transcript…</p>
        <span className="sk sk--line" aria-hidden="true" />
        <span className="sk sk--line" aria-hidden="true" />
        <span className="sk sk--line sk--short" aria-hidden="true" />
      </div>
    );
    bar = (
      <p className="enh-writing" role="status">
        <span className="spinner spinner--indigo" aria-hidden="true" /> Writing {len} notes…
      </p>
    );
  } else if (error) {
    const fix = keyProblem ? (
      <Button size={note ? "sm" : "md"} variant="primary" icon={<KeyRound size={13} strokeWidth={2} />} onClick={onOpenSettings}>
        Open Settings
      </Button>
    ) : (
      <Button size={note ? "sm" : "md"} variant="primary" icon={<RotateCw size={13} strokeWidth={2} />} onClick={() => onGenerate(len, true)}>
        Retry
      </Button>
    );
    // Over an earlier note: a bar above it, so the note stays readable. With nothing to show: the panel's state.
    body = note ? (
      <div className="enh-error" role="alert">
        <div className="enh-error__box">
          <CircleAlert size={16} strokeWidth={2} aria-hidden="true" className="enh-error__icon" />
          <p className="enh-error__text">{errorAdvice(error)}</p>
          {fix}
        </div>
        <Markdown md={note.markdown} />
      </div>
    ) : (
      <div className="enh-error enh-error--alone enh-empty" role="alert">
        <EmptyState plain icon={<CircleAlert size={20} strokeWidth={1.75} />} title={`Couldn't write the ${len} notes`} action={fix}>
          {errorAdvice(error)}
        </EmptyState>
      </div>
    );
  } else if (note) {
    body = (
      <>
        {note.stale && (
          <div className="enh-stale">
            <span>Notes changed since these were written.</span>
            <Button size="sm" variant="secondary" icon={<RotateCw size={13} strokeWidth={2} />} onClick={() => onGenerate(len, true)}>
              Regenerate
            </Button>
          </div>
        )}
        <Markdown md={note.markdown} />
      </>
    );
    bar = (
      <>
        <NoteFooter note={note} />
        <NoteActions
          md={note.markdown}
          meta={{ title, startedAtUtc, lengthLabel: LENGTHS.find((l) => l.id === len)?.label ?? "Medium" }}
          onRegenerate={() => onGenerate(len, true)}
        />
      </>
    );
  } else if (live) {
    body = (
      <div className="enh-empty">
        <EmptyState plain icon={<Sparkles size={20} strokeWidth={1.75} />} title="Notes are written when the meeting ends">
          Press Stop when you're done. Claude reads the transcript and your notes.
        </EmptyState>
      </div>
    );
  } else if (!hasKey) {
    body = (
      <div className="enh-empty">
        <EmptyState
          plain
          icon={<KeyRound size={20} strokeWidth={1.75} />}
          title="Claude writes these notes"
          action={
            <Button variant="primary" icon={<KeyRound size={14} strokeWidth={2} />} onClick={onOpenSettings}>
              Open Settings
            </Button>
          }
        >
          Add your Claude API key in Settings to write notes from this meeting.
        </EmptyState>
      </div>
    );
  } else {
    body = (
      <div className="enh-empty">
        <EmptyState
          plain
          icon={<Sparkles size={20} strokeWidth={1.75} />}
          title={`No ${len} notes yet`}
          action={
            <Button variant="primary" icon={<Sparkles size={14} strokeWidth={2} />} onClick={() => onGenerate(len, false)}>
              Write notes
            </Button>
          }
        >
          Claude writes them from the transcript and your own notes.
        </EmptyState>
      </div>
    );
  }

  // The tabs' pill track and raised pill, by class only: the Tabs part is a tablist that needs a panel per tab and
  // picks as the arrow keys move, and picking a length here can start Claude writing.
  const lengths = (
    <div className="tabs" role="group" aria-label="Length">
      {LENGTHS.map((l) => (
        <button
          key={l.id}
          type="button"
          className={`tabs__tab ${len === l.id ? "is-active" : ""}`}
          aria-pressed={len === l.id}
          onClick={() => pick(l.id)}
        >
          {l.label}
          {writing.includes(l.id) && <span className="seg-dot" aria-hidden="true" />}
        </button>
      ))}
    </div>
  );

  return (
    <div className="enhanced">
      {tools && createPortal(lengths, tools)}
      <div className="enh-body mdoc__scroll">
        <div className="mdoc__col">{body}</div>
      </div>
      {bar && <div className="enh-bar">{bar}</div>}
    </div>
  );
}
