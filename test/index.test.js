import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import Index from "../src/index.js";
import routes from "../src/routes.js";

test("reads text and blob tiles and preserves missing-tile behavior", async t => {
  const index = new Index();
  index.db = new DatabaseSync(":memory:");
  t.after(() => index.db.close());
  index.db.exec("CREATE TABLE tiles (key TEXT PRIMARY KEY, tile_data)");
  const insert = index.db.prepare("INSERT INTO tiles VALUES (?, ?)");
  insert.run("", '{"value":1}');
  insert.run("blob", Buffer.from('{"value":2}'));

  assert.equal((await index.getTile("")).tile_data, '{"value":1}');
  assert.deepEqual((await index.getTile("blob")).tile_data, Buffer.from('{"value":2}'));
  assert.equal(await index.getTile("missing"), undefined);

  index.config = {
    bounds: { left: 0, bottom: 0, width: 1, height: 1 },
    maxzoom: 0
  };
  assert.equal((await index.get(10, 60))[0].value, 1);
  index.db.prepare("UPDATE tiles SET tile_data = ? WHERE key = ?")
    .run(Buffer.from('{"value":2}'), "");
  assert.equal((await index.get(10, 60))[0].value, 2);
});

test("opens an existing database read-only and rejects missing databases", t => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "punkt-oppslag-sqlite-"));
  let readOnlyDb;
  t.after(() => {
    if (readOnlyDb) readOnlyDb.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const database = new DatabaseSync(path.join(directory, "index.sqlite"));
  database.exec("CREATE TABLE tiles (key TEXT, tile_data TEXT)");
  database.close();

  const index = new Index();
  index.db = readOnlyDb = index.openDatabase(directory);
  assert.throws(() => index.db.exec("INSERT INTO tiles VALUES ('a', 'b')"));
  const missingDirectory = path.join(directory, "missing");
  mkdirSync(missingDirectory);
  assert.throws(() => index.openDatabase(missingDirectory));
});

test("forwards database errors from the quadtile route", async () => {
  const handlers = new Map();
  const app = { get: (path, handler) => handlers.set(path, handler) };
  const error = new Error("database error");
  routes(app, { getTile: async () => { throw error; } });

  const received = await new Promise(resolve => {
    handlers.get("/v1/quadtile/:quadkey")(
      { params: { quadkey: "1" } },
      {},
      resolve
    );
  });
  assert.equal(received, error);
});
