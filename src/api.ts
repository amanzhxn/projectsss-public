let identity: string | undefined;
export function setIdentity(user?: string) {
  if (identity && identity !== user) {
    // The app is used on shared computers. Only this tab owns its unsent drafts.
    try {
      const prefix = "titan:" + identity + ":draft:";
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith(prefix)) sessionStorage.removeItem(key);
    } catch {
      // Private browsing may block storage; in-memory drafts still work.
    }
  }
  identity = user;
}
export async function api<T>(
  url: string,
  options: RequestInit = {},
  onStage?: (stage: string) => void,
  onDelta?: (text: string) => void,
): Promise<T> {
  const requestUser = identity;
  const res = await fetch("/api" + url, {
    ...options,
    headers: {
      ...(onStage ? { Accept: "application/x-ndjson" } : {}),
      ...(identity ? { "X-Titan-User": identity } : {}),
      ...(options.body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      ...options.headers,
    },
  });
  if (!res.ok) {
    if (res.status === 401 && identity && identity === requestUser)
      window.dispatchEvent(new Event("session-expired"));
    const body = await res.json().catch(() => ({ error: "Ошибка запроса" }));
    throw Object.assign(new Error(body.error || "Ошибка запроса"), {
      status: res.status,
    });
  }
  if (url === "/logout" && identity === requestUser) setIdentity();
  if (
    onStage &&
    res.headers.get("content-type")?.includes("application/x-ndjson") &&
    res.body
  ) {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        pending += value ?? "";
        const lines = pending.split("\n");
        pending = done ? "" : lines.pop()!;
        for (const line of lines) {
          if (!line.trim()) continue;
          let event;
          try {
            event = JSON.parse(line);
          } catch {
            throw Error(
              "Некорректный ответ агента. Проверь историю сообщений.",
            );
          }
          if (event?.error) {
            if (event.status === 401 && identity && identity === requestUser)
              window.dispatchEvent(new Event("session-expired"));
            throw Object.assign(Error(event.error), { status: event.status });
          }
          if (typeof event?.stage === "string") onStage(event.stage);
          if (typeof event?.delta === "string") onDelta?.(event.delta);
          // Only the final, persisted turn is authoritative. Never expose
          // raw structured output, tool tokens or an incomplete proposal.
          if (Array.isArray(event?.messages)) return event;
        }
        if (done)
          throw Error("Связь с агентом прервалась. Проверь историю сообщений.");
      }
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  return res.json();
}
