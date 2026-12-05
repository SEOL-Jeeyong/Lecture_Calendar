"use client";

import { SessionProvider } from "next-auth/react";
import { UserRoleProvider } from "@/components/UserRoleProvider";
import React from "react";

export function Providers({ children }: { children: React.ReactNode }) {
  return <SessionProvider><UserRoleProvider>{children}</UserRoleProvider></SessionProvider>;
}
