// A meeting's status on its row (Home's Recent meetings, the Meetings page): one quiet line, a small icon and its text.
import type { ReactNode } from "react";
import type { MeetingRow } from "../lib/meetingTypes";
import { Chip, type ChipTone } from "./Chip";
import { CircleAlert, FileText, Mic, Pause, Sparkles } from "./Icon";

export function MeetingStatus({ meeting, className = "" }: { meeting: Pick<MeetingRow, "status" | "hasNotes">; className?: string }) {
  const status = (Icon: typeof Mic, text: ReactNode, tone?: ChipTone, kind = "") => (
    <Chip tone={tone} className={`meeting-status ${kind} ${className}`} icon={<Icon size={13} strokeWidth={1.5} aria-hidden="true" />}>
      {text}
    </Chip>
  );
  if (meeting.status === "recording") return status(Mic, "Recording", "danger");
  if (meeting.status === "paused") return status(Pause, "Paused", "soft");
  if (meeting.status === "interrupted") return status(CircleAlert, "Interrupted", "warn");
  return meeting.hasNotes ? status(Sparkles, "Enhanced notes ready", "plain", "meeting-status--notes") : status(FileText, "Transcript only");
}
