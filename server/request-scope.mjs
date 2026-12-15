import { InputError } from "./media.mjs";

const registries = new WeakMap();
const sessionQueries = new WeakMap();

export function assertSession(db, req) {
  let get = sessionQueries.get(db);
  if (!get) {
    get = db.prepare(
      "SELECT 1 FROM sessions WHERE token=? AND user=? AND expires>?",
    );
    sessionQueries.set(db, get);
  }
  if (!get.get(req.token, req.owner, Date.now()))
    throw Object.assign(new InputError("Войди в Титан заново."), {
      status: 401,
    });
}

// Requests can outlive their cookie (for example while an OS dialog is open).
// One app listener tracks only active requests; disconnect/expiry never grants
// permission to publish an unfinished result.
export function requestScope(app, req, res) {
  let sessions = registries.get(app);
  if (!sessions) {
    sessions = new Map();
    registries.set(app, sessions);
    app.on("session-ended", (token) => {
      const controllers = sessions.get(token);
      sessions.delete(token);
      for (const controller of controllers ?? []) {
        controller.abort(
          Object.assign(new InputError("Войди в Титан заново."), {
            status: 401,
          }),
        );
      }
    });
  }
  const controller = new AbortController();
  const token = req.token;
  let listeners = sessions.get(token);
  if (!listeners) sessions.set(token, (listeners = new Set()));
  listeners.add(controller);

  const close = () => {
    if (!res.writableEnded) controller.abort();
  };
  if (res.destroyed) close();
  else res.once("close", close);

  return {
    signal: controller.signal,
    dispose() {
      res.off("close", close);
      listeners.delete(controller);
      if (sessions.get(token) === listeners && !listeners.size)
        sessions.delete(token);
    },
  };
}
