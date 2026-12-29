import { Router } from 'express';
import * as fileController from '../controllers/fileController.ts';
import { authenticate } from '../middleware/auth.ts';
import { fileGeneralRateLimit, fileUploadRateLimit } from '../middleware/rateLimit.ts';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.ts';
import { asyncHandler } from '../utils/asyncHandler.ts';
import { idParamSchema } from '../validators/common.ts';
import { createFileMetadataSchema, listFilesQuerySchema } from '../validators/files.ts';

export const fileRouter = Router();

fileRouter.use(...authenticate, fileGeneralRateLimit);
fileRouter.get('/', validateQuery(listFilesQuerySchema), asyncHandler(fileController.list));
fileRouter.post(
  '/',
  fileUploadRateLimit,
  validateBody(createFileMetadataSchema),
  asyncHandler(fileController.create),
);
fileRouter.delete('/:id', validateParams(idParamSchema), asyncHandler(fileController.remove));
