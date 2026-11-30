import { copyFile } from "node:fs/promises";

await copyFile(
  new URL("src/index.html", import.meta.url),
  new URL("dist/index.html", import.meta.url),
);
await copyFile(
  new URL("src/style.css", import.meta.url),
  new URL("dist/style.css", import.meta.url),
);

await copyFile(
  new URL("src/admin.html", import.meta.url),
  new URL("dist/admin.html", import.meta.url),
);
await copyFile(
  new URL("src/admin.css", import.meta.url),
  new URL("dist/admin.css", import.meta.url),
);

await copyFile(
  new URL("src/advanced-preview.html", import.meta.url),
  new URL("dist/advanced-preview.html", import.meta.url),
);
await copyFile(
  new URL("src/advanced-preview.css", import.meta.url),
  new URL("dist/advanced-preview.css", import.meta.url),
);
