import { readFile } from "node:fs/promises";
import { parseSpiceTableDataset } from "./spiceTableProvider.js";

export async function loadSpiceTableDatasetFromFile(filePath: string) {
  const content = await readFile(filePath, "utf8");
  const parsed = JSON.parse(content) as unknown;
  return parseSpiceTableDataset(parsed);
}
