import type { CSSProperties } from "react";

import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";

interface OfficialSourceNoteProps {
  checkedAt?: string | null | undefined;
  source?: string | null | undefined;
  /** What the page is about, for screen readers. */
  subject: string;
}

// The link keeps its small text but gets a full-size touch target.
const linkStyle: CSSProperties = {
  color: "inherit",
  textDecoration: "underline",
  textUnderlineOffset: 2,
  display: "inline-block",
  padding: "15px 6px",
  margin: "-15px -6px",
};

/** When a catalog row was last checked, and the official page it was checked against. */
export default function OfficialSourceNote({ checkedAt, source, subject }: OfficialSourceNoteProps) {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(checkedAt || "")?.[0];
  const official = source?.startsWith("https://") ? source : null;
  if (!day && !official) return null;
  return (
    <>
      {day ? <>Checked {formatIsoDateMmDdYyyy(day, day)}</> : null}
      {day && official ? " · " : null}
      {official ? (
        <a href={official} target="_blank" rel="noopener noreferrer" aria-label={`Official page for ${subject}`} style={linkStyle}>
          Official page
        </a>
      ) : null}
    </>
  );
}
