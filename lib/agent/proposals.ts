import { tool, type ToolSet } from "ai"
import type { ActionTool } from "@/lib/db/schema"
import { isWriteTool } from "./describe"

export { describeProposal, isWriteTool } from "./describe"

/**
 * The same tools, except every write becomes a proposal the user approves
 * later in the app. Used where no human is watching the loop: routines,
 * inbox triage and MCP clients. Memory writes and routine changes are left
 * out entirely: they can't be proposed, and must never happen unattended.
 */
const UNATTENDED_NEVER = new Set(["remember", "forget", "create_routine", "delete_routine"])

export function proposingTools<T extends ToolSet>(
  tools: T,
  propose: (tool: ActionTool, input: Record<string, unknown>) => Promise<{ id: string; summary: string }>,
): ToolSet {
  const out: ToolSet = {}
  for (const [name, t] of Object.entries(tools)) {
    if (UNATTENDED_NEVER.has(name)) continue
    if (name === "propose_changes") {
      out[name] = tool({
        description: "Propose 2+ changes; each becomes a request the user approves in the Vaani app.",
        inputSchema: t.inputSchema,
        execute: async ({ changes }: { changes: { tool: string; input: Record<string, unknown> }[] }) => {
          const requests = []
          for (const c of changes) if (isWriteTool(c.tool)) requests.push(await propose(c.tool, c.input))
          return { status: "waiting_for_user_approval", requests }
        },
      })
      continue
    }
    out[name] = isWriteTool(name)
      ? tool({
          description: `${typeof t.description === "string" ? t.description.replace(/\s*\(user approves first\)/, "").replace(/\.$/, "") : name}. Creates a request the user approves in the Vaani app; it does not happen immediately.`,
          inputSchema: t.inputSchema,
          execute: async (input: Record<string, unknown>) => {
            const p = await propose(name, input)
            return { status: "waiting_for_user_approval", proposalId: p.id, summary: p.summary }
          },
        })
      : t
  }
  return out
}
