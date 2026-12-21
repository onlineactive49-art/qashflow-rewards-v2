import { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function proxyToApi(req: NextRequest, pathSegments: string[]) {
  const apiBase = (process.env.API_INTERNAL_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');
  const targetUrl = `${apiBase}/api/v1/${pathSegments.join('/')}${req.nextUrl.search}`;

  const forwardHeaders = new Headers();
  const passthrough = [
    'accept',
    'accept-language',
    'authorization',
    'content-type',
    'idempotency-key',
    'x-device-signal',
    'x-qashflow-signature',
    'cf-ipcountry',
    'x-country-code',
    'x-vercel-ip-country',
    'x-forwarded-for',
    'x-real-ip',
  ];
  for (const name of passthrough) {
    const val = req.headers.get(name);
    if (val) forwardHeaders.set(name, val);
  }

  const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
  const upstream = await fetch(targetUrl, {
    method: req.method,
    headers: forwardHeaders,
    body: hasBody ? await req.arrayBuffer() : undefined,
    redirect: 'manual',
    cache: 'no-store',
  });

  const respHeaders = new Headers();
  const copyBack = [
    'content-type',
    'content-disposition',
    'cache-control',
    'x-request-id',
    'x-ratelimit-limit',
    'x-ratelimit-remaining',
    'retry-after',
  ];
  for (const name of copyBack) {
    const val = upstream.headers.get(name);
    if (val) respHeaders.set(name, val);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: respHeaders,
  });
}

type RouteCtx = { params: Promise<{ path: string[] }> };

export async function GET(req: NextRequest, ctx: RouteCtx) {
  return proxyToApi(req, (await ctx.params).path);
}
export async function POST(req: NextRequest, ctx: RouteCtx) {
  return proxyToApi(req, (await ctx.params).path);
}
export async function PATCH(req: NextRequest, ctx: RouteCtx) {
  return proxyToApi(req, (await ctx.params).path);
}
export async function PUT(req: NextRequest, ctx: RouteCtx) {
  return proxyToApi(req, (await ctx.params).path);
}
export async function DELETE(req: NextRequest, ctx: RouteCtx) {
  return proxyToApi(req, (await ctx.params).path);
}
