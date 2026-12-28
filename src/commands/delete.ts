import type { Collection } from "@callumalpass/mdbase";
import { sep } from "node:path";
import { withCollection, resolveTaskPath } from "../collection.js";
import { showError, showSuccess, showWarning } from "../format.js";

async function findBacklinks(collection: Collection, taskPath: string): Promise<string[]> {
  // The canonical graph includes v0.3 frontmatter wikilinks that
  // computeBacklinksForFile misses. It returns paths wrapped in [[...]].
  const result = await collection.queryCanonical({
    where: `file.path == ${JSON.stringify(taskPath)}`,
    select: [{ name: "links", expr: "file.backlinks" }],
  });
  const problem = result.error ?? result.diagnostics[0];
  if (problem) {
    throw new Error(`Failed to check backlinks: ${problem.message}`);
  }
  const [row] = result.results;
  const links = row?.values?.links;
  if (result.results.length !== 1 || row.path !== taskPath || !Array.isArray(links)) {
    throw new Error(`Failed to check backlinks for ${taskPath}`);
  }
  const paths: string[] = [];
  for (const link of links) {
    if (typeof link !== "string" || !link.startsWith("[[") || !link.endsWith("]]")) {
      throw new Error(`Invalid backlink for ${taskPath}`);
    }
    const path = link.slice(2, -2);
    if (path !== taskPath) paths.push(path);
  }
  return paths;
}

export async function deleteCommand(
  pathOrTitle: string,
  options: { path?: string; force?: boolean },
): Promise<void> {
  try {
    await withCollection(async (collection, mapping) => {
      const resolved = await resolveTaskPath(collection, pathOrTitle, mapping);
      const taskPath = resolved.split(sep).join("/");
      const task = await collection.read(taskPath);
      if (task.error || !task.revision) {
        throw new Error(`Failed to read task: ${task.error?.message ?? "Missing revision"}`);
      }

      // delete's broken_links are reported only after the file is gone.
      if (!options.force) {
        const backlinks = await findBacklinks(collection, taskPath);
        if (backlinks.length > 0) {
          showWarning(`Task has ${backlinks.length} backlink(s):`);
          for (const path of backlinks) {
            console.log(`  - ${path}`);
          }
          throw new Error("Use --force to delete anyway.");
        }
      }

      const result = await collection.delete(taskPath, {
        if_revision: task.revision,
        check_backlinks: false,
      });
      if (result.error) {
        throw new Error(`Failed to delete task: ${result.error.message}`);
      }
      showSuccess(`Deleted: ${taskPath}`);
    }, options.path);
  } catch (err) {
    showError((err as Error).message);
    process.exit(1);
  }
}
