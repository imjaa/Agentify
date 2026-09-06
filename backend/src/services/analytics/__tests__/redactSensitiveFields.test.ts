import { describe, it, expect } from 'vitest';
import { redactSensitiveFields } from '../redactSensitiveFields';

describe('redactSensitiveFields', () => {
  it('redacts known secret keys nested in objects', () => {
    const input = {
      message: 'hello',
      api_key: 'k',
      nested: { cookie: 'c', count: 1 },
    };

    expect(redactSensitiveFields(input)).toEqual({
      message: 'hello',
      api_key: '[REDACTED]',
      nested: { cookie: '[REDACTED]', count: 1 },
    });
  });

  it('leaves non-sensitive payloads unchanged', () => {
    const input = { type: 'api', status_code: 200, meta: { product: 'agentx' } };
    expect(redactSensitiveFields(input)).toEqual(input);
  });
});
