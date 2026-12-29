import { db, pool } from '../../src/db/index.ts';
import * as schema from '../../src/db/schema.ts';
import { AppError, conflict, internalError } from '../utils/errors.ts';
import { logger } from '../utils/logger.ts';

export { db, pool, schema };

export type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type DbExecutor = typeof db | DbTransaction;

interface PgErrorShape {
  code?: string;
  cause?: { code?: string };
}

function getPgCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const shaped = err as PgErrorShape;
  return shaped.code ?? shaped.cause?.code;
}

/**
 * Two-layer DB error handling: logs internal details safely and converts
 * raw PostgreSQL/driver errors into sanitized AppError instances.
 */
export function handleDbError(context: string, err: unknown): never {
  if (err instanceof AppError) {
    throw err;
  }

  const pgCode = getPgCode(err);
  logger.error('database_error', {
    context,
    pgCode,
    message: err instanceof Error ? err.message : String(err),
  });

  if (pgCode === '23505') {
    throw conflict('A record with these unique values already exists.');
  }
  if (pgCode === '23503') {
    throw new AppError(400, 'INVALID_REFERENCE', 'A referenced record does not exist.');
  }
  if (pgCode === '23514') {
    throw new AppError(400, 'CONSTRAINT_VIOLATION', 'One or more values violate data integrity rules.');
  }
  if (pgCode === '22P02') {
    throw new AppError(400, 'INVALID_INPUT', 'One or more values have an invalid format.');
  }

  throw internalError('A database error occurred while processing your request.', err);
}

/**
 * Executes related database operations atomically inside a PostgreSQL transaction.
 */
export async function withTransaction<T>(
  context: string,
  fn: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  try {
    return await db.transaction(async (tx) => fn(tx));
  } catch (err) {
    handleDbError(context, err);
  }
}
