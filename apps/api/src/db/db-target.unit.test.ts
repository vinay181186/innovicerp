import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_REFS, resolveDbTarget, VPS_TUNNEL_PORTS } from './db-target';

// resolveDbTarget exits the process on refusal; make that a catchable throw.
function run(target: string, url: string) {
  process.env['DB_TARGET'] = target;
  process.env['DATABASE_URL'] = url;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
  return () => resolveDbTarget('unit', []);
}

const cloudTest = `postgresql://postgres.${PROJECT_REFS.TEST}:x@aws-0-ap-south-1.pooler.supabase.com:5432/postgres`;
const cloudProd = `postgresql://postgres.${PROJECT_REFS.PROD}:x@aws-1-ap-south-1.pooler.supabase.com:5432/postgres`;
const vpsTest = `postgresql://postgres:x@localhost:${VPS_TUNNEL_PORTS.TEST}/postgres`;
const vpsProd = `postgresql://postgres:x@127.0.0.1:${VPS_TUNNEL_PORTS.PROD}/postgres`;
const local = 'postgresql://postgres:x@localhost:5432/postgres';

describe('resolveDbTarget', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env['DB_TARGET'];
    delete process.env['DATABASE_URL'];
  });

  it.each([
    ['TEST', cloudTest],
    ['TEST', vpsTest],
    ['PROD', cloudProd],
    ['PROD', vpsProd],
    ['LOCAL', local],
  ])('accepts %s on %s', (t, url) => {
    expect(run(t, url)().target).toBe(t);
  });

  it.each([
    ['TEST', cloudProd],
    ['TEST', vpsProd],
    ['TEST', local],
    ['PROD', cloudTest],
    ['PROD', vpsTest],
    ['PROD', local],
    ['LOCAL', vpsTest],
    ['LOCAL', vpsProd],
    ['LOCAL', cloudTest],
  ])('refuses %s on %s', (t, url) => {
    expect(run(t, url)).toThrow('exit 2');
  });
});
