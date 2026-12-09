// App-wide banners that stick to the top of the panel: Willow or Glaido running too (both would paste), the
// Mac's Accessibility permission, and the one-time Cohere Transcribe 2 Nano offer for updaters.
import { IconButton } from "./Button";
import { Sparkles, TriangleAlert, X } from "./Icon";
import { DotProgress } from "./DotProgress";
import { FIX_PERMISSIONS_HINT, useFixPermissions } from "./FixPermissions";
import { joinNames } from "../lib/format";
import { shortcutLabel } from "../lib/shortcut";
import { useDictationShortcut } from "../lib/useDictationShortcut";
import type { DictationShortcut } from "../lib/types";
import type { UpgradeOffer } from "../lib/speechModels";

export function OthersBanner({ names, onDismiss, onMore }: { names: string[]; onDismiss: () => void; onMore?: () => void }) {
  const one = names.length === 1;
  return (
    <div className="banner-wrap">
      <div className="banner" role="status">
        <span className="banner__icon" aria-hidden="true">
          <TriangleAlert size={18} strokeWidth={2.1} />
        </span>
        <p className="banner__text">
          <strong>
            {joinNames(names)} {one ? "is" : "are"} running.
          </strong>{" "}
          If {one ? "it uses" : "they use"} the same keys, everything gets pasted twice. Close {one ? "it" : "them"} or turn off{" "}
          {one ? "its" : "their"} shortcut.
        </p>
        {onMore && (
          <button type="button" className="banner__more" onClick={onMore}>
            Details
          </button>
        )}
        <IconButton label="Hide this warning" onClick={onDismiss} className="banner__close">
          <X size={17} strokeWidth={2.1} />
        </IconButton>
      </div>
    </div>
  );
}

/** macOS banner shown until Accessibility permission is granted (required for the Dictation shortcut & ⌘V). */
export function AccessibilityBanner({
  shortcut,
  onAllow,
  onDismiss,
  onFixed,
}: {
  shortcut?: DictationShortcut | null;
  onAllow: () => void;
  onDismiss: () => void;
  onFixed?: () => void;
}) {
  const { fix, busy } = useFixPermissions(onFixed);
  const activeShortcut = useDictationShortcut(shortcut);
  const label = shortcutLabel(true, activeShortcut);
  return (
    <div className="banner-wrap">
      <div className="banner" role="status">
        <span className="banner__icon" aria-hidden="true">
          <TriangleAlert size={18} strokeWidth={2.1} />
        </span>
        <p className="banner__text">
          <strong>Accessibility permission needed.</strong> Allow Wren in System Settings → Privacy &amp; Security → Accessibility so{" "}
          <strong>{label}</strong> and pasting work in every app. {FIX_PERMISSIONS_HINT}
        </p>
        <button type="button" className="banner__more" onClick={onAllow}>
          Open Settings
        </button>
        <button type="button" className="banner__more" disabled={busy} onClick={() => void fix()}>
          Fix permissions
        </button>
        <IconButton label="Hide this notice" onClick={onDismiss} className="banner__close">
          <X size={17} strokeWidth={2.1} />
        </IconButton>
      </div>
    </div>
  );
}

/** The Cohere Transcribe 2 Nano offer for an updater still on Parakeet or Whisper. Their model keeps
 *  working; "Download and switch" downloads in the background and switches once it is verified, and "Keep"
 *  answers the offer for good. */
export function ModelOfferBanner({
  offer,
  size,
  onAccept,
  onKeep,
  onCancel,
}: {
  offer: UpgradeOffer;
  /** "921 MB": the download, when Cohere isn't on disk yet. */
  size: string | null;
  onAccept: () => void;
  onKeep: () => void;
  onCancel: () => void;
}) {
  const downloading = offer.phase === "downloading";
  const lead = downloading ? "Downloading Cohere Transcribe 2 Nano." : "Cohere Transcribe 2 Nano is Wren's new default speech model.";
  const rest = downloading
    ? "Wren switches once it's checked. Dictation keeps working meanwhile."
    : offer.phase === "failed"
      ? offer.message
      : offer.message
        ? `It's downloaded. ${offer.message}`
        : offer.setupFirst
          ? "Switching runs Setup first, which pauses dictation."
          : offer.actionLabel === "Switch now"
            ? "It's downloaded and ready to use."
            : `It's a ${size ?? "one-time"} download. Dictation keeps working meanwhile.`;
  return (
    <div className="banner-wrap banner-wrap--static">
      <div className="banner banner--offer" role="status" aria-label="New speech model">
        <span className="banner__icon" aria-hidden="true">
          <Sparkles size={18} strokeWidth={2} />
        </span>
        <div className="banner__body">
          <p className="banner__text">
            <strong>{lead}</strong> {rest}
          </p>
          {downloading && offer.progress && (
            <div className="banner__progress">
              <div className="banner__progress-track">
                <DotProgress fraction={offer.progress.fraction} label="Cohere Transcribe 2 Nano download" live />
              </div>
              <span className="banner__progress-text num">{offer.progress.text}</span>
            </div>
          )}
        </div>
        {downloading ? (
          <button type="button" className="banner__more" onClick={onCancel}>
            Cancel
          </button>
        ) : (
          <>
            <button type="button" className="banner__more banner__more--primary" disabled={offer.actionDisabled} onClick={onAccept}>
              {offer.actionLabel}
            </button>
            <button type="button" className="banner__more" onClick={onKeep}>
              {offer.keepLabel}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
