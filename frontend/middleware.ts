import { Auth0Client } from '@auth0/nextjs-auth0/server';
import { NextRequest, NextResponse } from 'next/server';
import { platformDomain } from './lib/platform/host';
import { routeForHost } from './lib/platform/middleware';

// The legacy Auth0 client is built on first use, so platform requests never
// need the legacy AUTH0_* settings.
let auth0: Auth0Client | null = null;
function legacyAuth0(): Auth0Client {
    if (!auth0) auth0 = new Auth0Client();
    return auth0;
}

function isLegacyPath(path: string): boolean {
    if (path === '/api/v2' || path.startsWith('/api/v2/')) return false; // the platform API (dev rewrite)
    return (
        path === '/auth' || path.startsWith('/auth/') ||
        path === '/dashboard' || path.startsWith('/dashboard/') ||
        path === '/api' || path.startsWith('/api/')
    );
}

async function legacyMiddleware(request: NextRequest) {
    // Auth0 middleware handles authentication routes automatically
    // Routes: /auth/login, /auth/logout, /auth/callback, /auth/profile, /auth/access-token
    let authResponse: Response | undefined;
    try {
        authResponse = await legacyAuth0().middleware(request);
    } catch (error) {
        // Legacy Auth0 is not configured here; let the route answer for itself.
        console.error('Legacy Auth0 middleware failed', error);
        return NextResponse.next();
    }

    // If Auth0 handled the request (auth routes), return the response
    if (authResponse) {
        return authResponse;
    }

    // For all other routes, continue normally
    return NextResponse.next();
}

export async function middleware(request: NextRequest) {
    const path = request.nextUrl.pathname;
    if (isLegacyPath(path)) return legacyMiddleware(request);
    if (path === '/api/v2' || path.startsWith('/api/v2/')) return NextResponse.next();

    // Platform host routing.
    const host = request.headers.get('host') ?? request.nextUrl.host;
    const route = routeForHost(host, path, platformDomain());
    if (route.redirect) return NextResponse.redirect(new URL(route.redirect, request.url));
    if (route.notFound) {
        // A path with no page renders the not-found page with status 404.
        return NextResponse.rewrite(new URL('/_platform/not-found', request.url));
    }
    return NextResponse.next();
}

export const config = {
    matcher: [
        // Auth0 routes
        '/auth/:path*',
        // Protected routes that need auth check
        '/dashboard/:path*',
        // /api/v2 (the platform API) is matched too but passed straight through.
        '/api/:path*',
        // Platform host routing
        '/',
        '/staff/:path*',
        '/insights/:path*',
        '/work/:path*',
        '/items/:path*',
        '/profile/:path*',
        '/admin/:path*',
        '/no-access/:path*',
    ],
};
