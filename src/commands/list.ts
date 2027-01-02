import chalk from "chalk";
import { withCollection } from "../collection.js";
import { formatTask, formatTaskForDate, showError } from "../format.js";
import {
  normalizeFrontmatter,
  resolveDisplayTitle,
  resolveField,
  isCompletedStatus,
  loadArchiveTag,
} from "../field-mapping.js";
import type { TaskResult } from "../types.js";
import { isBeforeDateSafe, resolveDateOrToday, validateDateString } from "../date.js";
import { resolveDueDateExpression } from "../nlp.js";

export async function listCommand(options: {
  path?: string;
  status?: string;
  priority?: string;
  tag?: string;
  due?: string;
  overdue?: boolean;
  where?: string;
  on?: string;
  limit?: string;
  json?: boolean;
}): Promise<void> {
  try {
    const asOfDate = options.on ? validateDateString(options.on) : resolveDateOrToday();
    const dueDate = options.due
      ? await resolveDueDateExpression(options.due, options.path)
      : undefined;
    const requestedTag = typeof options.tag === "string" ? options.tag.trim().toLowerCase() : "";
    const archiveTags = [...new Set(["archive", "archived", await loadArchiveTag(options.path)])];
    const wantsArchivedTag = archiveTags.some((tag) => tag.toLowerCase() === requestedTag);
    await withCollection(async (collection, mapping) => {
      const conditions: Record<string, unknown>[] = [];
      const statusField = resolveField(mapping, "status");
      const priorityField = resolveField(mapping, "priority");
      const tagsField = resolveField(mapping, "tags");
      const dueField = resolveField(mapping, "due");
      const completedStatuses = mapping.completedStatuses;

      if (options.status && !options.on) {
        if (!isCompletedStatus(mapping, options.status)) {
          conditions.push({ [statusField]: { eq: options.status } });
        }
      } else if (!options.where && !options.overdue) {
        // Default: non-completed tasks. Recurring tasks are handled in post-filtering.
        for (const status of completedStatuses) {
          conditions.push({ [statusField]: { neq: status } });
        }
      }

      if (options.priority) {
        conditions.push({ [priorityField]: { eq: options.priority } });
      }

      if (options.tag) {
        conditions.push({ [tagsField]: { contains: options.tag } });
      }

      if (!options.where && !options.status && !options.overdue && !wantsArchivedTag) {
        for (const tag of archiveTags) {
          conditions.push({ not: { [tagsField]: { contains: tag } } });
        }
      }

      if (dueDate) {
        conditions.push({ [dueField]: { eq: dueDate } });
      }

      if (options.overdue) {
        conditions.push({ [dueField]: { exists: true } });
        for (const status of completedStatuses) {
          conditions.push({ [statusField]: { neq: status } });
        }
      }

      const flagWhere = conditions.length === 0
        ? undefined
        : conditions.length === 1
          ? conditions[0]
          : { and: conditions };
      const limit = options.limit ? parseInt(options.limit, 10) : 50;

      const types = ["task"];
      // The engine gives top-level expressions more context (for example file.size)
      // than strings inside a structured AND. Intersect the matches before applying the limit.
      const flagPaths = options.where && flagWhere
        ? new Set((await collection.query({ types, where: flagWhere })).results?.map((task) => task.path))
        : undefined;
      const result = await collection.query({
        types,
        where: options.where || flagWhere,
        order_by: [{ field: dueField, direction: "asc" }],
        limit: flagPaths ? undefined : limit,
      });

      const rawTasks = (result.results || []) as TaskResult[];
      const matches = flagPaths ? rawTasks.filter((task) => flagPaths.has(task.path)) : rawTasks;
      const hasMore = flagPaths ? matches.length > limit : result.meta?.has_more;
      const today = asOfDate;
      const tasks = (flagPaths ? matches.slice(0, limit) : matches).filter((task) => {
        const fm = normalizeFrontmatter(task.frontmatter as Record<string, unknown>, mapping);
        if (options.overdue) {
          if (isCompletedStatus(mapping, typeof fm.status === "string" ? fm.status : undefined)) return false;
          if (typeof fm.due !== "string" || fm.due.trim().length === 0) return false;
          if (!isBeforeDateSafe(fm.due, today)) return false;
        }

        const isRecurring = typeof fm.recurrence === "string" && fm.recurrence.trim().length > 0;
        if (!isRecurring) {
          if (!options.status) return true;
          return String(fm.status || "") === options.status;
        }

        const completeInstances = Array.isArray(fm.completeInstances)
          ? (fm.completeInstances as string[])
          : [];
        const skippedInstances = Array.isArray(fm.skippedInstances)
          ? (fm.skippedInstances as string[])
          : [];
        const effectiveStatus = completeInstances.includes(today)
          ? "done"
          : skippedInstances.includes(today)
            ? "cancelled"
            : "open";

        if (options.status) {
          if (isCompletedStatus(mapping, options.status)) {
            return effectiveStatus === "done" || effectiveStatus === "cancelled";
          }
          if (effectiveStatus !== "open") return false;
          return String(fm.status || "") === options.status;
        }

        return effectiveStatus !== "done" && effectiveStatus !== "cancelled";
      });

      if (options.json) {
        const clean = tasks.map((t: any) => {
          const fm = normalizeFrontmatter(t.frontmatter as Record<string, unknown>, mapping);
          const displayTitle = resolveDisplayTitle(fm, mapping, t.path);
          if (displayTitle) {
            fm.title = displayTitle;
          }
          return {
            path: t.path,
            ...fm,
          };
        });
        console.log(JSON.stringify(clean, null, 2));
        return;
      }

      if (tasks.length === 0) {
        console.log(chalk.dim("No tasks found."));
        return;
      }

      for (const task of tasks) {
        const fm = normalizeFrontmatter(task.frontmatter as Record<string, unknown>, mapping);
        const displayTitle = resolveDisplayTitle(fm, mapping, task.path);
        if (displayTitle) {
          fm.title = displayTitle;
        }
        if (options.on) {
          console.log(formatTaskForDate({ ...task, frontmatter: fm as any }, asOfDate));
        } else {
          console.log(formatTask({ ...task, frontmatter: fm as any }));
        }
      }

      if (hasMore) {
        console.log(chalk.dim(`\n  ... and more (use --limit to show more)`));
      }
    }, options.path);
  } catch (err) {
    showError((err as Error).message);
    process.exit(1);
  }
}
