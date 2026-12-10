import { eq } from 'drizzle-orm';
import { database, attachments } from '#lib/server/db/index.ts';
import {
	decryptAttachmentBytes,
	decryptText,
	encryptAttachmentBytes,
	encryptText
} from '#lib/server/crypto/server-cipher.ts';

export type AttachmentMetadata = {
	id: string;
	noteId: string;
	filename: string;
	mimeType: string;
	sizeBytes: number;
	createdAt: Date;
};

export type Attachment = AttachmentMetadata & {
	data: Buffer;
};

type AttachmentRow = typeof attachments.$inferSelect;

/** `attachments.filename` and `attachments.data` are encrypted at rest. */
function decryptAttachment(row: AttachmentRow): Attachment {
	return {
		...row,
		filename: decryptText(row.filename, 'attachments.filename'),
		data: decryptAttachmentBytes(row.data, 'attachments.data')
	};
}

/**
 * Create a new attachment stored as bytea in the database.
 */
export async function createAttachment(
	noteId: string,
	filename: string,
	mimeType: string,
	sizeBytes: number,
	data: Buffer
): Promise<Attachment> {
	const results = await database
		.insert(attachments)
		.values({
			noteId,
			filename: encryptText(filename),
			mimeType,
			sizeBytes,
			data: encryptAttachmentBytes(data)
		})
		.returning();

	return decryptAttachment(results[0]);
}

/**
 * Get attachment metadata (without binary data) for all attachments on a note.
 */
export async function listAttachmentsForNote(noteId: string): Promise<AttachmentMetadata[]> {
	const results = await database
		.select({
			id: attachments.id,
			noteId: attachments.noteId,
			filename: attachments.filename,
			mimeType: attachments.mimeType,
			sizeBytes: attachments.sizeBytes,
			createdAt: attachments.createdAt
		})
		.from(attachments)
		.where(eq(attachments.noteId, noteId));

	return results.map((row) => ({
		...row,
		filename: decryptText(row.filename, 'attachments.filename')
	}));
}

/**
 * Get a single attachment including its binary data.
 */
export async function getAttachment(attachmentId: string): Promise<Attachment | null> {
	const results = await database
		.select()
		.from(attachments)
		.where(eq(attachments.id, attachmentId))
		.limit(1);

	if (results.length === 0) return null;

	return decryptAttachment(results[0]);
}

/**
 * Delete an attachment by ID. Returns true if a row was deleted, false otherwise.
 */
export async function deleteAttachment(attachmentId: string): Promise<boolean> {
	const results = await database
		.delete(attachments)
		.where(eq(attachments.id, attachmentId))
		.returning({ id: attachments.id });

	return results.length > 0;
}
