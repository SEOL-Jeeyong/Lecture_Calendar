// NextAuth Google OAuth 2.0 및 구글 캘린더 API Scope 설정

import { NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";

const FALLBACK_GOOGLE_CLIENT_ID =
  "***REDACTED_GOOGLE_CLIENT_ID***";
const FALLBACK_GOOGLE_CLIENT_SECRET =
  "***REDACTED_GOOGLE_OAUTH_SECRET***";

export function getGoogleOAuthCredentials() {
  return {
    clientId: (process.env.GOOGLE_CLIENT_ID || FALLBACK_GOOGLE_CLIENT_ID).trim(),
    clientSecret: (process.env.GOOGLE_CLIENT_SECRET || FALLBACK_GOOGLE_CLIENT_SECRET).trim(),
  };
}

async function refreshAccessToken(token: any) {
  try {
    const { clientId, clientSecret } = getGoogleOAuthCredentials();
    const url = "https://oauth2.googleapis.com/token";
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: token.refreshToken,
      }),
    });

    const refreshedTokens = await response.json();

    if (!response.ok) {
      throw refreshedTokens;
    }

    return {
      ...token,
      accessToken: refreshedTokens.access_token,
      expiresAt: Math.floor(Date.now() / 1000) + Number(refreshedTokens.expires_in || 3599),
      refreshToken: refreshedTokens.refresh_token ?? token.refreshToken,
      error: undefined,
    };
  } catch (error) {
    console.error("구글 액세스 토큰 자동 갱신 실패:", error);
    return {
      ...token,
      error: "RefreshAccessTokenError",
    };
  }
}

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: getGoogleOAuthCredentials().clientId,
      clientSecret: getGoogleOAuthCredentials().clientSecret,
      authorization: {
        params: {
          scope: [
            "openid",
            "email",
            "profile",
            "https://www.googleapis.com/auth/calendar.events",
            "https://www.googleapis.com/auth/calendar.readonly",
          ].join(" "),
          access_type: "offline",
          prompt: "select_account consent",
        },
      },
    }),
  ],
  callbacks: {
    async jwt({ token, account }) {
      if (account) {
        const computedExpiresAt = account.expires_in
          ? Math.floor(Date.now() / 1000) + Number(account.expires_in)
          : account.expires_at;
        return {
          ...token,
          accessToken: account.access_token,
          refreshToken: account.refresh_token ?? token.refreshToken,
          expiresAt: computedExpiresAt,
          error: undefined,
        };
      }

      // 이전 갱신 실패 에러가 없고 만료 1분 전까지는 기존 토큰 유지
      if (
        !token.error &&
        token.expiresAt &&
        Date.now() < (token.expiresAt as number) * 1000 - 60000
      ) {
        return token;
      }

      // 만료 시 또는 이전 에러 복구를 위해 refresh token으로 자동 갱신
      return await refreshAccessToken(token);
    },
    async session({ session, token }) {
      // @ts-ignore
      session.accessToken = token.accessToken;
      // @ts-ignore
      session.refreshToken = token.refreshToken;
      // @ts-ignore
      session.error = token.error;
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET || "***REDACTED_FALLBACK_SECRET***",
};
