/** The guides: how Roveki works, in the words its own help uses. Lets Janus
 * answer "how" from the real articles instead of guessing. */
import { z } from "zod";
import { findGuides, readGuide } from "@/lib/help/for-agent";
import { enabledPluginIds } from "@/lib/plugins";
import { defineTool } from "./types";

export const findGuidesTool = defineTool({
  name: "find_guides",
  title: "Search the guides",
  description: "Search Roveki's own guides for how a feature works or what a number means. Returns matching guides with an excerpt and the `href` to pass to read_guide.",
  risk: "read",
  input: { query: z.string().min(2).max(200), limit: z.number().int().min(1).max(8).optional() },
  example: { query: "what does at-risk mean" },
  summarize: (a) => `Searched the guides for "${a.query}"`,
  run: async (a) => ({ guides: findGuides(a.query, a.limit ?? 5, await enabledPluginIds()) }),
});

export const readGuideTool = defineTool({
  name: "read_guide",
  title: "Read a guide",
  description: "Read one guide in full, by the exact `href` that find_guides returned. Never invent an href.",
  risk: "read",
  input: { href: z.string().min(2).max(300) },
  example: { href: "/help/insight/ai-insights" },
  summarize: (a) => `Read the guide ${a.href}`,
  run: async (a) => readGuide(a.href),
});
