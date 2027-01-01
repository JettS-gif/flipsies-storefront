import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { fetchPackage } from '@/lib/packages';

const reply = (body: unknown, status = 200) => {
  const f = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', f);
  return f;
};
afterEach(() => vi.unstubAllGlobals());
const landing = { kind: 'category', room: 'Bedroom', category: 'Bed' };

describe('an unlisted product or package', () => {
  it('asks for a storable answer and throws the landing for the page to redirect to', async () => {
    const f = reply({ gone: true, landing });
    await expect(api.getProduct('x')).rejects.toMatchObject({ landing });
    expect(String((f.mock.calls as unknown[][])[0][0])).toContain('?gone=1');
  });
  it('gives a package its landing', async () => {
    reply({ gone: true, landing });
    expect(await fetchPackage('x')).toEqual({ pkg: null, landing });
  });
  it('a failed read is not a package', async () => {
    reply({ error: 'x' }, 404);
    expect(await fetchPackage('x')).toEqual({ pkg: null, landing: null });
  });
  it('a listed package comes through', async () => {
    reply({ id: 'p1' });
    expect((await fetchPackage('p1')).pkg).toEqual({ id: 'p1' });
  });
});
