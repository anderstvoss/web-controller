import { readFile } from "node:fs/promises";
import { test } from "vitest";
import * as prettier from "prettier";

test("emit formatter diagnostics for remote development", async () => {
  for (const path of [
    "src/advanced-model.mts",
    "src/advanced-preview.mts",
    "src/advanced-preview.css",
  ]) {
    const original = await readFile(path, "utf8");
    const formatted = await prettier.format(original, { filepath: path });
    if (original !== formatted) {
      console.log("FORMAT_BEGIN " + path + "\n" + formatted + "FORMAT_END");
    }
  }
});
