import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { InputError } from "./media.mjs";

import { readFileSync } from "node:fs";
import catalog from "./skills/catalog.json" with { type: "json" };
const readGuide = (name) =>
  readFileSync(
    new URL("./skills/" + name + ".md", import.meta.url),
    "utf8",
  ).trim();
const protocol = readGuide("director");
const defaults = catalog.map(({ id, name, description, references }) => ({
  id,
  name,
  description,
  instruction: [
    readGuide(id),
    protocol,
    "## Справочные материалы",
    ...references.map((ref) => readGuide("references/" + ref)),
  ].join("\n\n"),
  builtin: true,
  author: "Титан",
  likes: 0,
}));

export function registerSkills(app, db, data) {
  db.exec(`CREATE TABLE IF NOT EXISTS skills(id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,description TEXT NOT NULL,instruction TEXT NOT NULL,example TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS likes(skill TEXT REFERENCES skills(id) ON DELETE CASCADE,owner TEXT REFERENCES users(id),PRIMARY KEY(skill,owner));`);
  const userSkill = db.prepare(
    "SELECT id,name,instruction FROM skills WHERE id=?",
  );
  const find = (id) => defaults.find((s) => s.id === id) ?? userSkill.get(id);
  const selected = (owner) =>
    db.prepare("SELECT skill FROM users WHERE id=?").get(owner).skill;
  app.get("/api/skills", (req, res) => {
    const community = db
      .prepare(
        `SELECT s.id,s.name,s.description,length(s.instruction) AS size,u.login AS author,s.owner=? AS mine,
 (SELECT count(*) FROM likes WHERE skill=s.id) AS likes,
 EXISTS(SELECT 1 FROM likes WHERE skill=s.id AND owner=?) AS liked
 FROM skills s JOIN users u ON s.owner=u.id ORDER BY likes DESC,s.rowid DESC`,
      )
      .all(req.owner, req.owner);
    const examples = db
      .prepare(
        `SELECT url,name FROM assets WHERE owner=? AND kind='video' UNION ALL
 SELECT url,json_extract(project,'$.name') || ' · MP4' FROM jobs WHERE owner=? AND status='done'`,
      )
      .all(req.owner, req.owner);
    res.json({
      skills: [
        ...defaults.map(({ instruction, ...item }) => ({
          ...item,
          size: instruction.length,
        })),
        ...community,
      ],
      active: selected(req.owner),
      examples,
    });
  });
  app.get("/api/skills/:id/instruction", (req, res) => {
    const skill = find(req.params.id);
    if (!skill) return res.sendStatus(404);
    res.json({ instruction: skill.instruction });
  });
  app.put("/api/skills/active", (req, res) => {
    const id = z.string().nullable().parse(req.body?.id);
    if (id !== null && !find(id)) return res.sendStatus(404);
    db.prepare("UPDATE users SET skill=? WHERE id=?").run(id, req.owner);
    res.json({ ok: true });
  });
  app.post("/api/skills", (req, res) => {
    const field = (max) => z.string().trim().min(1).max(max);
    const s = z
      .object({
        name: field(60),
        description: field(180),
        instruction: field(32000),
        example: field(150),
      })
      .parse(req.body);
    if (
      !db
        .prepare(
          "SELECT 1 FROM assets WHERE owner=? AND kind='video' AND url=? UNION ALL SELECT 1 FROM jobs WHERE owner=? AND status='done' AND url=?",
        )
        .get(req.owner, s.example, req.owner, s.example)
    )
      throw new InputError("Выберите своё видео или готовый экспорт.");
    const id = randomUUID();
    db.prepare("INSERT INTO skills VALUES (?,?,?,?,?,?)").run(
      id,
      req.owner,
      s.name,
      s.description,
      s.instruction,
      s.example,
    );
    res.status(201).json({ id });
  });
  app.get("/api/skills/:id/example", (req, res) => {
    const url = db
      .prepare("SELECT example FROM skills WHERE id=?")
      .get(req.params.id)?.example;
    if (!url) return res.sendStatus(404);
    res.sendFile(path.basename(url), {
      root: path.join(
        data,
        url.startsWith("/files/uploads/") ? "uploads" : "renders",
      ),
    });
  });
  for (const method of ["put", "delete"])
    app[method]("/api/skills/:id/like", (req, res) => {
      const id = req.params.id;
      if (
        !db
          .prepare("SELECT 1 FROM skills WHERE id=? AND owner<>?")
          .get(id, req.owner)
      )
        return res.sendStatus(404);
      db.prepare(
        method === "put"
          ? "INSERT OR IGNORE INTO likes VALUES(?,?)"
          : "DELETE FROM likes WHERE skill=? AND owner=?",
      ).run(id, req.owner);
      res.json({ ok: true });
    });
  app.delete("/api/skills/:id", (req, res) => {
    const id = req.params.id;
    if (
      !db
        .prepare("DELETE FROM skills WHERE id=? AND owner=?")
        .run(id, req.owner).changes
    )
      return res.sendStatus(404);
    db.prepare("UPDATE users SET skill=NULL WHERE skill=?").run(id);
    res.json({ ok: true });
  });
  return (owner) => {
    const id = selected(owner);
    return id ? find(id) : null;
  };
}
