import { describe, expect, it, vi } from 'vitest';
import {
  convertForDisplay,
  isNetworkFailure,
  minusDecimals,
  sumDecimals,
  TIMEOUT_MESSAGE,
  TIMEOUT_MS,
  timeoutFor,
  timesDecimals,
  totalsByCurrency,
  withTimeout,
} from '../src';

describe('Prompt 16 — totaux exacts', () => {
  it('additionne sans erreur d’arrondi, contrairement aux nombres approximatifs', () => {
    expect(sumDecimals(Array.from({ length: 1000 }, () => '0.10'))).toBe('100.00');
    expect(sumDecimals(['99999999999999.99', '0.01'])).toBe('100000000000000.00');
    expect(sumDecimals([])).toBe('0.00');
    expect(sumDecimals(['1.250', null, undefined, '', '2'], 3)).toBe('3.250');
    expect(minusDecimals('0.3', '0.1')).toBe('0.20');
    expect(timesDecimals('1.005', '100')).toBe('100.50');
    expect(timesDecimals('2.675', '1')).toBe('2.68');
  });
  it('ne mélange jamais USD et FC', () => {
    const t = totalsByCurrency(
      [
        { currency: 'USD', a: '1.10' },
        { currency: 'CDF', a: '2500' },
        { currency: 'USD', a: '2.20' },
      ],
      (x) => x.a,
    );
    expect([...t]).toEqual([
      ['USD', '3.30'],
      ['CDF', '2500.00'],
    ]);
  });
  it('convertit pour l’affichage dans les deux sens, jamais avec un taux nul', () => {
    expect(convertForDisplay('100', 'USD', 'CDF', '2850')).toBe('285000.00');
    expect(convertForDisplay('2850', 'CDF', 'USD', '2850')).toBe('1.00');
    expect(convertForDisplay('5', 'USD', 'USD', '2850')).toBe('5.00');
    expect(convertForDisplay('5', 'USD', 'CDF', '0')).toBeNull();
  });
});

describe('Prompt 16 — délais d’attente', () => {
  const clock = { set: (fn: () => void, ms: number) => setTimeout(fn, ms), clear: (id: unknown) => clearTimeout(id as never) };
  it('choisit le délai selon l’échange', () => {
    expect(timeoutFor('https://x/rest/v1/purchases', 'GET')).toBe(TIMEOUT_MS.read);
    expect(timeoutFor('https://x/rest/v1/rpc/sync_push', 'POST')).toBe(TIMEOUT_MS.write);
    expect(timeoutFor('https://x/storage/v1/object/avatars/a.jpg', 'POST')).toBe(TIMEOUT_MS.file);
  });
  it('annule un échange trop long et laisse passer une réponse à temps', async () => {
    vi.useFakeTimers();
    const aborter = { signal: {}, abort: vi.fn() };
    const slow = withTimeout(() => new Promise(() => {}), 1000, aborter, clock);
    const check = expect(slow).rejects.toThrow(TIMEOUT_MESSAGE);
    await vi.advanceTimersByTimeAsync(1001);
    await check;
    expect(aborter.abort).toHaveBeenCalledOnce();
    const quick = { signal: {}, abort: vi.fn() };
    await expect(withTimeout(async () => 'ok', 1000, quick, clock)).resolves.toBe('ok');
    await vi.advanceTimersByTimeAsync(2000);
    expect(quick.abort).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
  it('reconnaît une panne passagère, pas un refus', () => {
    for (const m of ['TypeError: Failed to fetch', 'Network request failed', TIMEOUT_MESSAGE, 'The operation was aborted'])
      expect(isNetworkFailure(m)).toBe(true);
    for (const m of ['Accès refusé', 'Stock insuffisant']) expect(isNetworkFailure(m)).toBe(false);
  });
});
