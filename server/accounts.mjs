import {
  randomBytes,
  randomUUID,
  createHash,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { InputError } from "./media.mjs";
const derive = promisify(scrypt);
const hash = (token) => createHash("sha256").update(token).digest("hex");
const lifetime = 30 * 86400000;

export function accounts(app, db) {
  db.exec("PRAGMA foreign_keys=ON");
  db.exec(`CREATE TABLE IF NOT EXISTS users(
 id TEXT PRIMARY KEY, login TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, password BLOB NOT NULL,
 agent TEXT, skill TEXT);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user TEXT REFERENCES users(id), expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS agent_messages (
    id TEXT PRIMARY KEY, scope TEXT NOT NULL, role TEXT NOT NULL,
    text TEXT NOT NULL, proposal TEXT, applied_project TEXT
  );`);
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const table of [
      "projects",
      "assets",
      "jobs",
      "agent_messages",
      "favorites",
    ]) {
      const columns = db.prepare("PRAGMA table_info(" + table + ")").all();
      if (!columns.some((c) => c.name === "owner")) {
        if (table === "favorites")
          db.exec(
            "ALTER TABLE favorites RENAME TO old_favorites; CREATE TABLE favorites(id TEXT,owner TEXT REFERENCES users(id), UNIQUE(id,owner)); INSERT INTO favorites(id) SELECT id FROM old_favorites; DROP TABLE old_favorites",
          );
        else
          db.exec(
            "ALTER TABLE " +
              table +
              " ADD COLUMN owner TEXT REFERENCES users(id)",
          );
      }
      if (table === "projects" && !columns.some((c) => c.name === "template"))
        db.exec("ALTER TABLE projects ADD COLUMN template TEXT");
      db.exec(
        "CREATE INDEX IF NOT EXISTS " +
          table +
          "_owner ON " +
          table +
          "(owner)",
      );
    }
    // Only an explicitly identified, already registered account may inherit pre-login data.
    if (process.env.TITAN_LEGACY_OWNER) {
      const user = db
        .prepare("SELECT id FROM users WHERE login=?")
        .get(process.env.TITAN_LEGACY_OWNER.toLowerCase());
      if (user)
        for (const table of [
          "projects",
          "assets",
          "jobs",
          "agent_messages",
          "favorites",
        ])
          db.prepare(
            "UPDATE OR IGNORE " + table + " SET owner=? WHERE owner IS NULL",
          ).run(user.id);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  const cookie = (req, maxAge) => ({
    httpOnly: true,
    sameSite: "lax",
    secure:
      req.secure ||
      process.env.TITAN_HTTPS === "1" ||
      req.get("origin")?.startsWith("https://"),
    maxAge,
    path: "/",
  });
  if (process.env.TITAN_TRUSTED_PROXY)
    app.set("trust proxy", process.env.TITAN_TRUSTED_PROXY);
  const attempts = new Map();
  let deriving = 0;
  setInterval(() => {
    for (const [ip, entry] of attempts)
      if (entry.until < Date.now()) attempts.delete(ip);
    db.prepare("DELETE FROM sessions WHERE expires<=?").run(Date.now());
  }, 60000).unref();
  app.use(["/api", "/files"], (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const token = req.headers.cookie?.match(
      /(?:^|;\s*)titan=([a-f0-9]{64})(?:;|$)/,
    )?.[1];
    if (token) {
      req.token = hash(token);
      req.user = db
        .prepare(
          "SELECT id,login FROM users JOIN sessions ON users.id=sessions.user WHERE token=? AND expires>?",
        )
        .get(req.token, Date.now());
    }
    next();
  });
  app.get("/api/session", (req, res) => res.json(req.user ?? null));
  for (const action of ["register", "login"])
    app.post("/api/" + action, async (req, res) => {
      const { login: raw, password } = req.body ?? {};
      const login = typeof raw === "string" ? raw.trim().toLowerCase() : "";
      if (
        !/^[a-zа-яё0-9._-]{3,32}$/u.test(login) ||
        typeof password !== "string" ||
        password.length < 8 ||
        password.length > 128
      )
        throw new InputError(
          "Логин от 3 до 32 букв, цифр или знаков . _ - и пароль от 8 до 128 символов.",
        );
      const ip = req.ip;
      let entry = attempts.get(ip);
      if (!entry || entry.until < Date.now()) {
        entry = { count: 0, until: Date.now() + 60000 };
        attempts.set(ip, entry);
      }
      if (entry.count >= 15)
        return res
          .status(429)
          .json({ error: "Слишком много попыток. Подождите минуту." });
      if (deriving >= 4)
        return res
          .status(429)
          .json({
            error: "Вход временно занят. Повтори через несколько секунд.",
          });
      entry.count++;
      const existing = db
        .prepare("SELECT * FROM users WHERE login=?")
        .get(login);
      const salt = existing?.salt ?? randomBytes(16).toString("hex");
      let digest;
      deriving++;
      try {
        digest = await derive(password, salt, 64, {
          N: 32768,
          r: 8,
          p: 3,
          maxmem: 64 * 1024 * 1024,
        });
      } finally {
        deriving--;
      }
      if (res.destroyed) return;
      let id = existing?.id;
      if (action === "register") {
        id = randomUUID();
        if (
          !db
            .prepare(
              "INSERT OR IGNORE INTO users(id,login,salt,password) VALUES(?,?,?,?)",
            )
            .run(id, login, salt, digest).changes
        )
          return res.status(409).json({ error: "Логин уже занят." });
      } else if (!existing || !timingSafeEqual(digest, existing.password))
        return res.status(401).json({ error: "Неверный логин или пароль." });
      entry.count--;
      if (req.token) {
        app.emit("session-ended", req.token);
        db.prepare("DELETE FROM sessions WHERE token=?").run(req.token);
      }
      const token = randomBytes(32).toString("hex");
      db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
        hash(token),
        id,
        Date.now() + lifetime,
      );
      res.cookie("titan", token, cookie(req, lifetime)).json({ id, login });
    });
  app.use(["/api", "/files"], (req, res, next) => {
    if (
      !req.user ||
      (req.get("X-Titan-User") && req.get("X-Titan-User") !== req.user.id)
    )
      return res.status(401).json({ error: "Войдите в аккаунт." });
    req.owner = req.user.id;
    next();
  });
  app.post("/api/logout", (req, res) => {
    app.emit("session-ended", req.token);
    db.prepare("DELETE FROM sessions WHERE token=?").run(req.token);
    res.cookie("titan", "", cookie(req, 0)).json({ ok: true });
  });
}
