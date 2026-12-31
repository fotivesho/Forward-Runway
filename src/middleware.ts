import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Refreshes the Supabase session cookie on every request and keeps signed-out
 * visitors out of /app. Authorization of data itself is enforced by RLS.
 */
export async function middleware(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const isApp = request.nextUrl.pathname.startsWith("/app");
  if (!url || !key) {
    if (isApp) return NextResponse.redirect(new URL("/login?setup=1", request.url));
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
      },
    },
  });
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (isApp && !user) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(login);
  }
  // Two-step sign-in: an account with an authenticator set up needs its code before the app opens.
  const path = request.nextUrl.pathname;
  if (user && (isApp || path === "/login" || path === "/login/verify")) {
    const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const waiting = level?.nextLevel === "aal2" && level.currentLevel !== "aal2";
    if (waiting && path !== "/login/verify") {
      const verify = new URL("/login/verify", request.url);
      if (isApp) verify.searchParams.set("next", path);
      return NextResponse.redirect(verify);
    }
    if (!waiting && path === "/login/verify") return NextResponse.redirect(new URL("/app", request.url));
  }
  if (path === "/login/verify" && !user) return NextResponse.redirect(new URL("/login", request.url));
  if (request.nextUrl.pathname === "/login" && user) {
    return NextResponse.redirect(new URL("/app", request.url));
  }
  return response;
}

export const config = {
  matcher: ["/app/:path*", "/login", "/login/verify", "/auth/:path*", "/reset-password"],
};
