/**
 * Notes data layer for the unified /notes page. A note attaches to a contact, a
 * deal, a company, or nothing (standalone). Visibility mirrors the calendar:
 * SHARED notes (is_private=false) are visible to the whole team; PERSONAL notes
 * (is_private=true) are visible only to their author (and admins). `customerKey`
 * stays populated for contact notes so the contact panel + calendar follow-ups keep
 * working unchanged.
 */
import { getDb, getClient } from "@/db";
import { notes } from "@/db/schema";
import { escapeLike } from "@/lib/crm/contact-search";
import { atLeastRole } from "@/lib/roles";

export interface NotesViewer {
  userId: number;
  isAdmin: boolean;
  /** The viewer's role. Deal titles are pipeline data and /pipeline is `sales`+,
   * but /notes carries no minimum, so a `support` seat reaches this list. */
  role?: string;
}

export interface NoteEntityRef {
  type: "contact" | "deal" | "company" | "automation" | null;
  id: string | null;
  label: string | null;
  href: string | null;
}

export interface NoteItem {
  id: number;
  type: string;
  body: string;
  pinned: boolean;
  isPrivate: boolean;
  followUpAt: string | null;
  createdAt: string | null;
  authorId: number;
  authorName: string | null;
  entity: NoteEntityRef;
}

export interface NoteFilters {
  scope?: "all" | "mine"; // "mine" = authored by the viewer
  entityType?: string; // contact | deal | company | standalone
  entityId?: string; // narrow entityType to one entity (e.g. one company name)
  q?: string; // body search
}

/** SHARED to everyone; PERSONAL only to its author (admins see all — same as the
 * calendar). Emitted as a raw SQL predicate (viewer ids are integers). */
/** Whether this viewer may see pipeline data (deal titles). Matches the rule the
 * Deals pages enforce — role only; `sales` already sees every deal on the board. */
function canSeeDealTitles(viewer: NotesViewer): boolean {
  return viewer.isAdmin || atLeastRole(viewer.role, "sales");
}

function visibleWhere(viewer: NotesViewer): string {
  if (viewer.isAdmin) return "TRUE";
  const uid = Number.isInteger(viewer.userId) ? viewer.userId : -1;
  return `(n.is_private = false OR n.author_id = ${uid})`;
}

interface Row {
  id: number;
  type: string;
  body: string;
  pinned: boolean;
  is_private: boolean;
  follow_up_at: string | null;
  created_at: string | null;
  author_id: number;
  author_name: string | null;
  entity_type: string | null;
  entity_id: string | null;
  customer_key: string | null;
  contact_name: string | null;
  deal_title: string | null;
  automation_name: string | null;
}

function toEntity(r: Row): NoteEntityRef {
  const contactKey = r.customer_key ?? (r.entity_type === "contact" ? r.entity_id : null);
  if (contactKey) {
    return { type: "contact", id: contactKey, label: r.contact_name || contactKey, href: `/contacts/${encodeURIComponent(contactKey)}` };
  }
  if (r.entity_type === "deal" && r.entity_id) {
    return { type: "deal", id: r.entity_id, label: r.deal_title || `Deal #${r.entity_id}`, href: `/deals/${encodeURIComponent(r.entity_id)}` };
  }
  if (r.entity_type === "company" && r.entity_id) {
    return { type: "company", id: r.entity_id, label: r.entity_id, href: `/companies/${encodeURIComponent(r.entity_id)}` };
  }
  if (r.entity_type === "automation" && r.entity_id) {
    return {
      type: "automation",
      id: r.entity_id,
      label: r.automation_name || `Automation #${r.entity_id}`,
      href: `/automation/${encodeURIComponent(r.entity_id)}`,
    };
  }
  return { type: null, id: null, label: null, href: null };
}

/** Global, viewer-scoped note list for the /notes page. */
export async function listAllNotes(viewer: NotesViewer, filters: NoteFilters = {}): Promise<NoteItem[]> {
  const conds: string[] = [visibleWhere(viewer)];
  const params: unknown[] = [];
  if (filters.scope === "mine") {
    params.push(viewer.userId);
    conds.push(`n.author_id = $${params.length}`);
  }
  if (filters.entityType === "standalone") {
    conds.push(`(n.customer_key is null and n.entity_type is null)`);
  } else if (filters.entityType === "contact") {
    conds.push(`(n.customer_key is not null or n.entity_type = 'contact')`);
  } else if (
    filters.entityType === "deal" ||
    filters.entityType === "company" ||
    filters.entityType === "automation"
  ) {
    params.push(filters.entityType);
    conds.push(`n.entity_type = $${params.length}`);
    if (filters.entityId) {
      params.push(filters.entityId);
      conds.push(`n.entity_id = $${params.length}`);
    }
  }
  if (filters.q && filters.q.trim()) {
    // escapeLike: filtering notes by "%" must not return every note.
    params.push(`%${escapeLike(filters.q.trim().toLowerCase())}%`);
    conds.push(`lower(n.body) like $${params.length}`);
  }

  const { rows } = await getClient().query<Row>(
    `select n.id, n.type, n.body, n.pinned, n.is_private, n.follow_up_at, n.created_at,
            n.author_id, u.name as author_name, n.entity_type, n.entity_id, n.customer_key,
            coalesce(nullif(trim(coalesce(cm.first_name,'') || ' ' || coalesce(cm.last_name,'')), ''), cm.email) as contact_name,
            -- Deal titles carry customer and company names, and /pipeline is
            -- sales and above. A support seat reaches /notes (the nav item has
            -- no minimum), so this leaked the pipeline to a role the deal pages
            -- refuse. Nulled rather than filtered: the note itself is theirs to
            -- see, only its deal label is not, and toEntity falls back to
            -- "Deal #id".
            ${canSeeDealTitles(viewer) ? "d.title" : "null::text"} as deal_title,
            a.name as automation_name
       from notes n
       left join users u on u.id = n.author_id
       left join customer_metrics cm
         on cm.customer_key = coalesce(n.customer_key, case when n.entity_type = 'contact' then n.entity_id end)
       -- entity_id is text: a deal id for a deal note, an email for a contact note.
       -- The casts below sit inside CASE because SQL does not promise to evaluate
       -- a regex test AND a cast left to right — and when it ran the cast
       -- first, one contact note made this whole query fail (notes-board.test.ts).
       -- At most nine digits: ten or more pass an all-digits test and then
       -- overflow the cast, and entity_id is free text from the notes API.
       left join deals d
         on n.entity_type = 'deal' and d.id = case when n.entity_id ~ '^[0-9]{1,9}$' then n.entity_id::int end
       left join automations a
         on n.entity_type = 'automation' and a.id = case when n.entity_id ~ '^[0-9]{1,9}$' then n.entity_id::int end
      where ${conds.join(" and ")}
      order by n.pinned desc, n.created_at desc
      limit 300`,
    params,
  );

  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    body: r.body,
    pinned: r.pinned,
    isPrivate: r.is_private,
    followUpAt: r.follow_up_at,
    createdAt: r.created_at,
    authorId: r.author_id,
    authorName: r.author_name,
    entity: toEntity(r),
  }));
}

export interface NewNote {
  authorId: number;
  entityType: "contact" | "deal" | "company" | "automation" | null;
  entityId: string | null;
  type: string;
  body: string;
  pinned: boolean;
  isPrivate: boolean;
  followUpAt: Date | null;
}

/** Create a note from the unified page. Contact notes also set customerKey so the
 * contact panel + calendar follow-ups (which key off customerKey) keep working. */
export async function createNote(input: NewNote): Promise<number> {
  const db = await getDb();
  const customerKey = input.entityType === "contact" ? input.entityId : null;
  const [created] = await db
    .insert(notes)
    .values({
      customerKey,
      entityType: input.entityType,
      entityId: input.entityId,
      authorId: input.authorId,
      type: input.type,
      body: input.body,
      pinned: input.pinned,
      isPrivate: input.isPrivate,
      followUpAt: input.followUpAt,
    })
    .returning({ id: notes.id });
  return created.id;
}
