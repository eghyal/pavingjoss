import db from "../db/database.ts";

export function resolveCanonicalUsername(raw: unknown): string {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  try {
    const row = db
      .prepare("SELECT username FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?)) LIMIT 1")
      .get(clean) as { username: string } | undefined;
    if (row?.username) return row.username;
  } catch {}
  return clean;
}

export function emitChatRefreshToThread(threadId: string) {
  try {
    const io = (global as any).io;
    if (!io || !threadId) return;
    const members = db
      .prepare("SELECT username FROM chat_participants WHERE thread_id = ?")
      .all(threadId) as Array<{ username: string }>;
    for (const m of members) {
      const canonical = resolveCanonicalUsername(m.username);
      if (canonical) {
        io.to(`user:${canonical}`).emit("team:chat:refresh", { threadId });
      }
      if (m.username && m.username !== canonical) {
        io.to(`user:${m.username}`).emit("team:chat:refresh", { threadId });
      }
    }
  } catch {}
}

export function isThreadMember(threadId: string, username: string): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 FROM chat_participants WHERE thread_id = ? AND LOWER(TRIM(username)) = LOWER(TRIM(?))")
      .get(threadId, username),
  );
}

// An invitation to a meeting does not grant write access to its linked conversation.
export function mirrorMeetingMessage(threadId: string | null, username: string, id: string, content: string) {
  if (!threadId || (threadId !== "THREAD-GENERAL" && !isThreadMember(threadId, username))) return;
  db.transaction(() => {
    db.prepare(
      `INSERT INTO chat_messages (id, thread_id, sender_username, content, read_by)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(id, threadId, username, content, JSON.stringify([username]));
    db.prepare("UPDATE chat_threads SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(threadId);
  })();
  emitChatRefreshToThread(threadId);
}
