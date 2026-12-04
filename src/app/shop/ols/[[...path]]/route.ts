import { NextResponse, type NextRequest } from 'next/server';
import { legacyGodaddyDestination } from '@/lib/legacyGodaddy';

// A route handler, not a page: /shop has a streaming loading.tsx, and once a
// page starts streaming it can no longer set a status code (see next.config.ts).
// A handler answers before any rendering, so this is a real 308 — the same
// permanent redirect the old-site room paths use.
export async function GET(req: NextRequest, ctx: { params: Promise<{ path?: string[] }> }) {
  const { path } = await ctx.params;
  const dest = new URL(legacyGodaddyDestination(path), req.nextUrl.origin);
  // Keep the ad's query string (utm_*, fbclid) so the visit stays attributed.
  req.nextUrl.searchParams.forEach((v, k) => dest.searchParams.set(k, v));
  return NextResponse.redirect(dest, 308);
}

export const HEAD = GET;
