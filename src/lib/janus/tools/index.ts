/**
 * Every tool Janus has. One list: the MCP door registers from it, the approvals
 * queue looks tools up in it, the admin screen prints it, and registry.test.ts
 * checks it. A tool that is not here does not exist for Janus.
 */
import { getCustomer, listAtRiskVips, listLapsedCustomers, overviewStats, searchCustomers } from "./customers";
import {
  addTagTool,
  bulkAddTag,
  completeTask,
  createNote,
  createTask,
  deleteNote,
  deleteTask,
  listNotes,
  listOrdersTool,
  listTasks,
  removeTagTool,
} from "./records";
import { getConversation, listConversationsTool, sendMessage } from "./conversations";
import { findGuidesTool, readGuideTool } from "./guides";
import { listMyProposals } from "./own-proposals";
import type { AnyTool } from "./types";

export const TOOLS: AnyTool[] = [
  // read
  overviewStats,
  searchCustomers,
  getCustomer,
  listLapsedCustomers,
  listAtRiskVips,
  listOrdersTool,
  listTasks,
  listNotes,
  listConversationsTool,
  getConversation,
  findGuidesTool,
  readGuideTool,
  listMyProposals,
  // write
  createNote,
  createTask,
  completeTask,
  addTagTool,
  removeTagTool,
  // risky — a person approves
  sendMessage,
  bulkAddTag,
  deleteNote,
  deleteTask,
];

/** Tools that read orders, spend, lifecycle or reorder figures: they exist only
 * because of a store. */
const STORE_TOOLS = new Set<AnyTool>([listOrdersTool, listLapsedCustomers, listAtRiskVips, overviewStats]);

/** What Janus is offered. The store tools are left out while the store is off. TOOLS stays whole: the approvals queue and
 * the admin screen still resolve every name. */
export function janusTools(storeOn: boolean): AnyTool[] {
  return storeOn ? TOOLS : TOOLS.filter((t) => !STORE_TOOLS.has(t));
}

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export function findTool(name: string): AnyTool | undefined {
  return BY_NAME.get(name);
}

/** The tools as the admin screen shows them: what Janus can do, in plain words. */
export function toolCatalog(): { name: string; title: string; description: string; risk: AnyTool["risk"] }[] {
  return TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, risk: t.risk }));
}
