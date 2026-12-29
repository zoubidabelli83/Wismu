import type { Request, Response } from 'express';
import { getRequiredUserId } from '../middleware/auth.ts';
import {
  createFileMetadata,
  deleteFileMetadata,
  listFiles,
} from '../services/fileService.ts';

export async function list(req: Request, res: Response): Promise<void> {
  const ownerId = getRequiredUserId(req);
  const query = (res.locals['query'] ?? {}) as { projectId?: number; limit?: number };
  const files = await listFiles(ownerId, {
    projectId: query.projectId,
    limit: query.limit ?? 50,
  });
  res.status(200).json({ files });
}

export async function create(req: Request, res: Response): Promise<void> {
  const ownerId = getRequiredUserId(req);
  const file = await createFileMetadata(ownerId, req.body);
  res.status(201).json({ file });
}

export async function remove(req: Request, res: Response): Promise<void> {
  const ownerId = getRequiredUserId(req);
  const id = Number(req.params['id']);
  await deleteFileMetadata(id, ownerId);
  res.status(204).end();
}
