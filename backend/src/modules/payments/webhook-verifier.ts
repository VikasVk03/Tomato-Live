import { createHmac, timingSafeEqual } from 'node:crypto';

export interface ParsedSignatureHeader {
  timestamp: number;
  v1Hex: string;
}

export interface VerifyWebhookParams {
  rawBody: Buffer | string;
  signatureHeader: string | undefined;
  secret: string;
  nowUnixSec: number;
  toleranceSec: number;
}

export interface VerifyWebhookResult {
  valid: boolean;
  reason?: 'MISSING_SIGNATURE' | 'MALFORMED_SIGNATURE' | 'TIMESTAMP_OUT_OF_RANGE' | 'SIGNATURE_MISMATCH';
}

export function parseSignatureHeader(header: string | undefined): ParsedSignatureHeader | null {
  if (!header || typeof header !== 'string') return null;

  let timestampStr: string | undefined;
  let v1Hex: string | undefined;

  for (const part of header.split(',')) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim();

    if (key === 't') timestampStr = value;
    else if (key === 'v1') v1Hex = value.toLowerCase();
  }

  if (!timestampStr || !v1Hex) return null;
  if (!/^\d+$/.test(timestampStr)) return null;
  if (!/^[0-9a-f]+$/.test(v1Hex)) return null;

  const timestamp = Number(timestampStr);
  if (!Number.isSafeInteger(timestamp)) return null;

  return { timestamp, v1Hex };
}

export function computeWebhookSignatureHex(
  secret: string,
  timestamp: number,
  rawBody: Buffer | string
): string {
  const hmac = createHmac('sha256', secret);
  hmac.update(`${timestamp}.`, 'utf8');
  hmac.update(rawBody);
  return hmac.digest('hex');
}

/**
 * Verifies X-Signature: t=<unix_seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw_body>")>
 * using constant-time comparison and a configurable replay tolerance window.
 */
export function verifyWebhookSignature(params: VerifyWebhookParams): VerifyWebhookResult {
  if (!params.signatureHeader) {
    return { valid: false, reason: 'MISSING_SIGNATURE' };
  }

  const parsed = parseSignatureHeader(params.signatureHeader);
  if (!parsed) {
    return { valid: false, reason: 'MALFORMED_SIGNATURE' };
  }

  if (Math.abs(params.nowUnixSec - parsed.timestamp) > params.toleranceSec) {
    return { valid: false, reason: 'TIMESTAMP_OUT_OF_RANGE' };
  }

  const expectedHex = computeWebhookSignatureHex(params.secret, parsed.timestamp, params.rawBody);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(parsed.v1Hex, 'hex');

  if (expectedBuf.length !== providedBuf.length) {
    return { valid: false, reason: 'SIGNATURE_MISMATCH' };
  }

  if (!timingSafeEqual(expectedBuf, providedBuf)) {
    return { valid: false, reason: 'SIGNATURE_MISMATCH' };
  }

  return { valid: true };
}
