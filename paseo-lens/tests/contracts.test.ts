import { readdir } from "node:fs/promises";
import { test } from "node:test";

test("all shared contracts can initialize with the installed Paseo SDK", async () => {
  const directory = new URL("../shared/", import.meta.url);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".ts")) {
      await import(new URL(entry.name, directory).href);
    }
  }
});
