import { describe, expect, it } from 'vitest';
import {
  computeWebhookSignatureHex,
  parseSignatureHeader,
  verifyWebhookSignature,
} from '../../src/modules/payments/webhook-verifier.js';

const SECRET = 'whsec_aiopen_r2_test';
const NOW = 1_766_656_800;

describe('Slice 05 — Payment Webhook HMAC Verifier', () => {
  it('parses valid X-Signature headers and rejects malformed ones', () => {
    expect(parseSignatureHeader(`t=${NOW},v1=abcdef`)).toEqual({
      timestamp: NOW,
      v1Hex: 'abcdef',
    });
    expect(parseSignatureHeader('invalid')).toBeNull();
    expect(parseSignatureHeader(`t=notnum,v1=abcdef`)).toBeNull();
    expect(parseSignatureHeader(`t=${NOW}`)).toBeNull();
    expect(parseSignatureHeader(undefined)).toBeNull();
  });

  it('accepts valid raw-body HMAC signature within replay window', () => {
    const rawBody = JSON.stringify({
      id: 'evt_123',
      type: 'payment.succeeded',
      data: { order_id: '00000000-0000-0000-0000-000000000001', amount: 300 },
    });
    const sig = computeWebhookSignatureHex(SECRET, NOW, rawBody);

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: `t=${NOW},v1=${sig}`,
        secret: SECRET,
        nowUnixSec: NOW + 10,
        toleranceSec: 300,
      })
    ).toEqual({ valid: true });
  });

  it('rejects tampered raw body (even a single extra space)', () => {
    const original = '{"id":"evt_1","type":"payment.succeeded","data":{"order_id":"a","amount":100}}';
    const tampered = '{ "id":"evt_1","type":"payment.succeeded","data":{"order_id":"a","amount":100}}';
    const sig = computeWebhookSignatureHex(SECRET, NOW, original);

    expect(
      verifyWebhookSignature({
        rawBody: tampered,
        signatureHeader: `t=${NOW},v1=${sig}`,
        secret: SECRET,
        nowUnixSec: NOW,
        toleranceSec: 300,
      })
    ).toEqual({ valid: false, reason: 'SIGNATURE_MISMATCH' });
  });

  it('rejects wrong secret and different-length signature without throwing', () => {
    const rawBody = '{"id":"evt_1"}';
    const wrongSig = computeWebhookSignatureHex('wrong_secret', NOW, rawBody);

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: `t=${NOW},v1=${wrongSig}`,
        secret: SECRET,
        nowUnixSec: NOW,
        toleranceSec: 300,
      })
    ).toEqual({ valid: false, reason: 'SIGNATURE_MISMATCH' });

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: `t=${NOW},v1=deadbeef`,
        secret: SECRET,
        nowUnixSec: NOW,
        toleranceSec: 300,
      })
    ).toEqual({ valid: false, reason: 'SIGNATURE_MISMATCH' });
  });

  it('enforces replay tolerance window boundaries (+/- 300s)', () => {
    const rawBody = '{"id":"evt_1"}';
    const sig = computeWebhookSignatureHex(SECRET, NOW, rawBody);

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: `t=${NOW},v1=${sig}`,
        secret: SECRET,
        nowUnixSec: NOW + 300,
        toleranceSec: 300,
      })
    ).toEqual({ valid: true });

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: `t=${NOW},v1=${sig}`,
        secret: SECRET,
        nowUnixSec: NOW + 301,
        toleranceSec: 300,
      })
    ).toEqual({ valid: false, reason: 'TIMESTAMP_OUT_OF_RANGE' });

    expect(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: `t=${NOW},v1=${sig}`,
        secret: SECRET,
        nowUnixSec: NOW - 301,
        toleranceSec: 300,
      })
    ).toEqual({ valid: false, reason: 'TIMESTAMP_OUT_OF_RANGE' });
  });
});
