import { useDialog } from "../hooks/useDialog";

/** Asks before something is thrown away. Escape throws nothing away. */
export function AskFirst({
  title,
  body,
  keep,
  lose,
  onKeep,
  onLose,
  onCancel,
}: {
  title: string;
  body: string;
  keep: string;
  lose: string;
  onKeep: () => void;
  onLose: () => void;
  /** Neither: shown when `onKeep` does something of its own. */
  onCancel?: () => void;
}) {
  const { dialog } = useDialog(title, onCancel ?? onKeep);
  return (
    <div className="pause-overlay" {...dialog} role="alertdialog">
      <div className="pause-card">
        <h2>{title}</h2>
        <p className="muted small">{body}</p>
        <button className="btn primary block" onClick={onKeep}>
          {keep}
        </button>
        <button className="btn danger block" onClick={onLose}>
          {lose}
        </button>
        {onCancel && (
          <button className="link-btn" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
