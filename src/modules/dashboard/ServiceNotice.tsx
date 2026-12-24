import { getServiceNotices } from "../appConfig.js";
import { T } from "../constants.js";

/** Short notices served by the backend, such as an outage. Shows nothing when there are none. */
export default function ServiceNotice() {
  const notices = getServiceNotices();
  if (notices.length === 0) return null;
  return (
    <div role="status" aria-label="Service notices" style={{ display: "grid", gap: 8, marginBottom: 12 }}>
      {notices.map((notice) => (
        <div key={notice.id} style={{ padding: "11px 12px", borderRadius: T.radius.sm, background: T.bg.card }}>
          <div style={{ color: T.text.primary, fontSize: 13, fontWeight: 800 }}>{notice.title}</div>
          <div style={{ marginTop: 3, color: T.text.secondary, fontSize: 12, lineHeight: 1.4 }}>{notice.body}</div>
        </div>
      ))}
    </div>
  );
}
