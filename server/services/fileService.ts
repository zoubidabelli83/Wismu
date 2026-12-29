import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db, handleDbError, schema } from '../database/client.ts';
import { notFound } from '../utils/errors.ts';
import { assertProjectOwner } from './projectService.ts';

export type FileRecord = typeof schema.files.$inferSelect;

export interface CreateFileMetadataInput {
  projectId?: number | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  visibility?: string;
}

function sanitizeExtension(originalName: string): string {
  const parts = originalName.split('.');
  if (parts.length < 2) return '';
  const ext = parts[parts.length - 1].toLowerCase().replace(/[^a-z0-9]/g, '');
  return ext.length > 0 && ext.length <= 12 ? `.${ext}` : '';
}

export async function listFiles(
  ownerId: number,
  options: { projectId?: number; limit: number },
): Promise<FileRecord[]> {
  if (options.projectId !== undefined) {
    await assertProjectOwner(options.projectId, ownerId);
  }

  try {
    const whereClause =
      options.projectId !== undefined
        ? and(eq(schema.files.ownerId, ownerId), eq(schema.files.projectId, options.projectId))
        : eq(schema.files.ownerId, ownerId);

    return await db
      .select()
      .from(schema.files)
      .where(whereClause)
      .orderBy(desc(schema.files.createdAt))
      .limit(options.limit);
  } catch (err) {
    handleDbError('fileService.listFiles', err);
  }
}

export async function createFileMetadata(
  ownerId: number,
  input: CreateFileMetadataInput,
): Promise<FileRecord> {
  if (input.projectId !== undefined && input.projectId !== null) {
    await assertProjectOwner(input.projectId, ownerId);
  }

  const storageKey = `users/${ownerId}/${crypto.randomUUID()}${sanitizeExtension(input.originalName)}`;
  const storageProvider = process.env['GCS_BUCKET_NAME'] ? 'gcs' : 'gcs-pending';

  try {
    const [created] = await db
      .insert(schema.files)
      .values({
        ownerId,
        projectId: input.projectId ?? null,
        originalName: input.originalName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        storageKey,
        storageProvider,
        visibility: input.visibility ?? 'private',
      })
      .returning();

    if (!created) throw new Error('File metadata creation returned no record.');
    return created;
  } catch (err) {
    handleDbError('fileService.createFileMetadata', err);
  }
}

export async function deleteFileMetadata(fileId: number, ownerId: number): Promise<void> {
  try {
    const deleted = await db
      .delete(schema.files)
      .where(and(eq(schema.files.id, fileId), eq(schema.files.ownerId, ownerId)))
      .returning({ id: schema.files.id });

    if (deleted.length === 0) throw notFound('File record not found.');
  } catch (err) {
    handleDbError('fileService.deleteFileMetadata', err);
  }
}
