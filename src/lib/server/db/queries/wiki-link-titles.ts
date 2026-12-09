/**
 * Wiki-link text for server-built titles and previews (sprint 043-CL).
 *
 * A wiki-link with no label reads as its target's title. `wikiLinkPreviewOptions` collects the
 * note IDs the given notes link to, loads those titles in one query (the user's own notes only,
 * trashed ones included, since a link to a trashed note still names it), and returns preview
 * options for `extractPreviewLines` / `extractMarkdownPreviewLines` / `noteDisplayTitle`.
 * A target's own wiki-links are not followed (one level); unknown targets read as their ID.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { database, notes } from '#lib/server/db/index.ts';
import { decryptNullable } from '#lib/server/crypto/server-cipher.ts';
import { noteDisplayTitle } from '#lib/utils/note-display-title.ts';
import { extractMarkdownPreviewLines } from '#lib/utils/markdown-preview-lines.ts';
import { collectWikiLinkNoteIds, type PreviewTextOptions } from '#lib/utils/wiki-link-text.ts';

type LinkingNote = { contentJson?: string | null; content?: string | null };

export async function wikiLinkPreviewOptions(userId: string, linkingNotes: LinkingNote[]): Promise<PreviewTextOptions> {
	const targetIds = new Set<string>();
	for (const note of linkingNotes) {
		// The markdown only matters for notes without JSON (created over the API)
		for (const noteId of collectWikiLinkNoteIds(note.contentJson, note.contentJson ? null : note.content)) {
			targetIds.add(noteId);
		}
	}
	if (targetIds.size === 0) return {};
	const targets = await loadWikiLinkTargets(userId, targetIds);
	return { resolveNoteTitle: (noteId) => targets.get(noteId)?.title ?? undefined };
}

/** A link target as text reads it: its display title (null when it has none) and whether it is in the trash */
export type WikiLinkTarget = { title: string | null; deleted: boolean };

/**
 * The titles of the given notes in one query (the user's own notes, trashed ones included and
 * flagged), for search excerpts that read `[[id]]` as the target's title (sprint 060-DR).
 */
export async function loadWikiLinkTargets(userId: string, noteIds: Iterable<string>): Promise<Map<string, WikiLinkTarget>> {
	const targets = new Map<string, WikiLinkTarget>();
	const ids = [...new Set(noteIds)];
	if (ids.length === 0) return targets;
	const rows = await database
		.select({ id: notes.id, title: notes.title, content: notes.content, contentJson: notes.contentJson, deletedAt: notes.deletedAt })
		.from(notes)
		.where(and(eq(notes.userId, userId), inArray(notes.id, ids)));
	for (const row of rows) {
		const contentJson = decryptNullable(row.contentJson, 'notes.content_json');
		const title =
			noteDisplayTitle(decryptNullable(row.title, 'notes.title'), contentJson) ??
			(contentJson ? null : extractMarkdownPreviewLines(decryptNullable(row.content, 'notes.content')).firstLine || null);
		targets.set(row.id, { title, deleted: row.deletedAt !== null });
	}
	return targets;
}
