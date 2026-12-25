export interface PgErrorLike {
  code?: string;
  constraint?: string;
  detail?: string;
}

export function getPgErrorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as PgErrorLike).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

export function getPgConstraintName(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'constraint' in err) {
    const constraint = (err as PgErrorLike).constraint;
    return typeof constraint === 'string' ? constraint : undefined;
  }
  return undefined;
}

export function isUniqueViolation(err: unknown, constraintName?: string): boolean {
  if (getPgErrorCode(err) !== '23505') return false;
  if (constraintName === undefined) return true;
  return getPgConstraintName(err) === constraintName;
}

export function isForeignKeyViolation(err: unknown): boolean {
  return getPgErrorCode(err) === '23503';
}

export function isCheckViolation(err: unknown): boolean {
  return getPgErrorCode(err) === '23514';
}

export function isRetryableTxError(err: unknown): boolean {
  const code = getPgErrorCode(err);
  return code === '40P01' || code === '40001'; // deadlock_detected or serialization_failure
}
